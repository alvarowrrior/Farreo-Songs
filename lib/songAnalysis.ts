"use client";

// Analisis de audio de las canciones (backend/songAnalysis.js): estado e
// informe para administracion, y nombres en espanol de los estilos de Discogs.

import { auth } from "@/lib/firebase";
import { MUSIC_API_URL } from "@/lib/radioApi";
import type { SongTheme } from "@/lib/songThemes";

export interface SongAnalysisStatus {
  enabled: boolean;
  version: number;
  total: number;
  analyzed: number;
  pending: number;
  failed: { songId: string; error: string; at: number }[];
  current: { songIds: string[]; startedAt: number } | null;
  waitingForCharts: boolean;
}

export interface StyleShare {
  name: string;
  count: number;
  /** Porcentaje de canciones (0-100). */
  share: number;
  /** Cuanto mas frecuente que en el catalogo (1 = igual). */
  lift: number | null;
}

export interface AnalysisStyle {
  name: string;
  score: number;
}

export interface SongAnalysisRow {
  id: string;
  name: string;
  iconUrl: string | null;
  themeIds: string[];
  analyzed: boolean;
  styles: AnalysisStyle[];
  moods: Record<"happy" | "sad" | "aggressive" | "relaxed" | "party", number> | null;
  danceability: number | null;
  voice: number | null;
  bpm: number | null;
  /** Estilos de Farreo aprendidos («Farreo---dembow»); example: es una de las canciones de ejemplo. */
  farreoStyles?: (AnalysisStyle & { example?: boolean })[];
}

export interface LearnedStyleSummary {
  name: string;
  examples: number;
  ready: boolean;
  /** Por que no se aplica: faltan ejemplos, o sus canciones no suenan parecidas. */
  reason?: "examples" | "incoherent" | null;
  matches: number;
  threshold: number | null;
  /** Cuanto se parecen sus ejemplos entre si (0-1). */
  coherence?: number | null;
}

export interface SongAnalysisReport {
  status: SongAnalysisStatus;
  catalog: { songs: number; analyzed: number; genres: StyleShare[] };
  themes: (SongTheme & {
    songCount: number;
    analyzedCount: number;
    genres: StyleShare[];
    styles: StyleShare[];
    /** Discogs ya tiene este estilo: lo pondra el analisis. */
    coveredByDiscogs?: boolean;
    /** Estilo de Farreo aprendido de sus canciones (solo temas marcados como estilo). */
    learned?: LearnedStyleSummary | null;
  })[];
  songs: SongAnalysisRow[];
}

async function headers() {
  const user = auth?.currentUser;
  if (!user) throw new Error("Inicia sesión como administrador.");
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

async function parse<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(data.error || "No se pudo cargar el análisis.");
  return data as T;
}

export async function getSongAnalysisReport() {
  return parse<SongAnalysisReport>(await fetch(`${MUSIC_API_URL}/admin/song-analysis/report`, { headers: await headers(), cache: "no-store" }));
}

export async function getSongAnalysisStatus() {
  return parse<SongAnalysisStatus>(await fetch(`${MUSIC_API_URL}/admin/song-analysis/status`, { headers: await headers(), cache: "no-store" }));
}

export async function rescanSongAnalysis() {
  return parse<SongAnalysisStatus>(await fetch(`${MUSIC_API_URL}/admin/song-analysis/rescan`, { method: "POST", headers: await headers() }));
}

// --- Nombres -------------------------------------------------------------------

const GENRES: Record<string, string> = {
  Blues: "Blues",
  "Brass & Military": "Banda y militar",
  "Children's": "Infantil",
  Classical: "Clásica",
  Electronic: "Electrónica",
  "Folk, World, & Country": "Folk, del mundo y country",
  "Funk / Soul": "Funk y soul",
  "Hip Hop": "Hip hop",
  Jazz: "Jazz",
  Latin: "Latina",
  "Non-Music": "No musical",
  Pop: "Pop",
  Reggae: "Reggae",
  Rock: "Rock",
  "Stage & Screen": "Cine, teatro y videojuegos",
  Farreo: "Farreo",
};

// Solo los que tienen un nombre propio en espanol; el resto se usa tal cual.
const STYLES: Record<string, string> = {
  Ballad: "Balada",
  Bolero: "Bolero",
  Choral: "Coral",
  Classical: "Clásica",
  Contemporary: "Contemporánea",
  Country: "Country",
  "Children's": "Infantil",
  Educational: "Educativa",
  Flamenco: "Flamenco",
  Folk: "Folk",
  "Folk Rock": "Folk rock",
  "Hard Rock": "Hard rock",
  "Heavy Metal": "Heavy metal",
  Marches: "Marchas",
  Military: "Militar",
  Musical: "Musical",
  "Nursery Rhymes": "Canciones infantiles",
  Opera: "Ópera",
  Parody: "Parodia",
  "Pop Rock": "Pop rock",
  Romantic: "Romántica",
  Score: "Banda sonora",
  Soundtrack: "Banda sonora",
  Story: "Cuento",
  "Symphonic Rock": "Rock sinfónico",
  Theme: "Sintonía",
  "Video Game Music": "Música de videojuegos",
  Vocal: "Vocal",
};

/** «Rock---Pop Rock» -> { genre: "Rock", style: "Pop rock" }. */
export function styleLabel(name: string) {
  const [genre, style] = name.split("---");
  return {
    genre: GENRES[genre] ?? genre,
    style: style ? (STYLES[style] ?? style) : (GENRES[genre] ?? genre),
  };
}

export const genreLabel = (name: string) => GENRES[name] ?? name;

export const MOOD_LABELS: Record<string, string> = {
  happy: "Alegre",
  sad: "Triste",
  aggressive: "Agresiva",
  relaxed: "Relajada",
  party: "Fiestera",
};
