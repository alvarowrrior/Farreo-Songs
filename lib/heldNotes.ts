// Notas sostenidas de una canción entera: tramos en los que se oye lo mismo (los mismos armónicos
// y el mismo timbre) sin cortes, como un «ooooh». Se mira la mezcla, porque la voz no está aparte:
// de quién es cada nota lo decide después la letra (lib/lyricHolds.ts). También dice a qué vocal
// suena cada momento, para saber cuál se estira: «aaaamor» o «amooor».

/** Muestras por segundo del audio que recibe: las de lib/songSamples.ts. */
const HELD_RATE = 8000;

/** Segundos en que empieza y termina. `sure` a 0: suena seguido, pero puede ser un instrumento o quedarse en nada. */
export type HeldNote = [start: number, end: number, sure?: 0 | 1];

/** Un tramo de timbre quieto. Por cada `VOICE_STEP` lleva cinco letras, lo que suena a cada una de `VOWELS`, o espacios si ahí se movió. */
export type VoiceRun = [start: number, sound: string];
export const VOWELS = "aeiou";
export const VOICE_STEP = 0.04;
/** El volumen de la canción, una letra cada tanto: de 0 a 35 dB por debajo de lo más fuerte. */
export const LOUD_STEP = 0.08;
/** Logaritmo de la probabilidad de una vocal, que va escrito en una letra. */
const LEAST_LIKELY = -6;
export const likely = (mark: string) => (parseInt(mark, 36) / 35 - 1) * -LEAST_LIKELY;
const markOf = (value: number) => Math.round((1 - Math.max(LEAST_LIKELY, value) / LEAST_LIKELY) * 35).toString(36);

const SIZE = 512; // 64 ms
const HOP = 160; // 20 ms
const STEP = HOP / HELD_RATE;
const CENTER = SIZE / 2 / HELD_RATE;
// Bandas de un tercio de semitono entre 200 y 3700 Hz, donde manda la voz.
const PER_OCTAVE = 36;
const LOW = 200;
const BANDS = Math.floor(PER_OCTAVE * Math.log2(3700 / LOW));
const TIMBRE = Math.ceil(BANDS / 9);
/** Se compara cada instante con el de 100 ms antes, y se admite que el tono se mueva un semitono (vibrato). */
const BACK = 5;
const SHIFT = 3;

const MIN_LIKENESS = 0.65;
const MAX_CHANGE = 0.46;
/** Un golpe cuenta como mucho esto, para que no tape a sus vecinos. */
const MAX_JOLT = 1.5;
const MIN_PIECE = 0.24;
/** Un vibrato fuerte o un cambio de nota parten el tramo un momento: sigue siendo el mismo. */
const MAX_BREAK = 0.3;
/** Una nota firme así de larga no se une con lo que venga si juntas dejan de sonar firmes: es la voz que calla y la música que sigue. */
const MIN_FIRM = 0.6;
// Logaritmos de energía. Una voz mantenida suena pareja y por encima de lo demás; un acorde de
// fondo queda por debajo y con la batería sube y baja.
const MAX_SWING = 1.6;
const MIN_LEVEL = -1.6;
const SILENT = -5.5;
// Para las vocales se pide el timbre más quieto, pero no que se repitan los armónicos: la letra ya dice dónde mirar.
const VOICE_CHANGE = 0.5;
const VOICE_LEVEL = -3.2;
const VOICE_BREAK = 3;
const VOICE_LEAST = 0.28;
// A qué suena cada vocal: lo que pesa cada banda de timbre (de grave a agudo, en centésimas) y, al final, el punto de
// partida. Aprendido de las palabras de una sola vocal de las canciones con tiempos por palabra.
const SOUNDS = [
  [-35, -73, -59, -57, -59, -55, -30, 6, -39, -8, 0, 108, 36, -146, -85, -43, -73, 51], // a
  [-12, -26, -29, -8, -12, 35, 28, 3, -34, -94, -94, -22, 119, 40, 51, -78, 16, 31], // e
  [-2, 10, 17, 29, -20, -28, -71, -74, -20, -44, -74, -153, -48, 109, 157, -52, 34, -59], // i
  [-54, -62, -61, -77, -45, -27, -12, -59, -69, -1, 20, -48, -124, -184, -167, 52, -39, 49], // o
  [102, 150, 132, 112, 136, 76, 84, 124, 161, 146, 148, 114, 17, 181, 45, 121, 62, -72], // u
];

const WINDOW = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
const COS = Float32Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / SIZE));
const SIN = Float32Array.from({ length: SIZE / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / SIZE));

