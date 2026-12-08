'use strict';

// Analisis de audio de las canciones para las recomendaciones: huella de
// Discogs-EffNet, estilos de Discogs, ambiente y rasgos (analysis/analyze_songs.py).
//
// - Opcional: sin SONG_ANALYSIS_PYTHON y SONG_ANALYSIS_MODELS el servidor
//   arranca igual y todo lo que depende de esto usa lo de antes (temas).
// - Una ficha JSON por cancion en almacenamiento_compartido/song-analysis; se
//   rehace si cambia el audio (tamano/fecha) o la version del analisis.
// - Las canciones locales se analizan solas en segundo plano, por lotes, con
//   prioridad baja y nunca a la vez que un chart de Ritmo (esos los espera
//   alguien: si llega uno, el lote se corta y se retoma despues).
// - Las de YouTube aun no: cada una exige descargar su audio.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

// Debe coincidir con ANALYSIS_VERSION de analysis/analyze_songs.py.
const ANALYSIS_VERSION = 2;
// Fichas de versiones anteriores: siguen valiendo (misma huella) mientras se
// rehacen en segundo plano; asi subir de version no deja sin recomendaciones.
const MIN_USABLE_VERSION = 1;
const AUDIO_FILE = /\.(mp3|mpeg|wav)$/i;
const BATCH_SIZE = 8;
const SCAN_EVERY_MS = 5 * 60_000;
const FIRST_SCAN_MS = 60_000;
const BUSY_RETRY_MS = 30_000;
const FAILURE_RETRY_MS = 6 * 60 * 60_000;
const STDERR_TAIL = 4096;
// Por cancion del lote (mas la carga de los modelos): un audio que cuelga el
// decodificador no puede dejar la cola parada hasta reiniciar.
const SONG_TIMEOUT_MS = 3 * 60_000;
const LOAD_TIMEOUT_MS = 2 * 60_000;

