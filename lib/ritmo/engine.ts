// Motor y render del modo Ritmo. No toca el DOM salvo el canvas que recibe:
// la interfaz (menus, HUD, resultados) vive en components/ritmo/RitmoGame.tsx.

import { readRitmoSync } from "@/lib/ritmo/sync";
import { takeAudio, type AudioProgress } from "@/lib/ritmo/audioFetch";
import type { RitmoChart, RitmoDifficulty, RitmoNote } from "@/lib/ritmoCharts";
import { getRitmoVolume, onRitmoVolume, volumeGain } from "@/lib/ritmo/volume";

export const HIT_WINDOWS = { perfect: 55, good: 105, ok: 155, miss: 195 };

export const KEY_TO_LANE: Record<string, number> = {
  ArrowLeft: 0,
  KeyD: 0,
  ArrowDown: 1,
  KeyF: 1,
  ArrowUp: 2,
  KeyJ: 2,
  ArrowRight: 3,
  KeyK: 3,
};

export const LANE_COLORS = ["#1ed760", "#f2f2f2", "#ffb020", "#7aa7ff"];

type JudgementKey = "perfect" | "good" | "ok" | "miss";

export const JUDGEMENTS: Record<JudgementKey, { label: string; color: string; pts: number; health: number }> = {
  perfect: { label: "PERFECTO", color: "#1ed760", pts: 300, health: 3.5 },
  good: { label: "BIEN", color: "#f2f2f2", pts: 200, health: 2.2 },
  ok: { label: "OK", color: "#ffb020", pts: 100, health: 1.5 },
  miss: { label: "FALLO", color: "#ff4b4b", pts: 0, health: -4.5 },
};

const START_HEALTH = 50;
/** Puntos por milisegundo de nota larga mantenida (por tiempo, no por fotograma). */
export const HOLD_POINTS_PER_MS = 0.18;
/** Bonus al terminar una nota larga entera. */
export const HOLD_END_POINTS = 120;
/** Soltar una nota larga en sus ultimos ms aun cuenta como entera. */
const HOLD_RELEASE_GRACE_MS = 130;
/** Lo que tarda la cabeza de una nota acertada en deslizarse al receptor. */
const HEAD_SLIDE_MS = 110;
const LANE_ANGLES = [Math.PI, Math.PI / 2, -Math.PI / 2, 0];
const SLANT = -0.2; // inclinacion del logo, solo para los rotulos
const BG = "#050505";
const GREEN = "#1ed760";
const COUNTDOWN_MS = 2400;
const FAIL_MS = 1100;
const FONT = "Inter, system-ui, sans-serif";
/** Pista en perspectiva (movil): ms que tarda una nota en llegar desde el horizonte a velocidad 1. */
const TRACK_LEAD_MS = 1400;
/** Escala de la pista en el horizonte: perspectiva suave para leer bien el tiempo. */
const TRACK_FAR_SCALE = 0.3;

/** flat: carriles rectos con flechas (PC). track: pista en perspectiva con discos (tactil). */
export type RitmoView = "flat" | "track";

export type RitmoState = "loading" | "idle" | "countdown" | "playing" | "paused" | "failing" | "ended";

export interface RitmoStats {
  score: number;
  combo: number;
  maxCombo: number;
  perfect: number;
  good: number;
  ok: number;
  miss: number;
  health: number;
  /** Vidas que quedan en una sala con vidas (0 si no hay vidas). */
  lives: number;
  /** Vidas perdidas en esta cancion. */
  livesLost: number;
  /** Perfectos seguidos ahora y la mejor racha. */
  perfectStreak: number;
  maxPerfectStreak: number;
  /** Aciertos no perfectos pulsados antes o despues de tiempo. */
  early: number;
  late: number;
  /** Suma del desvio (ms, en valor absoluto) de todos los aciertos. */
  offsetAbsSum: number;
  /** Notas largas mantenidas hasta el final y soltadas antes. */
  holdsDone: number;
  holdsDropped: number;
}

export interface RitmoHud extends RitmoStats {
  accuracy: number;
}

export interface RitmoResult extends RitmoHud {
  failed: boolean;
  noFail: boolean;
  difficulty: RitmoDifficulty;
  /** Parte de la cancion jugada, de 0 a 1. */
  progress: number;
  /** Velocidad de reproduccion: en la clasificacion multiplica los puntos. */
  rate: number;
  grade: "S" | "A" | "B" | "C" | "D" | "F";
  /** Puntos alcanzados al final de cada tramo de la cancion (RITMO_TIMELINE_BUCKETS). */
  timeline: number[];
}

/** Tramos en los que se guarda la evolucion de los puntos (igual que backend/ritmoPlay.js). */
export const RITMO_TIMELINE_BUCKETS = 20;

export interface RitmoOptions {
  difficulty: RitmoDifficulty;
  noFail: boolean;
  rate: number;
  speed: number;
  /** Ajuste de pulsacion (ms): se suma al tiempo con el que se juzga. */
  offset: number;
  /** Ajuste de imagen (ms): se suma al tiempo con el que se dibuja. */
  visualOffset: number;
  /** Vidas al empezar la cancion (salas online). 0 = sin vidas. */
  lives: number;
}

export interface RitmoCallbacks {
  onHud?: (hud: RitmoHud) => void;
  onFrame?: (ms: number, totalMs: number) => void;
  onState?: (state: RitmoState) => void;
  onEnd?: (result: RitmoResult) => void;
  /** Se ha perdido una vida y la barra se ha rellenado. */
  onLifeLost?: (livesLeft: number) => void;
  /** Juicio de una nota (indice en el chart): 0 perfecto, 1 bien, 2 ok, 3 fallo. */
  onJudge?: (note: number, kind: 0 | 1 | 2 | 3) => void;
  /** Pulsacion durante la cancion: carril y momento oido (ms, sin ajuste de pulsacion). La usa la calibracion. */
  onPress?: (lane: number, heardMs: number) => void;
}

interface PlayNote extends RitmoNote {
  hit: boolean;
  missed: boolean;
  holding: boolean;
  /** Milisegundos de la nota larga ya puntuados. */
  credited: number;
  /** Nota larga soltada antes de tiempo (rompe el combo). */
  dropped: boolean;
  /** Momento del acierto y distancia (ms) a la que estaba: la cabeza se desliza hasta el receptor. */
  hitAt: number;
  hitOffsetMs: number;
  /** Posicion de la nota en el chart. */
  index: number;
}

export interface Sprite {
  canvas: HTMLCanvasElement;
  dim: number;
}

interface Layout {
  key: string;
  W: number;
  H: number;
  lane: number;
  gap: number;
  highway: number;
  arrow: number;
  receptorY: number;
  x: number;
  discX: number;
  discY: number;
  discRadius: number;
  pxPerMs: number;
  /** Solo en la vista en perspectiva. */
  track?: TrackLayout;
}

interface TrackLayout {
  /** Ancho de la pista en la linea de toque y su borde izquierdo. */
  bw: number;
  x0: number;
  cx: number;
  hitY: number;
  /** Linea del horizonte (donde nacen las notas) y punto de fuga. */
  yFar: number;
  vy: number;
  zF: number;
  lead: number;
  /** Radio de una nota al llegar a la linea. */
  r0: number;
  /** Por encima de esta altura los toques no cuentan (HUD). */
  touchTop: number;
}

export function computeAccuracy(stats: RitmoStats) {
  const judged = stats.perfect + stats.good + stats.ok + stats.miss;
  if (judged === 0) return 100;
  return ((stats.perfect + stats.good * 0.75 + stats.ok * 0.45) / judged) * 100;
}

export function gradeFor(stats: RitmoStats): RitmoResult["grade"] {
  const acc = computeAccuracy(stats);
  if (acc >= 95) return "S";
  if (acc >= 90) return "A";
  if (acc >= 80) return "B";
  if (acc >= 70) return "C";
  return "D";
}

