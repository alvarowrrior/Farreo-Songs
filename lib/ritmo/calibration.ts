// Analisis de la calibracion de sincronia (RitmoCalibration.tsx). Funciones
// puras: reciben pulsaciones y notas y devuelven el desfase del jugador.
//
// Todos los tiempos van en ms de cancion OIDA (lo que el navegador cree que
// suena), sin los ajustes del jugador. Asi lo medido no depende de como
// estuviera calibrado al jugar: si el ajuste era malo, el motor da fallos,
// pero aqui se mira la pulsacion cruda con una ventana mucho mas amplia.

import type { RitmoNote } from "@/lib/ritmoCharts";
import { clampRitmoOffset, type RitmoSync } from "@/lib/ritmo/sync";

export interface CalibrationPress {
  lane: number;
  /** Momento oido de la pulsacion (ms de cancion, sin ajustes). */
  ms: number;
}

export interface OffsetEstimate {
  /** Desfase tipico (ms). Positivo: el jugador pulsa despues del sonido. */
  median: number;
  /** Variacion tipica alrededor de la mediana (ms, desviacion robusta). */
  spread: number;
  /** Pulsaciones que cuentan. */
  count: number;
  /** Pulsaciones descartadas por atipicas. */
  discarded: number;
}

/** Desfase maximo que se busca: el limite de los ajustes y un margen. */
const SEARCH_MS = 350;
/** Ancho de la zona que se considera «el mismo grupo» al buscar el desfase dominante. */
const CLUSTER_MS = 40;
/** Distancia maxima al desfase dominante para emparejar una pulsacion. */
const MATCH_MS = 120;
/** Por debajo de esto no merece la pena cambiar un ajuste. */
const DEAD_ZONE_MS = 10;

export const MIN_SONG_SAMPLES = 20;
export const MIN_EAR_SAMPLES = 8;
/** Con mas variacion que esta, la medida no es fiable. */
export const MAX_RELIABLE_SPREAD = 60;

export function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Centro del grupo de desfases mas numeroso (ante empate, el mas cercano a 0). */
function dominantOffset(deltas: number[]) {
  let best = 0;
  let bestCount = -1;
  for (let c = -SEARCH_MS; c <= SEARCH_MS; c += 5) {
    let count = 0;
    for (const d of deltas) if (Math.abs(d - c) <= CLUSTER_MS) count++;
    if (count > bestCount || (count === bestCount && Math.abs(c) < Math.abs(best))) {
      best = c;
      bestCount = count;
    }
  }
  const near = deltas.filter((d) => Math.abs(d - best) <= CLUSTER_MS * 1.5);
  return near.length ? median(near) : best;
}

/**
 * Desfase robusto: mediana del grupo dominante, quitando atipicos (mas de
 * 2,5 desviaciones robustas). Devuelve null si no hay muestras suficientes.
 */
export function estimateOffset(deltas: number[], minCount: number): OffsetEstimate | null {
  if (deltas.length < minCount) return null;
  const center = dominantOffset(deltas);
  const near = deltas.filter((d) => Math.abs(d - center) <= MATCH_MS);
  const m = median(near);
  const sigma = 1.4826 * median(near.map((d) => Math.abs(d - m)));
  const kept = near.filter((d) => Math.abs(d - m) <= Math.max(2.5 * sigma, 25));
  if (kept.length < minCount) return null;
  const final = median(kept);
  return {
    median: final,
    spread: 1.4826 * median(kept.map((d) => Math.abs(d - final))),
    count: kept.length,
    discarded: deltas.length - kept.length,
  };
}

function lanesOf(notes: RitmoNote[]) {
  const lanes: number[][] = [[], [], [], []];
  for (const note of notes) lanes[note.lane]?.push(note.t);
  lanes.forEach((list) => list.sort((a, b) => a - b));
  return lanes;
}

/** Indice de la nota de `times` mas cercana a `ms` (lista ordenada). */
function nearest(times: number[], ms: number) {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < ms) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(times[lo - 1] - ms) <= Math.abs(times[lo] - ms)) return lo - 1;
  return lo;
}

/**
 * Desfase (pulsacion - nota) de cada pulsacion que corresponde a una nota de su
 * carril. Primero se busca el desfase dominante con una ventana amplia (sirve
 * aunque el ajuste actual este muy mal) y luego se empareja cada pulsacion con
 * la nota mas cercana a ese desfase, una pulsacion por nota. Lo que no encaja
 * (toques de sobra, el segundo carril de un dedo, deslizamientos) se ignora.
 */
export function matchPresses(notes: RitmoNote[], presses: CalibrationPress[]) {
  const lanes = lanesOf(notes);
  const rough: number[] = [];
  for (const press of presses) {
    const times = lanes[press.lane];
    if (!times?.length) continue;
    const d = press.ms - times[nearest(times, press.ms)];
    if (Math.abs(d) <= SEARCH_MS) rough.push(d);
  }
  if (!rough.length) return [];
  const center = dominantOffset(rough);

  // Una pulsacion por nota: se queda la mas cercana al desfase dominante.
  const best = new Map<string, number>();
  for (const press of presses) {
    const times = lanes[press.lane];
    if (!times?.length) continue;
    const index = nearest(times, press.ms - center);
    const d = press.ms - times[index];
    if (Math.abs(d - center) > MATCH_MS) continue;
    const key = `${press.lane}:${index}`;
    const previous = best.get(key);
    if (previous === undefined || Math.abs(d - center) < Math.abs(previous - center)) best.set(key, d);
  }
  return [...best.values()];
}

export function isReliable(estimate: OffsetEstimate | null, minCount: number): estimate is OffsetEstimate {
  return Boolean(estimate && estimate.count >= minCount && estimate.spread <= MAX_RELIABLE_SPREAD);
}

export interface SyncAdvice {
  next: RitmoSync;
  /** El ajuste de flechas sale de la prueba de oido (separado del de pulsacion). */
  visualFromEar: boolean;
  /** Diferencia entre como pulsas en una cancion y con el metronomo (ms). */
  songVsEar: number | null;
}

function keepIfClose(current: number, proposed: number) {
  return Math.abs(proposed - current) < DEAD_ZONE_MS ? current : proposed;
}

/**
 * Recomendacion a partir de lo medido:
 * - pulsacion: lo que haces de verdad jugando una cancion (sin el ajuste).
 * - flechas: que lleguen cuando suena la nota. Solo se sabe por separado con
 *   la prueba de oido, sin nada en pantalla; sin ella no se tocan.
 */
export function adviseSync(song: OffsetEstimate, ear: OffsetEstimate | null, current: RitmoSync): SyncAdvice {
  const earOk = isReliable(ear, MIN_EAR_SAMPLES);
  return {
    next: {
      input: keepIfClose(current.input, clampRitmoOffset(-song.median)),
      visual: earOk ? keepIfClose(current.visual, clampRitmoOffset(-ear.median)) : current.visual,
    },
    visualFromEar: earOk,
    songVsEar: earOk ? song.median - ear.median : null,
  };
}
