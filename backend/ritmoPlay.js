'use strict';

// Modo Ritmo: clasificaciones por cancion y dificultad, y salas multijugador.
//
// - Clasificacion: la mejor marca de cada usuario con cuenta, por cancion y
//   dificultad. Cuenta toda partida terminada a velocidad normal, con o sin
//   muerte y aunque se pierdan vidas; solo no cuenta si el jugador cae del todo.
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
// Desde que alguien pulsa «Listo», lo que se espera al resto (cargar o pulsar).
const READY_WAIT_MS = 90_000;
const START_LEAD_MS = 4_000;
const SONG_GRACE_MS = 20_000;
const MAX_EVENTS_PER_POST = 400;
// Velocidad (pitch) por cancion, como en la radio. Fuera de 1 no puntua en la clasificacion.
const MIN_RATE = 0.5;
const MAX_RATE = 1.5;
// Puntos acumulados en cada tramo de la cancion: el marcador final los recorre.
const TIMELINE_BUCKETS = 20;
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

function rateOf(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 1;
    return Math.round(Math.max(MIN_RATE, Math.min(MAX_RATE, n)) * 100) / 100;
}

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

function createRitmoPlay({ storageDir, charts, optionalUser, isAdminRequest, hiddenSongIds, songsByIds, userProfiles }) {
    // ==================================================================
    // PERFILES: nombre y foto actuales de cada cuenta en las tablas
    // ==================================================================

    // uid -> { name, avatar, at }. Las tablas guardan el nombre de cuando se
    // jugo; al ensenarlas se usa el del perfil de Farreo de ahora.
    const profiles = new Map();
    // Corto: al cambiar la foto o el nombre se debe ver enseguida.
    const PROFILE_TTL_MS = 60_000;
    // El perfil de quien pregunta se vuelve a leer casi siempre (acaba de cambiarlo).
    const OWN_PROFILE_TTL_MS = 10_000;
    let profilesBlockedUntil = 0;

    const safeAvatar = url => (typeof url === 'string' && /^https:\/\/[^\s"'<>]{1,500}$/.test(url) ? url : null);

    /** Rellena la cache de perfiles (en lotes, sin fallar nunca). */
    async function resolveProfiles(uids, ownUid = null) {
        if (typeof userProfiles !== 'function' || Date.now() < profilesBlockedUntil) return;
        const now = Date.now();
        const missing = [...new Set([...uids, ownUid].filter(Boolean))].filter(uid => {
            const cached = profiles.get(uid);
            return !cached || now - cached.at > (uid === ownUid ? OWN_PROFILE_TTL_MS : PROFILE_TTL_MS);
        });
        for (let i = 0; i < missing.length; i += 100) {
            const batch = missing.slice(i, i + 100);
            try {
                const found = await userProfiles(batch);
                const byUid = new Map(found.map(p => [p.uid, p]));
                for (const uid of batch) {
                    const p = byUid.get(uid);
                    profiles.set(uid, { name: p ? cleanName(p.name) : '', avatar: p ? safeAvatar(p.photo) : null, at: now });
                }
            } catch (error) {
                // Sin Firebase Admin: se siguen usando los nombres guardados.
                console.warn('[ritmo] perfiles:', error.message || error);
                profilesBlockedUntil = Date.now() + 60_000;
                return;
            }
        }
        if (profiles.size > 5000) profiles.clear();
    }

    const profileName = (uid, fallback) => (uid && profiles.get(uid)?.name) || fallback;
    const profileAvatar = uid => (uid && profiles.get(uid)?.avatar) || null;

    /** Para otros modulos (retos): nombre y foto actuales de cada uid. */
    async function people(uids, ownUid = null) {
        await resolveProfiles(uids, ownUid);
        return (uid, fallback) => ({ name: profileName(uid, fallback), avatar: profileAvatar(uid) });
    }

    // Quien quiera enterarse de cada puntuacion valida (los retos): devuelven
    // en que retos ha contado, para contarselo al jugador.
    const scoreListeners = [];
    const onScore = listener => scoreListeners.push(listener);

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
            name: profileName(entry.uid, entry.name),
            avatar: profileAvatar(entry.uid),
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
            events: [], timeline: [],
        });
    }

    // Estadisticas de la tabla de resultados que el cliente manda aparte de
    // perfecto/bien/ok/fallo (los clientes antiguos no las envian).
    const EXTRA_STATS = ['maxPerfectStreak', 'early', 'late', 'holdsDone', 'holdsDropped', 'avgOffset'];

    /** Resumen de una cancion para las tablas de resultados. */
    function statsOf(r) {
        const out = {
            score: r.score, accuracy: r.accuracy, grade: r.grade, failed: r.failed,
            perfect: r.perfect, good: r.good, ok: r.ok, miss: r.miss, maxCombo: r.maxCombo, livesLost: r.livesLost,
        };
        for (const key of EXTRA_STATS) if (typeof r[key] === 'number') out[key] = r[key];
        return out;
    }

    function totals(player) {
        return player.results.reduce((sum, r) => sum + (r ? r.score : 0), 0);
    }

    function snapshot(room, me, cursors = {}) {
        const index = room.index;
        const song = room.songs[index] || null;
        const withStats = room.phase === 'results' || room.phase === 'ended';
        const players = [...room.players.values()].map(p => {
            const r = p.results[index] || null;
            const from = int(cursors[p.id], 0, 1e6) || 0;
            return {
                id: p.id,
                name: p.name,
                avatar: profileAvatar(p.uid),
                guest: !p.uid,
                host: p.id === room.hostId,
                connected: connected(p),
                // Cargado (audio y chart) y, aparte, «Listo» pulsado.
                loaded: p.loadedIndex === index || p.readyIndex === index,
                ready: p.readyIndex === index,
                spectating: p.spectating,
                eliminated: p.eliminated,
                lives: p.lives,
                total: totals(p),
                song: r ? {
                    score: r.score, accuracy: r.accuracy, combo: r.combo, maxCombo: r.maxCombo,
                    health: r.health, progress: r.progress, finished: r.finished, failed: r.failed,
                    grade: r.grade, livesLost: r.livesLost, timeline: r.timeline,
                    // Solo los eventos nuevos para quien pregunta (mini-carriles).
                    events: p.id === me?.id ? [] : r.events.slice(from),
                    eventCount: r.events.length,
                } : null,
                // Las estadisticas solo entre canciones y al final: durante la
                // cancion se pregunta cada 300 ms y no hacen falta.
                stats: r && withStats ? statsOf(r) : null,
                history: room.songs.map((_, i) => {
                    const past = p.results[i];
                    if (!past || !past.finished) return null;
                    return withStats ? statsOf(past) : { score: past.score, grade: past.grade, failed: past.failed };
                }),
            };
        });
        const chart = song && (room.phase === 'loading' || room.phase === 'lobby') ? charts.ensureChart(song.id, room.hostUid, { urgent: room.phase === 'loading' }) : null;
        return {
            code: room.code,
            title: room.title,
            phase: room.phase,
            index,
            rev: room.rev,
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
            loadedIndex: -1,
            readyIndex: -1,
            lives: room.settings.lives,
            eliminated: false,
            // Quien entra con una cancion en marcha la mira y juega la siguiente.
            spectating: room.phase === 'playing' || room.phase === 'results',
            results: [],
        };
        room.players.set(player.id, player);
        // Foto del perfil para las tablas de la sala (se busca aparte).
        if (player.uid) void resolveProfiles([], player.uid);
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
            const anyReady = players.some(p => p.readyIndex === room.index);
            const allReady = players.length > 0 && players.every(p => p.readyIndex === room.index);
            const timedOut = room.loadDeadline && now > room.loadDeadline && anyReady;
            if (chart && (allReady || timedOut)) {
                // Quien no esta listo mira esta cancion, tambien quien se ha
                // desconectado un momento: si no, volveria a mitad y desfasado.
                for (const p of room.players.values()) {
                    if (!p.eliminated && p.readyIndex !== room.index) p.spectating = true;
                }
                room.phase = 'playing';
                room.startAt = now + START_LEAD_MS;
                // A otra velocidad la cancion dura mas (o menos).
                room.endsBy = room.startAt + chart.durationMs / (room.songs[room.index].rate || 1) + SONG_GRACE_MS;
                room.loadDeadline = null;
                touch(room);
            } else if (!chart) {
                // El chart se esta generando: el plazo empieza cuando exista.
                room.loadDeadline = null;
            } else if (!anyReady) {
                // Nadie ha pulsado «Listo» todavia: se espera sin plazo.
                room.loadDeadline = null;
            } else if (!room.loadDeadline) {
                room.loadDeadline = now + READY_WAIT_MS;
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
        charts.ensureChart(room.songs[index].id, room.hostUid, { urgent: true });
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

    /**
     * Entradas {id, rate} (o ids sueltos) a canciones jugables, sin repetir y
     * en orden. includeHidden: las pone un admin (los demas jugadores de la
     * sala las veran; el propietario lo acepta).
     */
    async function visibleSongs(entries, { includeHidden = false } = {}) {
        const rates = new Map();
        for (const entry of entries) {
            const isObject = entry && typeof entry === 'object';
            const id = String((isObject ? entry.id : entry) || '');
            if (id && !rates.has(id)) rates.set(id, rateOf(isObject ? entry.rate : 1));
        }
        const unique = [...rates.keys()].slice(0, MAX_SONGS);
        const hidden = includeHidden ? new Set() : await hiddenSongIds();
        const found = await songsByIds(unique.filter(id => !hidden.has(id)));
        return found.map(song => ({
            id: song.id,
            name: song.name,
            iconUrl: song.iconUrl || null,
            url: song.url,
            rate: rates.get(song.id) || 1,
        })).filter(song => song.url);
    }

    const isAdmin = async (req) => Boolean(isAdminRequest && await isAdminRequest(req).catch(() => false));

    // Chart de una cancion oculta: lo puede leer quien juega en una sala que
    // la tiene (?sala=CODIGO y su x-ritmo-player).
    if (charts.setRoomAccess) {
        charts.setRoomAccess((req, songId) => {
            const room = rooms.get(String((req.query && req.query.sala) || '').toUpperCase());
            if (!room || !room.songs.some(song => song.id === songId)) return false;
            try {
                playerFrom(req, room);
                return true;
            } catch {
                return false;
            }
        });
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
            const valid = board && board.chartId === chart.chartId;
            if (valid) await resolveProfiles(Object.keys(board.entries), user?.uid);
            const data = valid ? ranking(board, user?.uid) : { top: [], me: null, total: 0 };
            res.set('Cache-Control', 'no-cache');
            res.json({ chartId: chart.chartId, ...data });
        }));

        // Ranking global: por jugador, suma de su mejor puntuacion en cada
        // cancion y dificultad. Solo cuentan las clasificaciones del chart
        // vigente (al regenerarse una cancion, sus puntos dejan de sumar).
        let globalCache = null;
        function globalRanking() {
            if (globalCache && Date.now() - globalCache.at < 20_000) return globalCache.players;
            const players = new Map();
            for (const [songId, perDifficulty] of Object.entries(boards)) {
                const chart = charts.readyChart(songId);
                if (!chart) continue;
                for (const board of Object.values(perDifficulty || {})) {
                    if (!board || board.chartId !== chart.chartId) continue;
                    for (const [uid, entry] of Object.entries(board.entries || {})) {
                        const player = players.get(uid) || { uid, name: entry.name, points: 0, plays: 0, top: 0, s: 0, lastAt: 0 };
                        player.points += entry.score;
                        player.plays += 1;
                        if (entry.grade === 'S') player.s += 1;
                        if (entry.at > player.lastAt) {
                            player.lastAt = entry.at;
                            player.name = entry.name;
                        }
                        players.set(uid, player);
                    }
                    // Primeros puestos de cada tabla.
                    const best = Object.entries(board.entries || {}).sort((a, b) => b[1].score - a[1].score || a[1].at - b[1].at)[0];
                    if (best && players.has(best[0])) players.get(best[0]).top += 1;
                }
            }
            const sorted = [...players.values()].sort((a, b) => b.points - a.points || a.lastAt - b.lastAt);
            globalCache = { at: Date.now(), players: sorted };
            return sorted;
        }

        app.get('/ritmo/ranking', wrap(async (req, res) => {
            const user = await optionalUser(req);
            const sorted = globalRanking();
            const limit = int(req.query.limit, 1, 100) || 50;
            const mine = user ? sorted.findIndex(p => p.uid === user.uid) : -1;
            await resolveProfiles(sorted.slice(0, limit).map(p => p.uid), mine >= 0 ? user.uid : null);
            const row = (p, i) => ({
                rank: i + 1, name: profileName(p.uid, p.name), avatar: profileAvatar(p.uid),
                points: p.points, plays: p.plays, firsts: p.top, s: p.s,
                me: Boolean(user && p.uid === user.uid),
            });
            res.set('Cache-Control', 'no-cache');
            res.json({ top: sorted.slice(0, limit).map(row), me: mine >= 0 ? row(sorted[mine], mine) : null, total: sorted.length });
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
            // Con o sin muerte y con vidas perdidas cuenta igual; caer del todo no.
            if (body.failed) throw httpError(422, 'Solo cuentan las canciones terminadas.');
            // La velocidad multiplica los puntos de la clasificacion (1,2x => x1,2).
            const rate = rateOf(body.rate);
            const notes = chart.difficulties[difficulty].player;
            const counts = {
                perfect: int(body.perfect, 0, notes.length),
                good: int(body.good, 0, notes.length),
                ok: int(body.ok, 0, notes.length),
                miss: int(body.miss, 0, notes.length),
            };
            const played = int(body.score, 0, maxScoreFor(notes));
            const maxCombo = int(body.maxCombo, 0, notes.length);
            if (Object.values(counts).some(v => v === null) || played === null || maxCombo === null ||
                counts.perfect + counts.good + counts.ok + counts.miss !== notes.length) {
                throw httpError(422, 'La puntuacion no es valida.');
            }
            const score = Math.round(played * rate);
            const accuracy = Math.round(accuracyOf(counts) * 10) / 10;
            const board = boardFor(song.id, difficulty, chart.chartId);
            const previous = board.entries[user.uid];
            const improved = !previous || score > previous.score;
            if (improved) {
                board.entries[user.uid] = { name: userName(user), score, rate, accuracy, maxCombo, grade: gradeOf(accuracy), at: Date.now() };
                globalCache = null;
                saveBoards();
            } else if (previous.name !== userName(user)) {
                previous.name = userName(user);
                saveBoards();
            }
            const play = { uid: user.uid, name: userName(user), songId: song.id, difficulty, chartId: chart.chartId, rate, score, accuracy, maxCombo, grade: gradeOf(accuracy) };
            const challenges = scoreListeners.flatMap(listener => {
                try {
                    return listener(play) || [];
                } catch (error) {
                    console.error('[ritmo] Puntuacion de reto:', error.message);
                    return [];
                }
            });
            await resolveProfiles(Object.keys(board.entries), user.uid);
            res.json({ improved, score, rate, chartId: chart.chartId, challenges, ...ranking(board, user.uid) });
        }));

        // --- Salas ------------------------------------------------------

        // Salas abiertas esperando jugadores (comunidad cerrada: sin filtros).
        // Solo las del lobby con alguien conectado, las mas nuevas primero.
        app.get('/ritmo/rooms', wrap(async (req, res) => {
            const open = [...rooms.values()]
                .filter(room => room.phase === 'lobby')
                .map(room => {
                    const players = [...room.players.values()];
                    const online = players.filter(p => connected(p));
                    const host = room.players.get(room.hostId);
                    return {
                        code: room.code,
                        title: room.title,
                        host: host ? host.name : null,
                        players: online.length,
                        maxPlayers: MAX_PLAYERS,
                        songs: room.songs.length,
                        cover: (room.songs[0] && room.songs[0].iconUrl) || null,
                        settings: room.settings,
                        createdAt: room.createdAt,
                    };
                })
                .filter(room => room.players > 0)
                .sort((a, b) => b.createdAt - a.createdAt)
                .slice(0, 30);
            res.set('Cache-Control', 'no-store');
            res.json({ rooms: open });
        }));

        // Crear exige cuenta: la sala prepara charts en nombre del anfitrion.
        app.post('/ritmo/rooms', wrap(async (req, res) => {
            const user = await optionalUser(req);
            if (!user) throw httpError(401, 'Inicia sesion para crear una sala online.');
            if (rooms.size >= MAX_ROOMS) throw httpError(503, 'Hay demasiadas salas abiertas. Prueba dentro de un rato.');
            const body = req.body || {};
            const difficulty = difficultyOr400(body.difficulty);
            // 0 = «Sin muerte»: nadie cae (las vidas nunca bajan de 0).
            const lives = int(body.lives, 0, MAX_LIVES);
            if (lives === null) throw httpError(400, 'Numero de vidas no valido.');
            // La sala puede nacer vacia: las canciones se anaden desde el lobby.
            const songs = await visibleSongs(
                Array.isArray(body.songs) ? body.songs : Array.isArray(body.songIds) ? body.songIds : [],
                { includeHidden: await isAdmin(req) },
            );
            const room = {
                code: newCode(),
                title: cleanName(body.title) || cleanName('Sala de ' + userName(user)),
                rev: 0,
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
            if (songs[0]) charts.ensureChart(songs[0].id, user.uid);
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
                    code: room.code, title: room.title, phase: room.phase, settings: room.settings, me: null, rev: room.rev,
                    songs: room.songs.map(s => ({ id: s.id, name: s.name, iconUrl: s.iconUrl, rate: s.rate || 1 })),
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
            if (room.phase === 'lobby') {
                if (room.songs.length === 0) throw httpError(409, 'Anade al menos una cancion.');
                startSong(room, 0);
            }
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

        // Lista de canciones compartida: cualquiera de la sala anade, quita,
        // reordena o cambia la velocidad. Las ya jugadas y la actual no se tocan
        // (los resultados van por posicion). rev evita pisar cambios de otro.
        app.post('/ritmo/rooms/:code/songs', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            const me = playerFrom(req, room);
            if (room.phase === 'ended') throw httpError(410, 'La sala ya ha terminado.');
            const body = req.body || {};
            if (int(body.rev, 0, 1e9) !== room.rev) throw httpError(409, 'Otra persona ha cambiado la lista a la vez. Vuelve a intentarlo.');
            const wanted = Array.isArray(body.songs) ? body.songs : [];
            const idOf = entry => String((entry && entry.id) || '');
            const locked = room.phase === 'lobby' ? 0 : room.index + 1;
            for (let i = 0; i < locked; i++) {
                if (idOf(wanted[i]) !== room.songs[i].id) throw httpError(409, 'Las canciones ya jugadas no se pueden cambiar.');
            }
            const known = new Map(room.songs.map(song => [song.id, song]));
            const lockedIds = new Set(room.songs.slice(0, locked).map(song => song.id));
            const rest = wanted.slice(locked).filter(entry => idOf(entry) && !lockedIds.has(idOf(entry)));
            const added = rest.filter(entry => !known.has(idOf(entry)));
            const fresh = added.length ? await visibleSongs(added, { includeHidden: await isAdmin(req) }) : [];
            const freshById = new Map(fresh.map(song => [song.id, song]));
            const seen = new Set(lockedIds);
            const next = room.songs.slice(0, locked);
            for (const entry of rest) {
                const id = idOf(entry);
                const base = known.get(id) || freshById.get(id);
                if (seen.has(id) || !base) continue;
                seen.add(id);
                next.push({ ...base, rate: rateOf(entry.rate) });
            }
            if (next.length > MAX_SONGS) throw httpError(400, 'Como mucho ' + MAX_SONGS + ' canciones por sala.');
            const firstChanged = (room.songs[0] && room.songs[0].id) !== (next[0] && next[0].id);
            room.songs = next;
            room.rev += 1;
            if (room.phase === 'lobby' && firstChanged && next[0]) charts.ensureChart(next[0].id, room.hostUid);
            if (room.phase !== 'lobby' && next[room.index + 1]) charts.ensureChart(next[room.index + 1].id, room.hostUid);
            touch(room);
            advance(room);
            res.json(snapshot(room, me));
        }));

        // Cancion actual cargada (stage 'loaded', automatico) o «Listo»
        // pulsado (sin stage, como en los clientes antiguos): se empieza
        // cuando todos han pulsado «Listo».
        app.post('/ritmo/rooms/:code/ready', wrap(async (req, res) => {
            const room = roomOr404(req.params.code);
            const me = playerFrom(req, room);
            if (int(req.body?.index, 0, MAX_SONGS) === room.index && room.phase === 'loading') {
                me.loadedIndex = room.index;
                if (req.body?.stage !== 'loaded') me.readyIndex = room.index;
            }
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
                    for (const key of EXTRA_STATS) {
                        const value = int(body[key], 0, key === 'avgOffset' ? 1000 : notes.length);
                        if (value !== null) r[key] = value;
                    }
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
                    // Mejor marca alcanzada en cada tramo de la cancion.
                    const bucket = Math.min(TIMELINE_BUCKETS - 1, Math.floor(r.progress * TIMELINE_BUCKETS));
                    for (let b = r.timeline.length; b < bucket; b++) r.timeline[b] = b > 0 ? r.timeline[b - 1] : 0;
                    r.timeline[bucket] = Math.max(r.timeline[bucket] || 0, r.score);
                    if (body.finished) {
                        for (let b = r.timeline.length; b < TIMELINE_BUCKETS; b++) r.timeline[b] = r.score;
                        r.timeline[TIMELINE_BUCKETS - 1] = r.score;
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

    return { registerRoutes, people, onScore };
}

module.exports = { createRitmoPlay, maxScoreFor, gradeOf, cleanName, httpError };
