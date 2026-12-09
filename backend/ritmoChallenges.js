'use strict';

// Retos de Ritmo: el reto diario y los retos eventuales que programa la
// administracion. Cada nivel tiene su propia clasificacion.
//
// - Reto diario: una cancion de Farreo al dia (hora de Madrid), igual para
//   todos. Sale una que no haya salido antes; cuando se acaban se repiten
//   (y una cancion recien subida vuelve a tener prioridad, porque no ha
//   salido). Nunca una oculta ni una sin flechas posibles. La de manana se
//   elige hoy y se le preparan las flechas; si fallan, se cambia.
// - Retos eventuales: nombre, icono, descripcion, inicio y fin opcionales y
//   varios niveles (cancion de Farreo o de YouTube y dificultad).
// - Puntuaciones: ritmoPlay avisa de cada puntuacion valida (velocidad 1) y
//   aqui se apunta en los retos en marcha de esa cancion y dificultad. El
//   juego no sabe nada de los retos.
//
// Todo se guarda en un JSON local (ritmo-challenges.json) con escritura
// atomica, junto a ritmo-scores.json: los retos dependen de los audios y los
// charts de este mismo servidor, solo escribe este proceso y la lista se
// consulta a menudo, asi que Firestore solo anadiria lecturas y latencia.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { gradeOf, cleanName, httpError } = require('./ritmoPlay');

const TIME_ZONE = 'Europe/Madrid';
const DIFFICULTIES = ['easy', 'normal', 'hard'];
const DAILY_DIFFICULTY = 'normal';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Una partida empezada justo antes del cambio de dia o del final aun cuenta.
const FINISH_GRACE_MS = 15 * 60_000;
// Los retos terminados se siguen ensenando unos dias (resultados finales).
const ENDED_VISIBLE_MS = 3 * DAY;
// Las flechas de un reto se preparan desde unos dias antes de empezar.
const PREPARE_AHEAD_MS = 3 * DAY;
// Una cancion sin flechas posibles no vuelve a salir en el diario en un mes.
const BAD_SONG_MS = 30 * DAY;
// Si la cancion del dia no consigue entrar en la cola en este tiempo, se cambia.
const STUCK_MS = 45 * 60_000;
const TICK_MS = 60_000;
const READY_CACHE_MS = 60_000;
// Cuentas de sistema para pedir charts (cada cuenta tiene un tope en la cola).
const DAILY_UID = 'ritmo-reto-diario';
const EVENTS_UID = 'ritmo-retos';

const MAX_EVENTS = 60;
const MAX_LEVELS = 20;
const BOARD_SIZE = 20;
const LEVEL_BOARD_SIZE = 10;
const ICON_MAX_BYTES = 300 * 1024;
const ICON_FILE = /^[a-f0-9]{24}\.(webp|png|jpg)$/;
const GLYPH = /^[a-z0-9-]{1,32}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const DEFAULT_COLOR = '#1ed760';

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const clockFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** Dia de Madrid (AAAA-MM-DD) de un instante. */
const dayKey = time => dayFormat.format(new Date(time));

/** Instante en que empieza el dia siguiente en Madrid (cambios de hora incluidos). */
function nextDayStart(time) {
    const today = dayKey(time);
    const parts = Object.fromEntries(clockFormat.formatToParts(new Date(time)).map(p => [p.type, Number(p.value)]));
    const elapsed = ((parts.hour % 24) * 3600 + parts.minute * 60 + parts.second) * 1000 + (time % 1000);
    const guess = time - elapsed + DAY;
    for (const shift of [0, -HOUR, HOUR]) {
        const candidate = guess + shift;
        if (dayKey(candidate) !== today && dayKey(candidate - 1) === today) return candidate;
    }
    return guess;
}

function cleanText(value, max) {
    return String(value || '')
        .replace(/[\u0000-\u0009\u000b-\u001f<>]/g, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, max);
}

function timeOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n < 0 || n > 8.64e15) throw httpError(400, 'Fecha no valida.');
    return n;
}

function phaseOf(event, now) {
    if (event.startsAt && now < event.startsAt) return 'upcoming';
    if (event.endsAt && now >= event.endsAt) return 'ended';
    return 'active';
}

