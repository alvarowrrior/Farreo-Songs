"use client";

import { auth } from "@/lib/firebase";
import { recordOpened } from "@/lib/openedLists";
import { MUSIC_API_URL, type ApiSong, type RadioInsertAt } from "@/lib/radioApi";

const VISITOR_STORAGE_KEY = "farreo-album-visitor-token";

export type AlbumTrackState = "scheduled" | "mystery" | "revealed" | "normal";

export interface AlbumCard {
  id: string;
  nombre: string;
  iconUrl?: string | null;
  numCanciones: number;
  scheduledCount?: number;
  revelationEnabled: boolean;
  revelationVersion: number;
  followerCount: number;
  createdAt?: string | null;
  updatedAt?: string | null;
  isFollowing?: boolean;
  followedAt?: string | null;
  lastOpenedAt?: string | null;
}

export interface AlbumTrackEntry {
  entryId: string;
  position: number;
  addedAt?: string | null;
  releaseAt?: string | null;
  state: AlbumTrackState;
  song?: ApiSong | null;
}

export interface AlbumDetail extends AlbumCard {
  tracks: AlbumTrackEntry[];
  serverTime: number;
  futureCount: number;
  fullyPublished: boolean;
}

export class AlbumApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function visitorToken() {
  if (typeof window === "undefined") return null;
  const existing = window.localStorage.getItem(VISITOR_STORAGE_KEY);
  if (existing) return existing;

  const response = await fetch(`${MUSIC_API_URL}/album-session`, { method: "POST" });
  const data = await response.json().catch(() => ({})) as { token?: string; error?: string };
  if (!response.ok || !data.token) throw new AlbumApiError(data.error || "No se pudo iniciar la revelación.", response.status);
  window.localStorage.setItem(VISITOR_STORAGE_KEY, data.token);
  return data.token;
}

async function albumHeaders(options: { admin?: boolean; json?: boolean } = {}) {
  const headers: Record<string, string> = {};
  if (options.json) headers["Content-Type"] = "application/json";
  const user = auth?.currentUser;
  if (user) {
    headers.Authorization = `Bearer ${await user.getIdToken()}`;
  } else if (!options.admin) {
    const token = await visitorToken();
    if (token) headers["X-Farreo-Visitor-Token"] = token;
  }
  return headers;
}

async function parse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new AlbumApiError(data.error || "No se pudo conectar con los álbumes.", response.status);
  return data as T;
}

