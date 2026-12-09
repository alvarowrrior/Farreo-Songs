"use client";

// De donde salen las canciones de una sala de Ritmo: una cancion, una
// playlist (global o propia) o un album. Todas pasan por toVisibleSongs, el
// unico sitio que decide que canciones puede ver quien juega: las ocultas
// solo llegan a los admins.

import { getAlbum, listAlbums } from "@/lib/albums";
import { listHiddenSongIds } from "@/lib/hiddenSongs";
import { getPrivatePlaylist, listOwnPrivatePlaylists } from "@/lib/privatePlaylists";
import { MUSIC_API_URL, radioGet, type ApiPlaylistInfo, type ApiSong } from "@/lib/radioApi";
import { getThemeDiscovery } from "@/lib/themeDiscovery";
import { lookupYoutubeTracks } from "@/lib/youtubeTracks";
import type { RitmoSong } from "@/lib/ritmo/launch";

export interface RitmoCatalog {
  isAdmin: boolean;
  /** Canciones locales visibles para quien pide el catalogo. */
  songs: RitmoSong[];
  byId: Map<string, RitmoSong>;
}

export type RitmoCollectionKind = "global" | "private" | "album";

export interface RitmoCollection {
  kind: RitmoCollectionKind;
  id: string;
  name: string;
  count: number;
  iconUrl?: string | null;
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Buscador de canciones: todas las palabras, sin tildes ni mayusculas. */
export function matchesSongName(name: string, query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const target = normalize(name);
  return words.every((word) => target.includes(word));
}

export function toRitmoSong(song: Pick<ApiSong, "id" | "name" | "url" | "iconUrl">): RitmoSong {
  return { id: song.id, name: song.name, url: song.url, iconUrl: song.iconUrl ?? null };
}

/**
 * /theme-discovery viene filtrado por rol desde el servidor; nunca se usa
 * /canciones (incluye las ocultas).
 */
export async function loadRitmoCatalog(): Promise<RitmoCatalog> {
  const payload = await getThemeDiscovery(true);
  const songs = payload.songs.filter((song) => song.url).map(toRitmoSong);
  return { isAdmin: payload.isAdmin, songs, byId: new Map(songs.map((song) => [song.id, song])) };
}

/** Convierte ids en canciones jugables, en el mismo orden y sin ocultas. */
export async function toVisibleSongs(ids: string[], catalog: RitmoCatalog): Promise<RitmoSong[]> {
  const youtubeIds = ids.filter((id) => id.startsWith("youtube:"));
  const youtube = new Map<string, RitmoSong>();
  if (youtubeIds.length > 0) {
    // Si no se puede saber cuales estan ocultas, no se muestra ninguna.
    const hidden = catalog.isAdmin ? new Set<string>() : await listHiddenSongIds().then((list) => new Set(list), () => null);
    if (hidden) {
      const found = await lookupYoutubeTracks(youtubeIds).catch(() => [] as ApiSong[]);
      found.forEach((song) => {
        if (song.url && !hidden.has(song.id)) youtube.set(song.id, toRitmoSong(song));
      });
    }
  }
  const seen = new Set<string>();
  const result: RitmoSong[] = [];
  for (const id of ids) {
    const song = id.startsWith("youtube:") ? youtube.get(id) : catalog.byId.get(id);
    if (!song || seen.has(id)) continue;
    seen.add(id);
    result.push(song);
  }
  return result;
}

export async function listRitmoCollections(uid: string | null): Promise<RitmoCollection[]> {
  const [globals, own, albums] = await Promise.all([
    radioGet<ApiPlaylistInfo[]>("/playlists").catch(() => [] as ApiPlaylistInfo[]),
    uid ? listOwnPrivatePlaylists(uid).catch(() => []) : Promise.resolve([]),
    listAlbums().catch(() => []),
  ]);
  return [
    ...own.map((playlist) => ({
      kind: "private" as const,
      id: playlist.id,
      name: playlist.nombre,
      count: playlist.songIds.length,
      iconUrl: playlist.iconUrl,
    })),
    ...globals.map((playlist) => ({
      kind: "global" as const,
      id: playlist.id,
      name: playlist.nombre,
      count: playlist.numCanciones,
      iconUrl: playlist.iconUrl,
    })),
    ...albums.map((album) => ({
      kind: "album" as const,
      id: album.id,
      name: album.nombre,
      count: album.numCanciones,
      iconUrl: album.iconUrl,
    })),
  ];
}

/** Canciones de una playlist o album, ya filtradas para quien juega. */
export async function resolveRitmoCollection(collection: RitmoCollection, catalog: RitmoCatalog): Promise<RitmoSong[]> {
  let ids: string[] = [];
  if (collection.kind === "global") {
    const response = await fetch(`${MUSIC_API_URL}/playlist/${encodeURIComponent(collection.id)}`);
    if (!response.ok) throw new Error("No se pudo cargar la playlist.");
    const data = (await response.json()) as { canciones?: ApiSong[] };
    ids = (data.canciones ?? []).map((song) => song.id);
  } else if (collection.kind === "private") {
    const playlist = await getPrivatePlaylist(collection.id);
    if (!playlist) throw new Error("No se pudo cargar la playlist.");
    ids = playlist.songIds;
  } else {
    const album = await getAlbum(collection.id);
    // Solo pistas ya publicadas o reveladas: el resto sigue siendo secreto.
    ids = album.tracks
      .filter((entry) => entry.song && (entry.state === "revealed" || entry.state === "normal"))
      .sort((a, b) => a.position - b.position)
      .map((entry) => entry.song!.id);
  }
  return toVisibleSongs(ids, catalog);
}