function numberFromEnv(name, fallback, min, max) {
    const value = Number(process.env[name]);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function createSongAnalysis({ storageDir }) {
    const audiosDir = path.join(storageDir, 'audios');
    const analysisDir = path.join(storageDir, 'song-analysis');
    const workDir = path.join(storageDir, 'song-analysis-work');
    const scriptPath = path.join(__dirname, 'analysis', 'analyze_songs.py');
    const python = String(process.env.SONG_ANALYSIS_PYTHON || '').trim();
    const modelsDir = String(process.env.SONG_ANALYSIS_MODELS || '').trim();
    const threads = numberFromEnv('SONG_ANALYSIS_THREADS', 2, 1, 16);
    const maxSeconds = numberFromEnv('SONG_ANALYSIS_MAX_SECONDS', 600, 60, 3600);
    const enabled = Boolean(python && modelsDir && fs.existsSync(scriptPath));

    /** songId -> ficha en memoria (vector como Float32Array). */
    const entries = new Map();
    const failures = new Map();
    let pending = [];
    let current = null;
    let isBusyElsewhere = () => false;
    let timer = null;
    let centered = null;

    fs.mkdirSync(analysisDir, { recursive: true });
    fs.rmSync(workDir, { recursive: true, force: true });

    const fileFor = (songId) => path.join(analysisDir, `${crypto.createHash('sha1').update(songId).digest('hex')}.json`);

    function sourceOf(songId) {
        if (!songId || path.basename(songId) !== songId || !AUDIO_FILE.test(songId)) return null;
        try {
            const stat = fs.statSync(path.join(audiosDir, songId));
            return stat.isFile() ? { size: stat.size, mtimeMs: Math.round(stat.mtimeMs) } : null;
        } catch {
            return null;
        }
    }

    const sameSource = (a, b) => Boolean(a && b && a.size === b.size && a.mtimeMs === b.mtimeMs);

    function toEntry(raw) {
        const version = Number(raw && raw.version);
        if (!raw || !(version >= MIN_USABLE_VERSION && version <= ANALYSIS_VERSION) || !Array.isArray(raw.embedding) || !raw.songId) return null;
        return {
            songId: raw.songId,
            source: raw.source || null,
            vector: Float32Array.from(raw.embedding),
            styles: Array.isArray(raw.styles) ? raw.styles : [],
            moods: raw.moods || {},
            danceability: raw.danceability,
            voice: raw.voice,
            features: raw.features || {},
            temporal: raw.temporal || {},
            version,
            duration: raw.duration,
            analyzedAt: raw.analyzedAt || null,
        };
    }

    function readEntry(songId) {
        try {
            return toEntry(JSON.parse(fs.readFileSync(fileFor(songId), 'utf8')));
        } catch {
            return null;
        }
    }

    function loadAll() {
        for (const name of fs.readdirSync(analysisDir)) {
            if (!name.endsWith('.json')) continue;
            try {
                const entry = toEntry(JSON.parse(fs.readFileSync(path.join(analysisDir, name), 'utf8')));
                if (entry) entries.set(entry.songId, entry);
            } catch { /* ficha rota: se rehara */ }
        }
        centered = null;
    }

    // --- Cola ---------------------------------------------------------------

    function needsAnalysis(songId) {
        const source = sourceOf(songId);
        if (!source) return false;
        const entry = entries.get(songId);
        if (entry && sameSource(entry.source, source) && entry.version >= ANALYSIS_VERSION) return false;
        const failure = failures.get(songId);
        return !(failure && sameSource(failure.source, source) && Date.now() - failure.at < FAILURE_RETRY_MS);
    }

    function scan() {
        let files = [];
        try {
            files = fs.readdirSync(audiosDir).filter((file) => AUDIO_FILE.test(file));
        } catch {
            return;
        }
        const existing = new Set(files);
        for (const songId of [...entries.keys()]) {
            if (!existing.has(songId)) {
                entries.delete(songId);
                fs.rmSync(fileFor(songId), { force: true });
                centered = null;
            }
        }
        const inFlight = new Set(current ? current.songIds : []);
        pending = files.filter((songId) => !inFlight.has(songId) && needsAnalysis(songId));
        pump();
    }

    function schedule(ms) {
        clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            pump();
        }, ms);
        timer.unref?.();
    }

    function pump() {
        if (!enabled || current || pending.length === 0) return;
        if (isBusyElsewhere()) return schedule(BUSY_RETRY_MS);
        const batch = pending.splice(0, BATCH_SIZE).filter(needsAnalysis);
        if (batch.length === 0) return setImmediate(pump);
        runBatch(batch);
    }

    function runBatch(songIds) {
        fs.mkdirSync(workDir, { recursive: true });
        const jobsPath = path.join(workDir, `jobs-${Date.now()}.json`);
        const jobs = songIds.map((songId) => ({
            id: songId,
            audio: path.join(audiosDir, songId),
            output: fileFor(songId),
            source: sourceOf(songId),
        }));
        fs.writeFileSync(jobsPath, JSON.stringify(jobs), 'utf8');

        const threadEnv = String(threads);
        const child = spawn(python, [scriptPath, jobsPath, '--models', modelsDir, '--max-seconds', String(maxSeconds)], {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
                ...process.env,
                OMP_NUM_THREADS: threadEnv,
                MKL_NUM_THREADS: threadEnv,
                TF_NUM_INTEROP_THREADS: '1',
                TF_NUM_INTRAOP_THREADS: threadEnv,
                TF_CPP_MIN_LOG_LEVEL: '3',
                PYTHONIOENCODING: 'utf-8',
            },
        });
        try {
            os.setPriority(child.pid, 19);
        } catch { /* sin permiso: se sigue igual */ }

        const done = new Set();
        current = { songIds, startedAt: Date.now(), child, yielded: false };
        let stdout = '';
        let stderr = '';

        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString('utf8');
            let index;
            while ((index = stdout.indexOf('\n')) >= 0) {
                const line = stdout.slice(0, index).trim();
                stdout = stdout.slice(index + 1);
                const match = line.match(/^(OK|ERR) (\S+)(?: (.*))?$/);
                if (!match) continue;
                const songId = match[2];
                done.add(songId);
                if (match[1] === 'OK') {
                    const entry = readEntry(songId);
                    if (entry) {
                        entries.set(songId, entry);
                        failures.delete(songId);
                        centered = null;
                    }
                } else {
                    failures.set(songId, { error: match[3] || 'Error', at: Date.now(), source: sourceOf(songId) });
                    console.warn(`[analisis] ${songId}: ${match[3] || 'error'}`);
                }
            }
        });
        child.stderr.on('data', (chunk) => {
            stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL);
        });

        let finished = false;
        const markFailed = (songId, error) => failures.set(songId, { error, at: Date.now(), source: sourceOf(songId) });

        /**
         * fatal: el proceso no sirve (faltan modelos, Python...): todo el resto
         * del lote falla y no se reintenta en bucle. crash: algo tumbo el
         * proceso a mitad: la culpa es de la cancion que estaba en curso (van
         * en orden) y las demas vuelven a la cola.
         */
        const finish = ({ fatal = null, crash = null } = {}) => {
            if (finished) return;
            finished = true;
            clearTimeout(killTimer);
            fs.rmSync(jobsPath, { force: true });
            const yielded = current?.yielded;
            const left = songIds.filter((songId) => !done.has(songId));
            current = null;
            if (left.length) {
                if (yielded) {
                    pending.unshift(...left);
                } else if (fatal) {
                    console.error(`[analisis] El lote fallo: ${fatal}`);
                    for (const songId of left) markFailed(songId, fatal);
                } else if (crash) {
                    console.warn(`[analisis] ${left[0]}: ${crash}`);
                    markFailed(left[0], crash);
                    pending.unshift(...left.slice(1));
                }
            }
            if (done.size) console.log(`[analisis] Lote terminado: ${done.size} cancion(es) procesadas, ${entries.size} con ficha en total`);
            setImmediate(pump);
        };

        const killTimer = setTimeout(() => {
            try {
                child.kill('SIGKILL');
            } catch { /* ya habia terminado */ }
            finish({ crash: 'El analisis tardo demasiado.' });
        }, LOAD_TIMEOUT_MS + SONG_TIMEOUT_MS * songIds.length);

        child.on('error', (error) => finish({ fatal: `${python}: ${error.message}` }));
        child.on('close', (code, signal) => {
            if (code === 0 || current?.yielded) return finish();
            const reason = stderr.split('\n').reverse().find((line) => line.startsWith('ERROR:'));
            if (reason) return finish({ fatal: reason.slice('ERROR:'.length).trim() });
            finish({ crash: `El proceso de analisis termino de golpe (${signal || `codigo ${code}`}).` });
        });
    }

    /** Un chart de Ritmo tiene prioridad: corta el lote (lo hecho se conserva). */
    function yieldToCharts() {
        if (!current || current.yielded) return;
        current.yielded = true;
        try {
            current.child.kill('SIGTERM');
        } catch { /* ya habia terminado */ }
    }

    // --- Consultas ----------------------------------------------------------

    /**
     * Vectores centrados (restando la media del catalogo) y normalizados: sin
     * esto todas las huellas se parecen bastante entre si y el coseno separa poco.
     */
    function centeredVectors() {
        if (centered) return centered;
        const list = [...entries.values()];
        const map = new Map();
        if (list.length) {
            const size = list[0].vector.length;
            const mean = new Float32Array(size);
            for (const entry of list) for (let i = 0; i < size; i += 1) mean[i] += entry.vector[i] / list.length;
            for (const entry of list) {
                if (entry.vector.length !== size) continue;
                const v = new Float32Array(size);
                let norm = 0;
                for (let i = 0; i < size; i += 1) {
                    v[i] = entry.vector[i] - mean[i];
                    norm += v[i] * v[i];
                }
                norm = Math.sqrt(norm) || 1;
                for (let i = 0; i < size; i += 1) v[i] /= norm;
                map.set(entry.songId, v);
            }
        }
        centered = map;
        return centered;
    }

    function dot(a, b) {
        let sum = 0;
        for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
        return sum;
    }

    /** Parecido de audio (-1..1) entre dos canciones, o null si falta alguna. */
    function similarity(a, b) {
        const vectors = centeredVectors();
        const va = vectors.get(a);
        const vb = vectors.get(b);
        return va && vb ? dot(va, vb) : null;
    }

    /** Las canciones de `candidateIds` mas parecidas a `songId` (con su parecido). */
    function nearest(songId, candidateIds, limit = 12) {
        const vectors = centeredVectors();
        const source = vectors.get(songId);
        if (!source) return null;
        const results = [];
        for (const id of candidateIds) {
            if (id === songId) continue;
            const v = vectors.get(id);
            if (v) results.push({ songId: id, score: dot(source, v) });
        }
        return results.sort((a, b) => b.score - a.score).slice(0, limit);
    }

    function get(songId) {
        return entries.get(songId) || null;
    }

    let soundCache = { base: null, groups: null, value: null };
    /** Rasgos de sonido tipificados de todo el catalogo analizado (ver soundDescriptorMap). */
    function soundDescriptors(groups = 'all') {
        // centeredVectors() devuelve un Map nuevo cada vez que cambia una ficha.
        const base = centeredVectors();
        if (soundCache.base !== base || soundCache.groups !== groups) soundCache = { base, groups, value: soundDescriptorMap(entries, groups) };
        return soundCache.value;
    }

    /**
     * Estilos de Farreo aprendidos por ejemplos: para cada estilo (nombre ->
     * canciones de ejemplo) con al menos MIN_EXAMPLES analizadas, se hace el
     * «centro» de sus huellas y se busca el resto de canciones que suenan igual.
     * El umbral sale de los propios ejemplos (lo que se parecen al centro sin
     * contarse a si mismos), asi un estilo muy homogeneo es mas exigente.
     * Devuelve { porCancion: Map<songId, [{name, score}]>, estilos: [...] }.
     */
    const MIN_EXAMPLES = 3;
    const MIN_COHERENCE = 0.35;
    let learnedCache = { key: null, value: null };

    function learnedStyles(groups) {
        const vectors = centeredVectors();
        const key = `${vectors.size}|${[...groups].map(([name, ids]) => `${name}:${[...ids].sort().join(',')}`).sort().join('|')}`;
        if (learnedCache.key === key && learnedCache.value) return learnedCache.value;

        const bySong = new Map();
        const summary = [];
        for (const [name, songIds] of groups) {
            const examples = [...new Set(songIds)].map((id) => [id, vectors.get(id)]).filter(([, v]) => v);
            if (examples.length < MIN_EXAMPLES) {
                summary.push({ name, examples: examples.length, ready: false, reason: 'examples', matches: 0, threshold: null, coherence: null });
                continue;
            }
            const size = examples[0][1].length;
            const sum = new Float32Array(size);
            for (const [, v] of examples) for (let i = 0; i < size; i += 1) sum[i] += v[i];
            const normalize = (vector) => {
                let norm = 0;
                for (let i = 0; i < size; i += 1) norm += vector[i] * vector[i];
                norm = Math.sqrt(norm) || 1;
                return vector.map((x) => x / norm);
            };
            const proto = normalize(Float32Array.from(sum));
            const leaveOneOut = examples
                .map(([, v]) => dot(v, normalize(sum.map((x, i) => x - v[i]))))
                .sort((a, b) => a - b);
            // Si los ejemplos no se parecen entre si no es un sonido sino un tema
            // («videojuego»): no se propaga, arrastraria cualquier cosa.
            const coherence = leaveOneOut[Math.floor(leaveOneOut.length / 2)];
            if (coherence < MIN_COHERENCE) {
                summary.push({ name, examples: examples.length, ready: false, reason: 'incoherent', matches: 0, threshold: null, coherence: Math.round(coherence * 1000) / 1000 });
                continue;
            }
            // El 25 % de los ejemplos que menos encajan marca el liston (con un minimo).
            const threshold = Math.max(0.35, leaveOneOut[Math.floor(leaveOneOut.length * 0.25)] - 0.1);
            const exampleIds = new Set(examples.map(([id]) => id));
            let matches = 0;
            for (const [songId, v] of vectors) {
                const isExample = exampleIds.has(songId);
                const similarityValue = dot(v, proto);
                if (!isExample && similarityValue < threshold) continue;
                // Ejemplos: 1. El resto: de 0,5 (justo en el liston) a 1.
                const score = isExample ? 1 : Math.min(1, 0.5 + (0.5 * (similarityValue - threshold)) / Math.max(0.05, 1 - threshold));
                if (!isExample) matches += 1;
                if (!bySong.has(songId)) bySong.set(songId, []);
                bySong.get(songId).push({ name: `Farreo---${name}`, score: Math.round(score * 1000) / 1000, example: isExample });
            }
            summary.push({ name, examples: examples.length, ready: true, reason: null, matches, threshold: Math.round(threshold * 1000) / 1000, coherence: Math.round(coherence * 1000) / 1000 });
        }
        for (const list of bySong.values()) list.sort((a, b) => b.score - a.score);
        learnedCache = { key, value: { bySong, styles: summary } };
        return learnedCache.value;
    }

    /**
     * Estilos (etiquetas de la IA) de cada cancion: los Discogs fuertes y los
     * estilos de Farreo aprendidos de los temas marcados como «estilo» que
     * Discogs no tiene. themeIdsBySong: Map<songId, themeIds[]>.
     */
    function styleTags(themes, themeIdsBySong) {
        const learned = learnedStyles(learnedStyleGroups(themes, themeIdsBySong));
        const tags = new Map();
        for (const songId of themeIdsBySong.keys()) {
            const entry = entries.get(songId);
            if (!entry) continue;
            const names = mainStyles(entry).map((style) => style.name);
            for (const style of learned.bySong.get(songId) || []) names.push(style.name);
            tags.set(songId, names);
        }
        return { tags, learned };
    }

    function status() {
        let total = 0;
        try {
            total = fs.readdirSync(audiosDir).filter((file) => AUDIO_FILE.test(file)).length;
        } catch { /* sin carpeta */ }
        return {
            enabled,
            version: ANALYSIS_VERSION,
            total,
            analyzed: entries.size,
            pending: pending.length + (current ? current.songIds.length : 0),
            failed: [...failures.entries()].map(([songId, failure]) => ({ songId, error: failure.error, at: failure.at })),
            current: current ? { songIds: current.songIds, startedAt: current.startedAt } : null,
            waitingForCharts: Boolean(!current && pending.length && isBusyElsewhere()),
        };
    }

    function start({ isBusy } = {}) {
        if (typeof isBusy === 'function') isBusyElsewhere = isBusy;
        loadAll();
        if (!enabled) {
            console.log('[analisis] Desactivado: define SONG_ANALYSIS_PYTHON y SONG_ANALYSIS_MODELS (ver analysis/requirements.txt).');
            return;
        }
        console.log(`[analisis] Activo: ${entries.size} cancion(es) con ficha.`);
        setTimeout(scan, FIRST_SCAN_MS).unref?.();
        setInterval(scan, SCAN_EVERY_MS).unref?.();
    }

    function rescan() {
        failures.clear();
        scan();
        return status();
    }

    return { start, scan, rescan, status, get, soundDescriptors, similarity, nearest, learnedStyles, styleTags, centeredVectors, yieldToCharts, isEnabled: () => enabled, hasEntries: () => entries.size > 0 };
}

