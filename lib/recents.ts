"use client";

// «Seguir escuchando»: las últimas listas que han sonado y por qué canción iban.
// Se guarda en este navegador y por usuario; no hace lecturas en Firestore.

import { useSyncExternalStore } from "react";
import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";
import { auth } from "@/lib/firebase";

export interface RecentItem {
  source: MusicPlaylistSource;
  trackId: string;
  trackName: string;
  iconUrl: string | null;
  at: number;
  /** Canciones oídas de esta lista por la mañana, por la tarde y por la noche; lo antiguo va pesando menos. */
  heat?: number[];
}

const MAX = 12;
const HOUR = 3_600_000;
/** En una semana, lo escuchado pesa la mitad. */
const HALF_LIFE = 7 * 24 * HOUR;
const EMPTY: RecentItem[] = [];
const listeners = new Set<() => void>();
let loadedKey = "";
let items: RecentItem[] = EMPTY;

const storageKey = () => `farreo-recents-v1:${auth?.currentUser?.uid || "guest"}`;

function read(fresh = false): RecentItem[] {
  const key = storageKey();
  if (key === loadedKey && !fresh) return items;
  loadedKey = key;
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || "[]");
    items = Array.isArray(value) ? value : EMPTY;
  } catch {
    items = EMPTY;
  }
  return items;
}

/** 0 mañana, 1 tarde, 2 noche: los mismos tramos que el saludo de Inicio. */
export const dayPart = (hour = new Date().getHours()) => (hour >= 6 && hour < 14 ? 0 : hour >= 14 && hour < 21 ? 1 : 2);

const fadedHeat = (item: RecentItem | undefined, now: number) =>
  [0, 1, 2].map((part) => (item?.heat?.[part] ?? 0) * 0.5 ** ((now - (item?.at ?? now)) / HALF_LIFE));

export interface RankedRecent {
  item: RecentItem;
  /** De 0 a 1 respecto a la que más pesa. */
  weight: number;
  why: string | null;
}

/** De más a menos a mano ahora: lo mucho que se pone, sobre todo a esta hora, y lo reciente que es. */
export function rankRecents(list: RecentItem[], limit: number, now = Date.now()): RankedRecent[] {
  const part = dayPart();
  const scored = list.map((item) => {
    const heat = fadedHeat(item, now);
    const total = heat[0] + heat[1] + heat[2];
    return { item, total, here: heat[part], score: total + 2 * heat[part] + 4 * 0.5 ** ((now - item.at) / (12 * HOUR)) + 1 };
  }).sort((a, b) => b.score - a.score).slice(0, limit);
  const most = Math.max(...scored.map((entry) => entry.total));
  return scored.map(({ item, total, here, score }) => {
    const days = Math.floor((now - item.at) / (24 * HOUR));
    const why = total >= 5 && total === most ? "La que más pones"
      : total >= 4 && here / total > 0.6 ? `La pones mucho por la ${["mañana", "tarde", "noche"][part]}`
        : days >= 3 ? `Hace ${days} días que no suena` : null;
    return { item, weight: score / scored[0].score, why };
  });
}

export function recordRecent(source: MusicPlaylistSource | null, track: MusicTrack | null) {
  if (!source || !track || !["global", "private", "album"].includes(source.type)) return;
  // De nuevo del disco: otra pestaña ha podido apuntar listas que aquí no se conocen, y se perderían.
  const last = read(true).find((item) => item.source.id === source.id && item.source.type === source.type);
  const now = Date.now();
  const heat = fadedHeat(last, now);
  // Pausar y seguir con la misma canción no cuenta como otra.
  if (last?.trackId !== track.id) heat[dayPart()] += 1;
  const rest = read().filter((item) => item.source.id !== source.id || item.source.type !== source.type);
  items = [{ source, trackId: track.id, trackName: track.name, iconUrl: track.iconUrl ?? null, at: now, heat }, ...rest].slice(0, MAX);
  try {
    window.localStorage.setItem(loadedKey, JSON.stringify(items));
  } catch {
    /* sin espacio: se queda solo en memoria */
  }
  listeners.forEach((listener) => listener());
}

const onOtherTab = (event: StorageEvent) => {
  if (event.key !== loadedKey) return;
  read(true);
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  if (listeners.size === 0) window.addEventListener("storage", onOtherTab);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onOtherTab);
  };
};

export function useRecents(): RecentItem[] {
  return useSyncExternalStore(subscribe, () => read(), () => EMPTY);
}