function fft(re: Float32Array, im: Float32Array) {
  for (let i = 1, j = 0; i < SIZE; i += 1) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const swap = re[i]; re[i] = re[j]; re[j] = swap; }
  }
  for (let length = 2; length <= SIZE; length <<= 1) {
    const half = length / 2;
    const stride = SIZE / length;
    for (let i = 0; i < SIZE; i += length) {
      for (let k = 0; k < half; k += 1) {
        const p = i + k;
        const q = p + half;
        const x = re[q] * COS[k * stride] - im[q] * SIN[k * stride];
        const y = re[q] * SIN[k * stride] + im[q] * COS[k * stride];
        re[q] = re[p] - x; im[q] = im[p] - y;
        re[p] += x; im[p] += y;
      }
    }
  }
}

const quantile = (values: Float32Array, q: number) => values.slice().sort()[Math.min(values.length - 1, Math.floor(values.length * q))] ?? 0;

/** Lo que se calcula de una vez antes de dejar respirar a la página: cabe en un fotograma también en un móvil. */
const BUDGET_MS = 5;

export async function listen(samples: Float32Array, rest: () => Promise<void> = async () => undefined): Promise<{ held: HeldNote[]; voice: VoiceRun[]; loud: string }> {
  let since = performance.now();
  const breathe = async () => {
    if (performance.now() - since < BUDGET_MS) return;
    await rest();
    since = performance.now();
  };
  const frames = Math.floor((samples.length - SIZE) / HOP);
  if (frames < 50) return { held: [], voice: [], loud: "" };
  const peaks = new Float32Array(frames * BANDS); // solo los picos: los armónicos
  const timbre = new Float32Array(frames * TIMBRE); // la forma general: qué vocal es
  const level = new Float32Array(frames);
  const re = new Float32Array(SIZE);
  const im = new Float32Array(SIZE);
  const spectrum = (frame: number) => {
    for (let i = 0; i < SIZE; i += 1) { re[i] = samples[frame * HOP + i] * WINDOW[i]; im[i] = 0; }
    fft(re, im);
  };
  // Suelo de ruido: un 15 % de lo que suena de media la canción.
  let floor = 1e-6;
  for (let n = 0; n < 200; n += 1) {
    spectrum(Math.floor((n * frames) / 200));
    for (let k = 0; k < SIZE / 2; k += 1) floor += (0.15 * Math.hypot(re[k], im[k])) / (100 * SIZE);
  }
  const bands = new Float32Array(BANDS);
  const sums = new Float32Array(BANDS + 1);
  const bins = Float32Array.from({ length: BANDS }, (_, b) => (LOW * 2 ** (b / PER_OCTAVE)) / (HELD_RATE / SIZE));
  for (let f = 0; f < frames; f += 1) {
    spectrum(f);
    let energy = 0;
    for (let b = 0; b < BANDS; b += 1) {
      const k = Math.floor(bins[b]);
      const part = bins[b] - k;
      const value = Math.hypot(re[k], im[k]) * (1 - part) + Math.hypot(re[k + 1], im[k + 1]) * part;
      energy += value * value;
      bands[b] = Math.log(value + floor);
      sums[b + 1] = sums[b] + bands[b];
    }
    level[f] = Math.log(energy + 1e-9);
    let norm = 0;
    for (let b = 0; b < BANDS; b += 1) {
      const from = Math.max(0, b - 7);
      const to = Math.min(BANDS, b + 8);
      const peak = Math.max(0, bands[b] - (sums[to] - sums[from]) / (to - from));
      peaks[f * BANDS + b] = peak;
      norm += peak * peak;
    }
    norm = Math.sqrt(norm) || 1;
    for (let b = 0; b < BANDS; b += 1) peaks[f * BANDS + b] /= norm;
    for (let j = 0; j < TIMBRE; j += 1) {
      const to = Math.min(BANDS, j * 9 + 9);
      timbre[f * TIMBRE + j] = (sums[to] - sums[j * 9]) / (to - j * 9) - sums[BANDS] / BANDS;
    }
    if (f % 8 === 7) await breathe();
  }

  const top = quantile(level, 0.95);
  const likeness = new Float32Array(frames);
  const change = new Float32Array(frames).fill(MAX_JOLT);
  for (let f = BACK; f < frames - BACK; f += 1) {
    if (f % 16 === 0) await breathe();
    if (level[f] < top + SILENT) continue;
    let sum = 0;
    for (let j = 0; j < TIMBRE; j += 1) {
      let diff = 0;
      for (let i = 2; i < 5; i += 1) diff += timbre[(f + i) * TIMBRE + j] - timbre[(f - i) * TIMBRE + j];
      sum += (diff / 3) ** 2;
    }
    change[f] = Math.min(MAX_JOLT, Math.sqrt(sum / TIMBRE));
    const now = (f + 2) * BANDS;
    const before = (f + 2 - BACK) * BANDS;
    for (let shift = -SHIFT; shift <= SHIFT; shift += 1) {
      let same = 0;
      for (let b = SHIFT; b < BANDS - SHIFT; b += 1) same += peaks[now + b] * peaks[before + b + shift];
      if (same > likeness[f]) likeness[f] = same;
    }
  }
  // Con los instantes de al lado: uno a uno tiemblan, y milésimas de diferencia al abrir el archivo
  // (cada navegador lo hace a su manera) cambiaban qué notas salían.
  const around = (values: Float32Array, f: number) => (values[f - 1] + values[f] + values[f + 1]) / 3;
  const steady = (f: number) => f >= BACK && f < frames - BACK && level[f] >= top + SILENT && around(likeness, f) > MIN_LIKENESS && around(change, f) < MAX_CHANGE;
  const firm = (from: number, to: number) => {
    const inside = level.slice(from, to).sort();
    const at = (q: number) => inside[Math.floor(inside.length * q)] ?? 0;
    return at(0.9) - at(0.1) < MAX_SWING && at(0.5) > top + MIN_LEVEL;
  };

  const pieces: [from: number, to: number][] = [];
  for (let f = 0; f < frames; f += 1) {
    if (!steady(f)) continue;
    let to = f;
    for (let next = f; next < frames && next - to <= 5; next += 1) if (steady(next)) to = next;
    const last = pieces[pieces.length - 1];
    if ((to - f) * STEP >= MIN_PIECE) {
      const ends = last && (last[1] - last[0]) * STEP >= MIN_FIRM && firm(...last) && !firm(last[0], to);
      if (last && !ends && (f - last[1]) * STEP <= MAX_BREAK) last[1] = to;
      else pieces.push([f, to]);
    }
    f = to;
  }
  const time = (frame: number) => Math.round((frame * STEP + CENTER) * 100) / 100;
  const held = pieces.map(([from, to]): HeldNote => [time(from), time(to), firm(from, to) ? 1 : 0]);

  // El timbre, comparado con el de siempre en esta canción: así pesa menos cómo está mezclada.
  const usual = new Float32Array(TIMBRE);
  const band = new Float32Array(frames);
  for (let j = 0; j < TIMBRE; j += 1) {
    for (let f = 0; f < frames; f += 1) band[f] = timbre[f * TIMBRE + j];
    usual[j] = quantile(band, 0.5);
    await breathe();
  }
  const soundAt = (from: number, to: number) => {
    const scores = SOUNDS.map((weights) => {
      let score = weights[TIMBRE];
      for (let j = 0; j < TIMBRE; j += 1) {
        let value = 0;
        for (let f = from; f < to; f += 1) value += timbre[f * TIMBRE + j];
        score += weights[j] * (value / (to - from) - usual[j]);
      }
      return score / 100;
    });
    const all = Math.log(scores.reduce((sum, score) => sum + Math.exp(score), 0));
    return scores.map((score) => markOf(score - all)).join("");
  };
  const quiet = (f: number) => change[f] < VOICE_CHANGE && level[f] > top + VOICE_LEVEL;
  const pair = Math.round(VOICE_STEP / STEP);
  const voice: VoiceRun[] = [];
  for (let f = BACK; f < frames - BACK; f += 1) {
    if (!quiet(f)) continue;
    let to = f;
    for (let next = f; next < frames - BACK && next - to <= VOICE_BREAK; next += 1) if (quiet(next)) to = next;
    if ((to + 1 - f) * STEP >= VOICE_LEAST) {
      let sound = "";
      for (let at = f; at <= to; at += pair) sound += quiet(at) || quiet(at + 1) ? soundAt(at, Math.min(to + 1, at + pair)) : " ".repeat(VOWELS.length);
      voice.push([time(f), sound]);
      await breathe();
    }
    f = to;
  }
  const loudest = level.reduce((most, value) => Math.max(most, value), -Infinity);
  const wide = Math.round(LOUD_STEP / STEP);
  let loud = "";
  for (let f = 0; f + wide <= frames; f += wide) {
    let power = 0;
    for (let i = f; i < f + wide; i += 1) power += Math.exp(level[i] - loudest) / wide;
    loud += Math.min(35, Math.round(-10 * Math.log10(power + 1e-9))).toString(36);
  }
  return { held, voice, loud };
}
