// Golpes de graves (bombo, bajo) de una canción entera, con su fuerza. Se calcula una vez sobre
// el archivo, no sobre lo que se oye: da igual el volumen, y entre golpe y golpe no hay nada.

/** Muestras por segundo del audio que recibe: las de lib/songSamples.ts. */
const HITS_RATE = 8000;

/** Golpes de la canción. */
export interface BassHits {
  /** Segundos, en orden. */
  times: number[];
  /** De 0 a 1, según lo fuerte que pega cada uno en su parte de la canción. */
  force: number[];
}

const HOP = 40; // 5 ms
const STEP = HOP / HITS_RATE;
const MIN_GAP = 0.17;

/** Filtro de segundo orden, con los coeficientes ya divididos por a0. */
function biquad(kind: "low" | "high", frequency: number) {
  const w = (2 * Math.PI * frequency) / HITS_RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const b = kind === "low" ? (1 - cos) / 2 : (1 + cos) / 2;
  return { b0: b / a0, b1: ((kind === "low" ? 2 : -2) * b) / a0, b2: b / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
}
type Filter = ReturnType<typeof biquad>;
function run(f: Filter, x: number) {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
  return y;
}

const quantile = (values: number[] | Float32Array, q: number) => {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
};

/** `rest` se llama cada pocos milisegundos de cálculo, para no trabar la página. */
export async function findHits(samples: Float32Array, rest: () => Promise<void> = async () => undefined): Promise<BassHits> {
  const filters = [biquad("high", 35), biquad("low", 130), biquad("low", 130)];
  const level = new Float32Array(Math.floor(samples.length / HOP));
  for (let i = 0; i < level.length; i += 1) {
    let sum = 0;
    for (let n = i * HOP; n < (i + 1) * HOP; n += 1) {
      const y = run(filters[2], run(filters[1], run(filters[0], samples[n])));
      sum += y * y;
    }
    level[i] = sum / HOP;
    if (i % 2500 === 2499) await rest();
  }
  await rest();
  // Media de 25 ms: un periodo de lo más grave, para no contar cada vaivén de la onda.
  const smooth = level.map((_, i) => Math.sqrt((level[i] + (level[i - 1] ?? 0) + (level[i - 2] ?? 0) + (level[i + 1] ?? 0) + (level[i + 2] ?? 0)) / 5));
  const loud = quantile(smooth, 0.95);
  if (loud < 1e-4) return { times: [], force: [] };

  // Cuánto sube en 60 ms. En parte logarítmico: un bombo sobre un bajo sostenido también cuenta.
  const shape = smooth.map((value) => Math.log1p((value / loud) * 6));
  const rise = shape.map((value, i) => {
    let low = value;
    for (let k = 4; k <= 12; k += 1) low = Math.min(low, shape[i - k] ?? value);
    return value - low;
  });
  const peaks: { at: number; rise: number }[] = [];
  const gap = Math.round(MIN_GAP / STEP);
  for (let i = 1; i < rise.length - 1; i += 1) {
    if (rise[i] < 0.12 || rise[i] < rise[i - 1] || rise[i] <= rise[i + 1]) continue;
    const last = peaks[peaks.length - 1];
    if (last && i - last.at < gap) { if (rise[i] > last.rise) peaks[peaks.length - 1] = { at: i, rise: rise[i] }; }
    else peaks.push({ at: i, rise: rise[i] });
  }
  await rest();

  // Cada golpe se mide con los de alrededor (±6 s): lo que apenas destaca es ruido y se cae.
  const times: number[] = [];
  const force: number[] = [];
  peaks.forEach((peak, index) => {
    let from = index;
    let to = index;
    while (from > 0 && (peak.at - peaks[from - 1].at) * STEP < 6) from -= 1;
    while (to < peaks.length - 1 && (peaks[to + 1].at - peak.at) * STEP < 6) to += 1;
    const top = quantile(peaks.slice(from, to + 1).map((other) => other.rise), 0.85);
    const strength = Math.min(1, peak.rise / top);
    if (strength < 0.45) return;
    // El golpe empieza donde más deprisa sube, no en lo más alto.
    let start = peak.at;
    for (let k = peak.at - 14; k <= peak.at; k += 1) if (k > 0 && shape[k + 1] - shape[k - 1] > shape[start + 1] - shape[start - 1]) start = k;
    times.push(Math.round(start * STEP * 1000) / 1000);
    force.push(Math.round(strength * 100) / 100);
  });
  return { times, force };
}
