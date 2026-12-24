"use client";

import { downloadCollection, downloadKey, removeDownload, type DownloadSource } from "@/lib/downloads";
import { getPrivatePlaylist } from "@/lib/privatePlaylists";
import { loadSourceSongs, sourceHref } from "@/lib/sourceTracks";

/** Descarga una lista sin abrirla, o quita su descarga. */
export async function toggleListDownload(source: DownloadSource, downloaded: boolean, isVisible: (songId: string) => boolean) {
  if (downloaded) {
    removeDownload(downloadKey(source));
    return;
  }
  const songs = await loadSourceSongs(source).catch(() => { throw new Error("No se pudo abrir la lista para descargarla."); });
  await downloadCollection(source, (songs || []).filter((song) => isVisible(song.id)));
}

/** Enlace para compartir. Una playlist privada no lo tiene: nadie más podría abrirla. */
export async function listShareUrl(source: DownloadSource) {
  if (source.type === "private" && (await getPrivatePlaylist(source.id))?.visibility !== "public") {
    throw new Error("Esta playlist es privada. Hazla pública para compartirla.");
  }
  return `${window.location.origin}${sourceHref(source)}`;
}
