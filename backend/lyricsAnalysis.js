'use strict';

// Huella de significado de las letras para las recomendaciones
// (analysis/embed_lyrics.py). Dos letras que hablan de lo mismo con palabras
// distintas («arc raiders», «helldivers») quedan cerca.
//
// - Opcional: sin LYRICS_ANALYSIS_PYTHON el servidor arranca igual y las
//   recomendaciones usan temas y audio.
// - Un solo archivo: almacenamiento_compartido/song-lyrics.json
//   { model, songs: { songId: { hash, vector } } }. Se rehace una letra cuando
//   cambia su texto, su nombre o el modelo.
// - Corre en segundo plano, con prioridad baja y nunca a la vez que un chart
//   de Ritmo.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const AUDIO_FILE = /\.(mp3|mpeg|wav)$/i;
const FIRST_SCAN_MS = 90_000;
const SCAN_EVERY_MS = 10 * 60_000;
const BUSY_RETRY_MS = 30_000;
const RUN_TIMEOUT_MS = 20 * 60_000;
const BATCH_SIZE = 300;

function createLyricsAnalysis({ storageDir }) {
    const audiosDir = path.join(storageDir, 'audios');
    const metaDir = path.join(storageDir, 'canciones');
    const lyricsDir = path.join(storageDir, 'lyrics');
    const storeFile = path.join(storageDir, 'song-lyrics.json');
    const workDir = path.join(storageDir, 'song-lyrics-work');
    const scriptPath = path.join(__dirname, 'analysis', 'embed_lyrics.py');
    const python = String(process.env.LYRICS_ANALYSIS_PYTHON || '').trim();
    const model = String(process.env.LYRICS_ANALYSIS_MODEL || 'intfloat/multilingual-e5-small').trim();
    const hfHome = String(process.env.LYRICS_ANALYSIS_CACHE || path.join(__dirname, 'analysis', 'hf-cache'));
    const enabled = Boolean(python && fs.existsSync(scriptPath));

    let store = { model, songs: {} };
    let centered = null;
    let running = null;
    let lastError = null;
    let isBusyElsewhere = () => false;

    function load() {
        try {
            const parsed = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
            if (parsed && parsed.songs && typeof parsed.songs === 'object') store = { model: parsed.model || model, songs: parsed.songs };
        } catch { /* sin archivo: se crea */ }
        centered = null;
    }

    function save() {
        const temporary = `${storeFile}.${process.pid}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify(store));
        fs.renameSync(temporary, storeFile);
    }

    /** Nombre y letra de una cancion (mismos archivos que usa el servidor). */
    function songText(songId) {
        let meta = {};
        try {
            meta = JSON.parse(fs.readFileSync(path.join(metaDir, `${path.parse(songId).name}.json`), 'utf8')) || {};
        } catch { /* sin metadatos */ }
        let text = '';
        if (meta.lyricsFile) {
            try {
                const file = path.resolve(lyricsDir, String(meta.lyricsFile));
                if (file.startsWith(path.resolve(lyricsDir) + path.sep)) text = fs.readFileSync(file, 'utf8');
            } catch { /* sin archivo */ }
        }
        if (!text && meta.staticLyrics) text = String(meta.staticLyrics);
        const name = String(meta.nombre || songId.replace(/^\d+_/, '').replace(AUDIO_FILE, ''));
        return { name, text };
    }

    const hashOf = (name, text) => crypto.createHash('sha1').update(`${model}\n${name}\n${text}`).digest('hex');

    function scan() {
        if (!enabled || running) return;
        if (isBusyElsewhere()) {
            setTimeout(scan, BUSY_RETRY_MS).unref?.();
            return;
        }
        let files = [];
        try {
            files = fs.readdirSync(audiosDir).filter((file) => AUDIO_FILE.test(file));
        } catch {
            return;
        }
        const existing = new Set(files);
        let removed = false;
        for (const songId of Object.keys(store.songs)) {
            if (!existing.has(songId)) {
                delete store.songs[songId];
                removed = true;
            }
        }
        if (store.model !== model) store = { model, songs: {} };
        const jobs = [];
        for (const songId of files) {
            const { name, text } = songText(songId);
            const hash = hashOf(name, text);
            if (store.songs[songId] && store.songs[songId].hash === hash) continue;
            jobs.push({ id: songId, name, text, hash });
            if (jobs.length >= BATCH_SIZE) break;
        }
        if (removed) {
            centered = null;
            save();
        }
        if (jobs.length) run(jobs);
    }

    function run(jobs) {
        fs.mkdirSync(workDir, { recursive: true });
        const stamp = Date.now();
        const jobsPath = path.join(workDir, `jobs-${stamp}.json`);
        const outPath = path.join(workDir, `out-${stamp}.json`);
        fs.writeFileSync(jobsPath, JSON.stringify(jobs.map(({ id, name, text }) => ({ id, name, text }))), 'utf8');
        const child = spawn(python, [scriptPath, jobsPath, '--output', outPath, '--model', model], {
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'pipe'],
            env: { ...process.env, HF_HOME: hfHome, OMP_NUM_THREADS: '2', MKL_NUM_THREADS: '2', TOKENIZERS_PARALLELISM: 'false', PYTHONIOENCODING: 'utf-8' },
        });
        try {
            os.setPriority(child.pid, 19);
        } catch { /* sin permiso */ }
        running = { startedAt: Date.now(), songs: jobs.length };
        let stderr = '';
        child.stderr.on('data', (chunk) => {
            stderr = (stderr + chunk.toString('utf8')).slice(-4096);
        });
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch { /* ya habia terminado */ }
        }, RUN_TIMEOUT_MS);
        const finish = (error) => {
            clearTimeout(timer);
            running = null;
            if (error) {
                lastError = { error, at: Date.now() };
                console.warn(`[letras] ${error}`);
            } else {
                try {
                    const result = JSON.parse(fs.readFileSync(outPath, 'utf8'));
                    const songs = result.songs || {};
                    for (const job of jobs) {
                        // Sin vector (letra vacia o muy corta): se recuerda para no repetirla.
                        store.songs[job.id] = { hash: job.hash, vector: Array.isArray(songs[job.id]) ? songs[job.id] : null };
                    }
                    save();
                    centered = null;
                    lastError = null;
                    console.log(`[letras] ${Object.keys(songs).length} letra(s) procesadas`);
                } catch (readError) {
                    lastError = { error: readError.message, at: Date.now() };
                }
            }
            fs.rmSync(jobsPath, { force: true });
            fs.rmSync(outPath, { force: true });
        };
        child.on('error', (error) => finish(`${python}: ${error.message}`));
        child.on('close', (code, signal) => {
            if (code === 0) return finish(null);
            const reason = stderr.split('\n').reverse().find((line) => line.startsWith('ERROR:'));
            finish(reason ? reason.slice(6).trim() : `El proceso termino de golpe (${signal || `codigo ${code}`}).`);
        });
    }

    /**
     * Huellas centradas (restando la media del catalogo) y normalizadas: los
     * modelos de texto dan a todo un parecido alto; centradas separan mejor.
     */
    function vectors() {
        if (centered) return centered;
        const list = Object.entries(store.songs).filter(([, value]) => value && Array.isArray(value.vector));
        const map = new Map();
        if (list.length) {
            const size = list[0][1].vector.length;
            const mean = new Float32Array(size);
            for (const [, { vector }] of list) for (let i = 0; i < size; i += 1) mean[i] += vector[i] / list.length;
            for (const [songId, { vector }] of list) {
                if (vector.length !== size) continue;
                const v = new Float32Array(size);
                let norm = 0;
                for (let i = 0; i < size; i += 1) {
                    v[i] = vector[i] - mean[i];
                    norm += v[i] * v[i];
                }
                norm = Math.sqrt(norm) || 1;
                for (let i = 0; i < size; i += 1) v[i] /= norm;
                map.set(songId, v);
            }
        }
        centered = map;
        return centered;
    }

    function status() {
        const songs = Object.values(store.songs);
        return {
            enabled,
            model,
            songs: songs.length,
            withLyrics: songs.filter((value) => value && value.vector).length,
            running,
            lastError,
        };
    }

    function start({ isBusy } = {}) {
        if (typeof isBusy === 'function') isBusyElsewhere = isBusy;
        load();
        if (!enabled) {
            console.log('[letras] Desactivado: define LYRICS_ANALYSIS_PYTHON (ver analysis/requirements-lyrics.txt).');
            return;
        }
        fs.rmSync(workDir, { recursive: true, force: true });
        console.log(`[letras] Activo: ${vectors().size} letra(s) con huella.`);
        setTimeout(scan, FIRST_SCAN_MS).unref?.();
        setInterval(scan, SCAN_EVERY_MS).unref?.();
    }

    return { start, scan, status, vectors, load, hasEntries: () => vectors().size > 0 };
}

let instance = null;
function getLyricsAnalysis() {
    if (!instance) {
        instance = createLyricsAnalysis({ storageDir: path.join(__dirname, 'almacenamiento_compartido') });
        instance.load();
    }
    return instance;
}

module.exports = { getLyricsAnalysis, createLyricsAnalysis };