// Rasgos de sonido que no dependen del estilo: dos canciones de generos
// distintos pueden coincidir (lentas, sin altibajos, muy cantadas...).
const SOUND_GLOBAL = {
    relaxed: (e) => e.moods.relaxed,
    aggressive: (e) => e.moods.aggressive,
    sad: (e) => e.moods.sad,
    happy: (e) => e.moods.happy,
    party: (e) => e.moods.party,
    danceability: (e) => e.danceability,
    voice: (e) => e.voice,
    tempo: (e) => (e.features.bpm > 0 ? Math.log(e.features.bpm) : null),
    keyStrength: (e) => e.features.keyStrength,
    dynamicComplexity: (e) => e.features.dynamicComplexity,
    loudness: (e) => e.features.loudness,
    onsetRate: (e) => e.features.onsetRate,
    brightness: (e) => (e.features.brightness > 0 ? Math.log(e.features.brightness) : null),
    minor: (e) => (e.features.scale ? (e.features.scale === 'minor' ? 1 : 0) : null),
};
const SOUND_TEMPORAL = [
    'loudnessRange', 'loudnessStd', 'quietShare', 'loudnessFlux', 'buildUp', 'loudnessArc',
    'tempoStability', 'onsetSpread', 'soundSpread', 'sectionContrast', 'repetition',
    'aggressiveSpread', 'relaxedSpread', 'happySpread', 'sadSpread', 'partySpread', 'danceabilitySpread', 'voiceShare',
];

