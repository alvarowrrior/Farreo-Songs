// Cliente de backend/ritmoChallenges.js: reto diario y retos eventuales.
// Las rutas publicas llevan la sesion por BackendAuthBridge; las de admin
// mandan el token a mano, como lib/ritmoChartQueue.ts.

import { auth } from "@/lib/firebase";
import { MUSIC_API_URL } from "@/lib/radioApi";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";

export type ChallengePhase = "upcoming" | "active" | "ended";

export type ChallengeIcon = { kind: "glyph"; glyph: string } | { kind: "image"; url: string };

export interface ChallengeSong {
  id: string;
  name: string;
  iconUrl: string | null;
  url: string;
}

export interface ChallengeBoardRow {
  rank: number;
  name: string;
  avatar: string | null;
  score: number;
  me: boolean;
  grade?: string;
  accuracy?: number;
  /** Clasificacion general de un reto: niveles con marca y notas S. */
  levels?: number;
  s?: number;
}

export interface ChallengeBoard {
  top: ChallengeBoardRow[];
  me: ChallengeBoardRow | null;
  total: number;
}

export interface DailyChallenge {
  date: string;
  /** Cuando sale el siguiente (medianoche de Madrid). */
  nextAt: number;
  difficulty: RitmoDifficulty;
  song: ChallengeSong | null;
  ready: boolean;
  played: number;
  total: number;
  leader: { name: string; score: number } | null;
  me: { rank: number; score: number; grade: string } | null;
}

export interface ChallengeLevel {
  id: string;
  number: number;
  difficulty: RitmoDifficulty;
  /** null mientras el reto no ha empezado: es sorpresa. */
  song: ChallengeSong | null;
  ready: boolean | null;
  total: number;
  me: { rank: number; score: number; grade: string; accuracy: number } | null;
  board?: ChallengeBoard | null;
}

export interface RitmoChallenge {
  id: string;
  name: string;
  description: string;
  icon: ChallengeIcon;
  color: string;
  startsAt: number | null;
  endsAt: number | null;
  phase: ChallengePhase;
  players: number;
  me: { rank: number; score: number; levels: number } | null;
  levels: ChallengeLevel[];
}

export interface ChallengeList {
  serverNow: number;
  daily: DailyChallenge;
  events: RitmoChallenge[];
}

export interface DailyDetail {
  serverNow: number;
  daily: DailyChallenge;
  board: ChallengeBoard;
}

export interface ChallengeDetail {
  serverNow: number;
  event: RitmoChallenge;
  board: ChallengeBoard;
}

async function json<T>(response: Response, fallback: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || fallback);
  return body;
}

const base = `${MUSIC_API_URL}/ritmo/challenges`;

/** Lista del menu. Un servidor sin la ruta responde 404: null. */
export async function getChallenges(signal?: AbortSignal): Promise<ChallengeList | null> {
  const response = await fetch(base, { cache: "no-store", signal });
  if (response.status === 404) return null;
  return json<ChallengeList>(response, "No se pudieron cargar los retos.");
}

export async function getDailyDetail(signal?: AbortSignal) {
  return json<DailyDetail>(await fetch(`${base}/daily`, { cache: "no-store", signal }), "No se pudo cargar el reto diario.");
}

export async function getChallengeDetail(id: string, signal?: AbortSignal) {
  return json<ChallengeDetail>(
    await fetch(`${base}/${encodeURIComponent(id)}`, { cache: "no-store", signal }),
    "No se pudo cargar el reto.",
  );
}

// --- Administracion --------------------------------------------------------

export interface AdminChallengeLevel {
  id: string;
  number: number;
  songId: string;
  difficulty: RitmoDifficulty;
  name: string;
  iconUrl: string | null;
  url: string;
  /** Estado del chart: ready, queued, processing, failed, missing, unknown. */
  chart: string;
  plays: number;
}

export type StoredChallengeIcon = { kind: "glyph"; glyph: string } | { kind: "image"; file: string };

export interface AdminChallenge extends Omit<RitmoChallenge, "levels" | "icon"> {
  icon: StoredChallengeIcon;
  levels: AdminChallengeLevel[];
  createdAt: number;
  updatedAt: number;
}

export interface AdminDailyDay {
  date: string;
  songId?: string;
  name?: string;
  iconUrl?: string | null;
  chart?: string;
}

export interface AdminChallenges {
  serverNow: number;
  daily: { today: AdminDailyDay; tomorrow: AdminDailyDay; nextAt: number; played: number };
  events: AdminChallenge[];
}

export interface ChallengeInput {
  name: string;
  description: string;
  icon: StoredChallengeIcon;
  color: string;
  startsAt: number | null;
  endsAt: number | null;
  levels: { id?: string; songId: string; difficulty: RitmoDifficulty }[];
}

async function admin<T>(path: string, init?: RequestInit): Promise<T> {
  const user = auth?.currentUser;
  if (!user) throw new Error("Inicia sesión como administrador.");
  const response = await fetch(`${MUSIC_API_URL}/admin/ritmo/challenges${path}`, {
    ...init,
    cache: "no-store",
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${await user.getIdToken()}` },
  });
  if (response.status === 404 && !path) {
    throw new Error("El servidor aún no tiene los retos: sube backend/ritmoChallenges.js y reinicia el servicio de música.");
  }
  return json<T>(response, "No se pudo completar la operación.");
}

export const getAdminChallenges = () => admin<AdminChallenges>("");

export const createChallenge = (input: ChallengeInput) =>
  admin<AdminChallenges>("", { method: "POST", body: JSON.stringify(input) });

export const updateChallenge = (id: string, input: ChallengeInput) =>
  admin<AdminChallenges>(`/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) });

export const deleteChallenge = (id: string) => admin<AdminChallenges>(`/${encodeURIComponent(id)}`, { method: "DELETE" });

export const uploadChallengeIcon = (dataUrl: string) =>
  admin<{ icon: StoredChallengeIcon; url: string }>("/icon", { method: "POST", body: JSON.stringify({ dataUrl }) });

export const challengeIconUrl = (file: string) => `/ritmo/challenges/icons/${file}`;

// --- Tiempo ----------------------------------------------------------------

/** «3 d 04 h», «04:12:09» o «12:09»: lo que falta hasta un instante. */
export function formatCountdown(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${days} d ${two(hours)} h`;
  if (hours > 0) return `${two(hours)}:${two(minutes)}:${two(seconds)}`;
  return `${two(minutes)}:${two(seconds)}`;
}

/** Partes del contador grande del dialogo. */
export function countdownParts(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return [
    { value: Math.floor(total / 86400), label: "días" },
    { value: Math.floor((total % 86400) / 3600), label: "horas" },
    { value: Math.floor((total % 3600) / 60), label: "min" },
    { value: total % 60, label: "seg" },
  ];
}

const dateFormat = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const formatWhen = (time: number) => dateFormat.format(new Date(time));