async function request<T>(path: string, init: RequestInit = {}, options: { admin?: boolean; json?: boolean } = {}) {
  const headers = await albumHeaders(options);
  const result = parse<T>(await fetch(`${MUSIC_API_URL}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
  }));
  // Seguir, dejar de seguir o editar cambia la lista: la siguiente se pide de nuevo.
  // Abrir un album, revelar una pista o estrenarla no la cambia, y cada peticion
  // le cuesta al servidor una lectura de Firestore por album.
  if (init.method && init.method !== "GET" && !/\/(touch|reveal|first-play)$/.test(path)) albumList = null;
  return result;
}

// La lista de albumes la piden a la vez la barra lateral, la biblioteca, la
// radio... Se comparte una sola peticion y se reutiliza unos segundos. Si el
// servidor falla (p. ej. 429 por muchas peticiones) se devuelve la ultima
// lista buena en vez de dejar la pagina sin albumes.
const ALBUM_LIST_TTL_MS = 15_000;
let albumList: { viewer: string; at: number; value: Promise<AlbumCard[]> } | null = null;
let lastGoodAlbums: { viewer: string; value: AlbumCard[] } | null = null;

export function listAlbums(): Promise<AlbumCard[]> {
  const viewer = auth?.currentUser?.uid ?? "guest";
  if (albumList && albumList.viewer === viewer && Date.now() - albumList.at < ALBUM_LIST_TTL_MS) return albumList.value;
  const value = request<AlbumCard[]>("/albums").then(
    (albums) => {
      lastGoodAlbums = { viewer, value: albums };
      return albums;
    },
    (error: unknown) => {
      if (albumList?.value === value) albumList = null;
      if (lastGoodAlbums?.viewer === viewer) return lastGoodAlbums.value;
      throw error;
    },
  );
  albumList = { viewer, at: Date.now(), value };
  return value;
}
export const listSongAlbums = (songId: string) => request<AlbumCard[]>(`/songs/${encodeURIComponent(songId)}/albums`);
// Lo ultimo que se supo de cada album, para que volver a Inicio no lo pida otra vez.
const ALBUM_DETAIL_TTL_MS = 10 * 60_000;
const albumDetails = new Map<string, { viewer: string; at: number; value: AlbumDetail }>();
export async function getAlbum(albumId: string) {
  const viewer = auth?.currentUser?.uid ?? "guest";
  const value = await request<AlbumDetail>(`/albums/${encodeURIComponent(albumId)}`);
  albumDetails.set(albumId, { viewer, at: Date.now(), value });
  return value;
}
/** Como `getAlbum`, pero reutiliza lo reciente si el album no ha cambiado ni se ha estrenado nada. */
export async function getKnownAlbum(album: AlbumCard) {
  const known = albumDetails.get(album.id);
  const now = Date.now();
  const fresh = known && known.viewer === (auth?.currentUser?.uid ?? "guest") && now - known.at < ALBUM_DETAIL_TTL_MS
    && known.value.updatedAt === album.updatedAt && known.value.revelationVersion === album.revelationVersion
    && !known.value.tracks.some((track) => track.state === "scheduled" && track.releaseAt && new Date(track.releaseAt).getTime() <= now);
  return fresh ? known.value : getAlbum(album.id);
}
export const getAdminAlbum = (albumId: string) => request<AlbumDetail>(`/admin/albums/${encodeURIComponent(albumId)}`, {}, { admin: true });

export async function revealAlbumTrack(albumId: string, entryId: string) {
  const result = await request<{
    entryId: string;
    variant: number;
    song: ApiSong;
  }>(`/albums/${encodeURIComponent(albumId)}/tracks/${encodeURIComponent(entryId)}/reveal`, { method: "POST" });
  const known = albumDetails.get(albumId);
  if (known) known.value = withRevealed(known.value, entryId, result.song);
  return result;
}
export const withRevealed = (album: AlbumDetail, entryId: string, song: ApiSong): AlbumDetail => ({
  ...album,
  tracks: album.tracks.map((track) => (track.entryId === entryId ? { ...track, state: "revealed", song } : track)),
});

export const claimAlbumFirstPlay = (albumId: string, entryId: string) => request<{
  forcePitch: boolean;
  firstPlay: boolean;
}>(`/albums/${encodeURIComponent(albumId)}/tracks/${encodeURIComponent(entryId)}/first-play`, { method: "POST" });

const setFollow = async (albumId: string, method: "POST" | "DELETE") => {
  const result = await request<{ success: boolean }>(`/albums/${encodeURIComponent(albumId)}/follow`, { method });
  albumList = null; // la lista guardada lleva el «siguiendo» de antes
  return result;
};
export const followAlbum = (albumId: string) => setFollow(albumId, "POST");
export const unfollowAlbum = (albumId: string) => setFollow(albumId, "DELETE");
export async function touchAlbum(albumId: string) {
  await recordOpened(`album:${albumId}`, () => request(`/albums/${encodeURIComponent(albumId)}/touch`, { method: "POST" }));
  const current = albumList;
  const albums = await current?.value.catch(() => null);
  if (!current || !albums || albumList !== current) return;
  const lastOpenedAt = new Date().toISOString();
  albumList = { ...current, value: Promise.resolve(albums.map((album) => (album.id === albumId ? { ...album, lastOpenedAt } : album))) };
}

export async function addAlbumToRadio<T>(albumId: string, input: {
  entryIds: string[];
  insertAt?: RadioInsertAt;
  shuffle?: boolean;
  pitch?: number;
  randomPitch?: boolean;
  addedBy?: string;
}) {
  const headers = await albumHeaders({ json: true });
  return parse<T>(await fetch(`${MUSIC_API_URL}/radio/queue/album`, {
    method: "POST",
    headers,
    body: JSON.stringify({ albumId, ...input }),
  }));
}

export async function createAlbum(form: FormData) {
  return request<{ success: boolean; id: string }>("/admin/albums", { method: "POST", body: form }, { admin: true });
}

export async function updateAlbum(albumId: string, form: FormData) {
  return request<{ success: boolean }>(`/admin/albums/${encodeURIComponent(albumId)}`, { method: "PATCH", body: form }, { admin: true });
}

export const deleteAlbum = (albumId: string) => request<{ success: boolean }>(`/admin/albums/${encodeURIComponent(albumId)}`, { method: "DELETE" }, { admin: true });

export const addAlbumTrack = (albumId: string, input: { songId: string; releaseAt?: string | null }) => request<{ success: boolean }>(
  `/admin/albums/${encodeURIComponent(albumId)}/tracks`,
  { method: "POST", body: JSON.stringify(input) },
  { admin: true, json: true },
);

export const updateAlbumTrack = (albumId: string, entryId: string, releaseAt?: string | null) => request<{ success: boolean }>(
  `/admin/albums/${encodeURIComponent(albumId)}/tracks/${encodeURIComponent(entryId)}`,
  { method: "PATCH", body: JSON.stringify({ releaseAt: releaseAt || null }) },
  { admin: true, json: true },
);

export const removeAlbumTrack = (albumId: string, entryId: string) => request<{ success: boolean }>(
  `/admin/albums/${encodeURIComponent(albumId)}/tracks/${encodeURIComponent(entryId)}`,
  { method: "DELETE" },
  { admin: true },
);

export const reorderAlbumTracks = (albumId: string, entryIds: string[]) => request<{ success: boolean }>(
  `/admin/albums/${encodeURIComponent(albumId)}/reorder`,
  { method: "POST", body: JSON.stringify({ entryIds }) },
  { admin: true, json: true },
);
