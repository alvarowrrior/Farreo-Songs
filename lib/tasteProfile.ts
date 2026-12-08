"use client";

// Perfil de gustos del usuario (backend/tasteProfiles.js), para mostrarlo.

import { auth } from "@/lib/firebase";
import { MUSIC_API_URL } from "@/lib/radioApi";

export interface TasteTag {
  tag: string;
  kind: "tema" | "estilo";
  name: string;
  /** Porcentaje de su gusto que cae en esta etiqueta (0-100, suavizado). */
  affinity: number;
  /** Porcentaje del catalogo con esta etiqueta. */
  base: number;
  /** Cuanto mas que en el catalogo (1 = igual). */
  lift: number;
  weight: number;
}

export interface TasteProfile {
  /** false: el usuario ha quitado las recomendaciones personalizadas (sin stats ni etiquetas). */
  personalized?: boolean;
  stats: null | {
    songsListened: number;
    listens: { full: number; partial: number; skip: number };
    playlistSongs: number;
    positiveSongs: number;
    noRecommend: number;
  };
  tags: TasteTag[];
  audio: { songs: number; centers: { share: number; songIds: string[] }[] } | null;
}

export async function getMyTaste(): Promise<TasteProfile> {
  const user = auth?.currentUser;
  if (!user) throw new Error("Inicia sesión para ver tus gustos.");
  const response = await fetch(`${MUSIC_API_URL}/me/taste`, {
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as TasteProfile & { error?: string };
  if (!response.ok) throw new Error(data.error || "No se pudieron cargar tus gustos.");
  return data;
}

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth?.currentUser;
  if (!user) throw new Error("Inicia sesión para cambiar tus recomendaciones.");
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

/**
 * Opcion del perfil «Recomendaciones personalizadas» (activada por defecto).
 * Desactivada: no se guarda lo que escucha, no hay sugerencias en sus playlists
 * y sus semanales son las de temas al azar.
 */
export async function setPersonalizedRecommendations(personalized: boolean): Promise<boolean> {
  const response = await fetch(`${MUSIC_API_URL}/me/recommendation-settings`, {
    method: "PUT",
    headers: { ...(await authHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify({ personalized }),
  });
  const data = (await response.json().catch(() => ({}))) as { personalized?: boolean; error?: string };
  if (!response.ok || typeof data.personalized !== "boolean") throw new Error(data.error || "No se pudo guardar la opción.");
  return data.personalized;
}