/**
 * Rasgos de sonido tipificados (cada rasgo con media 0 y desviacion 1 en el
 * catalogo; sin dato: 0) y normalizados, para comparar canciones por coseno.
 * groups: 'global', 'temporal' o 'all'.
 */
function soundDescriptorMap(entries, groups = 'all') {
    const getters = [];
    if (groups !== 'temporal') for (const get of Object.values(SOUND_GLOBAL)) getters.push(get);
    if (groups !== 'global') for (const key of SOUND_TEMPORAL) getters.push((e) => (e.temporal ? e.temporal[key] : null));
    const list = [...entries.values()];
    const raw = list.map((entry) => getters.map((get) => {
        try {
            const value = get(entry);
            return typeof value === 'number' && Number.isFinite(value) ? value : null;
        } catch {
            return null;
        }
    }));
    const stats = getters.map((_, i) => {
        const values = raw.map((row) => row[i]).filter((value) => value !== null);
        if (values.length < 5) return null;
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
        return sd > 0 ? { mean, sd } : null;
    });
    const map = new Map();
    list.forEach((entry, index) => {
        const v = new Float32Array(getters.length);
        let norm = 0;
        let known = 0;
        getters.forEach((_, i) => {
            const value = raw[index][i];
            if (value === null || !stats[i]) return;
            // Recortado a ±3 para que un valor raro no lo domine todo.
            v[i] = Math.max(-3, Math.min(3, (value - stats[i].mean) / stats[i].sd));
            norm += v[i] * v[i];
            known += 1;
        });
        if (!known) return;
        norm = Math.sqrt(norm) || 1;
        for (let i = 0; i < v.length; i += 1) v[i] /= norm;
        map.set(entry.songId, v);
    });
    return map;
}

