// Eleccion de canciones para las recomendaciones personales:
//  - «Recomendadas» al final de cada playlist propia;
//  - semanales por usuario, que se renuevan mientras escucha.
//
// Funciones puras: reciben el perfil (tasteProfiles.js), las etiquetas de cada
// cancion y las huellas de audio (songAnalysis.js), y devuelven ids.

const crypto = require('crypto');
const { audioCenters } = require('./tasteProfiles');

// Peso de cada parte (el usuario: audio por encima de etiquetas en las
// playlists; en las semanales pesan mas las etiquetas).
const PLAYLIST_WEIGHTS = { audio: 0.6, tags: 0.25, user: 0.15 };
const WEEKLY_WEIGHTS = { tags: 0.65, audio: 0.35 };
const WEEKLY_SIZE = 16;
const WEEKLY_MIN = 8;
const MIN_TAG_SONGS = 5;

function seededRandom(seed) {
    let value = crypto.createHash('sha1').update(String(seed)).digest().readUInt32LE(0) || 1;
    return () => {
        value += 0x6d2b79f5;
        let t = value;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Azar fijo por cancion (0..1): quitar o añadir una no reordena las demas. */
function songNoise(seed, songId) {
    return crypto.createHash('sha1').update(`${seed}:${songId}`).digest().readUInt32LE(0) / 4294967296;
}

function closest(centers, vector) {
    if (!centers || !centers.length || !vector) return null;
    let best = -1;
    for (const center of centers) {
        let value = 0;
        const target = center.vector;
        for (let i = 0; i < vector.length; i += 1) value += vector[i] * target[i];
        if (value > best) best = value;
    }
    return best;
}

// El parecido de huellas suele moverse entre 0 y 0,7: se lleva a 0..1.
const audioScale = (value) => (value === null ? null : Math.max(0, Math.min(1, value / 0.7)));

/** Cuanto encaja una cancion con el gusto general del usuario (0..1). */
function userFit(profile, songId, tags, vector) {
    if (!profile) return 0;
    const affinity = profile.tagAffinity || (profile.tagAffinity = new Map(profile.tags.map((tag) => [tag.tag, tag.affinity])));
    const maxAffinity = profile.maxAffinity || (profile.maxAffinity = Math.max(1, ...profile.tags.map((tag) => tag.affinity)));
    const tagPart = tags.length ? Math.max(...tags.map((tag) => (affinity.get(tag) || 0) / maxAffinity)) : 0;
    const audio = audioScale(closest(profile.audio && profile.audio.centers, vector));
    return audio === null ? tagPart : 0.5 * tagPart + 0.5 * audio;
}

/**
 * Version anterior de las Recomendadas (pesos fijos: 0,6 audio, 0,25
 * etiquetas, 0,15 gusto). Ya no se usa en el servidor: se conserva como
 * referencia del banco de pruebas (evalRecommendations.js, «current»).
 */
function legacySuggestForPlaylist({ playlistSongIds, candidates, tagsOf, vectors, profile, exclude, limit = 5, seed }) {
    const inList = new Set(playlistSongIds);
    const weights = new Map();
    if (vectors) for (const id of inList) if (vectors.has(id)) weights.set(id, 1);
    const centers = weights.size ? audioCenters(weights, vectors) : null;

    const tagCount = new Map();
    let tagged = 0;
    for (const id of inList) {
        const tags = tagsOf(id);
        if (!tags.length) continue;
        tagged += 1;
        for (const tag of new Set(tags)) tagCount.set(tag, (tagCount.get(tag) || 0) + 1);
    }

    const scored = [];
    for (const songId of candidates) {
        if (inList.has(songId) || (exclude && exclude.has(songId))) continue;
        const tags = tagsOf(songId);
        const vector = vectors ? vectors.get(songId) : null;
        const tagFit = tagged && tags.length
            ? Math.min(1, tags.reduce((sum, tag) => sum + (tagCount.get(tag) || 0) / tagged, 0) / Math.min(2, tags.length))
            : 0;
        const user = userFit(profile, songId, tags, vector);
        let score;
        if (centers) {
            // Sin huella (aun sin analizar) cuenta como poco parecida.
            const audio = vector ? audioScale(closest(centers.centers, vector)) : 0.2;
            score = PLAYLIST_WEIGHTS.audio * audio + PLAYLIST_WEIGHTS.tags * tagFit + PLAYLIST_WEIGHTS.user * user;
        } else if (tagged) {
            score = 0.7 * tagFit + 0.3 * user;
        } else {
            score = user; // playlist vacia: el gusto del usuario
        }
        scored.push({ songId, score: score + songNoise(seed, songId) * 0.04 });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((item) => item.songId);
}

// --- Recomendadas de una playlist, version adaptativa -------------------------
//
// Varias senales independientes: temas manuales, huella de audio, significado
// de la letra y rasgos de sonido (tempo, dinamica, altibajos de volumen...).
// Cada playlist decide cuanto pesa cada una: se esconde cada cancion de la
// playlist por turnos y se mira cuanto destaca con cada senal entre el resto
// del catalogo (leave-one-out). Una playlist «de un tema» (videojuegos) acaba
// pesando temas y letras; una «de un sonido», audio. Una senal que no ayuda a
// esa playlist apenas cuenta.
// Banco de pruebas: backend/scripts/evalRecommendations.js.

const ADAPTIVE = {
    topK: 3, // audio: media de las 3 canciones de la playlist mas parecidas
    // Peso de partida de cada senal (con pocas canciones manda esto: el audio
    // por encima de los temas, como hasta ahora). Letras y rasgos de sonido
    // empiezan en 0: solo cuentan si la playlist demuestra que le sirven.
    prior: { tags: 0.5, audio: 1, lyrics: 0, sound: 0 },
    priorSongs: 2,
    // Como se mide lo que ayuda una senal: 'mean' (cuanto destaca de media la
    // cancion escondida) o 'top' (cuantas veces la mete en el 10 % de arriba).
    weighting: 'top',
    minLoo: 3,
    maxLoo: 30,
    user: 0.2, // gusto general del usuario, relativo a la playlist
    noise: 0.05,
};

/** Puntuaciones z (sin dato: 0, es decir, «como la media»). */
function zScores(ids, valueOf) {
    let n = 0;
    let sum = 0;
    let sq = 0;
    const values = ids.map((id) => valueOf(id));
    for (const v of values) {
        if (v === null) continue;
        n += 1;
        sum += v;
        sq += v * v;
    }
    const mean = n ? sum / n : 0;
    const sd = n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) || 1 : 1;
    return new Map(ids.map((id, index) => [id, values[index] === null ? 0 : (values[index] - mean) / sd]));
}

const dotProduct = (a, b) => {
    let value = 0;
    for (let i = 0; i < a.length; i += 1) value += a[i] * b[i];
    return value;
};

/**
 * Senal por parecido entre vectores: para cada cancion, su parecido con cada
 * una de la playlist; luego se resume (media de las topK mas parecidas, o la
 * media de todas = parecido con el «centro» de la playlist).
 */
function similaritySignal(map, inList, summary) {
    const members = map ? inList.filter((id) => map.has(id)) : [];
    const rows = new Map();
    const rowOf = (id) => {
        if (rows.has(id)) return rows.get(id);
        const v = map.get(id);
        const row = v ? members.map((other) => (other === id ? null : dotProduct(v, map.get(other)))) : null;
        rows.set(id, row);
        return row;
    };
    return {
        available: members.length > 0,
        value: (id, skip) => {
            if (!members.length || !map.has(id)) return null;
            const sims = rowOf(id).filter((value, index) => value !== null && members[index] !== skip);
            if (!sims.length) return null;
            if (summary === 'mean') return sims.reduce((sum, value) => sum + value, 0) / sims.length;
            sims.sort((a, b) => b - a);
            const k = Math.min(ADAPTIVE.topK, sims.length);
            return sims.slice(0, k).reduce((sum, value) => sum + value, 0) / k;
        },
    };
}

/**
 * Orden completo de candidatas para una playlist (lo usan suggestForPlaylist
 * y el banco de pruebas). Devuelve [{songId, score}] de mejor a peor y el peso
 * que ha elegido la playlist para cada senal.
 *   vectors: huellas de audio · lyrics: huellas de letra · sound: rasgos de
 *   sonido tipificados (songAnalysis.soundDescriptors). Todas opcionales.
 */
function rankForPlaylist({ playlistSongIds, candidates, tagsOf, vectors, lyrics, sound, profile, exclude, seed }) {
    const inList = [...new Set(playlistSongIds)];
    const inSet = new Set(inList);
    const pool = candidates.filter((id) => !inSet.has(id) && !(exclude && exclude.has(id)));
    // Temas manuales: los estilos de la IA salen de la misma huella que el
    // audio y aqui solo restan (los usan el perfil y las semanales).
    const themes = new Map();
    const themesOf = (id) => {
        if (!themes.has(id)) themes.set(id, [...new Set(tagsOf(id).filter((tag) => tag.startsWith('tema:')))]);
        return themes.get(id);
    };
    const tagSignal = {
        available: inList.some((id) => themesOf(id).length),
        value: (id, skip) => {
            const tags = themesOf(id);
            if (!tags.length) return null;
            let tagged = 0;
            let fit = 0;
            for (const other of inList) {
                if (other === skip || other === id) continue;
                const otherTags = themesOf(other);
                if (!otherTags.length) continue;
                tagged += 1;
                for (const tag of tags) if (otherTags.includes(tag)) fit += 1;
            }
            return tagged ? Math.min(1, fit / tagged / Math.min(2, tags.length)) : null;
        },
    };
    const signals = {
        tags: tagSignal,
        audio: similaritySignal(vectors, inList, 'top'),
        lyrics: similaritySignal(lyrics, inList, 'mean'),
        sound: similaritySignal(sound, inList, 'mean'),
    };
    const names = Object.keys(signals).filter((name) => signals[name].available);

    // Cuanto destaca cada cancion de la playlist cuando se esconde.
    const measured = Object.fromEntries(names.map((name) => [name, 0]));
    let n = 0;
    if (inList.length >= ADAPTIVE.minLoo) {
        // Playlists grandes: basta una muestra fija (el coste crece con su tamaño al cuadrado).
        const heldOut = inList.length > ADAPTIVE.maxLoo
            ? [...inList].sort((a, b) => songNoise('loo', a) - songNoise('loo', b)).slice(0, ADAPTIVE.maxLoo)
            : inList;
        const ids = [...pool, null];
        for (const held of heldOut) {
            ids[ids.length - 1] = held;
            for (const name of names) {
                const z = zScores(ids, (id) => signals[name].value(id, held));
                const mine = z.get(held);
                if (ADAPTIVE.weighting === 'top') {
                    let above = 0;
                    // Los empates cuentan como medio (el encaje de temas empata mucho).
                    for (const id of pool) {
                        const other = z.get(id);
                        if (other > mine) above += 1;
                        else if (other === mine) above += 0.5;
                    }
                    measured[name] += above < pool.length * 0.1 ? 1 : 0;
                } else {
                    measured[name] += mine;
                }
            }
            n += 1;
        }
    }
    const weights = {};
    for (const name of names) {
        let value = n ? measured[name] / n : 0;
        value = ADAPTIVE.weighting === 'top' ? Math.max(0, value - 0.1) * 4 : Math.max(0, value);
        const k = ADAPTIVE.priorSongs;
        weights[name] = (value * n + (ADAPTIVE.prior[name] || 0) * k) / (n + k);
    }

    const z = Object.fromEntries(names.map((name) => [name, zScores(pool, (id) => signals[name].value(id, null))]));
    const user = profile ? zScores(pool, (id) => userFit(profile, id, tagsOf(id), vectors ? vectors.get(id) : null)) : null;
    const scale = Math.max(0.5, ...names.map((name) => weights[name]));
    const scored = pool.map((songId) => {
        let score = 0;
        for (const name of names) score += weights[name] * z[name].get(songId);
        if (user) score += ADAPTIVE.user * scale * user.get(songId);
        if (seed !== undefined) score += ADAPTIVE.noise * scale * songNoise(seed, songId);
        return { songId, score };
    });
    scored.sort((a, b) => b.score - a.score || (a.songId < b.songId ? -1 : 1));
    return { ranking: scored, weights };
}

/**
 * Recomendadas para una playlist: las `limit` mejores de rankForPlaylist
 * (cada playlist decide cuanto pesan sus temas, su sonido y sus letras).
 */
function suggestForPlaylist({ limit = 5, ...options }) {
    return rankForPlaylist(options).ranking.slice(0, limit).map((item) => item.songId);
}

/** Etiquetas candidatas a semanal: las que le gustan, con canciones suficientes. */
function weeklyTags(profile, catalogSize) {
    const minimum = (MIN_TAG_SONGS / Math.max(1, catalogSize)) * 100;
    // «No musical» (efectos, audios hablados) no es un estilo para una semanal.
    return profile.tags.filter((tag) => tag.weight > 0 && tag.base >= minimum && !tag.tag.startsWith('estilo:Non-Music---'));
}

/** Elige n etiquetas al azar segun su porcentaje de afinidad. */
function drawTags(tags, count, random) {
    const pool = [...tags];
    const chosen = [];
    while (chosen.length < count && pool.length) {
        const total = pool.reduce((sum, tag) => sum + tag.affinity, 0);
        let pick = random() * total;
        let index = 0;
        for (; index < pool.length - 1; index += 1) {
            pick -= pool[index].affinity;
            if (pick <= 0) break;
        }
        chosen.push(pool.splice(index, 1)[0]);
    }
    return chosen;
}

/**
 * Canciones para una semanal de la etiqueta `tag`: sobre todo por etiquetas
 * (tener la etiqueta y otras que le gustan) y despues por audio. Lo que ya
 * escucha mucho o tiene en sus playlists baja: la semanal es para descubrir.
 */
function fillWeekly({ tag, profile, candidates, tagsOf, vectors, exclude, avoid = null, count, random }) {
    if (count <= 0) return [];
    const affinity = new Map(profile.tags.map((item) => [item.tag, item.affinity]));
    const maxAffinity = Math.max(1, ...profile.tags.map((item) => item.affinity));
    const score = (songId, hasTag) => {
        const tags = tagsOf(songId);
        const others = tags.filter((item) => item !== tag.tag);
        const otherFit = others.length ? others.reduce((sum, item) => sum + (affinity.get(item) || 0), 0) / others.length / maxAffinity : 0;
        const tagFit = (hasTag ? 0.6 : 0) + 0.4 * otherFit;
        const audio = audioScale(closest(profile.audio && profile.audio.centers, vectors ? vectors.get(songId) : null));
        let value = audio === null ? tagFit : WEEKLY_WEIGHTS.tags * tagFit + WEEKLY_WEIGHTS.audio * audio;
        const full = profile.fullListens.get(songId) || 0;
        value -= 0.15 * Math.min(1, full / 3);
        if (profile.playlistSongs.has(songId)) value -= 0.15;
        // Ya esta en otra semanal: solo si no hay bastantes de esta etiqueta.
        if (avoid && avoid.has(songId)) value -= 1;
        return value + random() * 0.06;
    };
    const free = candidates.filter((songId) => !exclude.has(songId));
    const withTag = free
        .filter((songId) => tagsOf(songId).includes(tag.tag))
        .map((songId) => ({ songId, score: score(songId, true) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, count)
        .map((item) => item.songId);
    if (withTag.length >= Math.min(count, WEEKLY_MIN)) return withTag;
    // Pocas con esa etiqueta: se completa con lo que mas se le parece.
    const chosen = new Set(withTag);
    const rest = free
        .filter((songId) => !chosen.has(songId))
        .map((songId) => ({ songId, score: score(songId, false) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.min(count, WEEKLY_MIN) - withTag.length)
        .map((item) => item.songId);
    return [...withTag, ...rest];
}

module.exports = {
    suggestForPlaylist, rankForPlaylist, legacySuggestForPlaylist, weeklyTags, drawTags, fillWeekly, seededRandom,
    WEEKLY_SIZE, PLAYLIST_WEIGHTS, WEEKLY_WEIGHTS, ADAPTIVE,
};
