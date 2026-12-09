"use client";

// Cola de charts de Ritmo para el panel de admin (backend/ritmoCharts.js,
// /admin/ritmo/chart-queue): ver que se esta preparando, quitar o priorizar.

import { auth } from "@/lib/firebase";
import { MUSIC_API_URL } from "@/lib/radioApi";

export interface ChartQueueJob {
  songId: string;
  name: string;
  iconUrl: string | null;
  state: "processing" | "queued";
  position: number;
  /** «sala» o «reto»: la pidio una sala o un reto por adelantado; «manual»: alguien la pidio. */
  source: "sala" | "reto" | "manual";
  requestedBy: string | null;
  enqueuedAt: number | null;
  startedAt: number | null;
}

export interface ChartQueue {
  jobs: ChartQueueJob[];
  serverNow: number;
}

const base = `${MUSIC_API_URL}/admin/ritmo/chart-queue`;

async function request(path: string, init?: RequestInit): Promise<ChartQueue> {
  const user = auth?.currentUser;
  if (!user) throw new Error("Inicia sesión como administrador.");
  const response = await fetch(`${base}${path}`, {
    ...init,
    cache: "no-store",
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${await user.getIdToken()}` },
  });
  const data = (await response.json().catch(() => ({}))) as ChartQueue & { error?: string };
  if (response.status === 404 && !path) throw new Error("El servidor aún no tiene el panel de la cola: sube backend/ritmoCharts.js y reinicia.");
  if (!response.ok) throw new Error(data.error || "No se pudo cargar la cola.");
  return data;
}

export const getChartQueue = () => request("");

/** Quita la cancion de la cola; si se esta preparando, la corta. */
export const removeFromChartQueue = (songId: string) => request(`/${encodeURIComponent(songId)}`, { method: "DELETE" });

/** Mueve una cancion en espera: to = 0 es la siguiente en prepararse. */
export const moveInChartQueue = (songId: string, to: number) =>
  request(`/${encodeURIComponent(songId)}/move`, { method: "POST", body: JSON.stringify({ to }) });
