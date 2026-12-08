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
  stats: {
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