/** Filas de una tabla {uid: entrada}, la mejor puntuacion primero. */
function sortEntries(entries) {
    return Object.entries(entries || {})
        .map(([uid, entry]) => ({ uid, ...entry }))
        .sort((a, b) => b.score - a.score || a.at - b.at);
}

function createRitmoChallenges({ storageDir, charts, play, optionalUser, isAdminRequest, hiddenSongIds, songsByIds, localSongs }) {
    const dataPath = path.join(storageDir, 'ritmo-challenges.json');
    const iconsDir = path.join(storageDir, 'ritmo-challenge-icons');
    fs.mkdirSync(iconsDir, { recursive: true });

    let state = { daily: { days: {}, bad: {} }, events: [], boards: {} };
    try {
        const saved = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
        state = {
            daily: { days: saved.daily?.days || {}, bad: saved.daily?.bad || {} },
            events: Array.isArray(saved.events) ? saved.events : [],
            boards: saved.boards || {},
        };
    } catch { /* primera vez */ }

    function writeNow() {
        const temporary = `${dataPath}.${process.pid}.${Date.now()}.tmp`;
        try {
            fs.writeFileSync(temporary, JSON.stringify({ version: 1, ...state }), 'utf8');
            fs.renameSync(temporary, dataPath);
        } catch (error) {
            console.error('[ritmo] No se pudieron guardar los retos:', error.message);
        }
    }

    let saveTimer = null;
    function save({ now = false } = {}) {
        if (now) {
            clearTimeout(saveTimer);
            saveTimer = null;
            return writeNow();
        }
        if (saveTimer) return;
        saveTimer = setTimeout(() => {
            saveTimer = null;
            writeNow();
        }, 1500);
    }

    const isAdmin = async req => Boolean(isAdminRequest && await isAdminRequest(req).catch(() => false));

    // Leer un chart es leer un JSON grande del disco: se recuerda un rato.
    const readyCache = new Map();
    function chartReady(songId) {
        const cached = readyCache.get(songId);
        if (cached && Date.now() - cached.at < READY_CACHE_MS) return cached.ready;
        const ready = Boolean(charts.readyChart(songId));
        readyCache.set(songId, { ready, at: Date.now() });
        return ready;
    }

    // ==================================================================
    // RETO DIARIO
    // ==================================================================

    const days = () => state.daily.days;
    const isBad = songId => {
        const at = state.daily.bad[songId];
        return Boolean(at && Date.now() - at < BAD_SONG_MS);
    };
    const boardHasPlays = key => Object.keys(state.boards[key]?.entries || {}).length > 0;

    /** Elige la cancion de un dia. preferReady: hoy, sin tiempo para preparar flechas. */
    async function pickDay(day, { preferReady }) {
        const hidden = await hiddenSongIds();
        const songs = (await localSongs()).filter(song => song && song.url && !hidden.has(song.id) && !isBad(song.id)
            && !(Number(song.duration) > charts.maxSeconds));
        const others = Object.entries(days()).filter(([d]) => d !== day).sort(([a], [b]) => a.localeCompare(b));
        const used = new Set(others.map(([, entry]) => entry.songId));
        let pool = songs.filter(song => !used.has(song.id));
        if (!pool.length) {
            // Ya han salido todas: se repiten, evitando las ultimas (y nunca la de al lado).
            const recent = new Set(others.slice(-Math.floor(songs.length / 2)).map(([, entry]) => entry.songId));
            const neighbours = new Set(others.filter(([d]) => Math.abs(Date.parse(d) - Date.parse(day)) <= DAY).map(([, e]) => e.songId));
            pool = songs.filter(song => !recent.has(song.id) && !neighbours.has(song.id));
            if (!pool.length) pool = songs.filter(song => !neighbours.has(song.id));
            if (!pool.length) pool = songs;
        }
        if (preferReady) {
            const ready = pool.filter(song => chartReady(song.id));
            if (ready.length) pool = ready;
        }
        if (!pool.length) return null;
        const song = pool[crypto.randomInt(pool.length)];
        days()[day] = { songId: song.id, name: song.name, iconUrl: song.iconUrl || null, url: song.url, pickedAt: Date.now(), waitingSince: null };
        save();
        console.log(`[ritmo] Reto diario ${day}: ${song.id}`);
        return days()[day];
    }

    /** Comprueba la cancion de un dia y la cambia si ya no vale. */
    async function checkDay(day, { today }) {
        const entry = days()[day];
        if (!entry) return pickDay(day, { preferReady: today });
        const hidden = await hiddenSongIds();
        // Un dia ya jugado no se cambia salvo que la cancion desaparezca o se oculte.
        const keep = today && boardHasPlays(`daily:${day}`);
        const chart = charts.ensureChart(entry.songId, DAILY_UID, { source: 'reto' });
        let drop = hidden.has(entry.songId) || chart.status === 'unknown';
        if (chart.status === 'failed') {
            state.daily.bad[entry.songId] = Date.now();
            drop = drop || !keep;
        } else if (chart.status === 'missing') {
            // Cola llena o quitada a mano en el panel: se espera un rato.
            entry.waitingSince = entry.waitingSince || Date.now();
            if (Date.now() - entry.waitingSince > STUCK_MS && !keep) drop = true;
        } else if (entry.waitingSince) {
            entry.waitingSince = null;
        }
        if (!drop) return entry;
        delete days()[day];
        save();
        return pickDay(day, { preferReady: today });
    }

    let ticking = null;
    function tick() {
        if (ticking) return ticking;
        ticking = (async () => {
            const now = Date.now();
            try {
                // Primero hoy, luego manana (se prepara por adelantado).
                await checkDay(dayKey(now), { today: true });
                await checkDay(dayKey(nextDayStart(now)), { today: false });
            } catch (error) {
                // Sin Firestore no se sabe que esta oculto: se reintenta luego.
                console.warn('[ritmo] Reto diario:', error.message || error);
            }
            prepareEvents(now);
            cleanIcons(now);
        })().finally(() => { ticking = null; });
        return ticking;
    }
    setTimeout(() => void tick(), 5_000).unref();
    setInterval(() => void tick(), TICK_MS).unref();

    function dailyView(now, uid) {
        const day = dayKey(now);
        const entry = days()[day];
        const key = `daily:${day}`;
        const sorted = sortEntries(state.boards[key]?.entries);
        const mine = uid ? sorted.findIndex(e => e.uid === uid) : -1;
        return {
            date: day,
            nextAt: nextDayStart(now),
            difficulty: DAILY_DIFFICULTY,
            song: entry ? { id: entry.songId, name: entry.name, iconUrl: entry.iconUrl, url: entry.url } : null,
            ready: entry ? chartReady(entry.songId) : false,
            played: Object.keys(days()).filter(d => d < day).length,
            total: sorted.length,
            leader: sorted[0] ? { uid: sorted[0].uid, name: sorted[0].name, score: sorted[0].score } : null,
            me: mine >= 0 ? { rank: mine + 1, score: sorted[mine].score, grade: sorted[mine].grade } : null,
        };
    }

    // ==================================================================
    // RETOS EVENTUALES
    // ==================================================================

    const eventOr404 = id => {
        const event = state.events.find(e => e.id === String(id || ''));
        if (!event) throw httpError(404, 'Ese reto no existe.');
        return event;
    };

    function prepareEvents(now) {
        for (const event of state.events) {
            const phase = phaseOf(event, now);
            if (phase === 'ended' || (phase === 'upcoming' && event.startsAt - now > PREPARE_AHEAD_MS)) continue;
            for (const level of event.levels) {
                if (!chartReady(level.songId)) charts.ensureChart(level.songId, EVENTS_UID, { source: 'reto' });
            }
        }
    }

    function iconView(icon) {
        if (icon && icon.kind === 'image' && ICON_FILE.test(icon.file || '')) return { kind: 'image', url: `/ritmo/challenges/icons/${icon.file}` };
        return { kind: 'glyph', glyph: icon && GLYPH.test(icon.glyph || '') ? icon.glyph : 'trophy' };
    }

    /** Puntos de cada jugador en el reto: suma de su mejor marca en cada nivel. */
    function standings(event) {
        const players = new Map();
        for (const level of event.levels) {
            for (const entry of sortEntries(state.boards[`event:${event.id}:${level.id}`]?.entries)) {
                const player = players.get(entry.uid) || { uid: entry.uid, name: entry.name, score: 0, levels: 0, s: 0, at: 0 };
                player.score += entry.score;
                player.levels += 1;
                if (entry.grade === 'S') player.s += 1;
                player.at = Math.max(player.at, entry.at);
                players.set(entry.uid, player);
            }
        }
        // Mas niveles superados primero; luego, mas puntos.
        return [...players.values()].sort((a, b) => b.levels - a.levels || b.score - a.score || a.at - b.at);
    }

    function eventView(event, now, uid, { withSongs }) {
        const phase = phaseOf(event, now);
        const table = standings(event);
        const mine = uid ? table.findIndex(p => p.uid === uid) : -1;
        // Lo que va a salir es sorpresa hasta que empieza (los admins lo ven).
        const reveal = withSongs || phase !== 'upcoming';
        return {
            id: event.id,
            name: event.name,
            description: event.description,
            icon: iconView(event.icon),
            color: event.color || DEFAULT_COLOR,
            startsAt: event.startsAt,
            endsAt: event.endsAt,
            phase,
            players: table.length,
            me: mine >= 0 ? { rank: mine + 1, score: table[mine].score, levels: table[mine].levels } : null,
            levels: event.levels.map((level, index) => {
                const sorted = sortEntries(state.boards[`event:${event.id}:${level.id}`]?.entries);
                const best = uid ? sorted.findIndex(e => e.uid === uid) : -1;
                return {
                    id: level.id,
                    number: index + 1,
                    difficulty: level.difficulty,
                    song: reveal ? { id: level.songId, name: level.name, iconUrl: level.iconUrl, url: level.url } : null,
                    ready: reveal && phase !== 'ended' ? chartReady(level.songId) : null,
                    total: sorted.length,
                    me: best >= 0 ? { rank: best + 1, score: sorted[best].score, grade: sorted[best].grade, accuracy: sorted[best].accuracy } : null,
                };
            }),
        };
    }

    function visibleEvents(now) {
        const order = { active: 0, upcoming: 1, ended: 2 };
        return state.events
            .filter(event => phaseOf(event, now) !== 'ended' || now - event.endsAt < ENDED_VISIBLE_MS)
            .sort((a, b) => {
                const pa = phaseOf(a, now);
                const pb = phaseOf(b, now);
                if (pa !== pb) return order[pa] - order[pb];
                if (pa === 'active') return (a.endsAt || Infinity) - (b.endsAt || Infinity) || b.updatedAt - a.updatedAt;
                if (pa === 'upcoming') return a.startsAt - b.startsAt;
                return b.endsAt - a.endsAt;
            });
    }

    /** Valida y limpia un reto que llega del formulario de admin. */
    async function cleanEvent(body, previous) {
        const name = cleanText(body.name, 48);
        if (name.length < 2) throw httpError(400, 'Ponle un nombre al reto.');
        const description = cleanText(body.description, 400);
        const startsAt = timeOrNull(body.startsAt);
        const endsAt = timeOrNull(body.endsAt);
        if (startsAt && endsAt && endsAt <= startsAt) throw httpError(400, 'El final tiene que ir despues del inicio.');
        const color = COLOR.test(String(body.color || '')) ? String(body.color).toLowerCase() : DEFAULT_COLOR;

        let icon = { kind: 'glyph', glyph: 'trophy' };
        const rawIcon = body.icon || {};
        if (rawIcon.kind === 'image') {
            const file = String(rawIcon.file || '');
            if (!ICON_FILE.test(file) || !fs.existsSync(path.join(iconsDir, file))) throw httpError(400, 'El icono subido ya no existe. Vuelve a subirlo.');
            icon = { kind: 'image', file };
        } else if (GLYPH.test(String(rawIcon.glyph || ''))) {
            icon = { kind: 'glyph', glyph: String(rawIcon.glyph) };
        }

        const rawLevels = Array.isArray(body.levels) ? body.levels : [];
        if (!rawLevels.length) throw httpError(400, 'Anade al menos un nivel.');
        if (rawLevels.length > MAX_LEVELS) throw httpError(400, `Como mucho ${MAX_LEVELS} niveles por reto.`);
        const wanted = rawLevels.map(level => ({
            id: String(level?.id || ''),
            songId: String(level?.songId || ''),
            difficulty: DIFFICULTIES.includes(level?.difficulty) ? level.difficulty : null,
        }));
        if (wanted.some(level => !level.songId || !level.difficulty)) throw httpError(400, 'Cada nivel necesita una cancion y una dificultad.');
        const seen = new Set();
        for (const level of wanted) {
            const key = `${level.songId}|${level.difficulty}`;
            if (seen.has(key)) throw httpError(400, 'Hay dos niveles iguales (misma cancion y dificultad).');
            seen.add(key);
        }
        // Las ocultas no: a los jugadores se les responderia que no existen.
        const hidden = await hiddenSongIds();
        const found = new Map((await songsByIds([...new Set(wanted.map(l => l.songId))])).map(song => [song.id, song]));
        const oldIds = new Set((previous?.levels || []).map(level => level.id));
        const levels = wanted.map(level => {
            const song = found.get(level.songId);
            if (!song || !song.url) throw httpError(400, `La cancion ${level.songId} no existe en Farreo.`);
            if (hidden.has(song.id)) throw httpError(400, `«${song.name}» esta oculta: no se puede usar en un reto.`);
            return {
                id: oldIds.has(level.id) ? level.id : crypto.randomBytes(5).toString('hex'),
                songId: song.id,
                difficulty: level.difficulty,
                name: song.name,
                iconUrl: song.iconUrl || null,
                url: song.url,
            };
        });
        return { name, description, icon, color, startsAt, endsAt, levels };
    }

    function dropBoards(event, keepLevelIds = new Set()) {
        for (const level of event.levels) {
            if (!keepLevelIds.has(level.id)) delete state.boards[`event:${event.id}:${level.id}`];
        }
    }

    // --- Iconos subidos -------------------------------------------------

    const IMAGE_TYPES = {
        'image/webp': { ext: 'webp', magic: buf => buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP' },
        'image/png': { ext: 'png', magic: buf => buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
        'image/jpeg': { ext: 'jpg', magic: buf => buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff },
    };

    function saveIcon(dataUrl) {
        const match = /^data:(image\/(?:webp|png|jpeg));base64,([a-z0-9+/=]+)$/i.exec(String(dataUrl || ''));
        if (!match) throw httpError(400, 'Sube una imagen WebP, PNG o JPEG.');
        const type = IMAGE_TYPES[match[1].toLowerCase()];
        const buffer = Buffer.from(match[2], 'base64');
        if (!buffer.length || buffer.length > ICON_MAX_BYTES) throw httpError(400, 'La imagen es demasiado grande (maximo 300 KB).');
        if (!type.magic(buffer)) throw httpError(400, 'El archivo no es una imagen valida.');
        const file = `${crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 24)}.${type.ext}`;
        const target = path.join(iconsDir, file);
        if (!fs.existsSync(target)) {
            const temporary = `${target}.${process.pid}.tmp`;
            fs.writeFileSync(temporary, buffer);
            fs.renameSync(temporary, target);
        }
        return file;
    }

    // Iconos subidos que ningun reto usa (formularios abandonados, retos borrados).
    let lastIconSweep = 0;
    function cleanIcons(now) {
        if (now - lastIconSweep < HOUR) return;
        lastIconSweep = now;
        const used = new Set(state.events.map(event => event.icon?.kind === 'image' && event.icon.file).filter(Boolean));
        for (const file of fs.readdirSync(iconsDir)) {
            if (used.has(file)) continue;
            const full = path.join(iconsDir, file);
            try {
                if (now - fs.statSync(full).mtimeMs > DAY) fs.rmSync(full, { force: true });
            } catch { /* ya no esta */ }
        }
    }

    // ==================================================================
    // PUNTUACIONES (las manda ritmoPlay tras validarlas)
    // ==================================================================

    function record(key, score) {
        let board = state.boards[key];
        // Chart regenerado: otras notas, otra tabla.
        if (!board || board.chartId !== score.chartId) board = state.boards[key] = { chartId: score.chartId, entries: {} };
        const previous = board.entries[score.uid];
        const improved = !previous || score.score > previous.score;
        if (improved) {
            board.entries[score.uid] = {
                name: score.name, score: score.score, accuracy: score.accuracy, maxCombo: score.maxCombo,
                grade: score.grade || gradeOf(score.accuracy), at: Date.now(),
            };
        } else if (previous.name !== score.name) {
            previous.name = score.name;
        }
        save();
        const sorted = sortEntries(board.entries);
        return { improved, rank: sorted.findIndex(e => e.uid === score.uid) + 1, total: sorted.length };
    }

    play.onScore(score => {
        // A otra velocidad no: los retos son iguales para todos.
        if (score.rate !== 1) return [];
        const now = Date.now();
        const hits = [];
        const today = dayKey(now);
        const yesterday = dayKey(now - FINISH_GRACE_MS);
        for (const day of new Set([today, yesterday])) {
            const entry = days()[day];
            if (entry && entry.songId === score.songId && score.difficulty === DAILY_DIFFICULTY) {
                hits.push({ kind: 'daily', name: 'Reto diario', ...record(`daily:${day}`, score) });
            }
        }
        for (const event of state.events) {
            if (event.startsAt && now < event.startsAt) continue;
            if (event.endsAt && now > event.endsAt + FINISH_GRACE_MS) continue;
            event.levels.forEach((level, index) => {
                if (level.songId !== score.songId || level.difficulty !== score.difficulty) return;
                hits.push({ kind: 'event', id: event.id, name: `${event.name} · Nivel ${index + 1}`, ...record(`event:${event.id}:${level.id}`, score) });
            });
        }
        return hits;
    });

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

    async function requireAdmin(req) {
        if (!(await isAdmin(req))) throw httpError(403, 'Solo para administradores.');
    }

    /** Filas de una tabla con el nombre y la foto actuales del perfil. */
    async function rows(sorted, uid, limit, extra = () => ({})) {
        const mine = uid ? sorted.findIndex(e => e.uid === uid) : -1;
        const who = await play.people(sorted.slice(0, limit).map(e => e.uid), mine >= 0 ? uid : null);
        const row = (entry, i) => ({
            rank: i + 1,
            ...who(entry.uid, cleanName(entry.name) || 'Jugador'),
            score: entry.score,
            me: Boolean(uid && entry.uid === uid),
            ...extra(entry),
        });
        return { top: sorted.slice(0, limit).map(row), me: mine >= 0 ? row(sorted[mine], mine) : null, total: sorted.length };
    }

    const gradeRow = entry => ({ grade: entry.grade, accuracy: entry.accuracy });

    function adminEventView(event, now) {
        return {
            ...eventView(event, now, null, { withSongs: true }),
            icon: event.icon,
            levels: event.levels.map((level, index) => ({
                id: level.id,
                number: index + 1,
                songId: level.songId,
                difficulty: level.difficulty,
                name: level.name,
                iconUrl: level.iconUrl,
                url: level.url,
                chart: charts.ensureChart(level.songId, null).status,
                plays: Object.keys(state.boards[`event:${event.id}:${level.id}`]?.entries || {}).length,
            })),
            createdAt: event.createdAt,
            updatedAt: event.updatedAt,
        };
    }

    async function adminView() {
        const now = Date.now();
        const dayView = day => {
            const entry = days()[day];
            return entry ? { date: day, songId: entry.songId, name: entry.name, iconUrl: entry.iconUrl, chart: charts.ensureChart(entry.songId, null).status } : { date: day };
        };
        return {
            serverNow: now,
            daily: {
                today: dayView(dayKey(now)),
                tomorrow: dayView(dayKey(nextDayStart(now))),
                nextAt: nextDayStart(now),
                played: Object.keys(days()).filter(d => d <= dayKey(now)).length,
            },
            events: [...state.events].sort((a, b) => b.createdAt - a.createdAt).map(event => adminEventView(event, now)),
        };
    }

    function registerRoutes(app) {
        app.get('/ritmo/challenges/icons/:file', (req, res) => {
            const file = String(req.params.file || '');
            if (!ICON_FILE.test(file)) return res.status(404).end();
            res.set('Cache-Control', 'public, max-age=31536000, immutable');
            res.sendFile(path.join(iconsDir, file), error => {
                if (error && !res.headersSent) res.status(404).end();
            });
        });

        // Lista del menu: el diario y los retos en marcha, por llegar o recien terminados.
        app.get('/ritmo/challenges', wrap(async (req, res) => {
            if (!days()[dayKey(Date.now())]) await tick();
            const user = await optionalUser(req);
            const now = Date.now();
            res.set('Cache-Control', 'no-store');
            res.json({
                serverNow: now,
                daily: dailyView(now, user?.uid),
                events: visibleEvents(now).map(event => eventView(event, now, user?.uid, { withSongs: false })),
            });
        }));

        // Ventana de un reto: clasificaciones completas.
        app.get('/ritmo/challenges/:id', wrap(async (req, res) => {
            const user = await optionalUser(req);
            const uid = user?.uid || null;
            const now = Date.now();
            res.set('Cache-Control', 'no-store');
            if (req.params.id === 'daily') {
                const daily = dailyView(now, uid);
                const board = await rows(sortEntries(state.boards[`daily:${daily.date}`]?.entries), uid, BOARD_SIZE, gradeRow);
                return res.json({ serverNow: now, daily, board });
            }
            const event = eventOr404(req.params.id);
            if (phaseOf(event, now) === 'ended' && now - event.endsAt >= ENDED_VISIBLE_MS && !(await isAdmin(req))) throw httpError(404, 'Ese reto ya ha terminado.');
            const view = eventView(event, now, uid, { withSongs: false });
            const board = await rows(standings(event), uid, BOARD_SIZE, entry => ({ levels: entry.levels, s: entry.s }));
            const levelBoards = await Promise.all(event.levels.map(level =>
                rows(sortEntries(state.boards[`event:${event.id}:${level.id}`]?.entries), uid, LEVEL_BOARD_SIZE, gradeRow)));
            res.json({
                serverNow: now,
                event: { ...view, levels: view.levels.map((level, i) => ({ ...level, board: view.phase === 'upcoming' ? null : levelBoards[i] })) },
                board,
            });
        }));

        // --- Administracion --------------------------------------------

        app.get('/admin/ritmo/challenges', wrap(async (req, res) => {
            await requireAdmin(req);
            res.set('Cache-Control', 'no-store');
            res.json(await adminView());
        }));

        app.post('/admin/ritmo/challenges/icon', wrap(async (req, res) => {
            await requireAdmin(req);
            const file = saveIcon(req.body?.dataUrl);
            res.status(201).json({ icon: { kind: 'image', file }, url: `/ritmo/challenges/icons/${file}` });
        }));

        app.post('/admin/ritmo/challenges', wrap(async (req, res) => {
            await requireAdmin(req);
            if (state.events.length >= MAX_EVENTS) throw httpError(409, 'Hay demasiados retos guardados: borra alguno antiguo.');
            const clean = await cleanEvent(req.body || {}, null);
            const now = Date.now();
            const event = { id: crypto.randomBytes(6).toString('hex'), ...clean, createdAt: now, updatedAt: now };
            state.events.push(event);
            save({ now: true });
            prepareEvents(now);
            res.status(201).json(await adminView());
        }));

        app.put('/admin/ritmo/challenges/:id', wrap(async (req, res) => {
            await requireAdmin(req);
            const event = eventOr404(req.params.id);
            const clean = await cleanEvent(req.body || {}, event);
            // Un nivel que cambia de cancion o dificultad empieza su tabla de cero.
            const kept = new Set(clean.levels
                .filter(level => event.levels.some(old => old.id === level.id && old.songId === level.songId && old.difficulty === level.difficulty))
                .map(level => level.id));
            for (const level of clean.levels) if (!kept.has(level.id)) level.id = crypto.randomBytes(5).toString('hex');
            dropBoards(event, kept);
            Object.assign(event, clean, { updatedAt: Date.now() });
            save({ now: true });
            prepareEvents(Date.now());
            res.json(await adminView());
        }));

        app.delete('/admin/ritmo/challenges/:id', wrap(async (req, res) => {
            await requireAdmin(req);
            const event = eventOr404(req.params.id);
            dropBoards(event);
            state.events = state.events.filter(e => e !== event);
            save({ now: true });
            res.json(await adminView());
        }));
    }

    return { registerRoutes };
}

module.exports = { createRitmoChallenges, dayKey, nextDayStart };