export function shade(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c * amount)));
  return `rgb(${f((n >> 16) & 255)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
}

function arrowPath(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(-r * 0.05, -r * 0.92);
  ctx.lineTo(-r * 0.05, -r * 0.4);
  ctx.lineTo(-r * 0.88, -r * 0.4);
  ctx.lineTo(-r * 0.88, r * 0.4);
  ctx.lineTo(-r * 0.05, r * 0.4);
  ctx.lineTo(-r * 0.05, r * 0.92);
  ctx.closePath();
}

function makeCanvas(size: number, dpr: number) {
  const c = document.createElement("canvas");
  c.width = Math.ceil(size * dpr);
  c.height = Math.ceil(size * dpr);
  const g = c.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { c, g };
}

// Flecha recta y plana; `lit` le da un degradado suave de luz desde arriba
// (antes llevaba una sombra dura desplazada que parecia un 3D raro).
export function makeArrowSprite(
  size: number,
  lane: number,
  dpr: number,
  style: { fill?: string; lit?: boolean; stroke?: string; strokeWidth?: number }
): Sprite {
  const dim = size * 1.5;
  const { c, g } = makeCanvas(dim, dpr);
  const r = size * 0.46;
  g.translate(dim / 2, dim / 2);
  g.lineJoin = "round";

  let fill: string | CanvasGradient | undefined = style.fill;
  if (style.fill && style.lit && style.fill.startsWith("#")) {
    const grad = g.createLinearGradient(0, -r, 0, r);
    grad.addColorStop(0, shade(style.fill, 1.22));
    grad.addColorStop(1, shade(style.fill, 0.8));
    fill = grad;
  }

  // El trazado se construye girado, pero se rellena sin giro: asi la luz del
  // degradado viene de arriba en los cuatro carriles.
  g.save();
  g.rotate(LANE_ANGLES[lane]);
  arrowPath(g, r);
  g.restore();
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (style.stroke) {
    g.lineWidth = style.strokeWidth || size * 0.08;
    g.strokeStyle = style.stroke;
    g.stroke();
  }
  return { canvas: c, dim };
}

const NOTE_STYLE = (c: string) => ({ fill: c, lit: true, stroke: "rgba(0,0,0,0.5)" });
const RECEPTOR_ON_STYLE = (c: string) => ({ fill: c, lit: true, stroke: "#ffffff" });

/** Flechas de un carril pequeno (mini-carriles de los rivales): mismas que el juego. */
export function makeLaneSprites(size: number, dpr: number) {
  const note: Sprite[] = [];
  const receptor: Sprite[] = [];
  const receptorOn: Sprite[] = [];
  for (let lane = 0; lane < 4; lane++) {
    const c = LANE_COLORS[lane];
    note.push(makeArrowSprite(size, lane, dpr, NOTE_STYLE(c)));
    receptor.push(makeArrowSprite(size, lane, dpr, { fill: "rgba(255,255,255,0.035)", stroke: "#3a3a3a", strokeWidth: size * 0.07 }));
    receptorOn.push(makeArrowSprite(size, lane, dpr, RECEPTOR_ON_STYLE(c)));
  }
  return { note, receptor, receptorOn };
}

function makeGlowSprite(size: number, color: string, dpr: number): Sprite {
  const { c, g } = makeCanvas(size, dpr);
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, color);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return { canvas: c, dim: size };
}

/** Nota de la pista en perspectiva: un vinilo del color del carril, tumbado y con canto. */
function makeVinylSprite(radius: number, color: string, dpr: number): Sprite {
  // Vinilo negro tumbado: surcos finos, aro y etiqueta del color del carril.
  const dim = radius * 2.3;
  const { c, g } = makeCanvas(dim, dpr);
  const cx = dim / 2;
  const ry = radius * 0.58;
  const th = radius * 0.16;
  const cy = dim / 2 - th / 2;
  const ring = (k: number) => {
    g.beginPath();
    g.ellipse(cx, cy, radius * k, ry * k, 0, 0, Math.PI * 2);
  };
  // Canto: negro con un filo del color del carril.
  g.fillStyle = "#050505";
  g.beginPath();
  g.ellipse(cx, cy + th, radius, ry, 0, 0, Math.PI);
  g.lineTo(cx - radius, cy);
  g.ellipse(cx, cy, radius, ry, 0, Math.PI, 0, true);
  g.fill();
  g.strokeStyle = shade(color, 0.7);
  g.globalAlpha = 0.9;
  g.lineWidth = Math.max(1, radius * 0.045);
  g.beginPath();
  g.ellipse(cx, cy + th, radius, ry, 0, 0.08, Math.PI - 0.08);
  g.stroke();
  g.globalAlpha = 1;
  // Cara: negro con un poco de volumen.
  const face = g.createLinearGradient(cx, cy - ry, cx, cy + ry);
  face.addColorStop(0, "#2a2a2e");
  face.addColorStop(0.5, "#121214");
  face.addColorStop(1, "#060607");
  g.fillStyle = face;
  ring(1);
  g.fill();
  // Surcos.
  g.lineWidth = Math.max(0.6, radius * 0.018);
  for (let i = 0; i < 9; i++) {
    g.strokeStyle = i % 3 === 0 ? "rgba(255,255,255,0.13)" : "rgba(255,255,255,0.06)";
    ring(0.5 + i * 0.052);
    g.stroke();
  }
  // Aro exterior del carril.
  g.strokeStyle = color;
  g.lineWidth = Math.max(1.5, radius * 0.08);
  ring(0.955);
  g.stroke();
  // Brillo especular en diagonal sobre los surcos.
  g.save();
  ring(0.94);
  g.clip();
  const spec = g.createLinearGradient(cx - radius, cy - ry, cx + radius, cy + ry);
  spec.addColorStop(0.25, "rgba(255,255,255,0)");
  spec.addColorStop(0.42, "rgba(255,255,255,0.22)");
  spec.addColorStop(0.5, "rgba(255,255,255,0.04)");
  spec.addColorStop(0.62, "rgba(255,255,255,0.14)");
  spec.addColorStop(0.75, "rgba(255,255,255,0)");
  g.fillStyle = spec;
  g.fillRect(cx - radius, cy - ry, radius * 2, ry * 2);
  g.restore();
  // Etiqueta del color del carril.
  const label = g.createRadialGradient(cx - radius * 0.08, cy - ry * 0.12, 0, cx, cy, radius * 0.42);
  label.addColorStop(0, shade(color, 1.25));
  label.addColorStop(1, shade(color, 0.85));
  g.fillStyle = label;
  ring(0.42);
  g.fill();
  g.strokeStyle = "rgba(0,0,0,0.35)";
  g.lineWidth = Math.max(0.8, radius * 0.02);
  ring(0.3);
  g.stroke();
  // Agujero central.
  g.fillStyle = "#050505";
  ring(0.07);
  g.fill();
  return { canvas: c, dim };
}

function makeDiscSprite(radius: number, dpr: number, font: string): Sprite {
  const dim = radius * 2;
  const { c, g } = makeCanvas(dim, dpr);
  const cx = radius;
  g.fillStyle = "#0b0b0b";
  g.beginPath();
  g.arc(cx, cx, radius, 0, Math.PI * 2);
  g.fill();

  for (let i = 0; i < 22; i++) {
    const rr = radius * (0.38 + (i / 22) * 0.6);
    g.strokeStyle = i % 4 === 0 ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.025)";
    g.lineWidth = 1;
    g.beginPath();
    g.arc(cx, cx, rr, 0, Math.PI * 2);
    g.stroke();
  }

  // Brillo diagonal: al girar el disco se nota la rotacion.
  const sheen = g.createLinearGradient(0, 0, dim, dim);
  sheen.addColorStop(0.3, "rgba(255,255,255,0)");
  sheen.addColorStop(0.5, "rgba(255,255,255,0.06)");
  sheen.addColorStop(0.7, "rgba(255,255,255,0)");
  g.fillStyle = sheen;
  g.beginPath();
  g.arc(cx, cx, radius, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = GREEN;
  g.beginPath();
  g.arc(cx, cx, radius * 0.32, 0, Math.PI * 2);
  g.fill();

  g.save();
  g.translate(cx, cx);
  g.transform(1, 0, SLANT, 1, 0, 0);
  g.font = `italic 900 ${Math.round(radius * 0.34)}px ${font}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#04130a";
  g.fillText("F", radius * 0.01, radius * 0.02);
  g.restore();

  g.fillStyle = BG;
  g.beginPath();
  g.arc(cx, cx, radius * 0.035, 0, Math.PI * 2);
  g.fill();
  return { canvas: c, dim };
}

const freshStats = (lives = 0): RitmoStats => ({
  score: 0,
  combo: 0,
  maxCombo: 0,
  perfect: 0,
  good: 0,
  ok: 0,
  miss: 0,
  health: START_HEALTH,
  lives,
  livesLost: 0,
  perfectStreak: 0,
  maxPerfectStreak: 0,
  early: 0,
  late: 0,
  offsetAbsSum: 0,
  holdsDone: 0,
  holdsDropped: 0,
});

/**
 * Maxima puntuacion posible de una dificultad: todo perfecto con el combo al
 * maximo y todas las notas largas mantenidas. El servidor aplica la misma
 * formula (backend/ritmoPlay.js) para rechazar puntuaciones imposibles.
 */
export function maxScoreFor(notes: RitmoNote[]) {
  let total = 0;
  notes.forEach((note, i) => {
    total += JUDGEMENTS.perfect.pts + Math.min(i + 1, 50) * 5;
    if (note.sustain > 0) total += Math.floor(note.sustain * HOLD_POINTS_PER_MS) + HOLD_END_POINTS;
  });
  return total;
}

export interface RitmoDiscMotion {
  /** Velocidad de giro relativa: 1 = la de la cancion, 0 = parado. */
  speed: number;
  /** 1 justo en un beat, cae a 0 enseguida. */
  pulse: number;
  low: boolean;
  /** 1 justo al pulsar cualquier carril, cae a 0 en ~0,25 s. */
  press: number;
}

// El detector de beats del servidor tiembla: en una cancion a ~123 BPM da
// saltos de 418 a 558 ms en vez de un pulso regular, y el fondo parpadeaba a
// destiempo. Cada beat se recoloca con un ajuste lineal de sus vecinos
// (+-SMOOTH beats): desaparece el temblor y se siguen los cambios de tempo
// reales de la cancion.
const SMOOTH = 6;
function steadyBeats(raw: number[]): number[] {
  if (raw.length < SMOOTH * 2) return raw;
  return raw.map((_, i) => {
    const from = Math.max(0, i - SMOOTH);
    const to = Math.min(raw.length - 1, i + SMOOTH);
    const n = to - from + 1;
    let mk = 0;
    let mt = 0;
    for (let k = from; k <= to; k++) {
      mk += k;
      mt += raw[k];
    }
    mk /= n;
    mt /= n;
    let num = 0;
    let den = 0;
    for (let k = from; k <= to; k++) {
      num += (k - mk) * (raw[k] - mt);
      den += (k - mk) ** 2;
    }
    return Math.round(mt + (num / den) * (i - mk));
  });
}

