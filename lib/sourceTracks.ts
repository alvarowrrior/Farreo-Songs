"use client";

// De una fuente (playlist, álbum…) a sus canciones reproducibles.

import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";
import { getAlbum } from "@/lib/albums";
import { getPrivatePlaylist } from "@/lib/privatePlaylists";
import { getMediaUrl, radioGet, type ApiSong } from "@/lib/radioApi";
import { lookupYoutubeTracks } from "@/lib/youtubeTracks";

export const songToTrack = (song: ApiSong): MusicTrack => ({
  id: song.id, name: song.name, url: getMediaUrl(song.url),
  iconUrl: song.iconUrl, duration: song.duration, variantes: song.variantes,
  lyricsSrt: song.lyricsSrt, lyricsUrl: song.lyricsUrl,
  lyricsFileName: song.lyricsFileName, staticLyrics: song.staticLyrics, lyricsStyle: song.lyricsStyle,
  advancedCoverUrl: song.advancedCoverUrl, advancedCoverType: song.advancedCoverType,
  addedAt: song.addedAt, createdAt: song.createdAt,
  // En un álbum en revelación, la primera escucha tiene su propio trato.
  albumId: song.albumId, albumEntryId: song.albumEntryId, firstListenPending: song.firstListenPending,
});

export const sourceHref = (source: Pick<MusicPlaylistSource, "id" | "type">) => {
  const id = encodeURIComponent(source.id);
  if (source.type === "global") return `/playlist/${id}`;
  if (source.type === "private") return `/user-playlist/${id}`;
  if (source.type === "album") return `/album/${id}`;
  return null;
};

/** Minúsculas y sin tildes, para buscar. */
export const normalizeText = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

// Un solo catálogo compartido durante un minuto: solo metadatos, nunca audio.
let catalogueRequest: Promise<ApiSong[]> | null = null;
let catalogueExpiresAt = 0;
export function getCatalogue(): Promise<ApiSong[]> {
  if (catalogueRequest && Date.now() < catalogueExpiresAt) return catalogueRequest;
  catalogueExpiresAt = Date.now() + 60_000;
  catalogueRequest = radioGet<ApiSong[]>("/canciones").catch((error) => {
    catalogueRequest = null;
    catalogueExpiresAt = 0;
    throw error;
  });
  return catalogueRequest;
}

/** Canciones de una playlist o álbum en su orden guardado. `null` si la fuente no es una lista. */
export async function loadSourceSongs(source: Pick<MusicPlaylistSource, "id" | "type">): Promise<ApiSong[] | null> {
  if (source.type === "global") {
    const data = await radioGet<{ canciones?: ApiSong[] }>(`/playlist/${encodeURIComponent(source.id)}`);
    return data.canciones || [];
  }
  if (source.type === "private") {
    const playlist = await getPrivatePlaylist(source.id);
    if (!playlist) throw new Error("Playlist no encontrada.");
    const [native, youtube] = await Promise.all([getCatalogue(), lookupYoutubeTracks(playlist.songIds)]);
    const byId = new Map([...native, ...youtube].map((song) => [song.id, song]));
    return playlist.songIds.map((id) => byId.get(id)).filter((song): song is ApiSong => !!song);
  }
  if (source.type === "album") {
    const album = await getAlbum(source.id);
    return album.tracks
      .filter((entry) => entry.song && (entry.state === "revealed" || entry.state === "normal"))
      .map((entry) => entry.song!);
  }
  return null;
}

/** La misma canción con lo que se le quitó al guardarla: la letra y la portada animada. */
export function completeTrack(track: MusicTrack, song: ApiSong): MusicTrack {
  const { variantes, lyricsSrt, lyricsUrl, lyricsFileName, staticLyrics, lyricsStyle, advancedCoverUrl, advancedCoverType } = song;
  return { ...track, variantes, lyricsSrt, lyricsUrl, lyricsFileName, staticLyrics, lyricsStyle, advancedCoverUrl, advancedCoverType, compact: undefined };
}
