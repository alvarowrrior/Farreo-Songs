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
  let state = await getRitmoChart(songId, signal, room);
  if (state.status === "missing" && request) state = await requestRitmoChart(songId, signal);

  while (state.status === "queued" || state.status === "processing" || (state.status === "missing" && !request)) {
    onState?.(state);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, pollMs);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException("Cancelado", "AbortError"));
      }, { once: true });
    });
    state = await getRitmoChart(songId, signal, room);
    // Si el servidor se reinicio a mitad, el trabajo se perdio: se vuelve a pedir.
    if (state.status === "missing" && request) state = await requestRitmoChart(songId, signal);
  }

  onState?.(state);
  if (state.status === "ready") return state.chart;
  if (state.status === "failed" || state.status === "unknown") throw new Error(state.error);
  throw new Error("El servidor no ha preparado la cancion.");
}