export class RhythmEngine {
  state: RitmoState = "loading";
  /** El disco lo pinta otra capa (el disco 3D): fondo transparente y sin disco 2D. */
  externalDisc = false;
  /** Vista de la pista: la cambia la pantalla segun el dispositivo (ver setView). */
  view: RitmoView = "flat";
  private lastPressAt = -Infinity;
  chart: RitmoChart | null = null;
  stats: RitmoStats = freshStats();
  options: RitmoOptions = { difficulty: "hard", noFail: false, rate: 1, speed: 1, offset: readRitmoSync().input, visualOffset: readRitmoSync().visual, lives: 0 };

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cb: RitmoCallbacks;

  private audioCtx: AudioContext | null = null;
  // Volumen de Ritmo (lib/ritmo/volume.ts): cancion -> gain -> altavoces.
  private gainNode: GainNode | null = null;
  private stopVolume: (() => void) | null = null;
  private audioBuffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private ctxStartTime = 0;
  private songOffsetSec = 0;
  private currentRate = 1;

  private countdownEnd = 0;
  private failStart = 0;
  private rafId = 0;
  private lastFrame = 0;
  private destroyed = false;

  private notes: PlayNote[] = [];
  private pressed = [false, false, false, false];
  private laneFlash = [0, 0, 0, 0];
  private rings: { x: number; y: number; life: number; color: string; size: number }[] = [];
  /** Luz que sube por el carril tras un acierto (vista en perspectiva). */
  private packets: { lane: number; life: number }[] = [];
  private particles: { x: number; y: number; vx: number; vy: number; life: number; color: string; size?: number; decay?: number }[] = [];
  private frameDt = 0;
  private timeline: number[] = [];
  private judgement: { key: JudgementKey | ""; timer: number; scale: number } = { key: "", timer: 0, scale: 1 };
  private beatIndex = 0;
  private pulseBeats: number[] = [];
  private beatPulse = 0;
  private discAngle = 0;
  private discSpeed = 0;

  private width = 0;
  private height = 0;
  private dpr = 1;
  // Farreo carga Inter con next/font (nombre con hash): se toma la fuente real del canvas.
  private font = FONT;
  private sprites: { note: Sprite[]; receptor: Sprite[]; receptorOn: Sprite[]; glow: Sprite[]; disc: Sprite | null } | null = null;
  private layoutCache: Layout | null = null;

  constructor(canvas: HTMLCanvasElement, callbacks: RitmoCallbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.cb = callbacks;
    this.loop = this.loop.bind(this);
  }

  // --- Carga ------------------------------------------------------------

  /** Descarga y decodifica el audio. El chart llega aparte con setChart. */
  async loadAudio(url: string, signal?: AbortSignal, onProgress?: AudioProgress) {
    const data = await takeAudio(url, signal, onProgress);
    if (this.destroyed) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new AudioCtx();
    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = volumeGain(getRitmoVolume());
    this.gainNode.connect(this.audioCtx.destination);
    this.stopVolume?.();
    this.stopVolume = onRitmoVolume((volume) => {
      if (this.gainNode && this.audioCtx) this.gainNode.gain.setTargetAtTime(volumeGain(volume), this.audioCtx.currentTime, 0.02);
    });
    this.audioBuffer = await this.audioCtx.decodeAudioData(data);
    this.becomeReady();
  }

  setChart(chart: RitmoChart) {
    this.chart = chart;
    this.pulseBeats = steadyBeats(chart.beatsMs || []);
    this.becomeReady();
  }

  private becomeReady() {
    if (!this.chart || !this.audioBuffer || this.destroyed) return;
    this.prepare();
    this.state = "idle";
    this.cb.onState?.(this.state);
    this.startLoop();
  }

  noteCounts(): Partial<Record<RitmoDifficulty, number>> {
    if (!this.chart) return {};
    const out: Partial<Record<RitmoDifficulty, number>> = {};
    for (const [key, value] of Object.entries(this.chart.difficulties)) {
      out[key as RitmoDifficulty] = value.player.length;
    }
    return out;
  }

  setOptions(patch: Partial<RitmoOptions>) {
    const prev = this.options;
    this.options = { ...prev, ...patch };
    if (patch.difficulty && patch.difficulty !== prev.difficulty && this.state === "idle") this.prepare();
  }

  private prepare() {
    const data = this.chart!.difficulties[this.options.difficulty];
    this.notes = data.player.map((n, index) => ({
      ...n,
      hit: false,
      missed: false,
      holding: false,
      credited: 0,
      dropped: false,
      hitAt: 0,
      hitOffsetMs: 0,
      index,
    }));
    this.stats = freshStats(this.options.lives);
    this.timeline = [];
    this.judgement = { key: "", timer: 0, scale: 1 };
    this.beatIndex = 0;
    this.beatPulse = 0;
    this.particles = [];
    this.rings = [];
    this.laneFlash.fill(0);
    this.emitHud();
  }

  /** Para el audio, el bucle y libera el AudioContext. */
  destroy() {
    this.destroyed = true;
    this.stopSource();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.stopVolume?.();
    this.stopVolume = null;
    this.gainNode = null;
    void this.audioCtx?.close().catch(() => undefined);
    this.audioCtx = null;
  }

  // --- Tiempo de la cancion ---------------------------------------------

  private songSec() {
    // En la cuenta atras el audio ya esta programado: el tiempo sale negativo
    // y con el mismo reloj que despues, sin salto al empezar.
    if ((this.state === "playing" || this.state === "countdown") && this.audioCtx) {
      return this.songOffsetSec + (this.audioCtx.currentTime - this.ctxStartTime) * this.currentRate;
    }
    if (this.state === "paused" || this.state === "failing" || this.state === "ended") return this.songOffsetSec;
    return 0;
  }

  // currentTime va por delante de lo que suena por los altavoces (40-60 ms en
  // Windows, mucho mas con Bluetooth).
  private outputLatencyMs() {
    return ((this.audioCtx?.outputLatency || 0) + (this.audioCtx?.baseLatency || 0)) * 1000;
  }

  // Momento de la cancion que se esta OYENDO (no el del reloj del audio, que va
  // por delante); si no, las flechas llegan antes que el sonido.
  private heardMs() {
    return this.songSec() * 1000 - this.outputLatencyMs();
  }

  // Tiempo con el que se juzgan las pulsaciones (ajuste de pulsacion).
  private songMs() {
    return this.heardMs() + this.options.offset;
  }

  // Tiempo con el que se dibujan flechas y pulso (ajuste de imagen).
  private renderMs() {
    return this.heardMs() + this.options.visualOffset;
  }

  durationMs() {
    return this.chart ? this.chart.durationMs : 0;
  }

  discMotion(): RitmoDiscMotion {
    return {
      speed: this.discSpeed,
      pulse: this.beatPulse,
      // Sin muerte no hay peligro: nada de tono rojo.
      low: (!this.options.noFail && this.stats.health < 25 && this.state === "playing") || this.state === "failing",
      press: Math.max(0, 1 - (performance.now() - this.lastPressAt) / 250),
    };
  }

  private stopSource() {
    if (!this.source) return;
    this.source.onended = null;
    try {
      this.source.stop();
    } catch {
      /* ya parado */
    }
    this.source.disconnect();
    this.source = null;
  }

  private playFrom(offsetSec: number, delaySec = 0) {
    const ctx = this.audioCtx!;
    const buffer = this.audioBuffer!;
    this.stopSource();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = this.currentRate;
    src.connect(this.gainNode ?? ctx.destination);
    this.songOffsetSec = Math.max(0, Math.min(offsetSec, buffer.duration));
    this.ctxStartTime = ctx.currentTime + delaySec;
    src.onended = () => {
      if (this.state === "playing" && this.songSec() >= buffer.duration - 0.15) this.finish(false);
    };
    src.start(this.ctxStartTime, this.songOffsetSec);
    this.source = src;
  }

  // --- Flujo de partida ---------------------------------------------------

  /**
   * Desbloquea el audio. Llamarlo desde un clic o una tecla: sin un gesto del
   * usuario el navegador puede dejar el AudioContext parado.
   */
  unlockAudio() {
    if (this.audioCtx?.state === "suspended") void this.audioCtx.resume().catch(() => undefined);
  }

  /**
   * Empieza la cancion tras la cuenta atras. En salas online se pasa el tiempo
   * que falta hasta el arranque comun, para que todos empiecen a la vez; si
   * ya ha pasado (negativo), la cancion entra por donde va la de los demas.
   * `fromMs` empieza mas adelante (la calibracion se salta la intro sin
   * flechas): las notas anteriores no se juegan ni cuentan como fallos.
   */
  async start(countdownMs = COUNTDOWN_MS, fromMs = 0) {
    if (!this.audioBuffer || !this.audioCtx || !this.chart) return;
    const targetAt = performance.now() + countdownMs;
    if (this.audioCtx.state === "suspended") await this.audioCtx.resume();
    if (this.destroyed) return;
    this.stopSource();
    this.prepare();
    if (fromMs > 0) this.notes = this.notes.filter((n) => n.t >= fromMs);
    this.currentRate = this.options.rate;
    this.state = "countdown";
    // El audio se programa ya para el final de la cuenta atras: antes se
    // lanzaba al acabarla y las flechas daban un salto al cambiar de reloj.
    // El tiempo se mide despues de desbloquear el audio, que puede tardar.
    const remainingMs = targetAt - performance.now();
    const delayMs = Math.max(0, remainingMs);
    const lateSec = remainingMs < 0 ? (-remainingMs / 1000) * this.currentRate : 0;
    this.playFrom(fromMs / 1000 + lateSec, delayMs / 1000);
    this.countdownEnd = performance.now() + delayMs;
    this.cb.onState?.(this.state);
    this.startLoop();
  }

