'use strict';

// Charts del modo Ritmo: se generan la primera vez que alguien con cuenta los
// pide y se guardan en disco para siempre (hasta que cambie el audio o el
// formato). La generacion la hace backend/ritmo/generate_chart.py con Demucs,
// de una en una y con prioridad baja para no cortar la musica ni la radio.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { withYouTubeMode } = require('./youtubeModes');

// Debe coincidir con CHART_FORMAT de ritmo/generate_chart.py. Subirlo hace que
// readChart descarte los charts guardados y se regeneren al jugarlos.
const CHART_FORMAT = 3;
const DIFFICULTIES = ['easy', 'normal', 'hard'];
const AUDIO_FILE = /\.(mp3|mpeg|wav)$/i;
const MAX_QUEUE = 25;
const MAX_PENDING_PER_USER = 3;
const FAILURE_RETRY_MS = 10 * 60_000;
const STDERR_TAIL = 4096;

function numberFromEnv(name, fallback, min, max) {
    const value = Number(process.env[name]);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function createRitmoCharts({ storageDir, audiosDir, youtubeCatalog, youtubeAudioFormat, optionalUser, isAdminRequest, hiddenSongIds, onWork, songInfo, userNames }) {
    const chartsDir = path.join(storageDir, 'ritmo-charts');
    const workRoot = path.join(storageDir, 'ritmo-work');
    const scriptPath = path.join(__dirname, 'ritmo', 'generate_chart.py');
    const python = String(process.env.RITMO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')).trim();
    const engine = process.env.RITMO_ENGINE === 'librosa' ? 'librosa' : 'demucs';
    const threads = numberFromEnv('RITMO_THREADS', 2, 1, 16);
    const maxSeconds = numberFromEnv('RITMO_MAX_SECONDS', 720, 60, 3600);
    const timeoutMs = numberFromEnv('RITMO_TIMEOUT_MINUTES', 30, 2, 180) * 60_000;
    const ytDlp = String(process.env.YT_DLP_BIN || process.env.YTDLP_PATH || 'yt-dlp').trim() || 'yt-dlp';

    const queue = [];
    const failures = new Map();
    let current = null;
    // Quitadas por un admin: las salas no las vuelven a pedir por adelantado
    // (si una sala llega a jugarla, o alguien la pide a mano, si se prepara).
    const dismissed = new Map();
    const DISMISS_MS = 6 * 60 * 60_000;
    const isDismissed = (songId) => {
        const until = dismissed.get(songId);
        if (until && until > Date.now()) return true;
        dismissed.delete(songId);
        return false;
    };

    fs.mkdirSync(chartsDir, { recursive: true });
    // Un reinicio a mitad de un trabajo deja pistas separadas (~150 MB): fuera.
    fs.rmSync(workRoot, { recursive: true, force: true });
    fs.mkdirSync(workRoot, { recursive: true });

    // --- Canciones ------------------------------------------------------

    function resolveSong(songId) {
        const id = String(songId || '');
        if (id.startsWith('youtube:')) {
            const song = youtubeCatalog.getSongById(id);
            return song ? { id, kind: 'youtube', videoId: id.slice('youtube:'.length) } : null;
        }
        if (!id || path.basename(id) !== id || !AUDIO_FILE.test(id)) return null;
        const audioPath = path.join(audiosDir, id);
        try {
            const stat = fs.statSync(audioPath);
            if (!stat.isFile()) return null;
            return { id, kind: 'local', audioPath, source: { size: stat.size, mtimeMs: Math.round(stat.mtimeMs) } };
        } catch {
            return null;
        }
    }

    function chartPath(songId) {
        const hash = crypto.createHash('sha1').update(songId).digest('hex');
        return path.join(chartsDir, `${hash}.json`);
    }

    function sameSource(a, b) {
        if (!a || !b) return false;
        return a.size === b.size && a.mtimeMs === b.mtimeMs;
    }

    // Devuelve el chart guardado si sigue valido para esta cancion.
    function readChart(song) {
        let chart;
        try {
            chart = JSON.parse(fs.readFileSync(chartPath(song.id), 'utf8'));
        } catch {
            return null;
        }
        if (chart.songId !== song.id || chart.format !== CHART_FORMAT || chart.engine !== engine) return null;
        if (song.kind === 'local' && !sameSource(chart.source, song.source)) return null;
        return chart;
    }

    function writeChart(chart) {
        const finalPath = chartPath(chart.songId);
        const temporaryPath = `${finalPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(temporaryPath, JSON.stringify(chart), 'utf8');
        fs.renameSync(temporaryPath, finalPath);
    }

    // --- Estado ------------------------------------------------------

    function statusFor(song) {
        const chart = readChart(song);
        if (chart) return { status: 'ready', chart };
        if (current && current.songId === song.id) {
            return { status: 'processing', startedAt: current.startedAt };
        }
        const index = queue.findIndex(job => job.songId === song.id);
        if (index >= 0) return { status: 'queued', position: index + 1 + (current ? 1 : 0) };
        const failure = failures.get(song.id);
        if (failure && Date.now() - failure.at < FAILURE_RETRY_MS) {
            return {
                status: 'failed',
                error: failure.error,
                retryAfter: Math.ceil((failure.at + FAILURE_RETRY_MS - Date.now()) / 1000),
            };
        }
        return { status: 'missing' };
    }

    function enqueue(song, uid, source = 'manual') {
        const state = statusFor(song);
        if (state.status !== 'missing') return state;
        if (queue.length >= MAX_QUEUE) {
            const error = new Error('Hay demasiadas canciones esperando. Prueba dentro de un rato.');
            error.statusCode = 503;
            throw error;
        }
        const pendingForUser = queue.filter(job => job.uid === uid).length;
        if (pendingForUser >= MAX_PENDING_PER_USER) {
            const error = new Error('Ya tienes varias canciones en preparacion. Espera a que terminen.');
            error.statusCode = 429;
            throw error;
        }
        failures.delete(song.id);
        dismissed.delete(song.id);
        queue.push({ songId: song.id, uid, source, enqueuedAt: Date.now() });
        // Otros trabajos pesados (analisis de canciones) ceden el sitio.
        if (typeof onWork === 'function') onWork();
        setImmediate(pump);
        return statusFor(song);
    }

    // --- Trabajos -------------------------------------------------------

    function pump() {
        if (current || queue.length === 0) return;
        const job = queue.shift();
        const song = resolveSong(job.songId);
        if (!song) return setImmediate(pump);
        current = { songId: song.id, uid: job.uid, source: job.source, enqueuedAt: job.enqueuedAt, startedAt: Date.now(), child: null, cancelled: false };
        const running = current;
        generate(song)
            .then(chart => {
                writeChart(chart);
                console.log(`[ritmo] Chart listo: ${song.id} (${Math.round((Date.now() - current.startedAt) / 1000)} s)`);
            })
            .catch(error => {
                if (running.cancelled) return console.log(`[ritmo] Chart cancelado por un admin: ${song.id}`);
                failures.set(song.id, { error: error.publicMessage || 'No se pudo preparar la cancion.', at: Date.now() });
                console.error(`[ritmo] Fallo al generar ${song.id}:`, error.message);
            })
            .finally(() => {
                current = null;
                setImmediate(pump);
            });
    }

    function run(command, args, { timeout, env, lowPriority }) {
        return new Promise((resolve, reject) => {
            if (current && current.cancelled) {
                const error = new Error('Cancelado');
                error.publicMessage = 'Cancelado por un admin.';
                return reject(error);
            }
            const child = spawn(command, args, { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
            if (current) current.child = child;
            if (lowPriority) {
                try {
                    os.setPriority(child.pid, 15);
                } catch { /* sin permiso para cambiar la prioridad: se sigue igual */ }
            }
            let stderr = '';
            child.stderr.on('data', chunk => {
                stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL);
            });
            const timer = setTimeout(() => {
                child.kill('SIGKILL');
                const error = new Error(`${path.basename(command)} supero el tiempo limite`);
                error.publicMessage = 'La preparacion tardo demasiado.';
                reject(error);
            }, timeout);
            child.on('error', error => {
                clearTimeout(timer);
                const failure = new Error(`${command}: ${error.message}`);
                failure.publicMessage = 'El servidor no tiene instalado el generador de charts.';
                reject(failure);
            });
            child.on('close', code => {
                clearTimeout(timer);
                if (code === 0) return resolve(stderr);
                const reason = stderr.split('\n').reverse().find(line => line.startsWith('ERROR:'));
                const error = new Error(`${path.basename(command)} termino con codigo ${code}: ${stderr.slice(-600)}`);
                error.publicMessage = reason ? reason.slice('ERROR:'.length).trim() : 'No se pudo analizar la cancion.';
                reject(error);
            });
        });
    }

    async function downloadYoutubeAudio(song, workDir) {
        const sources = () => fs.readdirSync(workDir).filter(name => name.startsWith('source.'));
        await withYouTubeMode(modeArgs => {
            // Lo que dejara a medias el modo anterior no puede pasar por bueno.
            sources().forEach(name => fs.rmSync(path.join(workDir, name), { force: true }));
            return run(ytDlp, [
                ...modeArgs,
                '--no-playlist', '--no-warnings', '--no-progress',
                // El mismo formato que reproduce /youtube-tracks/:id/audio: otro
                // codec tendria otro relleno inicial y desplazaria todas las notas.
                '--format', youtubeAudioFormat,
                '--match-filter', `duration <= ${maxSeconds}`,
                '--output', path.join(workDir, 'source.%(ext)s'),
                `https://www.youtube.com/watch?v=${song.videoId}`,
            ], { timeout: 5 * 60_000, env: process.env, lowPriority: true });
        });
        const [file] = sources();
        if (!file) {
            const error = new Error('yt-dlp no descargo el audio (puede que la cancion sea demasiado larga)');
            error.publicMessage = `No se pudo descargar el audio, o dura mas de ${Math.round(maxSeconds / 60)} minutos.`;
            throw error;
        }
        return path.join(workDir, file);
    }

    async function generate(song) {
        const workDir = fs.mkdtempSync(path.join(workRoot, 'job-'));
        try {
            const audioPath = song.kind === 'youtube' ? await downloadYoutubeAudio(song, workDir) : song.audioPath;
            const outputPath = path.join(workDir, 'chart.json');
            const threadEnv = String(threads);
            await run(python, [
                scriptPath, audioPath,
                '--output', outputPath,
                '--work-dir', path.join(workDir, 'stems'),
                '--engine', engine,
                '--threads', threadEnv,
                '--max-seconds', String(maxSeconds),
            ], {
                timeout: timeoutMs,
                lowPriority: true,
                env: { ...process.env, OMP_NUM_THREADS: threadEnv, MKL_NUM_THREADS: threadEnv, PYTHONIOENCODING: 'utf-8' },
            });

            const raw = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
            if (raw.format !== CHART_FORMAT || !DIFFICULTIES.every(d => Array.isArray(raw.difficulties?.[d]?.player))) {
                throw new Error('El generador devolvio un chart con un formato inesperado');
            }
            // Si el audio cambio mientras se generaba, este chart ya no vale.
            const latest = resolveSong(song.id);
            if (!latest || (song.kind === 'local' && !sameSource(latest.source, song.source))) {
                const error = new Error('El audio cambio durante la generacion');
                error.publicMessage = 'La cancion cambio mientras se preparaba. Vuelve a intentarlo.';
                throw error;
            }
            return {
                chartId: crypto.randomUUID(),
                songId: song.id,
                format: raw.format,
                engine: raw.engine,
                generatedAt: new Date().toISOString(),
                source: song.kind === 'local' ? song.source : { videoId: song.videoId },
                bpm: raw.bpm,
                durationMs: raw.durationMs,
                beatsMs: raw.beatsMs,
                difficulties: raw.difficulties,
            };
        } finally {
            fs.rmSync(workDir, { recursive: true, force: true });
        }
    }

    // --- Rutas -------------------------------------------------------

    // Una cancion oculta solo existe para los admins: a los demas se les
    // responde igual que si no existiera, sin chart ni generacion. Excepcion:
    // un admin la puso en una sala y quien pregunta juega en esa sala.
    let roomAccess = null;
    const setRoomAccess = (fn) => { roomAccess = fn; };
    async function songOr404(req, res) {
        let song = resolveSong(req.params.songId);
        if (song && (await hiddenSongIds()).has(song.id) && !(await isAdminRequest(req))
            && !(roomAccess && roomAccess(req, song.id))) song = null;
        if (!song) res.status(404).json({ status: 'unknown', error: 'Cancion no encontrada.' });
        return song;
    }

    // --- Cola (admin) ---------------------------------------------------

    async function requireAdminRequest(req, res) {
        if (await isAdminRequest(req)) return true;
        res.status(403).json({ error: 'Solo para administradores.' });
        return false;
    }

    async function queueView() {
        const jobs = [
            ...(current && !current.cancelled ? [{ ...current, state: 'processing' }] : []),
            ...queue.map(job => ({ ...job, state: 'queued' })),
        ];
        const uids = [...new Set(jobs.map(job => job.uid).filter(Boolean))];
        let names = new Map();
        if (uids.length && typeof userNames === 'function') {
            names = await Promise.resolve(userNames(uids)).catch(() => new Map());
        }
        return {
            jobs: jobs.map((job, index) => {
                const info = (typeof songInfo === 'function' && songInfo(job.songId)) || {};
                return {
                    songId: job.songId,
                    name: info.name || job.songId,
                    iconUrl: info.iconUrl || null,
                    state: job.state,
                    position: index + 1,
                    source: job.source || 'manual',
                    requestedBy: names.get(job.uid) || null,
                    enqueuedAt: job.enqueuedAt || null,
                    startedAt: job.state === 'processing' ? job.startedAt : null,
                };
            }),
            serverNow: Date.now(),
        };
    }

    /** Quita una cancion de la cola; si se esta generando, corta el proceso. */
    function removeFromQueue(songId) {
        let removed = false;
        const index = queue.findIndex(job => job.songId === songId);
        if (index >= 0) {
            queue.splice(index, 1);
            removed = true;
        }
        if (current && current.songId === songId && !current.cancelled) {
            current.cancelled = true;
            if (current.child) {
                try { current.child.kill('SIGKILL'); } catch { /* ya habia terminado */ }
            }
            removed = true;
        }
        if (removed) dismissed.set(songId, Date.now() + DISMISS_MS);
        return removed;
    }

    /** Mueve una cancion en espera a la posicion «to» (0 = la siguiente). */
    function moveInQueue(songId, to) {
        const from = queue.findIndex(job => job.songId === songId);
        if (from < 0) return false;
        const [job] = queue.splice(from, 1);
        queue.splice(Math.max(0, Math.min(queue.length, to)), 0, job);
        return true;
    }

    function registerRoutes(app) {
        app.get('/admin/ritmo/chart-queue', async (req, res, next) => {
            try {
                if (!(await requireAdminRequest(req, res))) return;
                res.set('Cache-Control', 'no-store');
                res.json(await queueView());
            } catch (error) {
                next(error);
            }
        });

        app.delete('/admin/ritmo/chart-queue/:songId', async (req, res, next) => {
            try {
                if (!(await requireAdminRequest(req, res))) return;
                if (!removeFromQueue(String(req.params.songId || ''))) {
                    return res.status(404).json({ error: 'Esa cancion ya no esta en la cola.' });
                }
                res.json(await queueView());
            } catch (error) {
                next(error);
            }
        });

        app.post('/admin/ritmo/chart-queue/:songId/move', async (req, res, next) => {
            try {
                if (!(await requireAdminRequest(req, res))) return;
                const to = Number(req.body && req.body.to);
                if (!Number.isInteger(to) || to < 0) return res.status(400).json({ error: 'Posicion no valida.' });
                if (!moveInQueue(String(req.params.songId || ''), to)) {
                    return res.status(404).json({ error: 'Esa cancion no esta esperando en la cola.' });
                }
                res.json(await queueView());
            } catch (error) {
                next(error);
            }
        });

        // Lectura publica: chart listo, o en que punto esta.
        app.get('/ritmo/charts/:songId', async (req, res, next) => {
            try {
                const song = await songOr404(req, res);
                if (!song) return;
                res.set('Cache-Control', 'no-cache');
                res.json(statusFor(song));
            } catch (error) {
                next(error);
            }
        });

        // Pedir la generacion exige cuenta: cuesta minutos de CPU del servidor.
        app.post('/ritmo/charts/:songId', async (req, res, next) => {
            try {
                const song = await songOr404(req, res);
                if (!song) return;
                const user = await optionalUser(req);
                if (!user) return res.status(401).json({ error: 'Inicia sesion para preparar canciones nuevas.' });
                const state = enqueue(song, user.uid);
                if (state.status === 'ready') return res.json({ status: 'ready' });
                res.status(state.status === 'failed' ? 200 : 202).json(state);
            } catch (error) {
                next(error);
            }
        });
    }

    // --- Para salas y puntuaciones (backend/ritmoPlay.js) -------------

    /** Chart listo de una cancion, o null. */
    function readyChart(songId) {
        const song = resolveSong(songId);
        return song ? readChart(song) : null;
    }

    /**
     * Estado del chart; si falta, lo pone a preparar en nombre de uid.
     * urgent: la sala la va a jugar ya (se prepara aunque un admin la quitara).
     * source: quien la pide por adelantado ('sala' o 'reto'), para el panel de admin.
     */
    function ensureChart(songId, uid, { urgent = false, source = 'sala' } = {}) {
        const song = resolveSong(songId);
        if (!song) return { status: 'unknown', error: 'Cancion no encontrada.' };
        try {
            if (!urgent && isDismissed(song.id)) return statusFor(song);
            return uid ? enqueue(song, uid, source) : statusFor(song);
        } catch {
            // Cola llena o demasiadas del mismo usuario: se reintenta luego.
            return statusFor(song);
        }
    }

    const isBusy = () => Boolean(current) || queue.length > 0;

    return { registerRoutes, readyChart, ensureChart, songOr404, setRoomAccess, isBusy, maxSeconds };
}

module.exports = { createRitmoCharts, CHART_FORMAT };
