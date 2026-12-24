// «Última vez abierta» de playlists y álbumes, para ordenar la biblioteca.
// Cada apunte es una escritura en Firestore: si lo último que se abrió es la
// misma lista, el orden no cambia y no hace falta repetirlo.

const REPEAT_MS = 10 * 60_000;
let last: { key: string; at: number } | null = null;

export async function recordOpened(key: string, write: () => Promise<unknown>) {
  if (last?.key === key && Date.now() - last.at < REPEAT_MS) return;
  const mark = { key, at: Date.now() };
  last = mark;
  try {
    await write();
  } catch (error) {
    if (last === mark) last = null;
    throw error;
  }
}