  pause() {
    if (this.state !== "playing") return;
    this.songOffsetSec = this.songSec();
    this.stopSource();
    this.state = "paused";
    this.pressed.fill(false);
    this.cb.onState?.(this.state);
  }

  async resume() {
    if (this.state !== "paused" || !this.audioCtx) return;
    if (this.audioCtx.state === "suspended") await this.audioCtx.resume();
    this.state = "playing";
    this.playFrom(this.songOffsetSec);
    this.cb.onState?.(this.state);
    this.startLoop();
  }

  toMenu() {
    if (!this.chart || !this.audioBuffer) return;
    this.stopSource();
    this.state = "idle";
    this.prepare();
    this.cb.onState?.(this.state);
    this.startLoop();
  }

  // Sin vida: el disco se frena como un vinilo al apagar el plato.
  private fail() {
    this.songOffsetSec = this.songSec();
    this.state = "failing";
    this.failStart = performance.now();
    this.pressed.fill(false);
    if (this.source && this.audioCtx) {
      const t = this.audioCtx.currentTime;
      const rate = this.source.playbackRate;
      rate.cancelScheduledValues(t);
      rate.setValueAtTime(this.currentRate, t);
      rate.linearRampToValueAtTime(0.05, t + FAIL_MS / 1000);
      this.source.onended = null;
    }
    this.cb.onState?.(this.state);
  }

  private finish(failed: boolean) {
    this.stopSource();
    if (!failed && this.audioBuffer) this.songOffsetSec = this.audioBuffer.duration;
    this.state = "ended";
    this.cb.onState?.(this.state);
    this.cb.onEnd?.({
      ...this.stats,
      failed,
      noFail: this.options.noFail,
      difficulty: this.options.difficulty,
      progress: Math.min(1, (this.songOffsetSec * 1000) / Math.max(1, this.durationMs())),
      rate: this.currentRate,
      accuracy: computeAccuracy(this.stats),
      grade: failed ? "F" : gradeFor(this.stats),
      timeline: this.closedTimeline(),
    });
  }

  private recordTimeline(songMs: number) {
    const total = this.durationMs();
    if (!total) return;
    const bucket = Math.max(0, Math.min(RITMO_TIMELINE_BUCKETS - 1, Math.floor((songMs / total) * RITMO_TIMELINE_BUCKETS)));
    const tl = this.timeline;
    for (let b = tl.length; b < bucket; b++) tl[b] = b > 0 ? tl[b - 1] : 0;
    tl[bucket] = Math.max(tl[bucket] ?? 0, this.stats.score);
  }

  private closedTimeline() {
    const tl = [...this.timeline];
    for (let b = tl.length; b < RITMO_TIMELINE_BUCKETS; b++) tl[b] = this.stats.score;
    tl[RITMO_TIMELINE_BUCKETS - 1] = this.stats.score;
    return tl;
  }

  // --- Entrada ---------------------------------------------------------

  /**
   * `lagMs`: tiempo desde que ocurrio el toque/tecla hasta ahora (event.timeStamp).
   * Se descuenta para juzgar el momento real del gesto; las ventanas son las mismas.
   */
  press(lane: number, lagMs = 0) {
    if (this.state === "failing") return;
    this.pressed[lane] = true;
    this.lastPressAt = performance.now();
    this.laneFlash[lane] = Math.max(this.laneFlash[lane], 0.6);
    if (this.state !== "playing") return;

    const now = this.songMs() - Math.max(0, Math.min(100, lagMs)) * this.currentRate;
    this.cb.onPress?.(lane, now - this.options.offset);
    let best: PlayNote | null = null;
    let bestDiff = Infinity;
    for (const n of this.notes) {
      if (n.hit || n.missed || n.lane !== lane) continue;
      const diff = Math.abs(n.t - now);
      if (diff <= HIT_WINDOWS.ok && diff < bestDiff) {
        bestDiff = diff;
        best = n;
      }
      if (n.t - now > HIT_WINDOWS.ok) break;
    }
    if (best) {
      best.hitAt = performance.now();
      // Distancia en tiempo de imagen: es la que se ve en pantalla.
      best.hitOffsetMs = best.t - this.renderMs();
      // Positivo: se ha pulsado antes de tiempo.
      this.registerHit(best, bestDiff, best.t - now);
    }
  }

  release(lane: number) {
    this.pressed[lane] = false;
    if (this.state !== "playing") {
      // En pausa o al terminar no se castiga: solo se deja de mantener.
      for (const n of this.notes) if (n.holding && n.lane === lane) n.holding = false;
      return;
    }
    const songMs = this.songMs();
    for (const n of this.notes) {
      if (!n.holding || n.lane !== lane) continue;
      n.holding = false;
      if (n.t + n.sustain - songMs <= HOLD_RELEASE_GRACE_MS) {
        // Soltada en el ultimo momento: cuenta como entera.
        this.completeHold(n);
      } else {
        // Soltada antes de tiempo: el resto de la estela se apaga y se pierde el combo.
        n.dropped = true;
        this.stats.holdsDropped++;
        n.credited = Math.max(n.credited, songMs - n.t);
        if (this.stats.combo > 0) {
          this.stats.combo = 0;
          this.judgement = { key: "miss", timer: 0.7, scale: 1.05 };
        }
      }
      this.emitHud();
    }
  }

  private completeHold(n: PlayNote) {
    const gained = Math.floor(n.sustain * HOLD_POINTS_PER_MS) - Math.floor(n.credited * HOLD_POINTS_PER_MS);
    if (gained > 0) this.stats.score += gained;
    n.credited = n.sustain;
    n.holding = false;
    this.stats.score += HOLD_END_POINTS;
    this.stats.holdsDone++;
  }

  // Chispas pequenas que suben desde el receptor mientras se mantiene una nota.
  private spawnHoldSpark(lane: number) {
    const L = this.layout();
    const x = this.laneX(L, lane) + (Math.random() - 0.5) * L.lane * 0.3;
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.1;
    const v = 60 + Math.random() * 110;
    this.particles.push({
      x,
      y: L.receptorY + L.arrow * 0.15,
      vx: Math.cos(a) * v,
      vy: -Math.abs(Math.sin(a) * v),
      life: 1,
      color: Math.random() < 0.35 ? "#ffffff" : LANE_COLORS[lane],
      size: 2 + Math.random() * 1.6,
      decay: 2.6 + Math.random(),
    });
  }

  private changeHealth(delta: number) {
    this.stats.health = Math.max(0, Math.min(100, this.stats.health + delta));
  }

  private registerHit(note: PlayNote, absDiff: number, signedDiff = 0) {
    note.hit = true;
    let key: JudgementKey = "ok";
    if (absDiff <= HIT_WINDOWS.perfect) key = "perfect";
    else if (absDiff <= HIT_WINDOWS.good) key = "good";
    const j = JUDGEMENTS[key];
    this.cb.onJudge?.(note.index, key === "perfect" ? 0 : key === "good" ? 1 : 2);
    this.stats[key as "perfect" | "good" | "ok"]++;
    this.stats.combo++;
    this.stats.maxCombo = Math.max(this.stats.maxCombo, this.stats.combo);
    this.stats.offsetAbsSum += absDiff;
    if (key === "perfect") {
      this.stats.perfectStreak++;
      this.stats.maxPerfectStreak = Math.max(this.stats.maxPerfectStreak, this.stats.perfectStreak);
    } else {
      this.stats.perfectStreak = 0;
      if (signedDiff > 0) this.stats.early++;
      else this.stats.late++;
    }
    this.stats.score += j.pts + Math.min(this.stats.combo, 50) * 5;
    this.changeHealth(j.health);
    if (note.sustain > 0) note.holding = true;
    this.judgement = { key, timer: 1, scale: 1.3 };
    this.laneFlash[note.lane] = 1;

    const L = this.layout();
    const x = this.laneX(L, note.lane);
    const color = LANE_COLORS[note.lane];
    this.rings.push({ x, y: L.receptorY, life: 1, color, size: L.arrow });
    if (L.track) this.packets.push({ lane: note.lane, life: 1 });
    if (key === "perfect") this.spawnParticles(x, L.receptorY, color);
    this.emitHud();
  }

  private registerMiss(note: PlayNote) {
    this.cb.onJudge?.(note.index, 3);
    this.stats.miss++;
    this.stats.combo = 0;
    this.stats.perfectStreak = 0;
    this.changeHealth(JUDGEMENTS.miss.health);
    this.judgement = { key: "miss", timer: 1, scale: 1.15 };
    if (this.stats.health <= 0 && !this.options.noFail) {
      // Con vidas: se pierde una, la barra se rellena y se sigue jugando.
      if (this.stats.lives > 1) {
        this.stats.lives--;
        this.stats.livesLost++;
        this.stats.health = START_HEALTH;
        this.cb.onLifeLost?.(this.stats.lives);
      } else {
        if (this.stats.lives === 1) {
          this.stats.lives = 0;
          this.stats.livesLost++;
        }
        this.emitHud();
        this.fail();
        return;
      }
    }
    this.emitHud();
  }

