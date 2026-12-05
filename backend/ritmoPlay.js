'use strict';

// Modo Ritmo: clasificaciones por cancion y dificultad, y salas multijugador.
//
// - Clasificacion: la mejor marca de cada usuario con cuenta, por cancion y
//   dificultad. Solo partidas completas, con muerte y a velocidad normal.
//   Se guarda en disco (ritmo-scores.json) y se reinicia si el chart cambia.
// - Salas: viven en memoria (un reinicio del servidor las cierra). Los
//   clientes sondean con fetch normal: en el lobby cada 1-2 s y durante la
//   partida mandan su progreso cada ~0,5 s y reciben el de los demas.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIFFICULTIES = ['easy', 'normal', 'hard'];
const JUDGEMENT_POINTS = 300; // perfecto, como en lib/ritmo/engine.ts
const HOLD_POINTS_PER_MS = 0.18;
const HOLD_END_POINTS = 120;

const BOARD_SIZE = 20;
const MAX_ROOMS = 200;
const MAX_PLAYERS = 10;
const MAX_SONGS = 30;
const MAX_LIVES = 5;
const ROOM_IDLE_MS = 2 * 60 * 60_000;
const PLAYER_STALE_MS = 20_000;
const LOAD_TIMEOUT_MS = 60_000;
const START_LEAD_MS = 4_000;
const SONG_GRACE_MS = 20_000;
const MAX_EVENTS_PER_POST = 400;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Mismo calculo que maxScoreFor() en lib/ritmo/engine.ts.
function maxScoreFor(notes) {
    let total = 0;
    notes.forEach((note, i) => {
        total += JUDGEMENT_POINTS + Math.min(i + 1, 50) * 5;
        if (note.sustain > 0) total += Math.floor(note.sustain * HOLD_POINTS_PER_MS) + HOLD_END_POINTS;
    });
    return total;
}

function accuracyOf(c) {
    const judged = c.perfect + c.good + c.ok + c.miss;
    return judged ? ((c.perfect + c.good * 0.75 + c.ok * 0.45) / judged) * 100 : 0;
}

function gradeOf(accuracy) {
    if (accuracy >= 95) return 'S';
    if (accuracy >= 90) return 'A';
    if (accuracy >= 80) return 'B';
    if (accuracy >= 70) return 'C';
    return 'D';
}

