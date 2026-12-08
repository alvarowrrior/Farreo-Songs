"use client";

import { auth } from "@/lib/firebase";
import { isNoRecommended } from "@/lib/noRecommend";
import { MUSIC_API_URL, type ApiSong } from "@/lib/radioApi";

const ADMIN_EMAILS = (process.env.NEXT_PUBLIC_ADMIN_EMAILS || "")
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

const POSITIVE_CACHE_TTL_MS = 60 * 1000;
const EMPTY_CACHE_TTL_MS = 10 * 1000;

const cache = new Map<string, { expiresAt: number; songs: ApiSong[] }>();
const pending = new Map<string, Promise<ApiSong[]>>();

const isCurrentUserAdmin = () => {
  const email = auth?.currentUser?.email?.trim().toLowerCase() || "";
  return Boolean(email && ADMIN_EMAILS.includes(email));
};

async function listAdminSimilarSongs(songId: string, limit: number) {
  // Admin discovery is deliberately fresh (admins are who change themes and
  // visibility). The server includes hidden songs for an admin token and
  // ranks by the audio analysis, falling back to shared themes.
  const user = auth?.currentUser;
  const response = await fetch(`${MUSIC_API_URL}/songs/${encodeURIComponent(songId)}/similar?limit=${limit}`, {
    cache: "no-store",
    headers: user ? { Authorization: `Bearer ${await user.getIdToken()}` } : undefined,
  });
  const data = await response.json().catch(() => ([])) as ApiSong[] & { error?: string };
  if (!response.ok) throw new Error(data.error || "No se pudieron cargar canciones similares.");
  return Array.isArray(data) ? data : [];
}

export function invalidateSimilarSongs(songId?: string) {
  if (!songId) {
    cache.clear();
    return;
  }

  const prefix = `${songId}:`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

/** Similares sin las que el usuario marco como «No recomendar». */
export async function listSimilarSongs(songId: string, limit = 12) {
  const songs = await listSimilarSongsUnfiltered(songId, limit);
  return songs.filter((song) => !isNoRecommended(song.id));
}

async function listSimilarSongsUnfiltered(songId: string, limit: number) {
  const safeLimit = Math.min(30, Math.max(1, Number(limit) || 12));

  // The public backend intentionally removes hidden songs. That is correct for
  // normal users, but an admin is allowed to inspect hidden songs too. Use the
  // already protected /admin/canciones catalogue so a hidden source (or hidden
  // candidate) can still participate in Admin similar-song discovery.
  if (isCurrentUserAdmin()) {
    return listAdminSimilarSongs(songId, safeLimit);
  }

  const key = `${songId}:${safeLimit}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.songs;

  const existing = pending.get(key);
  if (existing) return existing;

  const request = (async () => {
    const response = await fetch(
      `${MUSIC_API_URL}/songs/${encodeURIComponent(songId)}/similar?limit=${safeLimit}`,
      { cache: "no-store" },
    );
    const data = await response.json().catch(() => ([])) as ApiSong[] & { error?: string };
    if (!response.ok) throw new Error(data.error || "No se pudieron cargar canciones similares.");

    // Empty results are intentionally very short lived. A song may have just
    // been re-tagged while another tab still had an old result in memory.
    const ttl = data.length > 0 ? POSITIVE_CACHE_TTL_MS : EMPTY_CACHE_TTL_MS;
    cache.set(key, { expiresAt: Date.now() + ttl, songs: data });
    return data;
  })().finally(() => pending.delete(key));

  pending.set(key, request);
  return request;
}
