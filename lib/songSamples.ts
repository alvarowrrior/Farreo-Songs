"use client";

// El archivo de una canción ya decodificado, en mono y a 8 kHz (unos megas en vez de cien): basta
// para ver por dónde va (lib/lyricSync.ts) y dónde pega (lib/songHits.ts). Se guarda el último,
// así que si lo piden los dos solo se baja una vez.

export const SAMPLE_RATE = 8_000;
/** Cuántas se mezclan de una vez: un par de milisegundos, para no trabar la letra. */
const SLICE = 200_000;

/** Deja respirar a la página en mitad de un cálculo largo. */
export const rest = () => new Promise<void>((resolve) => { window.setTimeout(resolve); });

let last: { url: string; value: Promise<Float32Array | null> } | null = null;

async function read(url: string) {
  const response = await fetch(url, { priority: "low" });
  if (!response.ok) return null;
  const buffer = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(await response.arrayBuffer());
  const mono = new Float32Array(buffer.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let from = 0; from < mono.length; from += SLICE) {
      const to = Math.min(mono.length, from + SLICE);
      for (let i = from; i < to; i += 1) mono[i] += data[i] / buffer.numberOfChannels;
      await rest();
    }
  }
  return mono;
}

/** `null` si no se puede leer; en ese caso la próxima vez se vuelve a intentar. */
export function loadSamples(address: string): Promise<Float32Array | null> {
  const url = new URL(address, window.location.href).href;
  if (last?.url === url) return last.value;
  const value = read(url).catch(() => null);
  const entry = { url, value };
  last = entry;
  void value.then((samples) => { if (!samples && last === entry) last = null; });
  return value;
}
