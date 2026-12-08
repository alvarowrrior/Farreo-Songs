#!/usr/bin/env node
'use strict';

// Banco de pruebas offline de las recomendaciones (sin Firebase).
//
// Se toma la lista de canciones que le gustan a alguien (una playlist suya),
// se reparte muchas veces al azar (con semilla fija) en «base» y «escondidas»,
// y cada algoritmo ordena el resto del catalogo sabiendo solo la base. Gana
// el que pone mas arriba las escondidas.
//
// Uso:
//   node backend/scripts/evalRecommendations.js --data <carpeta> --friend <ids.txt>
//        [--splits 200] [--seed farreo] [--holdout 0.5] [--only a,b] [--jackknife] [--pseudo] [--json]
//
// <carpeta> (fuera del repo, nunca a Git) contiene:
//   theme-discovery.json   respuesta de GET /theme-discovery (canciones, temas)
//   song-analysis/         copia de almacenamiento_compartido/song-analysis (opcional)
//   song-lyrics.json       copia de almacenamiento_compartido/song-lyrics.json (opcional)
// <ids.txt>: un id de cancion (nombre de archivo) por linea.
//
// Los repartos de «ajuste» (semilla <seed>) y de «validacion» (semilla
// <seed>-val) son distintos: los pesos se eligen con unos y se comprueban
// con los otros.

const fs = require('fs');
const os = require('os');
const path = require('path');

const engine = require('../recommendationEngine');
const { createTasteProfiles } = require('../tasteProfiles');
const { createSongAnalysis } = require('../songAnalysis');

function parseArgs(argv) {
    const args = { splits: 200, seed: 'farreo', holdout: 0.5, only: null, json: false, jackknife: false };
    for (let i = 0; i < argv.length; i += 1) {
        const key = argv[i].replace(/^--/, '');
        if (key === 'json' || key === 'jackknife' || key === 'pseudo') args[key] = true;
        else args[key] = argv[(i += 1)];
    }
    args.splits = Number(args.splits) || 200;
    args.holdout = Number(args.holdout) || 0.5;
    if (typeof args.only === 'string') args.only = args.only.split(',').map((s) => s.trim()).filter(Boolean);
    if (!args.data || !args.friend) {
        console.error('Uso: node backend/scripts/evalRecommendations.js --data <carpeta> --friend <ids.txt> [--splits 200]');
        process.exit(1);
    }
    return args;
}

