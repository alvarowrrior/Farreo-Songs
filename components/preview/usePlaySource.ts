"use client";

import { useCallback, useState } from "react";
import { useMusicPlayer, type MusicPlaylistSource } from "@/components/MusicPlayerProvider";
import { getDownloadedList, isDownloadable, showDownloadNotice } from "@/lib/downloads";
import { loadSourceSongs, songToTrack } from "@/lib/sourceTracks";
import { useHiddenSongs } from "@/lib/useHiddenSongs";

/** Reproduce una lista entera sin abrirla, desde el principio o por una canción concreta. */
export function usePlaySource() {
  const { currentSource, playQueue, togglePlayPause, toggleTrack } = useMusicPlayer();
  const { isVisible } = useHiddenSongs();
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const play = useCallback(async (source: MusicPlaylistSource, fromTrackId?: string) => {
    if (currentSource?.id === source.id && currentSource.type === source.type) {
      togglePlayPause();
      return;
    }
    setLoadingId(source.id);
    try {
      // Si el servidor no responde, vale la copia descargada.
      const songs = await loadSourceSongs(source).catch(async (error: unknown) => {
        const saved = isDownloadable(source) ? await getDownloadedList(source) : null;
        if (!saved) throw error;
        return saved.songs;
      });
      const tracks = (songs || []).filter((song) => isVisible(song.id)).map(songToTrack).reverse();
      if (tracks.length === 0) throw new Error("Esta lista no tiene canciones disponibles.");
      // playQueue elige otra al azar si el aleatorio está puesto; toggleTrack respeta la canción.
      const from = tracks.find((track) => track.id === fromTrackId);
      if (from) toggleTrack(from, tracks, source);
      else playQueue(tracks, 0, source);
    } catch (error) {
      showDownloadNotice(error instanceof Error ? error.message : "No se pudo reproducir.", { error: true });
    } finally {
      setLoadingId(null);
    }
  }, [currentSource, isVisible, playQueue, togglePlayPause, toggleTrack]);

  return { play, loadingId };
}
