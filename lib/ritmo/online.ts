// Cliente de las rutas de backend/ritmoPlay.js: clasificaciones y salas online.
// BackendAuthBridge anade la sesion a estas peticiones; la plaza en una sala
// va aparte, en la cabecera x-ritmo-player.

import { MUSIC_API_URL } from "@/lib/radioApi";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import type { RitmoResult } from "@/lib/ritmo/engine";
import type { RitmoSongStats } from "@/lib/ritmo/stats";

// --- Clasificacion -------------------------------------------------------

export interface RitmoScoreRow {
  rank: number;
  name: string;
  /** Foto actual del perfil de Farreo (los servidores antiguos no la dan). */
  avatar?: string | null;
  score: number;
  accuracy: number;
  maxCombo: number;
  grade: string;
  at: number;
  me: boolean;
}

export interface RitmoBoard {
  chartId: string | null;
  top: RitmoScoreRow[];
  me: RitmoScoreRow | null;
  total: number;
  improved?: boolean;
  /** Puntos guardados (ya multiplicados por la velocidad) y velocidad aplicada. */
  score?: number;
  rate?: number;
  /** Retos en los que ha contado la partida (backend/ritmoChallenges.js). */
  challenges?: { name: string; improved: boolean; rank: number; total: number }[];
}

