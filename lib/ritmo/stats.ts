// Estadisticas de las tablas de resultados (entre canciones y al final), en
// solitario y en salas online. Los campos opcionales faltan en partidas de
// clientes o servidores antiguos: se ensenan como «—», nunca como 0.

import type { RitmoResult } from "@/lib/ritmo/engine";

export interface RitmoSongStats {
  score: number;
  accuracy: number;
  grade?: string | null;
  failed?: boolean;
  perfect: number;
  good: number;
  ok: number;
  miss: number;
  /** Mejor racha de aciertos (combo). */
  maxCombo: number;
  livesLost?: number;
  maxPerfectStreak?: number;
  /** Aciertos no perfectos antes / despues de tiempo. */
  early?: number;
  late?: number;
  /** Desvio medio de los aciertos, en ms. */
  avgOffset?: number;
  holdsDone?: number;
  holdsDropped?: number;
  /** Canciones sumadas (solo en totales). */
  songs?: number;
}

export const hitsOf = (s: RitmoSongStats) => s.perfect + s.good + s.ok;

export function statsFromResult(result: RitmoResult): RitmoSongStats {
  const hits = result.perfect + result.good + result.ok;
  return {
    score: result.score,
    accuracy: result.accuracy,
    grade: result.grade,
    failed: result.failed,
    perfect: result.perfect,
    good: result.good,
    ok: result.ok,
    miss: result.miss,
    maxCombo: result.maxCombo,
    livesLost: result.livesLost,
    maxPerfectStreak: result.maxPerfectStreak,
    early: result.early,
    late: result.late,
    avgOffset: hits && result.offsetAbsSum !== undefined ? Math.round(result.offsetAbsSum / hits) : undefined,
    holdsDone: result.holdsDone,
    holdsDropped: result.holdsDropped,
  };
}

/** Lo que se manda a la sala con el progreso (desvio ya promediado). */
export function extraStatsPayload(stats: {
  perfect: number;
  good: number;
  ok: number;
  maxPerfectStreak?: number;
  early?: number;
  late?: number;
  offsetAbsSum?: number;
  holdsDone?: number;
  holdsDropped?: number;
}) {
  const hits = stats.perfect + stats.good + stats.ok;
  return {
    maxPerfectStreak: stats.maxPerfectStreak,
    early: stats.early,
    late: stats.late,
    holdsDone: stats.holdsDone,
    holdsDropped: stats.holdsDropped,
    avgOffset: hits && stats.offsetAbsSum !== undefined ? Math.round(stats.offsetAbsSum / hits) : undefined,
  };
}

const sumOpt = (list: RitmoSongStats[], key: keyof RitmoSongStats) => {
  const values = list.map((s) => s[key]).filter((v): v is number => typeof v === "number");
  return values.length ? values.reduce((a, b) => a + b, 0) : undefined;
};

const maxOpt = (list: RitmoSongStats[], key: keyof RitmoSongStats) => {
  const values = list.map((s) => s[key]).filter((v): v is number => typeof v === "number");
  return values.length ? Math.max(...values) : undefined;
};

/** Totales de varias canciones: cuentas sumadas, rachas maximas, desvio ponderado. */
export function mergeStats(list: RitmoSongStats[]): RitmoSongStats | null {
  if (list.length === 0) return null;
  const perfect = list.reduce((a, s) => a + s.perfect, 0);
  const good = list.reduce((a, s) => a + s.good, 0);
  const ok = list.reduce((a, s) => a + s.ok, 0);
  const miss = list.reduce((a, s) => a + s.miss, 0);
  const judged = perfect + good + ok + miss;
  const timed = list.filter((s) => typeof s.avgOffset === "number" && hitsOf(s) > 0);
  const timedHits = timed.reduce((a, s) => a + hitsOf(s), 0);
  return {
    score: list.reduce((a, s) => a + s.score, 0),
    accuracy: judged ? ((perfect + good * 0.75 + ok * 0.45) / judged) * 100 : 0,
    failed: list.some((s) => s.failed),
    perfect,
    good,
    ok,
    miss,
    maxCombo: Math.max(...list.map((s) => s.maxCombo)),
    livesLost: sumOpt(list, "livesLost"),
    maxPerfectStreak: maxOpt(list, "maxPerfectStreak"),
    early: sumOpt(list, "early"),
    late: sumOpt(list, "late"),
    avgOffset: timedHits ? Math.round(timed.reduce((a, s) => a + s.avgOffset! * hitsOf(s), 0) / timedHits) : undefined,
    holdsDone: sumOpt(list, "holdsDone"),
    holdsDropped: sumOpt(list, "holdsDropped"),
    songs: list.length,
  };
}

// --- Premios -----------------------------------------------------------------

export type AwardKey = "sniper" | "unstoppable" | "golden" | "metronome" | "survivor" | "holder" | "butter";