  private emitHud() {
    this.cb.onHud?.({ ...this.stats, accuracy: computeAccuracy(this.stats) });
  }

  private spawnParticles(x: number, y: number, color: string) {
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 120 + Math.random() * 260;
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, color });
    }
  }

  // --- Bucle ----------------------------------------------------------

  private startLoop() {
    if (this.rafId || this.destroyed) return;
    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private loop(now: number) {
    this.rafId = 0;
    if (this.destroyed) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.frameDt = dt;

    if (this.state === "countdown" && this.audioCtx && this.audioCtx.currentTime >= this.ctxStartTime) {
      this.state = "playing";
      this.cb.onState?.(this.state);
    }
    if (this.state === "failing" && now - this.failStart >= FAIL_MS) this.finish(true);

    if (this.state === "playing") this.update();
    this.tick(dt);
    this.render(this.renderMs());
    this.cb.onFrame?.(Math.max(0, this.heardMs()), this.durationMs());

    if (this.state !== "paused" && this.state !== "ended") {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  private update() {
    const songMs = this.songMs();
    // El pulso es imagen: va con el ajuste de imagen.
    const heardMs = this.renderMs();
    const beats = this.pulseBeats;
    while (this.beatIndex < beats.length && beats[this.beatIndex] <= heardMs) {
      this.beatPulse = 1;
      this.beatIndex++;
    }

    let hudDirty = false;
    for (const n of this.notes) {
      if (!n.hit && !n.missed && songMs - n.t > HIT_WINDOWS.miss) {
        n.missed = true;
        this.registerMiss(n);
        if (this.state !== "playing") return;
      }
      if (n.holding) {
        // Por tiempo de cancion: igual a 60 que a 144 fotogramas por segundo.
        const end = n.t + n.sustain;
        const heldMs = Math.max(0, Math.min(songMs, end) - n.t);
        const gained = Math.floor(heldMs * HOLD_POINTS_PER_MS) - Math.floor(n.credited * HOLD_POINTS_PER_MS);
        if (gained > 0) {
          this.stats.score += gained;
          hudDirty = true;
        }
        n.credited = Math.max(n.credited, heldMs);
        if (songMs >= end) {
          this.completeHold(n);
          hudDirty = true;
        } else {
          this.laneFlash[n.lane] = Math.max(this.laneFlash[n.lane], 0.7);
          // Unas 18 chispas por segundo, independiente de los fps.
          if (songMs >= n.t && Math.random() < this.frameDt * 18) this.spawnHoldSpark(n.lane);
        }
      }
      if (n.t - songMs > HIT_WINDOWS.miss) break;
    }
    if (hudDirty) this.emitHud();
    this.recordTimeline(songMs);
  }

  // Las animaciones dependen del tiempo real, no de los fotogramas por segundo.
  private tick(dt: number) {
    const fade = Math.pow(0.0005, dt);
    for (let i = 0; i < 4; i++) this.laneFlash[i] *= this.pressed[i] ? 1 : fade;
    this.beatPulse *= Math.pow(0.0004, dt);
    if (this.judgement.timer > 0) {
      this.judgement.timer -= dt * 1.6;
      this.judgement.scale = 1 + (this.judgement.scale - 1) * Math.pow(0.0001, dt);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].life -= dt * 3.2;
      if (this.rings[i].life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.packets.length - 1; i >= 0; i--) {
      this.packets[i].life -= dt * 2.4;
      if (this.packets[i].life <= 0) this.packets.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.02, dt);
      p.vy *= Math.pow(0.02, dt);
      p.life -= dt * (p.decay ?? 2.4);
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    let target = 0;
    if (this.state === "playing") target = this.currentRate;
    else if (this.state === "idle" || this.state === "countdown") target = 0.35;
    const blend = this.state === "failing" ? Math.pow(0.02, dt) : Math.pow(0.001, dt);
    this.discSpeed = target + (this.discSpeed - target) * blend;
    this.discAngle += dt * this.discSpeed * Math.PI * 0.9;
  }

  // --- Layout y sprites ---------------------------------------------------

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.dpr = Math.min(2, dpr);
    this.font = window.getComputedStyle(this.canvas).fontFamily || FONT;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.sprites = null;
    this.layoutCache = null;
    this.render(this.renderMs());
  }

  /** Cambia entre carriles rectos (PC) y pista en perspectiva (tactil). */
  setView(view: RitmoView) {
    if (view === this.view) return;
    this.view = view;
    this.sprites = null;
    this.layoutCache = null;
    this.render(this.renderMs());
  }

  /**
   * Carril bajo un punto de la pantalla (coordenadas del canvas en px CSS), o -1.
   * En la pista en perspectiva cada carril es una columna entera, mucho mas alta
   * que la plataforma que se ve: los pulgares pueden tocar mas arriba.
   */
  laneAt(x: number, y: number) {
    if (!this.width) return -1;
    const L = this.layout();
    const T = L.track;
    if (T) {
      if (y < T.touchTop) return -1;
      return Math.max(0, Math.min(3, Math.floor((x - T.x0) / (T.bw / 4))));
    }
    return Math.max(0, Math.min(3, Math.floor((x - L.x + L.gap / 2) / (L.lane + L.gap))));
  }

  /**
   * Carriles que cubre un dedo de radio `radius` (px CSS) centrado en (x, y):
   * pisando la raya entre dos carriles se pulsan los dos. Vacio fuera de la pista.
   * `radius` se acota entre el 15 % y el 40 % del ancho de un carril (0: sin dato);
   * `slack` lo amplia (fraccion del carril) para decidir que carriles se mantienen.
   */
  lanesAt(x: number, y: number, radius: number, slack = 0): number[] {
    const center = this.laneAt(x, y);
    if (center < 0) return [];
    const L = this.layout();
    const T = L.track;
    const width = T ? T.bw / 4 : L.lane + L.gap;
    const left = T ? T.x0 : L.x - L.gap / 2;
    // Sin tamaño de dedo (la pantalla no lo da): uno tipico, ~22 % del carril.
    const r = radius > 0 ? Math.max(width * 0.15, Math.min(width * 0.4, radius)) : width * 0.22;
    // slack: margen extra (fraccion del carril) para no soltar al deslizar por la raya.
    const reach = r + width * slack;
    const from = Math.max(0, Math.min(3, Math.floor((x - reach - left) / width)));
    const to = Math.max(0, Math.min(3, Math.floor((x + reach - left) / width)));
    const lanes: number[] = [];
    for (let lane = Math.min(from, center); lane <= Math.max(to, center); lane++) lanes.push(lane);
    return lanes;
  }

  private layout(): Layout {
    const key = `${this.width}x${this.height}:${this.options.speed}:${this.view}`;
    if (this.layoutCache && this.layoutCache.key === key) return this.layoutCache;
    const W = this.width;
    const H = this.height;
    if (this.view === "track") return (this.layoutCache = this.trackLayout(key, W, H));
    const side = Math.max(16, W * 0.05);
    const lane = Math.max(34, Math.min(88, Math.min(W - side * 2, 440) / 4.42, H * 0.14));
    const gap = lane * 0.14;
    const highway = lane * 4 + gap * 3;
    this.layoutCache = {
      key,
      W,
      H,
      lane,
      gap,
      highway,
      arrow: lane * 0.86,
      // Hueco para el HUD de arriba.
      receptorY: Math.max(H * 0.16, 64 + lane * 0.85),
      x: (W - highway) / 2,
      discX: W / 2,
      discY: H * 0.56,
      discRadius: Math.min(H * 0.34, W * 0.42),
      pxPerMs: 0.36 * this.options.speed * (H / 580),
    };
    return this.layoutCache;
  }

  private trackLayout(key: string, W: number, H: number): Layout {
    const land = W > H * 1.2;
    const bw = land ? Math.min(W * 0.6, 560) : Math.min(W - 24, 520);
    const hitY = land ? H - Math.max(84, H * 0.24) : H - Math.max(150, H * 0.19);
    const yFar = land ? Math.max(44, H * 0.13) : Math.max(150, H * 0.22);
    const vy = (yFar - hitY * TRACK_FAR_SCALE) / (1 - TRACK_FAR_SCALE);
    const lane = bw / 4;
    const r0 = Math.min(lane * 0.36, land ? 40 : 36);
    return {
      key,
      W,
      H,
      lane,
      gap: 0,
      highway: bw,
      arrow: r0 * 2,
      receptorY: hitY,
      x: (W - bw) / 2,
      discX: W / 2,
      discY: yFar,
      discRadius: Math.min(W * 0.26, H * 0.2),
      pxPerMs: 0,
      track: {
        bw,
        x0: (W - bw) / 2,
        cx: W / 2,
        hitY,
        yFar,
        vy,
        zF: 1 / TRACK_FAR_SCALE - 1,
        lead: TRACK_LEAD_MS / Math.max(0.5, this.options.speed),
        r0,
        touchTop: land ? H * 0.18 : H * 0.16,
      },
    };
  }

  private laneX(L: Layout, lane: number) {
    return L.x + lane * (L.lane + L.gap) + L.lane / 2;
  }

  private buildSprites() {
    const L = this.layout();
    const dpr = this.dpr;
    const size = L.arrow;
    const sp = { note: [] as Sprite[], receptor: [] as Sprite[], receptorOn: [] as Sprite[], glow: [] as Sprite[], disc: null as Sprite | null };
    for (let lane = 0; lane < 4; lane++) {
      const c = LANE_COLORS[lane];
      sp.note.push(L.track ? makeVinylSprite(L.track.r0, c, dpr) : makeArrowSprite(size, lane, dpr, NOTE_STYLE(c)));
      sp.receptor.push(makeArrowSprite(size, lane, dpr, { fill: "rgba(255,255,255,0.035)", stroke: "#3a3a3a", strokeWidth: size * 0.06 }));
      sp.receptorOn.push(makeArrowSprite(size, lane, dpr, RECEPTOR_ON_STYLE(c)));
      sp.glow.push(makeGlowSprite(size * 2.2, c, dpr));
    }
    if (L.discRadius > 40) sp.disc = makeDiscSprite(L.discRadius, dpr, this.font);
    this.sprites = sp;
  }

  private blit(sprite: Sprite, x: number, y: number, alpha = 1, scale = 1) {
    const s = sprite.dim * scale;
    if (alpha !== 1) this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(sprite.canvas, x - s / 2, y - s / 2, s, s);
    if (alpha !== 1) this.ctx.globalAlpha = 1;
  }

  // --- Render ----------------------------------------------------------

  private render(songMs: number) {
    if (!this.width || this.destroyed) return;
    if (!this.sprites) this.buildSprites();
    const ctx = this.ctx;
    const L = this.layout();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (L.track) {
      this.renderTrack(L, L.track, songMs);
      return;
    }

    this.drawBackground(L);
    this.drawDisc(L);
    this.drawHighway(L, songMs);

    for (const r of this.rings) {
      ctx.save();
      ctx.globalAlpha = r.life * 0.9;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3 * r.life;
      const size = r.size * (0.55 + (1 - r.life) * 0.6);
      ctx.strokeRect(r.x - size / 2, r.y - size / 2, size, size);
      ctx.restore();
    }

    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      const s = p.size ? p.size * (0.4 + p.life * 0.6) : 5 * p.life + 1;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;

    this.drawJudgement(L);
    if (this.state === "countdown") this.drawCountdown(L);
    if (this.state === "failing") this.drawFailFlash(L);
  }

  private drawBackground(L: Layout) {
    const ctx = this.ctx;
    if (this.externalDisc) ctx.clearRect(0, 0, L.W, L.H);
    else {
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, L.W, L.H);
    }

    const pulse = this.beatPulse;
    const low = !this.options.noFail && this.stats.health < 25 && this.state === "playing";
    const tint = low ? "255, 75, 75" : "30, 215, 96";
    const glow = ctx.createRadialGradient(L.discX, L.discY, 0, L.discX, L.discY, Math.max(L.W, L.H) * 0.7);
    glow.addColorStop(0, `rgba(${tint}, ${0.07 + pulse * 0.045})`);
    glow.addColorStop(1, `rgba(${tint}, 0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, L.W, L.H);

    // Franjas diagonales que avanzan con el disco.
    ctx.strokeStyle = `rgba(255,255,255,${0.018 + pulse * 0.01})`;
    ctx.lineWidth = 1;
    const step = 46;
    const shift = (this.discAngle * 18) % step;
    ctx.beginPath();
    for (let x = -L.H; x < L.W + step; x += step) {
      ctx.moveTo(x + shift, L.H);
      ctx.lineTo(x + shift + L.H * 0.36, 0);
    }
    ctx.stroke();
  }

  private drawDisc(L: Layout) {
    const sp = this.sprites?.disc;
    if (!sp || this.externalDisc) return;
    const ctx = this.ctx;
    const s = sp.dim * (1 + this.beatPulse * 0.025);
    ctx.save();
    ctx.translate(L.discX, L.discY);
    ctx.rotate(this.discAngle);
    ctx.globalAlpha = 0.4;
    ctx.drawImage(sp.canvas, -s / 2, -s / 2, s, s);
    ctx.restore();
  }

  private drawHighway(L: Layout, songMs: number) {
    const ctx = this.ctx;
    const sp = this.sprites!;
    const flash = this.laneFlash;
    const top = L.receptorY - L.lane * 0.7;

    // Carriles: franjas que se desvanecen hacia donde nacen las notas.
    for (let lane = 0; lane < 4; lane++) {
      const cx = this.laneX(L, lane);
      const grad = ctx.createLinearGradient(0, L.receptorY, 0, L.H);
      grad.addColorStop(0, `rgba(255,255,255,${0.05 + flash[lane] * 0.12})`);
      grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(cx - L.lane / 2, top, L.lane, L.H - top);
    }

    const span = (L.H + L.lane * 2) / L.pxPerMs;
    const visible: { n: PlayNote; cx: number; y: number; head: number; alpha: number }[] = [];
    const nowPerf = performance.now();
    for (const n of this.notes) {
      const dt = n.t - songMs;
      if (dt > span) break;
      if (n.t + n.sustain - songMs < -400) continue;
      if (n.hit && !n.holding && !n.dropped) continue;
      // Las falladas se desvanecen al pasar, para no ensuciar el HUD.
      if (n.missed && songMs - n.t > 320) continue;

      const cx = this.laneX(L, n.lane);
      const y = L.receptorY + dt * L.pxPerMs;
      let head = y;
      if (n.holding) {
        // Acertada antes (o despues) de tiempo: la cabeza se desliza hasta el
        // receptor en vez de saltar; si su propio recorrido llega antes, lo sigue.
        const p = Math.min(1, (nowPerf - n.hitAt) / HEAD_SLIDE_MS);
        const slide = n.hitOffsetMs * L.pxPerMs * Math.pow(1 - p, 3);
        const natural = y - L.receptorY;
        const off = slide > 0 ? Math.min(Math.max(0, natural), slide) : slide;
        head = L.receptorY + off;
      } else if (n.dropped) {
        head = L.receptorY + (n.t + n.credited - songMs) * L.pxPerMs;
      }
      visible.push({ n, cx, y, head, alpha: n.missed ? 0.22 : 1 });
    }

    // Estelas debajo de los receptores: la luz del receptor queda encima.
    for (const v of visible) {
      const n = v.n;
      if (n.sustain <= 0) continue;
      const tailEnd = v.y + n.sustain * L.pxPerMs;
      const h = tailEnd - v.head;
      if (h <= 1) continue;
      const w = L.lane * 0.26;
      const color = n.dropped ? "#6b6b6b" : LANE_COLORS[n.lane];
      const a = n.dropped ? 0.3 : v.alpha;
      ctx.globalAlpha = a * (n.holding ? 0.85 : 0.5);
      ctx.fillStyle = color;
      ctx.fillRect(v.cx - w / 2, v.head, w, h);
      if (!n.dropped) {
        ctx.globalAlpha = a * 0.9;
        ctx.fillStyle = "rgba(255,255,255,0.55)";
        ctx.fillRect(v.cx - w * 0.12, v.head, w * 0.24, h);
      }
      ctx.globalAlpha = 1;
    }

    for (let lane = 0; lane < 4; lane++) {
      const cx = this.laneX(L, lane);
      const f = flash[lane];
      const on = f > 0.08 || this.pressed[lane];
      if (f > 0.05) this.blit(sp.glow[lane], cx, L.receptorY, f * 0.55);
      if (on) this.blit(sp.receptorOn[lane], cx, L.receptorY, Math.min(1, 0.35 + f), 0.94 + f * 0.06);
      else this.blit(sp.receptor[lane], cx, L.receptorY);
    }

    for (const v of visible) {
      const n = v.n;
      if (n.dropped) continue;
      if (n.holding) {
        // Mientras se desliza se ve la cabeza; al llegar la sustituye el receptor encendido.
        const p = Math.min(1, (nowPerf - n.hitAt) / HEAD_SLIDE_MS);
        if (p < 1 && Math.abs(v.head - L.receptorY) > 1) this.blit(sp.note[n.lane], v.cx, v.head, 1 - p * 0.6);
        continue;
      }
      this.blit(sp.note[n.lane], v.cx, v.y, v.alpha);
    }
  }

  // --- Pista en perspectiva (tactil) ---------------------------------------
  // Mismo juego que la vista plana: mismos colores, juicios, combo, pulso de
  // fondo y efectos de golpe, adaptados a una pista que viene hacia el jugador.

  /** Escala y altura en pantalla de un punto que llegara a la linea dentro de `dMs`. */
  private project(T: TrackLayout, dMs: number) {
    const z = Math.max(-0.25, dMs / T.lead) * T.zF;
    const s = 1 / (1 + z);
    return { s, y: T.vy + (T.hitY - T.vy) * s };
  }

  private renderTrack(L: Layout, T: TrackLayout, songMs: number) {
    const ctx = this.ctx;
    this.drawBackground(L);
    // Vinyeta: oscurece los bordes y deja luz solo alrededor del disco.
    const vig = ctx.createRadialGradient(T.cx, T.yFar, 0, T.cx, T.yFar, Math.hypot(L.W, L.H) * 0.85);
    vig.addColorStop(0, "rgba(0,0,0,0.15)");
    vig.addColorStop(0.45, "rgba(0,0,0,0.5)");
    vig.addColorStop(1, "rgba(0,0,0,0.88)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, L.W, L.H);
    this.drawDisc(L);
    this.drawTrack(L, T, songMs);

    // Ondas del acierto: anillos tumbados sobre la pista.
    for (const r of this.rings) {
      const k = 1 - r.life;
      ctx.globalAlpha = r.life * 0.9;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 5 * r.life;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, T.r0 * (1 + k * 1.3), T.r0 * 0.6 * (1 + k * 1.3), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      const s = p.size ? p.size * (0.4 + p.life * 0.6) : 5 * p.life + 1;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;

    this.drawJudgement(L);
    if (this.state === "countdown") this.drawCountdown(L);
    if (this.state === "failing") this.drawFailFlash(L);
  }

  private drawTrack(L: Layout, T: TrackLayout, songMs: number) {
    const ctx = this.ctx;
    const sp = this.sprites!;
    const flash = this.laneFlash;
    const pulse = this.beatPulse;
    const low = (!this.options.noFail && this.stats.health < 25 && this.state === "playing") || this.state === "failing";
    const rail = low ? "#ff4b4b" : GREEN;
    const far = this.project(T, T.lead);
    const near = this.project(T, -T.lead * 0.25);
    const edge = (u: number, s: number) => T.cx + u * s;
    const quad = (a: number, b: number, s0: number, y0: number, s1: number, y1: number) => {
      ctx.beginPath();
      ctx.moveTo(edge(a, s0), y0);
      ctx.lineTo(edge(b, s0), y0);
      ctx.lineTo(edge(b, s1), y1);
      ctx.lineTo(edge(a, s1), y1);
      ctx.closePath();
    };
    const half = T.bw / 2;
    const q = T.bw / 4;

    // Canto de la pista: un borde con grosor a cada lado (metal oscuro).
    const lip = half * 0.045;
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(edge(side * half, near.s), 0, edge(side * (half + lip), near.s), 0);
      g.addColorStop(0, "#26262a");
      g.addColorStop(1, "#08080a");
      ctx.fillStyle = g;
      quad(side * half, side * (half + lip), far.s, far.y, near.s, near.y);
      ctx.fill();
    }
    // Suelo: cristal casi negro, algo mas claro en el centro.
    const floor = ctx.createLinearGradient(0, far.y, 0, L.H);
    floor.addColorStop(0, "rgba(10,10,12,0.96)");
    floor.addColorStop(0.5, "rgba(6,6,8,0.97)");
    floor.addColorStop(1, "rgba(2,2,3,0.99)");
    ctx.fillStyle = floor;
    quad(-half, half, far.s, far.y, near.s, near.y);
    ctx.fill();
    const sheen = ctx.createLinearGradient(edge(-half, near.s), 0, edge(half, near.s), 0);
    sheen.addColorStop(0, "rgba(255,255,255,0)");
    sheen.addColorStop(0.5, "rgba(255,255,255,0.028)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    quad(-half, half, far.s, far.y, near.s, near.y);
    ctx.fill();
    // Reflejo del pulso al fondo (verde, rojo con poca vida), contenido.
    const refl = ctx.createLinearGradient(0, far.y, 0, T.hitY);
    refl.addColorStop(0, low ? `rgba(255,75,75,${0.12 + pulse * 0.1})` : `rgba(30,215,96,${0.09 + pulse * 0.09})`);
    refl.addColorStop(0.6, low ? "rgba(255,75,75,0)" : "rgba(30,215,96,0)");
    ctx.fillStyle = refl;
    quad(-half * 0.7, half * 0.7, far.s, far.y, near.s, near.y);
    ctx.fill();
    // Marcas de profundidad fijas en el suelo (tramos de 1/8 del recorrido).
    ctx.strokeStyle = "rgba(255,255,255,0.035)";
    ctx.lineWidth = 1;
    for (let k = 1; k < 8; k++) {
      const p = this.project(T, (T.lead * k) / 8);
      ctx.beginPath();
      ctx.moveTo(edge(-half, p.s), p.y);
      ctx.lineTo(edge(half, p.s), p.y);
      ctx.stroke();
    }

    // Haz de cada carril: tenue siempre, intenso al pulsar.
    for (let lane = 0; lane < 4; lane++) {
      const grad = ctx.createLinearGradient(0, far.y, 0, T.hitY);
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, LANE_COLORS[lane]);
      ctx.globalAlpha = 0.025 + flash[lane] * 0.3;
      ctx.fillStyle = grad;
      quad((lane - 2) * q, (lane - 1) * q, far.s, far.y, near.s, near.y);
      ctx.fill();
    }
    // Luz que sube por el carril tras un acierto.
    for (const p of this.packets) {
      const k = 1 - p.life;
      const a = this.project(T, T.lead * k * 0.85);
      const b = this.project(T, T.lead * k * 0.85 + 150);
      ctx.globalAlpha = p.life * 0.6;
      ctx.fillStyle = LANE_COLORS[p.lane];
      quad((p.lane - 2) * q, (p.lane - 1) * q, b.s, b.y, a.s, a.y);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Lineas de pulso (beats reales del chart): la verde marca cada compas.
    const beats = this.pulseBeats;
    for (let i = Math.max(0, this.beatIndex - 2); i < beats.length; i++) {
      const d = beats[i] - songMs;
      if (d < -120) continue;
      if (d > T.lead) break;
      const p = this.project(T, d);
      const bar = i % 4 === 0;
      ctx.globalAlpha = (bar ? 0.42 : 0.1) * Math.min(1, (T.lead - d) / 300);
      ctx.strokeStyle = bar ? rail : "#ffffff";
      ctx.lineWidth = (bar ? 2.4 : 1.2) * p.s;
      ctx.beginPath();
      ctx.moveTo(edge(-half, p.s), p.y);
      ctx.lineTo(edge(half, p.s), p.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Separadores y railes que laten con el ritmo (el mismo pulso del fondo de PC).
    const sepGrad = ctx.createLinearGradient(0, far.y, 0, near.y);
    sepGrad.addColorStop(0, "rgba(255,255,255,0)");
    sepGrad.addColorStop(0.5, "rgba(255,255,255,0.07)");
    sepGrad.addColorStop(1, "rgba(255,255,255,0.12)");
    ctx.strokeStyle = sepGrad;
    ctx.lineWidth = 1;
    for (const u of [-q, 0, q]) {
      ctx.beginPath();
      ctx.moveTo(edge(u, far.s), far.y);
      ctx.lineTo(edge(u, near.s), near.y);
      ctx.stroke();
    }
    for (const side of [-1, 1]) {
      const grad = ctx.createLinearGradient(0, far.y, 0, near.y);
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(0.35, rail);
      grad.addColorStop(1, rail);
      ctx.strokeStyle = grad;
      ctx.beginPath();
      ctx.moveTo(edge(side * half, far.s), far.y);
      ctx.lineTo(edge(side * half, near.s), near.y);
      ctx.globalAlpha = 0.1 + pulse * 0.22;
      ctx.lineWidth = 4 + pulse * 3;
      ctx.stroke();
      ctx.globalAlpha = 0.75 + pulse * 0.25;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // Niebla al fondo: la pista nace de la oscuridad bajo el disco.
    const fogEnd = this.project(T, T.lead * 0.55).y;
    const fog = ctx.createLinearGradient(0, far.y, 0, fogEnd);
    fog.addColorStop(0, "rgba(3,3,4,0.9)");
    fog.addColorStop(1, "rgba(3,3,4,0)");
    ctx.fillStyle = fog;
    const fogS = this.project(T, T.lead * 0.55).s;
    quad(-(half + lip), half + lip, far.s, far.y, fogS, fogEnd);
    ctx.fill();
    // Linea de golpe: barra fina de cristal que cruza la pista.
    const hitGrad = ctx.createLinearGradient(edge(-half, 1), 0, edge(half, 1), 0);
    hitGrad.addColorStop(0, "rgba(255,255,255,0)");
    hitGrad.addColorStop(0.5, `rgba(255,255,255,${0.22 + pulse * 0.12})`);
    hitGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = hitGrad;
    ctx.fillRect(edge(-half, 1), T.hitY - 0.75, T.bw, 1.5);

    // Notas visibles (misma logica que la vista plana: deslizamiento de la cabeza, soltadas, falladas).
    const nowPerf = performance.now();
    const visible: { n: PlayNote; head: number; alpha: number }[] = [];
    for (const n of this.notes) {
      const dt = n.t - songMs;
      if (dt > T.lead) break;
      if (n.t + n.sustain - songMs < -400) continue;
      if (n.hit && !n.holding && !n.dropped) continue;
      if (n.missed && songMs - n.t > 320) continue;
      let head = dt;
      if (n.holding) {
        const p = Math.min(1, (nowPerf - n.hitAt) / HEAD_SLIDE_MS);
        const slide = n.hitOffsetMs * Math.pow(1 - p, 3);
        head = slide > 0 ? Math.min(Math.max(0, dt), slide) : 0;
      } else if (n.dropped) {
        head = n.t + n.credited - songMs;
      }
      visible.push({ n, head, alpha: n.missed ? 0.28 : 1 });
    }

    // Notas largas: cinta que se estrecha hacia el fondo.
    for (const v of visible) {
      const n = v.n;
      if (n.sustain <= 0) continue;
      const h = this.project(T, v.head);
      const t = this.project(T, Math.min(T.lead, n.t + n.sustain - songMs));
      if (h.y - t.y <= 1) continue;
      const color = n.dropped ? "#6b6b6b" : LANE_COLORS[n.lane];
      const u = (n.lane - 1.5) * q;
      const tape = (k: number) => {
        const w0 = T.r0 * 0.5 * k * h.s;
        const w1 = T.r0 * 0.5 * k * t.s;
        ctx.beginPath();
        ctx.moveTo(edge(u, h.s) - w0, h.y);
        ctx.lineTo(edge(u, t.s) - w1, t.y);
        ctx.lineTo(edge(u, t.s) + w1, t.y);
        ctx.lineTo(edge(u, h.s) + w0, h.y);
        ctx.closePath();
        ctx.fill();
      };
      const a = n.dropped ? 0.3 : v.alpha;
      ctx.fillStyle = color;
      ctx.globalAlpha = a * (n.holding ? 0.25 : 0.12);
      tape(1.6);
      ctx.globalAlpha = a * (n.holding ? 0.88 : 0.55);
      tape(1);
      if (!n.dropped) {
        ctx.fillStyle = "#ffffff";
        ctx.globalAlpha = a * (n.holding ? 0.8 : 0.35);
        tape(0.22);
      }
      ctx.globalAlpha = 1;
    }

    // Receptores: franja tumbada en cada carril, del tamano del vinilo al
    // llegar (aterriza dentro), con esquinas de visor.
    const atY = (y: number) => ({ y, s: (y - T.vy) / (T.hitY - T.vy) });
    const zoneFar = atY(T.hitY - T.r0 * 0.7);
    const zoneNear = atY(T.hitY + T.r0 * 0.55);
    for (let lane = 0; lane < 4; lane++) {
      const color = LANE_COLORS[lane];
      const f = Math.min(1, flash[lane] + (this.pressed[lane] ? 0.5 : 0));
      const pad = q * 0.07;
      const u0 = (lane - 2) * q + pad;
      const u1 = (lane - 1) * q - pad;
      const x0f = edge(u0, zoneFar.s), x1f = edge(u1, zoneFar.s);
      const x0n = edge(u0, zoneNear.s), x1n = edge(u1, zoneNear.s);
      if (f > 0.05) this.blit(sp.glow[lane], this.laneX(L, lane), T.hitY, f * 0.5, 1.05);
      // Relleno: cristal tenue del carril, intenso al pulsar.
      const fill = ctx.createLinearGradient(0, zoneFar.y, 0, zoneNear.y);
      fill.addColorStop(0, `${color}${f > 0.3 ? "40" : "08"}`);
      fill.addColorStop(1, `${color}${f > 0.3 ? "90" : "1c"}`);
      ctx.fillStyle = fill;
      quad(u0, u1, zoneFar.s, zoneFar.y, zoneNear.s, zoneNear.y);
      ctx.fill();
      // Filo cercano (la linea de toque) y filo lejano mas tenue.
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.8 + f * 0.2;
      ctx.lineWidth = 2 + f * 1.5;
      ctx.beginPath();
      ctx.moveTo(x0n, zoneNear.y);
      ctx.lineTo(x1n, zoneNear.y);
      ctx.stroke();
      ctx.globalAlpha = 0.3 + f * 0.4;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0f, zoneFar.y);
      ctx.lineTo(x1f, zoneFar.y);
      ctx.stroke();
      // Esquinas de visor siguiendo la perspectiva.
      ctx.globalAlpha = 0.55 + f * 0.45;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      const arm = 0.28;
      const corner = (xa: number, ya: number, xb: number, yb: number, xc: number, yc: number) => {
        ctx.moveTo(xa + (xb - xa) * arm, ya + (yb - ya) * arm);
        ctx.lineTo(xa, ya);
        ctx.lineTo(xa + (xc - xa) * arm, ya + (yc - ya) * arm);
      };
      ctx.beginPath();
      corner(x0f, zoneFar.y, x1f, zoneFar.y, x0n, zoneNear.y);
      corner(x1f, zoneFar.y, x0f, zoneFar.y, x1n, zoneNear.y);
      corner(x0n, zoneNear.y, x1n, zoneNear.y, x0f, zoneFar.y);
      corner(x1n, zoneNear.y, x0n, zoneNear.y, x1f, zoneFar.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Discos, del mas lejano al mas cercano.
    for (let i = visible.length - 1; i >= 0; i--) {
      const v = visible[i];
      const n = v.n;
      if (n.dropped) continue;
      if (n.holding && Math.min(1, (nowPerf - n.hitAt) / HEAD_SLIDE_MS) >= 1) continue;
      const p = this.project(T, n.holding ? v.head : n.t - songMs);
      if (p.y < far.y - 2) continue;
      const fade = Math.min(1, (T.lead - (n.t - songMs)) / 260);
      const x = edge((n.lane - 1.5) * q, p.s);
      this.blit(sp.glow[n.lane], x, p.y, 0.3 * v.alpha * fade, p.s * 0.9);
      this.blit(sp.note[n.lane], x, p.y, v.alpha * fade, p.s);
    }

    // Zona de pulsacion: la pista sigue bajo la linea de toque; cada carril es
    // una columna de luz que se enciende al pulsar (la zona real es toda la columna).
    const top = T.hitY + T.r0 * 0.55 + 6;
    const h = L.H - top;
    if (h > 18) {
      for (let lane = 0; lane < 4; lane++) {
        const f = Math.min(1, flash[lane] + (this.pressed[lane] ? 0.5 : 0));
        const color = LANE_COLORS[lane];
        const u0 = (lane - 2) * q;
        const u1 = (lane - 1) * q;
        const bottom = atY(L.H);
        const zt = atY(top);
        // Luz del carril: sube desde abajo, tenue en reposo.
        const glow = ctx.createLinearGradient(0, L.H, 0, top);
        glow.addColorStop(0, `${color}${f > 0.2 ? "60" : "14"}`);
        glow.addColorStop(1, `${color}00`);
        ctx.fillStyle = glow;
        quad(u0, u1, zt.s, zt.y, bottom.s, bottom.y);
        ctx.fill();
        // Indicador fino abajo, centrado en la columna.
        const cx = edge((u0 + u1) / 2, atY(L.H - 26).s);
        const w = q * 0.34;
        ctx.globalAlpha = 0.45 + f * 0.55;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(cx - w / 2, L.H - 28, w, 3, 1.5);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawJudgement(L: Layout) {
    const ctx = this.ctx;
    const j = this.judgement;
    const cx = L.W / 2;
    // En la pista, por encima de la linea de toque pero sin llegar al disco (en horizontal hay poca altura).
    const cy = L.track
      ? L.track.hitY - Math.min(Math.max(150, L.H * 0.22), (L.track.hitY - L.track.yFar) * 0.45)
      : L.receptorY + L.lane * 2.4;

    if (j.timer > 0 && j.key) {
      const info = JUDGEMENTS[j.key];
      const size = Math.round(Math.min(40, L.lane * 0.55));
      ctx.save();
      ctx.globalAlpha = Math.min(1, j.timer * 1.5);
      ctx.translate(cx, cy);
      ctx.scale(j.scale, j.scale);
      ctx.transform(1, 0, SLANT, 1, 0, 0);
      ctx.font = `italic 900 ${size}px ${this.font}`;
      ctx.textAlign = "center";
      ctx.fillStyle = j.key === "miss" ? "#4a0f0f" : "#0f5f2c";
      ctx.fillText(info.label, 3, 3);
      ctx.fillStyle = info.color;
      ctx.fillText(info.label, 0, 0);
      ctx.restore();
    }

    if (this.stats.combo >= 5 && (this.state === "playing" || this.state === "paused")) {
      ctx.save();
      ctx.translate(cx, cy + L.lane * 0.62);
      ctx.transform(1, 0, SLANT, 1, 0, 0);
      ctx.textAlign = "center";
      ctx.font = `italic 900 ${Math.round(L.lane * 0.42)}px ${this.font}`;
      ctx.fillStyle = "rgba(242,242,242,0.9)";
      ctx.fillText(String(this.stats.combo), 0, 0);
      ctx.font = `700 10px ${this.font}`;
      ctx.fillStyle = "#6b6b6b";
      ctx.fillText("COMBO", 0, 16);
      ctx.restore();
    }
  }

  private drawCountdown(L: Layout) {
    const ctx = this.ctx;
    const remaining = Math.max(0, this.countdownEnd - performance.now());
    const third = COUNTDOWN_MS / 3;
    const label = String(Math.max(1, Math.ceil(remaining / third)));
    const local = (remaining % third) / third;
    ctx.save();
    ctx.translate(L.W / 2, L.H * 0.56);
    ctx.scale(0.9 + local * 0.25, 0.9 + local * 0.25);
    ctx.transform(1, 0, SLANT, 1, 0, 0);
    ctx.globalAlpha = Math.min(1, 0.3 + local);
    ctx.font = `italic 900 ${Math.round(Math.min(L.H * 0.24, 160))}px ${this.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#0f5f2c";
    ctx.fillText(label, 8, 8);
    ctx.fillStyle = "#f2f2f2";
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }

  private drawFailFlash(L: Layout) {
    const t = Math.min(1, (performance.now() - this.failStart) / FAIL_MS);
    this.ctx.fillStyle = `rgba(255, 75, 75, ${0.18 * (1 - t)})`;
    this.ctx.fillRect(0, 0, L.W, L.H);
    this.ctx.fillStyle = `rgba(5, 5, 5, ${0.5 * t})`;
    this.ctx.fillRect(0, 0, L.W, L.H);
  }
}