async function json<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    const error = new Error(body.error || `Error ${response.status}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return body;
}

const scoresUrl = (songId: string) => `${MUSIC_API_URL}/ritmo/scores/${encodeURIComponent(songId)}`;

export async function getRitmoBoard(songId: string, difficulty: RitmoDifficulty, signal?: AbortSignal) {
  return json<RitmoBoard>(await fetch(`${scoresUrl(songId)}?difficulty=${difficulty}`, { signal, cache: "no-store" }));
}

/** Se lanza al guardar una puntuacion: las clasificaciones abiertas se recargan. */
export const RITMO_SCORE_EVENT = "farreo-ritmo-score";

export interface RitmoGlobalRow {
  rank: number;
  name: string;
  avatar?: string | null;
  points: number;
  plays: number;
  firsts: number;
  s: number;
  me: boolean;
}

export interface RitmoGlobalRanking {
  top: RitmoGlobalRow[];
  me: RitmoGlobalRow | null;
  total: number;
}

/** Ranking global. Un servidor sin la ruta responde 404: null. */
export async function getRitmoRanking(signal?: AbortSignal): Promise<RitmoGlobalRanking | null> {
  const response = await fetch(`${MUSIC_API_URL}/ritmo/ranking?limit=100`, { cache: "no-store", signal });
  if (response.status === 404) return null;
  return json<RitmoGlobalRanking>(response);
}

/**
 * Cuenta toda partida terminada, con o sin muerte y aunque se pierdan vidas.
 * La velocidad multiplica los puntos (1,2x puntua x1,2; 0,8x, x0,8).
 */
export function countsForBoard(result: RitmoResult) {
  return !result.failed;
}

/** Puntos que suma la partida en la clasificacion. */
export const boardPoints = (result: RitmoResult) => Math.round(result.score * (result.rate || 1));

export async function submitRitmoScore(songId: string, chartId: string, result: RitmoResult) {
  const response = await fetch(scoresUrl(songId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chartId,
      difficulty: result.difficulty,
      score: result.score,
      maxCombo: result.maxCombo,
      perfect: result.perfect,
      good: result.good,
      ok: result.ok,
      miss: result.miss,
      failed: result.failed,
      noFail: result.noFail,
      rate: result.rate,
      livesLost: result.livesLost,
    }),
  });
  const board = await json<RitmoBoard>(response);
  window.dispatchEvent(new CustomEvent(RITMO_SCORE_EVENT, { detail: { songId } }));
  return board;
}

// --- Salas ---------------------------------------------------------------

export type RitmoRoomPhase = "lobby" | "loading" | "playing" | "results" | "ended";

/** Juicio de una nota para los mini-carriles: 0 perfecto, 1 bien, 2 ok, 3 fallo. */
export type RitmoMark = [note: number, kind: 0 | 1 | 2 | 3];

export interface RitmoOnlineSong {
  id: string;
  name: string;
  iconUrl: string | null;
  url: string;
  /** Velocidad (pitch) de la cancion para toda la sala. Ausente en servidores antiguos. */
  rate?: number;
}

export interface RitmoOnlinePlayer {
  id: string;
  name: string;
  /** Foto del perfil de Farreo (vacia en invitados o sin foto). */
  avatar?: string | null;
  guest: boolean;
  host: boolean;
  connected: boolean;
  /** Cancion cargada; los servidores antiguos no lo envian. */
  loaded?: boolean;
  ready: boolean;
  spectating: boolean;
  eliminated: boolean;
  lives: number;
  total: number;
  song: {
    score: number;
    accuracy: number;
    combo: number;
    maxCombo: number;
    health: number;
    progress: number;
    finished: boolean;
    failed: boolean;
    grade: string | null;
    livesLost: number;
    events: RitmoMark[];
    eventCount: number;
    /** Puntos alcanzados en cada tramo (20) de la cancion. Ausente en servidores antiguos. */
    timeline?: (number | null)[];
  } | null;
  /** Estadisticas de la cancion actual (solo entre canciones y al final). */
  stats?: RitmoSongStats | null;
  /** Por cancion; con estadisticas completas entre canciones y al final. */
  history: ((Partial<RitmoSongStats> & { score: number; grade: string | null; failed: boolean }) | null)[];
}

/** Estadisticas completas de una entrada del historial (los servidores antiguos solo dan puntos). */
export function historyStats(entry: RitmoOnlinePlayer["history"][number]): RitmoSongStats | null {
  return entry && typeof entry.perfect === "number" ? (entry as RitmoSongStats) : null;
}

export interface RitmoOnlineRoom {
  code: string;
  title: string;
  phase: RitmoRoomPhase;
  index: number;
  /** Version de la lista de canciones (para no pisar cambios de otro). */
  rev?: number;
  settings: { difficulty: RitmoDifficulty; lives: number };
  songs: RitmoOnlineSong[];
  startAt: number | null;
  endsBy: number | null;
  loadDeadline: number | null;
  serverNow: number;
  me: string | null;
  hostId: string;
  chart: { status: string; position: number | null; error: string | null } | null;
  players: RitmoOnlinePlayer[];
}

const roomsUrl = `${MUSIC_API_URL}/ritmo/rooms`;
const tokenKey = (code: string) => `farreo-ritmo-room-${code.toUpperCase()}`;

export function savedRoomToken(code: string) {
  try {
    return localStorage.getItem(tokenKey(code));
  } catch {
    return null;
  }
}

function saveRoomToken(code: string, token: string | null) {
  try {
    if (token) localStorage.setItem(tokenKey(code), token);
    else localStorage.removeItem(tokenKey(code));
  } catch {
    /* sin almacenamiento */
  }
}

/**
 * Diferencia entre el reloj del servidor y el local. Se queda con la medida
 * del viaje mas corto: es la que menos error tiene.
 */
const clock = { offset: 0, rtt: Infinity };

function measureClock(serverNow: number, sentAt: number) {
  const receivedAt = Date.now();
  const rtt = receivedAt - sentAt;
  if (rtt <= clock.rtt + 40) {
    clock.offset = serverNow - (sentAt + rtt / 2);
    clock.rtt = Math.min(clock.rtt, rtt);
  }
}

/** Hora del servidor ahora mismo, en ms. */
export const serverTime = () => Date.now() + clock.offset;

async function roomRequest(code: string, path: string, init: RequestInit = {}) {
  const token = savedRoomToken(code);
  const sentAt = Date.now();
  const response = await fetch(`${roomsUrl}/${encodeURIComponent(code)}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { "x-ritmo-player": token } : {}),
      ...init.headers,
    },
  });
  if (response.status === 401 && token) saveRoomToken(code, null);
  const room = await json<RitmoOnlineRoom>(response);
  if (typeof room.serverNow === "number") measureClock(room.serverNow, sentAt);
  return room;
}

