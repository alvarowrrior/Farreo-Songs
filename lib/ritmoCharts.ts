import { MUSIC_API_URL } from "@/lib/radioApi";

// Charts del modo Ritmo. El servidor los genera la primera vez que alguien con
// cuenta los pide (POST) y luego los sirve siempre igual (GET). La cabecera de
// sesion la anade BackendAuthBridge a todas las peticiones al servidor.

export type RitmoDifficulty = "easy" | "normal" | "hard";

export interface RitmoNote {
  /** Momento de la nota en ms desde el inicio del audio. */
  t: number;
  lane: 0 | 1 | 2 | 3;
  /** Duracion de la nota larga en ms (0 = nota simple). */
  sustain: number;
  energy: number;
}

export interface RitmoChart {
  chartId: string;
  songId: string;
  format: number;
  engine: "demucs" | "librosa";
  generatedAt: string;
  bpm: number;
  durationMs: number;
  beatsMs: number[];
  difficulties: Record<RitmoDifficulty, { player: RitmoNote[] }>;
}

export type RitmoChartState =
  | { status: "ready"; chart: RitmoChart }
  | { status: "processing"; startedAt: number }
  | { status: "queued"; position: number }
  | { status: "failed"; error: string; retryAfter: number }
  | { status: "missing" }
  | { status: "unknown"; error: string };

// Solo para pruebas en local: NEXT_PUBLIC_RITMO_CHARTS_URL apunta al laboratorio
// del generador (E:\Farreo-RitmoLab\labserver.js). En produccion no se define.
const CHARTS_API_URL = process.env.NEXT_PUBLIC_RITMO_CHARTS_URL || MUSIC_API_URL;
const chartUrl = (songId: string) => `${CHARTS_API_URL}/ritmo/charts/${encodeURIComponent(songId)}`;
const readyCharts = new Map<string, RitmoChart>();

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 404) {
    throw new Error((body as { error?: string }).error || `Error ${response.status}`);
  }
  return body as T;
}

/** Sala desde la que se juega: deja leer el chart de una oculta que puso un admin. */
export interface RitmoChartRoom {
  code: string;
  token: string | null;
}

export async function getRitmoChart(songId: string, signal?: AbortSignal, room?: RitmoChartRoom): Promise<RitmoChartState> {
  const cached = readyCharts.get(songId);
  if (cached) return { status: "ready", chart: cached };
  const url = room ? `${chartUrl(songId)}?sala=${encodeURIComponent(room.code)}` : chartUrl(songId);
  const headers: Record<string, string> = room?.token ? { "x-ritmo-player": room.token } : {};
  const state = await readJson<RitmoChartState>(await fetch(url, { signal, cache: "no-store", headers }));
  if (state.status === "ready") readyCharts.set(songId, state.chart);
  return state;
}

/** Pide al servidor que prepare el chart. Necesita sesion iniciada. */
export async function requestRitmoChart(songId: string, signal?: AbortSignal): Promise<RitmoChartState> {
  const response = await fetch(chartUrl(songId), { method: "POST", signal });
  if (response.status === 401) throw new Error("Inicia sesion para preparar canciones nuevas.");
  return readJson<RitmoChartState>(response);
}

const NETWORK_GIVE_UP_MS = 5 * 60_000;
/** Sin respuesta nunca: el servidor no esta, no se espera tanto. */
const FIRST_CONTACT_GIVE_UP_MS = 20_000;

/** Fallo de red (fetch no llego al servidor) o servidor caido un momento. */
function isNetworkError(error: unknown) {
  if (error instanceof TypeError) return true; // "Failed to fetch", "Load failed", "NetworkError..."
  return error instanceof Error && /^Error 5\d\d$/.test(error.message);
}

/**
 * Devuelve el chart de una cancion, pidiendo que se genere si aun no existe y
 * esperando a que termine. `onState` informa de la cola y del progreso.
 */
export async function loadRitmoChart(
  songId: string,
  {
    signal,
    onState,
    pollMs = 3000,
    request = true,
    room,
  }: {
    signal?: AbortSignal;
    onState?: (state: RitmoChartState) => void;
    pollMs?: number;
    /** false: no pedir la generacion, solo esperar (salas online: la pide el servidor). */
    request?: boolean;
    room?: RitmoChartRoom;
  } = {}
): Promise<RitmoChart> {
  const wait = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason ?? new DOMException("Cancelado", "AbortError"));
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException("Cancelado", "AbortError"));
      }, { once: true });
    });

  // Un corte de red (pantalla bloqueada, cambio de wifi a datos...) no corta la
  // espera: el servidor sigue preparando la cancion. Se reintenta con pausas
  // crecientes y solo se rinde tras varios minutos seguidos sin conexion.
  let failingSince = 0;
  const step = async (action: () => Promise<RitmoChartState>, fallback: RitmoChartState | null): Promise<RitmoChartState> => {
    for (;;) {
      try {
        const next = await action();
        failingSince = 0;
        return next;
      } catch (error) {
        if (signal?.aborted || !isNetworkError(error)) throw error;
        failingSince ||= Date.now();
        if (!fallback && Date.now() - failingSince > FIRST_CONTACT_GIVE_UP_MS) {
          throw new Error("No se ha podido conectar con el servidor. Comprueba la conexion y vuelve a intentarlo.");
        }
        if (Date.now() - failingSince > NETWORK_GIVE_UP_MS) {
          throw new Error("Se ha perdido la conexion con el servidor. La cancion se sigue preparando: vuelve a intentarlo en un rato.");
        }
        if (fallback) onState?.(fallback);
        await wait(Math.min(15_000, pollMs * 2));
      }
    }
  };

  let state = await step(() => getRitmoChart(songId, signal, room), null);
  if (state.status === "missing" && request) state = await step(() => requestRitmoChart(songId, signal), null);

  while (state.status === "queued" || state.status === "processing" || (state.status === "missing" && !request)) {
    onState?.(state);
    await wait(pollMs);
    const last: RitmoChartState = state;
    state = await step(() => getRitmoChart(songId, signal, room), last);
    // Si el servidor se reinicio a mitad, el trabajo se perdio: se vuelve a pedir.
    if (state.status === "missing" && request) state = await step(() => requestRitmoChart(songId, signal), last);
  }

  onState?.(state);
  if (state.status === "ready") return state.chart;
  if (state.status === "failed" || state.status === "unknown") throw new Error(state.error);
  throw new Error("El servidor no ha preparado la cancion.");
}

/** Minutos y segundos (m:ss). */
export function formatSongTime(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Texto de espera mientras se prepara el chart y se descarga el audio (`audio`: fraccion o null). */
export function chartStatusText(state: RitmoChartState | null, elapsed: number, audio: number | null) {
  if (state?.status === "ready") return audio === null ? "Cargando el audio…" : `Cargando el audio… ${Math.round(audio * 100)}%`;
  if (!state) return "Buscando la canción…";
  if (state.status === "queued") {
    return state.position > 1
      ? `Preparando la canción: hay ${state.position - 1} delante en la cola.`
      : "Preparando la canción: es la siguiente.";
  }
  if (state.status === "processing") {
    return `Analizando la canción con IA (${formatSongTime(elapsed)}). Suele tardar 2 o 3 minutos, solo la primera vez.`;
  }
  return "Cargando…";
}
