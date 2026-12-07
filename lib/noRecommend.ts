"use client";

// «No recomendar»: canciones que el usuario no quiere ver en ninguna
// recomendacion (la del dia, las semanales, similares y, mas adelante, las
// sugerencias de sus playlists). Vive en el servidor; aqui se guarda una copia
// para filtrar al instante y avisar a la interfaz.

import { useSyncExternalStore } from "react";
import { auth } from "@/lib/firebase";
import { MUSIC_API_URL } from "@/lib/radioApi";

export interface NoRecommendEntry {
  songId: string;
  at: number | null;
  song: { id: string; name: string; iconUrl: string | null } | null;
}

export const NO_RECOMMEND_CHANGED_EVENT = "farreo:no-recommend-changed";

let entries: NoRecommendEntry[] = [];
let ids: ReadonlySet<string> = new Set();
let loadedFor: string | null = null;
let pending: Promise<NoRecommendEntry[]> | null = null;
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();
const EMPTY_ENTRIES: NoRecommendEntry[] = [];

function set(next: NoRecommendEntry[]) {
  entries = next;
  ids = new Set(next.map((entry) => entry.songId));
  listeners.forEach((listener) => listener());
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(NO_RECOMMEND_CHANGED_EVENT));
}

async function request(method: "GET" | "PUT" | "DELETE", songId?: string) {
  const user = auth?.currentUser;
  if (!user) throw new Error("Inicia sesión para elegir qué no recomendarte.");
  const response = await fetch(`${MUSIC_API_URL}/me/no-recommend${songId ? `/${encodeURIComponent(songId)}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
    cache: "no-store",
  });
  const data = (await response.json().catch(() => null)) as NoRecommendEntry[] | { error?: string } | null;
  if (!response.ok || !Array.isArray(data)) {
    throw new Error((data && !Array.isArray(data) && data.error) || "No se pudo guardar.");
  }
  return data;
}

/** Carga la lista del usuario actual (una vez por sesion). */
export function loadNoRecommend(force = false): Promise<NoRecommendEntry[]> {
  const uid = auth?.currentUser?.uid || null;
  if (!uid) {
    if (loadedFor !== null) {
      loadedFor = null;
      set([]);
    }
    return Promise.resolve([]);
  }
  if (!force && loadedFor === uid) return Promise.resolve(entries);
  if (pending) return pending;
  pending = request("GET")
    .then((list) => {
      if (auth?.currentUser?.uid === uid) {
        loadedFor = uid;
        set(list);
      }
      return list;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function isNoRecommended(songId: string) {
  return ids.has(songId);
}

export function getNoRecommendEntries() {
  return entries;
}

/** Marca o desmarca. Las recomendaciones guardadas en el navegador se tiran. */
export async function setNoRecommend(songId: string, on: boolean) {
  const list = await request(on ? "PUT" : "DELETE", songId);
  loadedFor = auth?.currentUser?.uid || null;
  set(list);
  try {
    for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith("farreo-home-recommendations-")) window.localStorage.removeItem(key);
    }
  } catch {
    /* nada */
  }
  return list;
}

/**
 * Accion de menu: pide confirmacion y cambia el estado. Devuelve el mensaje
 * para mostrar, o null si se cancelo.
 */
export async function toggleNoRecommendWithConfirm(song: { id: string; name: string }) {
  const on = !ids.has(song.id);
  if (on && !window.confirm(`¿No volver a recomendarte «${song.name}»?\n\nNo saldrá en la canción del día, las semanales ni las sugerencias. Puedes deshacerlo desde el mismo menú o tu perfil.`)) {
    return null;
  }
  await setNoRecommend(song.id, on);
  return on ? `«${song.name}» ya no se te recomendará.` : `«${song.name}» se te volverá a recomendar.`;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Ids marcados, para filtrar en la interfaz (se actualiza al cambiar). */
export function useNoRecommendIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => ids, () => EMPTY);
}

export function useNoRecommendEntries(): NoRecommendEntry[] {
  return useSyncExternalStore(subscribe, () => entries, () => EMPTY_ENTRIES);
}

export const noRecommendLabel = (songId: string) => (ids.has(songId) ? "Volver a recomendar" : "No recomendar");

/** Aviso corto en pantalla (lo muestra DesktopSongRadioContextEnhancer en la web). */
export const SONG_NOTICE_EVENT = "farreo:song-notice";
export function announceSongNotice(message: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SONG_NOTICE_EVENT, { detail: message }));
}

/** Para menus: cambia el estado con confirmacion y avisa del resultado. */
export function runNoRecommendAction(song: { id: string; name: string }, notify: (message: string) => void = announceSongNotice) {
  void toggleNoRecommendWithConfirm(song)
    .then((message) => {
      if (message) notify(message);
    })
    .catch((error: unknown) => notify(error instanceof Error ? error.message : "No se pudo guardar."));
}