export interface Award {
  key: AwardKey;
  title: string;
  /** Texto corto con el valor que lo gana. */
  value: string;
  /** Quien lo gana (id de jugador o de fila). */
  winner: string;
  /** Broma: no es un merito. */
  playful?: boolean;
}

interface AwardRule {
  key: AwardKey;
  title: string;
  pick: (s: RitmoSongStats) => number | undefined;
  /** "max": gana el mayor; "min": el menor. */
  best: "max" | "min";
  format: (v: number) => string;
  playful?: boolean;
  /** Valor minimo para que tenga sentido darlo. */
  worth?: (v: number) => boolean;
}

const AWARD_RULES: AwardRule[] = [
  { key: "sniper", title: "Francotirador", pick: (s) => s.perfect, best: "max", format: (v) => `${v} perfectos`, worth: (v) => v > 0 },
  { key: "golden", title: "Racha dorada", pick: (s) => s.maxPerfectStreak, best: "max", format: (v) => `${v} perfectos seguidos`, worth: (v) => v >= 5 },
  { key: "unstoppable", title: "Imparable", pick: (s) => s.maxCombo, best: "max", format: (v) => `combo de ${v}`, worth: (v) => v >= 10 },
  { key: "metronome", title: "Metrónomo", pick: (s) => s.avgOffset, best: "min", format: (v) => `±${v} ms de media` },
  {
    key: "holder",
    title: "Mano firme",
    pick: (s) => (s.holdsDone === undefined ? undefined : s.holdsDone),
    best: "max",
    format: (v) => `${v} notas largas enteras`,
    worth: (v) => v >= 3,
  },
  {
    key: "survivor",
    title: "Superviviente",
    pick: (s) => (s.livesLost === undefined || s.failed ? undefined : s.livesLost),
    best: "min",
    format: (v) => (v === 0 ? "sin perder vidas" : `solo ${v} ${v === 1 ? "vida perdida" : "vidas perdidas"}`),
  },
  { key: "butter", title: "Manos de mantequilla", pick: (s) => s.miss, best: "max", format: (v) => `${v} fallos`, playful: true, worth: (v) => v >= 5 },
];

/**
 * Premios entre varios jugadores. Solo hay premio si alguien destaca: con un
 * empate en cabeza no se da (salvo que solo haya un candidato).
 */
export function computeAwards(rows: { id: string; stats: RitmoSongStats | null }[], limit = 6): Award[] {
  const players = rows.filter((r): r is { id: string; stats: RitmoSongStats } => Boolean(r.stats));
  if (players.length < 2) return [];
  const out: Award[] = [];
  for (const rule of AWARD_RULES) {
    const scored = players
      .map((p) => ({ id: p.id, value: rule.pick(p.stats) }))
      .filter((p): p is { id: string; value: number } => typeof p.value === "number");
    if (scored.length < 2) continue;
    scored.sort((a, b) => (rule.best === "max" ? b.value - a.value : a.value - b.value));
    const [first, second] = scored;
    if (first.value === second.value) continue;
    if (rule.worth && !rule.worth(first.value)) continue;
    out.push({ key: rule.key, title: rule.title, value: rule.format(first.value), winner: first.id, playful: rule.playful });
  }
  // Las bromas al final.
  return out.sort((a, b) => Number(Boolean(a.playful)) - Number(Boolean(b.playful))).slice(0, limit);
}

/** Lo mejor de una sola persona en varias canciones (maraton en solitario). */
export function personalBests(rows: { id: string; label: string; stats: RitmoSongStats | null }[]) {
  const played = rows.filter((r): r is { id: string; label: string; stats: RitmoSongStats } => Boolean(r.stats));
  if (played.length < 2) return [];
  const pickBest = (pick: (s: RitmoSongStats) => number | undefined, min = false) => {
    let best: { label: string; value: number } | null = null;
    for (const row of played) {
      const value = pick(row.stats);
      if (typeof value !== "number") continue;
      if (!best || (min ? value < best.value : value > best.value)) best = { label: row.label, value };
    }
    return best;
  };
  const out: { key: AwardKey; title: string; value: string; where: string }[] = [];
  const top = pickBest((s) => (s.failed ? undefined : s.accuracy));
  if (top) out.push({ key: "sniper", title: "Tu mejor canción", value: `${top.value.toFixed(1)}%`, where: top.label });
  const combo = pickBest((s) => s.maxCombo);
  if (combo && combo.value > 0) out.push({ key: "unstoppable", title: "Combo más largo", value: `${combo.value}`, where: combo.label });
  const golden = pickBest((s) => s.maxPerfectStreak);
  if (golden && golden.value > 0) out.push({ key: "golden", title: "Racha de perfectos", value: `${golden.value}`, where: golden.label });
  const timing = pickBest((s) => s.avgOffset, true);
  if (timing) out.push({ key: "metronome", title: "Más preciso", value: `±${timing.value} ms`, where: timing.label });
  return out;
}
