"use client";

// Sonidos del marcador final, sintetizados con Web Audio (sin archivos):
// tic-tac de los numeros subiendo, adelantamientos, la suma al total y la
// fanfarria del ganador. Se pueden silenciar y se recuerda la eleccion.

const MUTE_KEY = "farreo-ritmo-reveal-muted";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;

export function revealMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setRevealMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    /* sin almacenamiento */
  }
}

function audio() {
  if (typeof window === "undefined" || revealMuted()) return null;
  if (!ctx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.22;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function tone(freq: number, start: number, duration: number, type: OscillatorType, peak: number, glideTo?: number) {
  const c = audio();
  if (!c || !master) return;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, start + duration);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(master);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/** Tic de contador; `level` (0-1) sube el tono a medida que avanza. */
export function playTick(level: number) {
  const c = audio();
  if (!c) return;
  tone(520 + level * 780, c.currentTime, 0.035, "triangle", 0.35);
}

/** Alguien adelanta a otro: dos notas hacia arriba (mas brillantes si eres tu). */
export function playOvertake(mine: boolean) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  const base = mine ? 784 : 587;
  tone(base, t, 0.09, "square", mine ? 0.16 : 0.09);
  tone(base * 1.335, t + 0.07, 0.14, "square", mine ? 0.16 : 0.09);
}

/** Barrido de ruido: los puntos de la cancion pasan al total de la sala. */
export function playWhoosh() {
  const c = audio();
  if (!c || !master) return;
  if (!noise) {
    noise = c.createBuffer(1, c.sampleRate * 0.6, c.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const src = c.createBufferSource();
  src.buffer = noise;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = 1.4;
  const t = c.currentTime;
  filter.frequency.setValueAtTime(400, t);
  filter.frequency.exponentialRampToValueAtTime(3200, t + 0.45);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.5, t + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
  src.connect(filter).connect(gain).connect(master);
  src.start(t);
  src.stop(t + 0.6);
}

/** Moneda: un total que se completa. */
export function playCoin() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  tone(988, t, 0.08, "square", 0.12);
  tone(1319, t + 0.07, 0.22, "square", 0.12);
}

/** Fanfarria final; mas corta si no ganas tu. */
export function playFanfare(won: boolean) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.02;
  const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [392, 523.25, 659.25];
  notes.forEach((f, i) => tone(f, t + i * 0.11, 0.22, "triangle", 0.4));
  const end = t + notes.length * 0.11;
  if (won) [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(f, end, 0.9, "triangle", 0.18));
  else tone(659.25, end, 0.5, "triangle", 0.2);
}
