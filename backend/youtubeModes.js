'use strict';

/**
 * Elige que cliente de YouTube imita yt-dlp:
 *  - siempre se prefiere el normal;
 *  - si falla, se pasa al de respaldo y se recuerda, para no esperar otra vez;
 *  - con el de respaldo en uso, cada hora se vuelve a probar el normal por
 *    detras, sin que ninguna cancion espere.
 *
 * Ojo: con el normal, YouTube responde 403 durante los primeros segundos (lo
 * que duraria el anuncio). No es un bloqueo: hay que esperar a que se active.
 */

const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const RECHECK_MS = Number(process.env.YOUTUBE_RECHECK_MS) || 60 * 60_000;
const PROBE_TIMEOUT_MS = 10_000;
const PROBE_EVERY_MS = 400;
const MAX_ACTIVATION_MS = 20_000;

const mode = (name, client) => ({ name, args: ['--extractor-args', `youtube:player_client=${client}`] });
const NORMAL = mode('normal', 'default');
const BACKUP = mode('respaldo', 'web_creator'); // Solo da MP4 con audio y video juntos.

let current = NORMAL;
let recheckAt = 0;
let rechecking = false;

function use(next) {
  if (next === BACKUP) recheckAt = Date.now() + RECHECK_MS;
  if (next === current) return;
  console.log(`[youtube] modo ${current.name} -> ${next.name}`);
  current = next;
}

function recheckNormal(attempt) {
  if (current === NORMAL || rechecking || Date.now() < recheckAt) return;
  rechecking = true;
  recheckAt = Date.now() + RECHECK_MS;
  attempt(NORMAL.args)
    .then(() => use(NORMAL), () => undefined)
    .finally(() => { rechecking = false; });
}

/**
 * Ejecuta `attempt(args)` con el modo que funciona y, si falla, con el otro.
 * `recheck` es la prueba del modo normal; sin ella no se comprueba por detras.
 * Un error con `noFallback` no se reintenta: cambiar de modo no lo arreglaria.
 */
async function withYouTubeMode(attempt, recheck = null) {
  const first = current;
  const second = first === NORMAL ? BACKUP : NORMAL;
  try {
    const result = await attempt(first.args);
    if (recheck) recheckNormal(recheck);
    return result;
  } catch (error) {
    if (error.noFallback) throw error;
    let result;
    // Si tampoco va con el otro, el problema es el video o la sesion.
    try { result = await attempt(second.args); }
    catch { throw error; }
    use(second);
    return result;
  }
}

async function probe(info) {
  const response = await fetch(info.url, {
    headers: { ...info.http_headers, Range: 'bytes=0-1' },
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  await response.body?.cancel().catch(() => undefined);
  return response;
}

/** Espera a que el enlace descargue. Suele activarse antes de `available_at`. */
async function waitUntilPlayable(info) {
  const now = Date.now();
  const announced = (Number(info.available_at) || 0) * 1000 + 1500;
  const deadline = Math.min(announced, now + MAX_ACTIVATION_MS);
  for (;;) {
    const { ok, status } = await probe(info);
    if (ok) return;
    if (status !== 403 || Date.now() >= deadline) {
      throw new Error(`YouTube responde ${status} al pedir el archivo.`);
    }
    await new Promise(resolve => setTimeout(resolve, PROBE_EVERY_MS));
  }
}

/**
 * Datos de un video con un enlace que se ha comprobado que descarga.
 * `modeArgs` son los argumentos de yt-dlp con los que ha funcionado.
 */
function resolveYouTube({ binary, format, url, timeout = 45_000, extraArgs = [] }) {
  const attempt = async (modeArgs) => {
    let stdout;
    try {
      ({ stdout } = await execFileAsync(binary, [
        ...extraArgs, ...modeArgs,
        '--no-playlist', '--no-warnings', '--no-progress',
        '--dump-single-json', '--format', format, url,
      ], { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }));
    } catch (error) {
      error.noFallback = error.code === 'ENOENT';
      throw error;
    }
    const info = JSON.parse(stdout);
    if (typeof info.url === 'string') await waitUntilPlayable(info);
    return { info, modeArgs };
  };
  return withYouTubeMode(attempt, attempt);
}

module.exports = { resolveYouTube, withYouTubeMode };