function loadData(dataDir, friendFile) {
    const discovery = JSON.parse(fs.readFileSync(path.join(dataDir, 'theme-discovery.json'), 'utf8'));
    const themes = (discovery.themes || []).map((t) => ({ id: t.id, name: String(t.name).trim(), kind: t.kind === 'estilo' ? 'estilo' : 'tema' }));
    // Como recommendableEntries(false): sin ocultas.
    const songs = (discovery.songs || []).filter((s) => !s.hidden).map((s) => ({ id: s.id, name: s.name, themeIds: s.themeIds || [] }));
    const known = new Set(songs.map((s) => s.id));

    const wanted = fs.readFileSync(friendFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    const friend = wanted.filter((id) => known.has(id));
    const missing = wanted.filter((id) => !known.has(id));

    let styleTags;
    let vectors;
    let sound = null;
    if (fs.existsSync(path.join(dataDir, 'song-analysis'))) {
        const log = console.log;
        console.log = () => {};
        const analysis = createSongAnalysis({ storageDir: dataDir });
        analysis.start();
        console.log = log;
        if (analysis.hasEntries()) {
            styleTags = analysis.styleTags(themes, new Map(songs.map((s) => [s.id, s.themeIds]))).tags;
            vectors = analysis.centeredVectors();
            sound = { global: analysis.soundDescriptors('global'), temporal: analysis.soundDescriptors('temporal'), all: analysis.soundDescriptors('all') };
        }
    }
    // Letras: misma forma que song-lyrics.json; se centran como en lyricsAnalysis.vectors().
    let lyrics = null;
    const lyricsFile = path.join(dataDir, 'song-lyrics.json');
    if (fs.existsSync(lyricsFile)) {
        const { createLyricsAnalysis } = require('../lyricsAnalysis');
        const reader = createLyricsAnalysis({ storageDir: dataDir });
        reader.load();
        lyrics = reader.vectors();
    }
    return { songs, themes, friend, missing, styleTags, vectors, lyrics, sound };
}

// --- Repartos ---------------------------------------------------------------

function makeSplits(ids, count, seed, holdout) {
    const random = engine.seededRandom(seed);
    const sorted = [...ids].sort();
    const splits = [];
    for (let n = 0; n < count; n += 1) {
        const shuffled = [...sorted];
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
            const j = Math.floor(random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        const hiddenCount = Math.max(1, Math.round(shuffled.length * holdout));
        splits.push({ index: n, hidden: shuffled.slice(0, hiddenCount), base: shuffled.slice(hiddenCount) });
    }
    return splits;
}

// --- Metricas ---------------------------------------------------------------

function metrics(ranking, hidden) {
    const position = new Map(ranking.map((id, index) => [id, index + 1]));
    const ranks = hidden.map((id) => position.get(id) || ranking.length + 1).sort((a, b) => a - b);
    const at = (k) => ranks.filter((r) => r <= k).length / hidden.length;
    return {
        r5: at(5),
        r10: at(10),
        r20: at(20),
        meanRank: ranks.reduce((s, r) => s + r, 0) / ranks.length,
        // Percentil medio (0 = arriba del todo, 1 = al final): comparable entre catalogos.
        meanPct: ranks.reduce((s, r) => s + (r - 1) / Math.max(1, ranking.length - 1), 0) / ranks.length,
        mrr: 1 / ranks[0],
    };
}

function average(rows) {
    const keys = Object.keys(rows[0]);
    const out = {};
    for (const key of keys) {
        const values = rows.map((r) => r[key]);
        const mean = values.reduce((s, v) => s + v, 0) / values.length;
        const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, values.length - 1));
        out[key] = { mean, se: sd / Math.sqrt(values.length) };
    }
    return out;
}

// --- Contexto de cada reparto -----------------------------------------------

const emptyStore = path.join(os.tmpdir(), `farreo-eval-${process.pid}`); // nunca se escribe
const tasteStore = createTasteProfiles({ storageDir: emptyStore });

function contextFor(data, split) {
    const ctx = { songs: data.songs, themes: data.themes, playlistSongIds: [split.base], styleTags: data.styleTags, vectors: data.vectors };
    // El amigo sin escuchas: solo su playlist (la base).
    const profile = tasteStore.profile(`eval:${split.index}`, ctx);
    const base = new Set(split.base);
    const candidates = data.songs.map((s) => s.id).filter((id) => !base.has(id));
    return {
        ctx, profile, candidates, tagsOf: profile.tagsOf, vectors: data.vectors || null, seed: `eval:${split.index}`,
        lyrics: data.lyrics || null, sound: data.sound || null,
    };
}

// --- Algoritmos ---------------------------------------------------------------

