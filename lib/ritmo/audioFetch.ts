// Descarga del audio de Ritmo: con progreso, por trozos en paralelo para las
// pistas de YouTube (el proxy pide cada rango al CDN por separado y una sola
// peticion entera puede ir muy lenta) y con precarga de la siguiente cancion.

/** Fraccion descargada (0-1) o null si no se sabe el tamano. */
export type AudioProgress = (fraction: number | null) => void;

const CHUNK_BYTES = 1 << 20;
const PARALLEL = 4;
const MAX_PREFETCH = 3;

const isYoutubeProxy = (url: string) => url.includes("/youtube-tracks/");

function abortError() {
  return new DOMException("Descarga cancelada.", "AbortError");
}

/** Lee una respuesta entera avisando del progreso. */
async function readAll(response: Response, onBytes: (n: number) => void) {
  if (!response.body) {
    const data = new Uint8Array(await response.arrayBuffer());
    onBytes(data.byteLength);
    return data;
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
    onBytes(value.byteLength);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

async function fetchWhole(url: string, signal: AbortSignal | undefined, onProgress?: AudioProgress) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("No se pudo descargar el audio de la canción.");
  const total = Number(response.headers.get("content-length")) || 0;
  let got = 0;
  onProgress?.(total ? 0 : null);
  const data = await readAll(response, (n) => {
    got += n;
    if (total) onProgress?.(Math.min(1, got / total));
  });
  return data.buffer as ArrayBuffer;
}

/**
 * Por rangos: el primero dice el tamano y el resto va en paralelo. Devuelve
 * null si el servidor no acepta rangos (y entonces se pide entero).
 */
async function fetchRanged(url: string, signal: AbortSignal | undefined, onProgress?: AudioProgress) {
  let first: Response;
  try {
    first = await fetch(url, { signal, headers: { Range: `bytes=0-${CHUNK_BYTES - 1}` } });
  } catch (error) {
    if (signal?.aborted) throw error;
    return null; // CORS sin Range en un servidor antiguo: se pide entero.
  }
  if (first.status !== 206) {
    await first.body?.cancel().catch(() => undefined);
    return null;
  }
  const total = Number(/\/(\d+)\s*$/.exec(first.headers.get("content-range") || "")?.[1]) || 0;
  if (!total) {
    await first.body?.cancel().catch(() => undefined);
    return null;
  }
  const out = new Uint8Array(total);
  let got = 0;
  const bump = (n: number) => {
    got += n;
    onProgress?.(Math.min(1, got / total));
  };
  onProgress?.(0);
  const head = await readAll(first, bump);
  out.set(head.subarray(0, total), 0);

  const starts: number[] = [];
  for (let start = head.byteLength; start < total; start += CHUNK_BYTES) starts.push(start);
  let next = 0;
  const worker = async () => {
    while (next < starts.length) {
      const start = starts[next++];
      const end = Math.min(total, start + CHUNK_BYTES) - 1;
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (signal?.aborted) throw abortError();
        try {
          const response = await fetch(url, { signal, headers: { Range: `bytes=${start}-${end}` } });
          if (response.status !== 206) throw new Error(`Rango ${response.status}`);
          let local = 0;
          const part = await readAll(response, (n) => {
            local += n;
            bump(n);
          });
          if (part.byteLength !== end - start + 1) {
            got -= local;
            throw new Error("Rango incompleto");
          }
          out.set(part, start);
          lastError = null;
          break;
        } catch (error) {
          if (signal?.aborted) throw error;
          lastError = error;
        }
      }
      if (lastError) throw new Error("No se pudo descargar el audio de la canción.");
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, starts.length) }, worker));
  return out.buffer as ArrayBuffer;
}

export async function downloadAudio(url: string, signal?: AbortSignal, onProgress?: AudioProgress) {
  if (isYoutubeProxy(url)) {
    const ranged = await fetchRanged(url, signal, onProgress);
    if (ranged) return ranged;
  }
  return fetchWhole(url, signal, onProgress);
}

// --- Precarga ------------------------------------------------------------------

interface Prefetch {
  controller: AbortController;
  promise: Promise<ArrayBuffer>;
  fraction: number | null;
  listeners: Set<AudioProgress>;
}

const prefetched = new Map<string, Prefetch>();

/** Empieza a bajar un audio que se va a necesitar pronto (sin bloquear). */
export function prefetchAudio(url: string | null | undefined) {
  if (!url || prefetched.has(url)) return;
  while (prefetched.size >= MAX_PREFETCH) {
    const [oldest, entry] = prefetched.entries().next().value as [string, Prefetch];
    entry.controller.abort();
    prefetched.delete(oldest);
  }
  const controller = new AbortController();
  const entry: Prefetch = { controller, promise: Promise.resolve(new ArrayBuffer(0)), fraction: null, listeners: new Set() };
  entry.promise = downloadAudio(url, controller.signal, (fraction) => {
    entry.fraction = fraction;
    for (const listener of entry.listeners) listener(fraction);
  });
  // Un fallo de precarga no debe verse: la carga normal lo vuelve a intentar.
  entry.promise.catch(() => {
    if (prefetched.get(url) === entry) prefetched.delete(url);
  });
  prefetched.set(url, entry);
}

/**
 * Audio para reproducir: el precargado si lo hay (se entrega una sola vez:
 * decodeAudioData se queda el buffer) o una descarga nueva.
 */
export async function takeAudio(url: string, signal?: AbortSignal, onProgress?: AudioProgress) {
  const entry = prefetched.get(url);
  if (entry) {
    prefetched.delete(url);
    onProgress?.(entry.fraction);
    if (onProgress) entry.listeners.add(onProgress);
    const onAbort = () => entry.controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await entry.promise;
    } catch (error) {
      if (signal?.aborted) throw error;
      /* la precarga fallo: se intenta otra vez */
    } finally {
      entry.listeners.delete(onProgress!);
      signal?.removeEventListener("abort", onAbort);
    }
  }
  return downloadAudio(url, signal, onProgress);
}
