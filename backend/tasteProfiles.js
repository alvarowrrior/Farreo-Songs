// Gustos de cada usuario para las recomendaciones.
//
// Guarda por usuario lo que escucha (cuanto de cada cancion, con fecha) y las
// canciones que ha pedido no recomendar. A partir de eso, de sus playlists y
// del analisis de audio calcula su perfil: peso de cada cancion, afinidad por
// etiqueta (temas manuales y estilos de la IA) y los «centros» de su gusto en
// la huella de audio.
//
// Las escuchas se guardan en bruto (fecha, tiempo escuchado, duracion, origen)
// y los pesos se aplican al calcular: asi se pueden reajustar las reglas sin
// perder el historial. Las canciones ocultas por administracion NO cuentan.
//
// No sabe nada de Express ni de Firebase: recibe lo que necesita.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PROFILE_VERSION = 1;
const MAX_EVENTS_PER_SONG = 60;
const MAX_SONGS = 5000;
const MAX_SEEN_EVENT_IDS = 600;
const FLUSH_DELAY_MS = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;

// Reglas (en bruto se guarda todo; esto solo decide como se cuenta).
const RULES = {
    halfLifeDays: 45, // una escucha de hace 45 dias pesa la mitad
    fullRatio: 0.7, // escuchada entera: el 70 % ...
    fullMs: 4 * 60 * 1000, // ... o 4 minutos
    skipMs: 30 * 1000, // saltada: menos de 30 s ...
    skipRatio: 0.3, // ... y menos del 30 %
    value: { full: 1, partial: 0.4, skip: -0.5 },
    radioFactor: 0.3, // la radio la elige otro: cuenta menos y sus saltos no
    playlistWeight: 1.5, // estar en una playlist propia
    playlistExtra: 0.25, // por cada playlist mas
    smoothing: 3, // «canciones virtuales» con el reparto del catalogo
};

const SOURCES = ['other', 'private', 'global', 'album', 'recommendation', 'search', 'radio', 'song'];
const REASONS = ['change', 'ended', 'skip', 'close'];