const ALGORITHMS = {
    random: (c, split) => {
        const random = engine.seededRandom(`random:${split.index}`);
        return c.candidates.map((id) => ({ id, s: random() })).sort((a, b) => b.s - a.s).map((x) => x.id);
    },

    // Solo etiquetas: el encaje de etiquetas de la version anterior.
    tagsOnly: (c, split) => engine.legacySuggestForPlaylist({
        playlistSongIds: split.base, candidates: c.candidates, tagsOf: c.tagsOf, vectors: null,
        profile: null, limit: Infinity, seed: c.seed,
    }),

    // Solo temas manuales (sin los estilos de la IA).
    themesOnly: (c, split) => engine.legacySuggestForPlaylist({
        playlistSongIds: split.base, candidates: c.candidates, tagsOf: (id) => c.tagsOf(id).filter((tag) => tag.startsWith('tema:')),
        vectors: null, profile: null, limit: Infinity, seed: c.seed,
    }),

    // Solo audio: parecido al centro mas cercano de la base.
    audioOnly: (c, split) => {
        if (!c.vectors) return null;
        return engine.legacySuggestForPlaylist({
            playlistSongIds: split.base, candidates: c.candidates, tagsOf: () => [], vectors: c.vectors,
            profile: null, limit: Infinity, seed: c.seed,
        });
    },

    // Lo que hay hoy en produccion para «Recomendadas» de una playlist.
    current: (c, split) => engine.legacySuggestForPlaylist({
        playlistSongIds: split.base, candidates: c.candidates, tagsOf: c.tagsOf, vectors: c.vectors,
        profile: c.profile.stats.positiveSongs > 0 ? c.profile : null, limit: Infinity, seed: c.seed,
    }),

    // Propuesta: cada playlist elige el peso de cada senal (temas, audio y,
    // si hay datos, letras). Los rasgos de sonido van en las ablaciones.
    adaptive: (c, split) => adaptiveWith(c, split, { lyrics: true }),
    // Solo temas y audio.
    adaptiveTA: (c, split) => adaptiveWith(c, split, {}),

    // Ablaciones de la propuesta (no se ejecutan salvo con --only).
    adaptiveAll: (c, split) => adaptiveWith(c, split, { lyrics: true, sound: 'all' }),
    adaptiveSoundGlobal: (c, split) => adaptiveWith(c, split, { sound: 'global' }),
    adaptiveSoundTemporal: (c, split) => adaptiveWith(c, split, { sound: 'temporal' }),
    adaptiveSoundAll: (c, split) => adaptiveWith(c, split, { sound: 'all' }),
    adaptiveMean: (c, split) => withAdaptive({ weighting: 'mean' }, () => adaptiveWith(c, split, { lyrics: true })),
    adaptivePrior0: (c, split) => withAdaptive({ priorSongs: 0 }, () => ALGORITHMS.adaptive(c, split)),
    adaptiveNoUser: (c, split) => engine.rankForPlaylist({
        playlistSongIds: split.base, candidates: c.candidates, tagsOf: c.tagsOf, vectors: c.vectors, profile: null, seed: c.seed,
    }).ranking.map((item) => item.songId),
};
const ABLATIONS = new Set(['adaptivePrior0', 'adaptiveNoUser', 'adaptiveAll', 'adaptiveSoundGlobal', 'adaptiveSoundTemporal', 'adaptiveSoundAll', 'adaptiveMean']);

function adaptiveWith(c, split, { lyrics = false, sound = null }) {
    return engine.rankForPlaylist({
        playlistSongIds: split.base, candidates: c.candidates, tagsOf: c.tagsOf, vectors: c.vectors,
        lyrics: lyrics ? c.lyrics : null, sound: sound && c.sound ? c.sound[sound] : null,
        profile: c.profile.stats.positiveSongs > 0 ? c.profile : null, seed: c.seed,
    }).ranking.map((item) => item.songId);
}

function withAdaptive(changes, fn) {
    const saved = { ...engine.ADAPTIVE };
    Object.assign(engine.ADAPTIVE, changes);
    try {
        return fn();
    } finally {
        Object.assign(engine.ADAPTIVE, saved);
    }
}

