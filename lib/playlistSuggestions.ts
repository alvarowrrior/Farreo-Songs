"use client";

// «Recomendadas» al final de una playlist propia (backend: farreoSafetyPreload
// /me/playlist-suggestions). El «−» la quita solo de las sugerencias de esa
// playlist; para quitarla de todo esta «No recomendar».

import { auth } from "@/lib/firebase";
import { MUSIC_API_URL, type ApiSong } from "@/lib/radioApi";

export const PLAYLIST_SUGGESTIONS = 5;

async function request(path: string, init?: RequestInit): Promise<ApiSong[]> {
  const user = auth?.currentUser;
  if (!user) return [];
  const response = await fetch(`${MUSIC_API_URL}/me/playlist-suggestions/${path}`, {
    ...init,
    headers: { ...(init?.headers || {}), Authorization: `Bearer ${await user.getIdToken()}` },
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as { songs?: ApiSong[]; error?: string };
  if (!response.ok) throw new Error(data.error || "No se pudieron cargar las recomendadas.");
  return Array.isArray(data.songs) ? data.songs : [];
}

export function getPlaylistSuggestions(playlistId: string) {
  return request(`${encodeURIComponent(playlistId)}?limit=${PLAYLIST_SUGGESTIONS}`);
}

/** «−»: no volver a sugerirla en esta playlist. Devuelve las nuevas sugerencias. */
export function dismissPlaylistSuggestion(playlistId: string, songId: string) {
  return request(`${encodeURIComponent(playlistId)}/dismiss?limit=${PLAYLIST_SUGGESTIONS}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ songId }),
  });
}