/** Estilos que de verdad describen una cancion: los fuertes respecto a su mejor estilo. */
function mainStyles(entry, max = 3) {
    const styles = entry && Array.isArray(entry.styles) ? entry.styles : [];
    if (!styles.length) return [];
    const floor = Math.max(0.04, styles[0].score * 0.5);
    return styles.filter((style) => style.score >= floor).slice(0, max);
}

/** Temas marcados como «estilo» que Discogs no tiene -> sus canciones de ejemplo. */
function learnedStyleGroups(themes, themeIdsBySong) {
    const groups = new Map();
    for (const theme of themes) {
        if (theme.kind !== 'estilo' || isDiscogsStyle(theme.name)) continue;
        const ids = [];
        for (const [songId, themeIds] of themeIdsBySong) if (themeIds.includes(theme.id)) ids.push(songId);
        groups.set(theme.name, ids);
    }
    return groups;
}

/** Nombres de estilo de Discogs normalizados («pop rock», «flamenco»...). */
let discogsNames = null;
function normalizeStyleName(value) {
    return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function discogsStyleNames() {
    if (discogsNames) return discogsNames;
    discogsNames = new Set();
    try {
        const { styles } = JSON.parse(fs.readFileSync(path.join(__dirname, 'analysis', 'discogs400.json'), 'utf8'));
        for (const name of styles) {
            const [genre, style] = name.split('---');
            discogsNames.add(normalizeStyleName(style));
            discogsNames.add(normalizeStyleName(genre));
        }
    } catch { /* sin lista: todos los estilos de Farreo se aprenden */ }
    return discogsNames;
}
// Nombres en espanol de estilos que Discogs llama en ingles.
const SPANISH_ALIASES = { balada: 'ballad', electronica: 'electronic', clasica: 'classical', 'banda sonora': 'soundtrack' };

/**
 * ¿Lo cubre ya Discogs? Si: lo pone el analisis y no hace falta aprenderlo.
 * Vale el nombre exacto o como palabra de un estilo («metal» -> «Heavy Metal»).
 */
function isDiscogsStyle(name) {
    const normalized = normalizeStyleName(name);
    const wanted = SPANISH_ALIASES[normalized] || normalized;
    if (!wanted) return false;
    const names = discogsStyleNames();
    if (names.has(wanted)) return true;
    // Los nombres normalizados solo tienen letras, numeros y espacios.
    for (const candidate of names) if (` ${candidate} `.includes(` ${wanted} `)) return true;
    return false;
}

// Una sola instancia: la usan server.js y la capa de seguridad (rutas que se
// registran antes que el servidor).
let instance = null;
function getSongAnalysis() {
    if (!instance) instance = createSongAnalysis({ storageDir: path.join(__dirname, 'almacenamiento_compartido') });
    return instance;
}

module.exports = { getSongAnalysis, createSongAnalysis, isDiscogsStyle, mainStyles, learnedStyleGroups, soundDescriptorMap, ANALYSIS_VERSION };