// Semanales: cuantas escondidas aparecen en 4 semanales de 16 (sin solaparse).
function weeklyHits(c, split, fillWeekly = engine.fillWeekly) {
    const random = engine.seededRandom(`weekly:${split.index}`);
    const tags = engine.drawTags(engine.weeklyTags(c.profile, c.ctx.songs.length), 4, random);
    const used = new Set();
    for (const tag of tags) {
        const ids = fillWeekly({ tag, profile: c.profile, candidates: c.candidates, tagsOf: c.tagsOf, vectors: c.vectors, exclude: new Set(), avoid: used, count: engine.WEEKLY_SIZE, random });
        ids.forEach((id) => used.add(id));
    }
    const hits = split.hidden.filter((id) => used.has(id)).length;
    // Referencia: el mismo numero de canciones al azar acierta size/candidatas de media.
    return { recall: hits / split.hidden.length, precision: used.size ? hits / used.size : 0, size: used.size, randomRecall: used.size / c.candidates.length };
}

function evaluate(data, splits, algorithms) {
    const rows = Object.fromEntries(Object.keys(algorithms).map((name) => [name, []]));
    const weekly = [];
    for (const split of splits) {
        const c = contextFor(data, split);
        for (const [name, fn] of Object.entries(algorithms)) {
            const ranking = fn(c, split);
            if (ranking) rows[name].push(metrics(ranking, split.hidden));
        }
        weekly.push(weeklyHits(c, split));
    }
    const result = {};
    for (const [name, list] of Object.entries(rows)) if (list.length) result[name] = average(list);
    return { result, weekly: average(weekly) };
}

function printTable(title, result) {
    const pct = (v) => `${(v.mean * 100).toFixed(1).padStart(5)}%`;
    console.log(`\n${title}`);
    console.log('algoritmo           R@5     R@10    R@20    rango   pct     MRR');
    for (const [name, m] of Object.entries(result)) {
        console.log(`${name.padEnd(18)} ${pct(m.r5)}  ${pct(m.r10)}  ${pct(m.r20)}  ${m.meanRank.mean.toFixed(1).padStart(6)}  ${pct(m.meanPct)}  ${m.mrr.mean.toFixed(3)}  (±${(m.r10.se * 100).toFixed(1)} R@10)`);
    }
}

// Jackknife por cancion: se repite quitando cada cancion de la lista. Da una
// incertidumbre mas honesta que la de los repartos (todos salen de las mismas
// canciones). Compara cada algoritmo con «current» en R@5 y R@10.
function jackknife(data, args, algorithms) {
    const names = Object.keys(algorithms).filter((name) => name !== 'current' && name !== 'random');
    if (!algorithms.current || !names.length) return;
    const splitsEach = args.splits;
    const stat = (subset) => {
        const sub = { ...data, friend: subset };
        const { result } = evaluate(sub, makeSplits(subset, splitsEach, `${args.seed}-jk`, args.holdout), algorithms);
        return Object.fromEntries(names.map((name) => [name, { r5: result[name].r5.mean - result.current.r5.mean, r10: result[name].r10.mean - result.current.r10.mean }]));
    };
    const full = stat(data.friend);
    const leaveOut = data.friend.map((id) => stat(data.friend.filter((other) => other !== id)));
    const n = leaveOut.length;
    console.log(`\nJackknife por cancion (${n} × ${splitsEach} repartos), diferencia con «current»:`);
    for (const name of names) {
        const parts = ['r5', 'r10'].map((key) => {
            const values = leaveOut.map((row) => row[name][key]);
            const mean = values.reduce((s, v) => s + v, 0) / n;
            const se = Math.sqrt(((n - 1) / n) * values.reduce((s, v) => s + (v - mean) ** 2, 0));
            return `${key.toUpperCase()} ${full[name][key] >= 0 ? '+' : ''}${(full[name][key] * 100).toFixed(1)} ± ${(se * 100).toFixed(1)} pts`;
        });
        console.log(`  ${name.padEnd(16)} ${parts.join('   ')}`);
    }
}