const int = (value, min, max) => {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

function httpError(status, message) {
    const error = new Error(message);
    error.statusCode = status;
    return error;
}

function cleanName(value) {
    return String(value || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
}

// El nombre sale en rutas publicas: nunca el email.
function userName(user) {
    return cleanName(user.name) || 'Jugador';
}

function createRitmoPlay({ storageDir, charts, optionalUser, hiddenSongIds, songsByIds }) {
    // ==================================================================
    // CLASIFICACIONES
    // ==================================================================

    const scoresPath = path.join(storageDir, 'ritmo-scores.json');
    let boards = {};
    try {
        boards = JSON.parse(fs.readFileSync(scoresPath, 'utf8')).boards || {};
    } catch { /* primera vez */ }

    let saveTimer = null;
    function saveBoards() {
        if (saveTimer) return;
        saveTimer = setTimeout(() => {
            saveTimer = null;
            const temporary = `${scoresPath}.${process.pid}.${Date.now()}.tmp`;
            try {
                fs.writeFileSync(temporary, JSON.stringify({ version: 1, boards }), 'utf8');
                fs.renameSync(temporary, scoresPath);
            } catch (error) {
                console.error('[ritmo] No se pudo guardar la clasificacion:', error.message);
            }
        }, 1500);
    }

    function boardFor(songId, difficulty, chartId) {
        const song = boards[songId] || (boards[songId] = {});
        let board = song[difficulty];
        // Chart regenerado: otras notas, otra clasificacion.
        if (!board || board.chartId !== chartId) board = song[difficulty] = { chartId, entries: {} };
        return board;
    }

    function ranking(board, uid) {
        const sorted = Object.entries(board.entries)
            .map(([id, entry]) => ({ uid: id, ...entry }))
            .sort((a, b) => b.score - a.score || a.at - b.at);
        const row = (entry, i) => ({
            rank: i + 1,
            name: entry.name,
            score: entry.score,
            accuracy: entry.accuracy,
            maxCombo: entry.maxCombo,
            grade: entry.grade,
            at: entry.at,
            me: Boolean(uid && entry.uid === uid),
        });
        const top = sorted.slice(0, BOARD_SIZE).map(row);
        const mine = uid ? sorted.findIndex(entry => entry.uid === uid) : -1;
        return { top, me: mine >= 0 ? row(sorted[mine], mine) : null, total: sorted.length };
    }

    function difficultyOr400(value) {
        const difficulty = String(value || '');
        if (!DIFFICULTIES.includes(difficulty)) throw httpError(400, 'Dificultad no valida.');
        return difficulty;
    }

    // ==================================================================
    // SALAS
    // ==================================================================

    const rooms = new Map();

    function newCode() {
        for (let attempt = 0; attempt < 50; attempt++) {
            let code = '';
            for (let i = 0; i < 5; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
            if (!rooms.has(code)) return code;
        }
        throw httpError(503, 'No se pudo crear la sala. Prueba otra vez.');
    }

    const connected = player => Date.now() - player.lastSeen < PLAYER_STALE_MS;

    /** Jugadores que juegan la cancion actual (no eliminados, no espectadores). */
    const contenders = room => [...room.players.values()].filter(p => connected(p) && !p.eliminated && !p.spectating);

    function songResult(player, index) {
        return player.results[index] || (player.results[index] = {
            score: 0, accuracy: 0, combo: 0, maxCombo: 0, health: 50, progress: 0,
            perfect: 0, good: 0, ok: 0, miss: 0, livesLost: 0, finished: false, failed: false, grade: null,
            events: [],
        });
    }

    function totals(player) {
        return player.results.reduce((sum, r) => sum + (r ? r.score : 0), 0);
    }

    function snapshot(room, me, cursors = {}) {
        const index = room.index;
        const song = room.songs[index] || null;
        const players = [...room.players.values()].map(p => {
            const r = p.results[index] || null;
            const from = int(cursors[p.id], 0, 1e6) || 0;
            return {
                id: p.id,
                name: p.name,
                guest: !p.uid,
                host: p.id === room.hostId,
                connected: connected(p),
                ready: p.readyIndex === index,
                spectating: p.spectating,
                eliminated: p.eliminated,
                lives: p.lives,
                total: totals(p),
                song: r ? {
                    score: r.score, accuracy: r.accuracy, combo: r.combo, maxCombo: r.maxCombo,
                    health: r.health, progress: r.progress, finished: r.finished, failed: r.failed,
                    grade: r.grade, livesLost: r.livesLost,
                    // Solo los eventos nuevos para quien pregunta (mini-carriles).
                    events: p.id === me?.id ? [] : r.events.slice(from),
                    eventCount: r.events.length,
                } : null,
                history: room.songs.map((_, i) => {
                    const past = p.results[i];
                    return past && past.finished ? { score: past.score, grade: past.grade, failed: past.failed } : null;
                }),
            };
        });
        const chart = song && (room.phase === 'loading' || room.phase === 'lobby') ? charts.ensureChart(song.id, room.hostUid) : null;
        return {
            code: room.code,
            title: room.title,
            phase: room.phase,
            index,
            settings: room.settings,
            songs: room.songs,
            startAt: room.startAt,
            endsBy: room.endsBy,
            loadDeadline: room.loadDeadline,
            serverNow: Date.now(),
            me: me ? me.id : null,
            hostId: room.hostId,
            chart: chart ? { status: chart.status, position: chart.position || null, error: chart.error || null } : null,
            players,
        };
    }

    function touch(room) {
        room.updatedAt = Date.now();
    }

    function playerFrom(req, room) {
        const token = String(req.headers['x-ritmo-player'] || '');
        if (!token) throw httpError(401, 'Unete a la sala primero.');
        const player = [...room.players.values()].find(p => p.token.length === token.length &&
            crypto.timingSafeEqual(Buffer.from(p.token), Buffer.from(token)));
        if (!player) throw httpError(401, 'Ya no estas en esta sala.');
        player.lastSeen = Date.now();
        return player;
    }

    function roomOr404(code) {
        const room = rooms.get(String(code || '').toUpperCase());
        if (!room) throw httpError(404, 'La sala no existe o ya ha terminado.');
        return room;
    }

    function addPlayer(room, { uid, name }) {
        if (room.players.size >= MAX_PLAYERS) throw httpError(409, 'La sala esta llena.');
        const player = {
            id: crypto.randomBytes(6).toString('hex'),
            token: crypto.randomBytes(24).toString('hex'),
            uid: uid || null,
            name,
            joinedAt: Date.now(),
            lastSeen: Date.now(),
            readyIndex: -1,
            lives: room.settings.lives,
            eliminated: false,
            // Quien entra con una cancion en marcha la mira y juega la siguiente.
            spectating: room.phase === 'playing' || room.phase === 'results',
            results: [],
        };
        room.players.set(player.id, player);
        return player;
    }

    // Avanza la sala sola: arranque cuando todos han cargado y cierre de la
    // cancion cuando todos han terminado (o se pasa el tiempo).
    /** Datos del chart de la cancion actual, leidos del disco una sola vez. */
    function chartMeta(room) {
        if (room.chartMeta && room.chartMeta.index === room.index) return room.chartMeta;
        const chart = charts.readyChart(room.songs[room.index].id);
        if (!chart) return null;
        const notes = chart.difficulties[room.settings.difficulty].player;
        room.chartMeta = {
            index: room.index,
            chartId: chart.chartId,
            durationMs: chart.durationMs,
            notes: notes.length,
            maxScore: maxScoreFor(notes),
        };
        return room.chartMeta;
    }

    function advance(room) {
        const now = Date.now();
        // Anfitrion que cerro la pestana: pasa al jugador conectado mas antiguo.
        const host = room.players.get(room.hostId);
        if (!host || !connected(host)) {
            const next = [...room.players.values()].filter(connected).sort((a, b) => a.joinedAt - b.joinedAt)[0];
            if (next) {
                room.hostId = next.id;
                if (next.uid) room.hostUid = next.uid;
            }
        }
        if (room.phase === 'loading') {
            const chart = chartMeta(room);
            const players = contenders(room);
            const allReady = players.length > 0 && players.every(p => p.readyIndex === room.index);
            const timedOut = room.loadDeadline && now > room.loadDeadline && players.some(p => p.readyIndex === room.index);
            if (chart && (allReady || timedOut)) {
                // Quien no ha cargado a tiempo mira esta cancion.
                for (const p of players) if (p.readyIndex !== room.index) p.spectating = true;
                room.phase = 'playing';
                room.startAt = now + START_LEAD_MS;
                room.endsBy = room.startAt + chart.durationMs + SONG_GRACE_MS;
                room.loadDeadline = null;
                touch(room);
            } else if (!chart) {
                // El chart se esta generando: el plazo empieza cuando exista.
                room.loadDeadline = null;
            } else if (!room.loadDeadline) {
                room.loadDeadline = now + LOAD_TIMEOUT_MS;
            }
        }
        if (room.phase === 'playing') {
            const playing = [...room.players.values()].filter(p => !p.spectating && !p.eliminatedBefore);
            const done = playing.every(p => {
                const r = p.results[room.index];
                return (r && r.finished) || !connected(p);
            });
            if (done || now > room.endsBy) {
                room.phase = 'results';
                touch(room);
            }
        }
    }

    function startSong(room, index) {
        room.index = index;
        room.phase = 'loading';
        room.startAt = null;
        room.endsBy = null;
        room.loadDeadline = null;
        for (const p of room.players.values()) {
            p.spectating = p.eliminated;
            p.eliminatedBefore = p.eliminated;
        }
        // Se van preparando esta y la siguiente.
        charts.ensureChart(room.songs[index].id, room.hostUid);
        if (room.songs[index + 1]) charts.ensureChart(room.songs[index + 1].id, room.hostUid);
        touch(room);
    }

    // Limpieza: salas abandonadas y jugadores que se fueron sin avisar.
    setInterval(() => {
        const now = Date.now();
        for (const [code, room] of rooms) {
            const anyone = [...room.players.values()].some(connected);
            if (!anyone && now - room.updatedAt > 5 * 60_000) rooms.delete(code);
            else if (now - room.updatedAt > ROOM_IDLE_MS) rooms.delete(code);
        }
    }, 60_000).unref();

    async function visibleSongs(ids) {
        const unique = [...new Set(ids.map(id => String(id || '')).filter(Boolean))].slice(0, MAX_SONGS);
        const hidden = await hiddenSongIds();
        // Las ocultas nunca entran en una sala: los invitados no deben verlas
        // aunque el anfitrion sea admin.
        const found = await songsByIds(unique.filter(id => !hidden.has(id)));
        return found.map(song => ({
            id: song.id,
            name: song.name,
            iconUrl: song.iconUrl || null,
            url: song.url,
        })).filter(song => song.url);
    }

    // ==================================================================
    // RUTAS
    // ==================================================================

    const wrap = handler => async (req, res, next) => {
        try {
            await handler(req, res);
        } catch (error) {
            if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
            next(error);
        }
    };

    function registerRoutes(app) {
        // --- Clasificacion ----------------------------------------------

        app.get('/ritmo/scores/:songId', wrap(async (req, res) => {
            const song = await charts.songOr404(req, res);
            if (!song) return;
            const difficulty = difficultyOr400(req.query.difficulty);
            const chart = charts.readyChart(song.id);
            const user = await optionalUser(req);
            if (!chart) return res.json({ chartId: null, top: [], me: null, total: 0 });
            const board = boards[song.id]?.[difficulty];
            const data = board && board.chartId === chart.chartId ? ranking(board, user?.uid) : { top: [], me: null, total: 0 };
            res.set('Cache-Control', 'no-cache');
            res.json({ chartId: chart.chartId, ...data });
        }));

        app.post('/ritmo/scores/:songId', wrap(async (req, res) => {
            const song = await charts.songOr404(req, res);
            if (!song) return;
            const user = await optionalUser(req);
            if (!user) throw httpError(401, 'Inicia sesion para entrar en la clasificacion.');
            const body = req.body || {};
            const difficulty = difficultyOr400(body.difficulty);
            const chart = charts.readyChart(song.id);
            if (!chart || body.chartId !== chart.chartId) throw httpError(409, 'El chart de la cancion ha cambiado.');
            if (body.noFail || body.failed || Number(body.rate) !== 1 || Number(body.livesLost) > 0) {
                throw httpError(422, 'Solo cuentan partidas completas, con muerte y a velocidad normal.');
            }
            const notes = chart.difficulties[difficulty].player;
            const counts = {
                perfect: int(body.perfect, 0, notes.length),
                good: int(body.good, 0, notes.length),
                ok: int(body.ok, 0, notes.length),
                miss: int(body.miss, 0, notes.length),
            };
            const score = int(body.score, 0, maxScoreFor(notes));
            const maxCombo = int(body.maxCombo, 0, notes.length);
            if (Object.values(counts).some(v => v === null) || score === null || maxCombo === null ||
                counts.perfect + counts.good + counts.ok + counts.miss !== notes.length) {
                throw httpError(422, 'La puntuacion no es valida.');
            }
            const accuracy = Math.round(accuracyOf(counts) * 10) / 10;
            const board = boardFor(song.id, difficulty, chart.chartId);
            const previous = board.entries[user.uid];
            const improved = !previous || score > previous.score;
            if (improved) {
                board.entries[user.uid] = { name: userName(user), score, accuracy, maxCombo, grade: gradeOf(accuracy), at: Date.now() };
                saveBoards();
            } else if (previous.name !== userName(user)) {
                previous.name = userName(user);
                saveBoards();
            }
            res.json({ improved, chartId: chart.chartId, ...ranking(board, user.uid) });
        }));

        // --- Salas ------------------------------------------------------

        // Crear exige cuenta: la sala prepara charts en nombre del anfitrion.
        app.post('/ritmo/rooms', wrap(async (req, res) => {
            const user = await optionalUser(req);
            if (!user) throw httpError(401, 'Inicia sesion para crear una sala online.');
            if (rooms.size >= MAX_ROOMS) throw httpError(503, 'Hay demasiadas salas abiertas. Prueba dentro de un rato.');
            const body = req.body || {};
            const difficulty = difficultyOr400(body.difficulty);
            const lives = int(body.lives, 1, MAX_LIVES);
            if (lives === null) throw httpError(400, 'Numero de vidas no valido.');
            const songs = await visibleSongs(Array.isArray(body.songIds) ? body.songIds : []);
            if (songs.length === 0) throw httpError(400, 'La sala necesita al menos una cancion.');
            const room = {
                code: newCode(),
                title: cleanName(body.title) || songs[0].name,
                hostUid: user.uid,
                hostId: null,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                settings: { difficulty, lives },
                songs,
                index: 0,
                phase: 'lobby',
                startAt: null,
                endsBy: null,
                loadDeadline: null,
                players: new Map(),
            };
            const host = addPlayer(room, { uid: user.uid, name: userName(user) });
            room.hostId = host.id;
            rooms.set(room.code, room);
            charts.ensureChart(songs[0].id, user.uid);
            res.status(201).json({ token: host.token, room: snapshot(room, host) });
        }));

        app.post('/ritmo/rooms/:code/join', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            if (room.phase === 'ended') throw httpError(410, 'La sala ya ha terminado.');
            const user = await optionalUser(req);
            // Con cuenta: se vuelve a la misma plaza (otra pestana, recarga...).
            if (user) {
                const existing = [...room.players.values()].find(p => p.uid === user.uid);
                if (existing) {
                    existing.lastSeen = Date.now();
                    return res.json({ token: existing.token, room: snapshot(room, existing) });
                }
            }
            const name = user ? userName(user) : cleanName(req.body?.name);
            if (!user && name.length < 2) throw httpError(400, 'Elige un apodo de al menos 2 letras.');
            const taken = new Set([...room.players.values()].map(p => p.name.toLowerCase()));
            let unique = name;
            for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name.slice(0, 21)} ${n}`;
            const player = addPlayer(room, { uid: user?.uid, name: unique });
            touch(room);
            res.status(201).json({ token: player.token, room: snapshot(room, player) });
        }));

        app.get('/ritmo/rooms/:code', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            const token = req.headers['x-ritmo-player'];
            const me = token ? playerFrom(req, room) : null;
            advance(room);
            res.set('Cache-Control', 'no-store');
            // Sin plaza: solo lo necesario para mostrar la invitacion.
            if (!me) {
                return res.json({
                    code: room.code, title: room.title, phase: room.phase, settings: room.settings, me: null,
                    songs: room.songs.map(s => ({ id: s.id, name: s.name, iconUrl: s.iconUrl })),
                    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, host: p.id === room.hostId })),
                    serverNow: Date.now(),
                });
            }
            res.json(snapshot(room, me, req.query));
        }));

        // El anfitrion empieza la sala o pasa a la siguiente cancion.
        app.post('/ritmo/rooms/:code/next', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            const me = playerFrom(req, room);
            if (me.id !== room.hostId) throw httpError(403, 'Solo el anfitrion puede avanzar la sala.');
            if (room.phase === 'lobby') startSong(room, 0);
            else if (room.phase === 'loading' || room.phase === 'results') {
                // En carga: saltar la cancion (chart que no se puede preparar...).
                const alive = [...room.players.values()].some(p => connected(p) && !p.eliminated);
                if (room.index + 1 >= room.songs.length || !alive) {
                    room.phase = 'ended';
                    touch(room);
                } else startSong(room, room.index + 1);
            } else throw httpError(409, 'Ahora no se puede avanzar.');
            res.json(snapshot(room, me));
        }));

        // Cancion actual cargada (audio + chart): lista para empezar.
        app.post('/ritmo/rooms/:code/ready', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            const me = playerFrom(req, room);
            if (int(req.body?.index, 0, MAX_SONGS) === room.index && room.phase === 'loading') me.readyIndex = room.index;
            advance(room);
            res.json(snapshot(room, me));
        }));

        // Progreso durante la cancion; devuelve el de los demas.
        app.post('/ritmo/rooms/:code/progress', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            const me = playerFrom(req, room);
            const body = req.body || {};
            if (room.phase === 'playing' && int(body.index, 0, MAX_SONGS) === room.index && !me.spectating) {
                const r = songResult(me, room.index);
                if (!r.finished) {
                            const meta = chartMeta(room);
                    const notes = { length: meta ? meta.notes : 0 };
                    r.score = Math.min(meta ? meta.maxScore : 0, int(body.score, 0, 1e9) ?? r.score);
                    r.accuracy = Math.max(0, Math.min(100, Number(body.accuracy) || 0));
                    r.combo = int(body.combo, 0, notes.length) ?? r.combo;
                    r.maxCombo = Math.max(r.maxCombo, int(body.maxCombo, 0, notes.length) ?? 0);
                    r.health = Math.max(0, Math.min(100, Number(body.health) || 0));
                    r.progress = Math.max(0, Math.min(1, Number(body.progress) || 0));
                    for (const key of ['perfect', 'good', 'ok', 'miss']) r[key] = int(body[key], 0, notes.length) ?? r[key];
                    // Eventos [nota, juicio] para los mini-carriles de los rivales.
                    if (Array.isArray(body.events)) {
                        for (const event of body.events.slice(0, MAX_EVENTS_PER_POST)) {
                            const note = int(event?.[0], 0, notes.length - 1);
                            const kind = int(event?.[1], 0, 3);
                            if (note !== null && kind !== null) r.events.push([note, kind]);
                        }
                    }
                    const lives = int(body.lives, 0, MAX_LIVES);
                    if (lives !== null && lives < me.lives) {
                        r.livesLost += me.lives - lives;
                        me.lives = lives;
                        if (lives === 0) me.eliminated = true;
                    }
                    if (body.finished) {
                        r.finished = true;
                        r.failed = Boolean(body.failed);
                        r.grade = r.failed ? 'F' : gradeOf(r.accuracy);
                    }
                }
            }
            advance(room);
            res.json(snapshot(room, me, body.cursors || {}));
        }));

        app.post('/ritmo/rooms/:code/leave', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            const me = playerFrom(req, room);
            room.players.delete(me.id);
            if (room.players.size === 0) rooms.delete(room.code);
            else if (room.hostId === me.id) {
                // El anfitrion pasa al jugador mas antiguo que siga conectado.
                const next = [...room.players.values()].sort((a, b) => Number(connected(b)) - Number(connected(a)) || a.joinedAt - b.joinedAt)[0];
                room.hostId = next.id;
                if (next.uid) room.hostUid = next.uid;
            }
            touch(room);
            res.json({ ok: true });
        }));
    }

    return { registerRoutes };
}

module.exports = { createRitmoPlay, maxScoreFor };