/** Sala abierta en el lobby, para la lista del menu. */
export interface RitmoOpenRoom {
  code: string;
  title: string;
  host: string | null;
  players: number;
  maxPlayers: number;
  songs: number;
  cover: string | null;
  settings: { difficulty: RitmoDifficulty; lives: number };
  createdAt: number;
}

/** Salas esperando jugadores. Un servidor sin esta ruta responde 404: null. */
export async function listRitmoRooms(signal?: AbortSignal): Promise<RitmoOpenRoom[] | null> {
  const response = await fetch(roomsUrl, { cache: "no-store", signal });
  if (response.status === 404) return null;
  const data = await json<{ rooms: RitmoOpenRoom[] }>(response);
  return Array.isArray(data.rooms) ? data.rooms : [];
}

export async function createRitmoOnlineRoom(input: {
  songs: { id: string; rate?: number }[];
  difficulty: RitmoDifficulty;
  lives: number;
  title?: string;
}) {
  const sentAt = Date.now();
  const data = await json<{ token: string; room: RitmoOnlineRoom }>(
    await fetch(roomsUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      ...input,
      // Servidores sin actualizar solo entienden songIds.
      songIds: input.songs.map((song) => song.id),
    }) }),
  );
  saveRoomToken(data.room.code, data.token);
  measureClock(data.room.serverNow, sentAt);
  return data.room;
}

export async function joinRitmoRoom(code: string, name?: string) {
  const sentAt = Date.now();
  const data = await json<{ token: string; room: RitmoOnlineRoom }>(
    await fetch(`${roomsUrl}/${encodeURIComponent(code)}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  );
  saveRoomToken(data.room.code, data.token);
  measureClock(data.room.serverNow, sentAt);
  return data.room;
}

export function getRitmoRoom(code: string, cursors?: Record<string, number>) {
  const query = cursors ? `?${new URLSearchParams(Object.entries(cursors).map(([k, v]) => [k, String(v)]))}` : "";
  return roomRequest(code, query);
}

export const advanceRitmoRoom = (code: string) => roomRequest(code, "/next", { method: "POST" });

/** Sustituye la lista de canciones (las ya jugadas y la actual deben ir igual delante). */
export const updateRitmoRoomSongs = (code: string, rev: number, songs: { id: string; rate?: number }[]) =>
  roomRequest(code, "/songs", { method: "POST", body: JSON.stringify({ rev, songs }) });

/**
 * "loaded": audio y chart listos (automatico). Sin stage: «Listo» pulsado.
 * Un servidor antiguo toma los dos como «Listo».
 */
export const readyRitmoRoom = (code: string, index: number, stage?: "loaded") =>
  roomRequest(code, "/ready", { method: "POST", body: JSON.stringify(stage ? { index, stage } : { index }) });

export interface RitmoProgress {
  index: number;
  score: number;
  accuracy: number;
  combo: number;
  maxCombo: number;
  health: number;
  progress: number;
  perfect: number;
  good: number;
  ok: number;
  miss: number;
  lives: number;
  events: RitmoMark[];
  finished?: boolean;
  failed?: boolean;
  cursors: Record<string, number>;
  maxPerfectStreak?: number;
  early?: number;
  late?: number;
  avgOffset?: number;
  holdsDone?: number;
  holdsDropped?: number;
}

export const sendRitmoProgress = (code: string, progress: RitmoProgress) =>
  roomRequest(code, "/progress", { method: "POST", body: JSON.stringify(progress) });

export async function leaveRitmoRoom(code: string) {
  try {
    await roomRequest(code, "/leave", { method: "POST" });
  } catch {
    /* ya fuera */
  }
  saveRoomToken(code, null);
}

export const ritmoRoomHref = (code: string) => `/ritmo?sala=${encodeURIComponent(code.toUpperCase())}`;