const sha1 = (value) => crypto.createHash('sha1').update(value).digest('hex');
const round = (value, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

function validSongId(value) {
    const id = String(value || '');
    if (!id || id.length > 200 || id.includes('/') || id.includes('\\') || id.startsWith('.')) return null;
    return id;
}

/** Como cuenta una escucha: 'full' | 'partial' | 'skip' | null (no cuenta). */
function classifyListen(ms, durationMs, reason) {
    const listened = Math.max(0, ms);
    const duration = durationMs > 0 ? durationMs : 0;
    if (listened >= RULES.fullMs || (duration && listened >= duration * RULES.fullRatio)) return 'full';
    const short = listened < RULES.skipMs && (!duration || listened < duration * RULES.skipRatio);
    if (short) {
        // Cerrar la app a mitad no es rechazar la cancion.
        if (reason === 'close') return null;
        // Un toque de un segundo suele ser un error, no un «no me gusta».
        if (listened < 3000 && reason !== 'skip') return null;
        return 'skip';
    }
    return 'partial';
}

function createTasteProfiles({ storageDir, now = () => Date.now() }) {
    const directory = path.join(storageDir, 'taste-profiles');
    const records = new Map(); // uid -> record
    const dirty = new Set();
    let flushTimer = null;

    const fileFor = (uid) => path.join(directory, `${sha1(`taste:${uid}`)}.json`);

    function empty(uid) {
        return { version: PROFILE_VERSION, uid, revision: 0, songs: {}, noRecommend: {}, playlistDismissed: {}, weekly: null, personalized: true, seen: [] };
    }

    function load(uid) {
        const key = String(uid || '');
        if (!key) throw new Error('Falta el usuario.');
        if (records.has(key)) return records.get(key);
        let record = empty(key);
        try {
            const parsed = JSON.parse(fs.readFileSync(fileFor(key), 'utf8'));
            if (parsed && parsed.uid === key) {
                record = {
                    ...record,
                    revision: Number(parsed.revision) || 0,
                    songs: parsed.songs && typeof parsed.songs === 'object' ? parsed.songs : {},
                    noRecommend: parsed.noRecommend && typeof parsed.noRecommend === 'object' ? parsed.noRecommend : {},
                    playlistDismissed: parsed.playlistDismissed && typeof parsed.playlistDismissed === 'object' ? parsed.playlistDismissed : {},
                    weekly: parsed.weekly && typeof parsed.weekly === 'object' ? parsed.weekly : null,
                    // Recomendaciones personalizadas: activadas salvo que el usuario las quite.
                    personalized: parsed.personalized !== false,
                    seen: Array.isArray(parsed.seen) ? parsed.seen.slice(-MAX_SEEN_EVENT_IDS) : [],
                };
            }
        } catch (error) {
            if (error.code !== 'ENOENT') console.warn('[gustos] No se pudo leer un perfil:', error.message);
        }
        record.seenSet = new Set(record.seen);
        records.set(key, record);
        return record;
    }

    function writeRecord(record) {
        fs.mkdirSync(directory, { recursive: true });
        const file = fileFor(record.uid);
        const temp = `${file}.${process.pid}.tmp`;
        const { seenSet, ...data } = record;
        fs.writeFileSync(temp, JSON.stringify({ ...data, seen: [...seenSet].slice(-MAX_SEEN_EVENT_IDS) }));
        fs.renameSync(temp, file);
    }

    function flush() {
        flushTimer = null;
        for (const uid of [...dirty]) {
            dirty.delete(uid);
            const record = records.get(uid);
            if (!record) continue;
            try {
                writeRecord(record);
            } catch (error) {
                console.warn('[gustos] No se pudo guardar un perfil:', error.message);
                dirty.add(uid);
            }
        }
        if (dirty.size && !flushTimer) flushTimer = setTimeout(flush, FLUSH_DELAY_MS * 10);
    }

    function touch(record) {
        record.revision += 1;
        dirty.add(record.uid);
        if (!flushTimer) {
            flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
            flushTimer.unref?.();
        }
    }

    /**
     * Registra escuchas: [{id, songId, ms, durationMs, source, reason, at}].
     * id lo pone el cliente para no contar dos veces un reintento.
     */
    function recordListens(uid, events, isKnownSong = () => true) {
        const record = load(uid);
        let accepted = 0;
        const nowMs = now();
        for (const raw of Array.isArray(events) ? events.slice(0, 100) : []) {
            if (!raw || typeof raw !== 'object') continue;
            const eventId = String(raw.id || '').slice(0, 80);
            if (eventId && record.seenSet.has(eventId)) {
                accepted += 1; // ya estaba: el cliente puede olvidarla
                continue;
            }
            const songId = validSongId(raw.songId);
            if (!songId || !isKnownSong(songId)) continue;
            const ms = Math.min(6 * 60 * 60 * 1000, Math.max(0, Math.round(Number(raw.ms) || 0)));
            const durationMs = Math.min(6 * 60 * 60 * 1000, Math.max(0, Math.round(Number(raw.durationMs) || 0)));
            if (ms < 1000) continue;
            const at = Number(raw.at);
            // Fechas del cliente solo si son razonables (cola sin conexion: hasta 30 dias).
            const when = Number.isFinite(at) && at <= nowMs + 60_000 && at >= nowMs - 30 * DAY_MS ? at : nowMs;
            const source = Math.max(0, SOURCES.indexOf(String(raw.source || 'other')));
            const reason = Math.max(0, REASONS.indexOf(String(raw.reason || 'change')));

            if (!record.songs[songId]) {
                if (Object.keys(record.songs).length >= MAX_SONGS) continue;
                record.songs[songId] = { e: [] };
            }
            const song = record.songs[songId];
            song.e.push([Math.round(when / 1000), ms, durationMs, source, reason]);
            if (song.e.length > MAX_EVENTS_PER_SONG) song.e.splice(0, song.e.length - MAX_EVENTS_PER_SONG);
            if (eventId) {
                record.seenSet.add(eventId);
                if (record.seenSet.size > MAX_SEEN_EVENT_IDS) record.seenSet.delete(record.seenSet.values().next().value);
            }
            accepted += 1;
        }
        if (accepted) touch(record);
        return { accepted };
    }

    function setNoRecommend(uid, songId, on) {
        const id = validSongId(songId);
        if (!id) throw new Error('Cancion no valida.');
        const record = load(uid);
        const had = Boolean(record.noRecommend[id]);
        if (on && !had) record.noRecommend[id] = now();
        if (!on && had) delete record.noRecommend[id];
        if (had !== Boolean(on)) touch(record);
        return noRecommendList(uid);
    }

    function noRecommendList(uid) {
        const record = load(uid);
        return Object.entries(record.noRecommend)
            .map(([songId, at]) => ({ songId, at: Number(at) || null }))
            .sort((a, b) => (b.at || 0) - (a.at || 0));
    }

    const excludedSet = (uid) => new Set(Object.keys(load(uid).noRecommend));

    /** Puntos de escucha de cada cancion (con caducidad por antiguedad). */
    function listenScores(record) {
        const nowSeconds = now() / 1000;
        const halfLife = RULES.halfLifeDays * 24 * 3600;
        const scores = new Map();
        for (const [songId, song] of Object.entries(record.songs)) {
            let total = 0;
            const counts = { full: 0, partial: 0, skip: 0 };
            for (const [at, ms, durationMs, source, reason] of song.e || []) {
                const kind = classifyListen(ms, durationMs, REASONS[reason]);
                if (!kind) continue;
                counts[kind] += 1;
                let value = RULES.value[kind];
                if (SOURCES[source] === 'radio') value = kind === 'skip' ? 0 : value * RULES.radioFactor;
                total += value * 0.5 ** (Math.max(0, nowSeconds - at) / halfLife);
            }
            scores.set(songId, { score: total, counts });
        }
        return scores;
    }

    /**
     * Perfil del usuario.
     * ctx: {
     *   songs: [{ id, themeIds }]          catalogo que se puede recomendar
     *   themes: [{ id, name, kind }]       etiquetas manuales
     *   playlistSongIds: string[][]        canciones de cada playlist propia
     *   styleTags?: Map<songId, string[]>  estilos de la IA (sin analisis: undefined)
     *   vectors?: Map<songId, Float32Array> huellas centradas (sin analisis: undefined)
     * }
     */
    function profile(uid, ctx) {
        const record = load(uid);
        const excluded = new Set(Object.keys(record.noRecommend));
        const catalog = new Map((ctx.songs || []).map((song) => [song.id, song]));
        const themeById = new Map((ctx.themes || []).map((theme) => [theme.id, theme]));
        const tagsOf = makeTagger(ctx);

        // Peso de cada cancion.
        const listens = listenScores(record);
        const inPlaylists = new Map();
        for (const list of ctx.playlistSongIds || []) {
            for (const songId of new Set(list)) inPlaylists.set(songId, (inPlaylists.get(songId) || 0) + 1);
        }
        const weights = new Map();
        const ids = new Set([...listens.keys(), ...inPlaylists.keys()]);
        for (const songId of ids) {
            if (excluded.has(songId)) continue; // «No recomendar» solo excluye
            const listen = listens.get(songId)?.score || 0;
            const fromListens = listen >= 0 ? Math.log2(1 + listen) : Math.max(-1, listen);
            const count = inPlaylists.get(songId) || 0;
            const fromPlaylists = count ? RULES.playlistWeight + RULES.playlistExtra * (count - 1) : 0;
            const weight = fromListens + fromPlaylists;
            if (weight !== 0) weights.set(songId, weight);
        }

        // Afinidad por etiqueta, suavizada hacia el reparto del catalogo: con
        // pocas escuchas nada llega al 100 %.
        const catalogCount = new Map();
        for (const songId of catalog.keys()) for (const tag of tagsOf(songId)) catalogCount.set(tag, (catalogCount.get(tag) || 0) + 1);
        const catalogSize = Math.max(1, catalog.size);
        const tagMass = new Map();
        let positiveMass = 0;
        for (const [songId, weight] of weights) {
            if (weight > 0) positiveMass += weight;
            for (const tag of tagsOf(songId)) tagMass.set(tag, (tagMass.get(tag) || 0) + weight);
        }
        const alpha = RULES.smoothing;
        const tags = [...catalogCount.entries()].map(([tag, count]) => {
            const base = count / catalogSize;
            const mass = Math.max(0, tagMass.get(tag) || 0);
            const affinity = (mass + alpha * base) / (positiveMass + alpha);
            const [kind, ...rest] = tag.split(':');
            const key = rest.join(':');
            const theme = kind === 'tema' ? themeById.get(key) : null;
            return {
                tag,
                kind,
                name: theme ? theme.name : key,
                affinity: round(affinity * 100, 1),
                base: round(base * 100, 1),
                lift: round(affinity / base, 2),
                weight: round(tagMass.get(tag) || 0, 2),
            };
        }).sort((a, b) => b.affinity - a.affinity || b.lift - a.lift);

        // Centros del gusto en la huella de audio (hasta 3 grupos), para
        // recomendar lo que suena como lo que escucha.
        const audio = ctx.vectors ? audioCenters(weights, ctx.vectors) : null;

        const totals = { full: 0, partial: 0, skip: 0 };
        for (const { counts } of listens.values()) for (const key of Object.keys(totals)) totals[key] += counts[key];

        return {
            revision: record.revision,
            weights,
            tags,
            tagsOf,
            audio,
            excluded,
            playlistSongs: new Set(inPlaylists.keys()),
            fullListens: new Map([...listens].map(([songId, value]) => [songId, value.counts.full])),
            stats: {
                songsListened: listens.size,
                listens: totals,
                playlistSongs: inPlaylists.size,
                positiveSongs: [...weights.values()].filter((w) => w > 0).length,
                noRecommend: excluded.size,
            },
        };
    }

    /** Parecido de una cancion con el gusto de audio (0..1 aprox). */
    function audioAffinity(profileValue, vector) {
        if (!profileValue.audio || !vector) return null;
        let best = -1;
        for (const center of profileValue.audio.centers) {
            let value = 0;
            for (let i = 0; i < vector.length; i += 1) value += vector[i] * center.vector[i];
            best = Math.max(best, value);
        }
        return best;
    }

    // --- «−» en las Recomendadas de una playlist: solo para esa playlist ---
    function dismissForPlaylist(uid, playlistId, songId) {
        const id = validSongId(songId);
        const list = String(playlistId || '').slice(0, 120);
        if (!id || !list) throw new Error('Cancion no valida.');
        const record = load(uid);
        if (!record.playlistDismissed[list]) record.playlistDismissed[list] = {};
        record.playlistDismissed[list][id] = now();
        touch(record);
    }

    const dismissedForPlaylist = (uid, playlistId) => new Set(Object.keys(load(uid).playlistDismissed[String(playlistId || '')] || {}));

    /** Canciones que ha escuchado (entera o saltada) desde una fecha: las semanales las renuevan. */
    function heardSince(uid, sinceMs) {
        const record = load(uid);
        const since = sinceMs / 1000;
        const heard = new Set();
        for (const [songId, song] of Object.entries(record.songs)) {
            for (const [at, ms, durationMs, , reason] of song.e || []) {
                if (at < since) continue;
                const kind = classifyListen(ms, durationMs, REASONS[reason]);
                if (kind === 'full' || kind === 'skip') {
                    heard.add(songId);
                    break;
                }
            }
        }
        return heard;
    }

    // Estado de las semanales del usuario (lo gestiona quien las genera).
    const getWeekly = (uid) => load(uid).weekly;
    function setWeekly(uid, value) {
        const record = load(uid);
        record.weekly = value;
        touch(record);
    }

    // Opcion del perfil: sin personalizar no se recogen escuchas ni se usan
    // gustos; las semanales son las de temas al azar de todo el mundo.
    const isPersonalized = (uid) => load(uid).personalized !== false;
    function setPersonalized(uid, on) {
        const record = load(uid);
        const next = Boolean(on);
        if (record.personalized !== next) {
            record.personalized = next;
            touch(record);
        }
        return next;
    }

    return {
        recordListens, setNoRecommend, noRecommendList, excludedSet, profile, audioAffinity, flush,
        dismissForPlaylist, dismissedForPlaylist, heardSince, getWeekly, setWeekly, isPersonalized, setPersonalized,
        revisionOf: (uid) => load(uid).revision,
    };
}

/**
 * Etiquetas de cada cancion: temas manuales «tema» + estilos de la IA. Sin
 * analisis de esa cancion, sus temas marcados como «estilo».
 * ctx: { songs: [{id, themeIds}], themes: [{id, name, kind}], styleTags?: Map }
 */
function makeTagger(ctx) {
    const catalog = new Map((ctx.songs || []).map((song) => [song.id, song]));
    const themeById = new Map((ctx.themes || []).map((theme) => [theme.id, theme]));
    const styleTags = ctx.styleTags || null;
    const cache = new Map();
    return (songId) => {
        if (cache.has(songId)) return cache.get(songId);
        const song = catalog.get(songId);
        const tags = [];
        if (song) {
            const ai = styleTags && styleTags.get(songId);
            for (const themeId of song.themeIds || []) {
                const theme = themeById.get(themeId);
                if (!theme) continue;
                if (theme.kind === 'estilo') {
                    if (!ai) tags.push(`estilo:${theme.name}`);
                } else tags.push(`tema:${theme.id}`);
            }
            for (const name of ai || []) tags.push(`estilo:${name}`);
        }
        cache.set(songId, tags);
        return tags;
    };
}

/** k-medias ponderado (coseno) sobre las canciones que le gustan. */
function audioCenters(weights, vectors) {
    const points = [];
    for (const [songId, weight] of weights) {
        if (weight <= 0) continue;
        const vector = vectors.get(songId);
        if (vector) points.push({ songId, weight, vector });
    }
    if (!points.length) return null;
    const size = points[0].vector.length;
    const k = points.length < 6 ? 1 : points.length < 15 ? 2 : 3;
    const normalize = (values) => {
        let norm = 0;
        for (let i = 0; i < size; i += 1) norm += values[i] * values[i];
        norm = Math.sqrt(norm) || 1;
        for (let i = 0; i < size; i += 1) values[i] /= norm;
        return values;
    };
    const dot = (a, b) => {
        let value = 0;
        for (let i = 0; i < size; i += 1) value += a[i] * b[i];
        return value;
    };
    // Inicio determinista: la que mas pesa y luego la mas alejada.
    points.sort((a, b) => b.weight - a.weight || (a.songId < b.songId ? -1 : 1));
    const centers = [Float32Array.from(points[0].vector)];
    while (centers.length < k) {
        let far = null;
        let farValue = Infinity;
        for (const point of points) {
            const closest = Math.max(...centers.map((center) => dot(center, point.vector)));
            if (closest < farValue) {
                farValue = closest;
                far = point;
            }
        }
        centers.push(Float32Array.from(far.vector));
    }
    let assignment = new Array(points.length).fill(0);
    for (let iteration = 0; iteration < 12; iteration += 1) {
        assignment = points.map((point) => {
            let best = 0;
            let bestValue = -Infinity;
            centers.forEach((center, index) => {
                const value = dot(center, point.vector);
                if (value > bestValue) {
                    bestValue = value;
                    best = index;
                }
            });
            return best;
        });
        centers.forEach((center, index) => {
            const sum = new Float32Array(size);
            let any = false;
            points.forEach((point, pointIndex) => {
                if (assignment[pointIndex] !== index) return;
                any = true;
                for (let i = 0; i < size; i += 1) sum[i] += point.vector[i] * point.weight;
            });
            if (any) centers[index] = normalize(sum);
        });
    }
    const totalWeight = points.reduce((sum, point) => sum + point.weight, 0);
    return {
        songs: points.length,
        centers: centers.map((vector, index) => {
            const members = points.filter((_, pointIndex) => assignment[pointIndex] === index);
            return {
                vector,
                share: round(members.reduce((sum, point) => sum + point.weight, 0) / totalWeight, 3),
                songIds: members.sort((a, b) => b.weight - a.weight).slice(0, 5).map((point) => point.songId),
            };
        }).filter((center) => center.share > 0),
    };
}

let instance = null;
function getTasteProfiles() {
    if (!instance) {
        instance = createTasteProfiles({ storageDir: path.join(__dirname, 'almacenamiento_compartido') });
        // Lo pendiente se guarda al reiniciar el servicio.
        const save = () => {
            try { instance.flush(); } catch { /* nada mas que hacer */ }
        };
        process.once('SIGTERM', () => { save(); process.exit(0); });
        process.once('SIGINT', () => { save(); process.exit(0); });
        process.once('beforeExit', save);
    }
    return instance;
}

module.exports = { getTasteProfiles, createTasteProfiles, classifyListen, makeTagger, audioCenters, RULES, PROFILE_VERSION };