// Pseudo-usuarios para comprobar que un cambio no solo sirve a un tipo de
// gusto: «sonoros» (20 canciones que suenan parecido) y «tematicos» (las
// canciones de un tema). Son circulares a proposito: cada uno favorece a una
// senal, y un buen diseno no debe hundirse en ninguno.
function pseudoUsers(data) {
    const users = [];
    const ids = data.songs.map((s) => s.id).filter((id) => data.vectors && data.vectors.has(id));
    if (data.vectors) {
        const random = engine.seededRandom('pseudo');
        for (let u = 0; u < 4; u += 1) {
            const center = data.vectors.get(ids[Math.floor(random() * ids.length)]);
            const near = ids.map((id) => {
                const v = data.vectors.get(id);
                let value = 0;
                for (let i = 0; i < v.length; i += 1) value += v[i] * center[i];
                return [id, value + random() * 0.15];
            }).sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]);
            users.push({ label: `sonoro ${u + 1}`, ids: near });
        }
    }
    const byTheme = new Map();
    for (const song of data.songs) for (const id of song.themeIds) byTheme.set(id, [...(byTheme.get(id) || []), song.id]);
    for (const [id, list] of [...byTheme.entries()].filter(([, list]) => list.length >= 14 && list.length <= 25).slice(0, 3)) {
        users.push({ label: `tema ${(data.themes.find((t) => t.id === id) || {}).name}`, ids: list });
    }
    return users;
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    const data = loadData(args.data, args.friend);
    const algorithms = args.only
        ? Object.fromEntries(args.only.map((n) => [n, ALGORITHMS[n]]).filter(([, f]) => f))
        : Object.fromEntries(Object.entries(ALGORITHMS).filter(([name]) => !ABLATIONS.has(name)));
    if (data.missing.length) console.log(`No estan en el catalogo publico (se ignoran): ${data.missing.join(', ')}`);
    console.log(`Catalogo: ${data.songs.length} canciones · analizadas: ${data.vectors ? data.vectors.size : 0} · letras: ${data.lyrics ? data.lyrics.size : 0} · rasgos temporales: ${data.sound ? [...data.sound.temporal.values()].filter((v) => v.some((x) => x !== 0)).length : 0} · amigo: ${data.friend.length} · repartos: ${args.splits} (${Math.round(args.holdout * 100)} % escondidas)`);

    const tune = evaluate(data, makeSplits(data.friend, args.splits, args.seed, args.holdout), algorithms);
    const check = evaluate(data, makeSplits(data.friend, args.splits, `${args.seed}-val`, args.holdout), algorithms);
    if (args.json) {
        console.log(JSON.stringify({ tune, check }, null, 2));
        return;
    }
    printTable(`Repartos de ajuste (semilla «${args.seed}»)`, tune.result);
    printTable(`Repartos de validacion (semilla «${args.seed}-val»)`, check.result);
    if (args.jackknife) jackknife(data, args, algorithms);
    if (args.pseudo) {
        const p = (v) => `${(v * 100).toFixed(1).padStart(5)}%`;
        console.log('\nPseudo-usuarios (R@5 / R@10 por algoritmo):');
        for (const user of pseudoUsers(data)) {
            const sub = { ...data, friend: user.ids };
            const { result } = evaluate(sub, makeSplits(user.ids, Math.max(20, Math.round(args.splits / 4)), `${args.seed}-${user.label}`, args.holdout), algorithms);
            console.log(`  ${user.label.padEnd(18)} ${Object.entries(result).map(([name, m]) => `${name} ${p(m.r5.mean)} / ${p(m.r10.mean)}`).join('  ·  ')}`);
        }
    }
    const w = (x) => `${(x.recall.mean * 100).toFixed(1)} % de las escondidas (al azar: ${(x.randomRecall.mean * 100).toFixed(1)} %) en ${x.size.mean.toFixed(0)} canciones`;
    console.log(`\nSemanales (4 × ${engine.WEEKLY_SIZE}): ajuste ${w(tune.weekly)} · validacion ${w(check.weekly)}`);
}

if (require.main === module) main();

module.exports = { loadData, makeSplits, metrics, average, contextFor, ALGORITHMS, evaluate, weeklyHits };
