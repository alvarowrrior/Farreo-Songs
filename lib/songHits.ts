"use client";

// Los golpes de la canción que suena, para que las letras latan con ella. Salen de analizar su
// archivo una vez (lib/bassHits.ts), no de escuchar: valen con el volumen a cero y en la APK.
// Si el archivo no se puede leer aparte, sirve la rejilla de Ritmo cuando la hay (solo se lee:
// nunca se pide preparar un chart por esto). Sin ninguna de las dos, las letras no laten.

import { useEffect, useState } from "react";
import { findHits, type SongHits } from "@/lib/bassHits";
import { playableUrl } from "@/lib/downloads";
import { lastAtOrBefore } from "@/lib/lyricClock";
import { getMediaUrl } from "@/lib/radioApi";
import { getRitmoChart } from "@/lib/ritmoCharts";
import { loadSamples } from "@/lib/songSamples";

type Song = { id: string; url?: string };

const STORE = "farreo-song-hits-v1";
const KEEP = 40;
// Por si se cambia el audio de una canción sin cambiarle el nombre.
const FRESH_MS = 14 * 24 * 60 * 60_000;
/** Quien pasa canciones rápido no se las baja todas. */
const SETTLE_MS = 1500;

const known = new Map<string, Promise<SongHits | null>>();

type Saved = Record<string, { at: number; times: number[]; force: number[] }>;
function readSaved(): Saved {
  try { return JSON.parse(window.localStorage.getItem(STORE) || "{}") as Saved; } catch { return {}; }
}
function save(id: string, hits: SongHits) {
  const entries = Object.entries({ ...readSaved(), [id]: { at: Date.now(), ...hits } }).sort((a, b) => b[1].at - a[1].at);
  try { window.localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(entries.slice(0, KEEP)))); } catch { /* sin sitio: se volverá a calcular */ }
}

/** Con datos móviles o ahorro de datos no se baja la canción otra vez solo para esto. */
function canDownload() {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean; type?: string } };
  return !connection?.saveData && connection?.type !== "cellular";
}

async function analyze(song: Song): Promise<SongHits | null> {
  const url = playableUrl(song);
  const local = url.startsWith("blob:");
  // El audio de YouTube es un directo a través del servidor: abrirlo dos veces puede cortar el que suena.
  if (!url || (!local && (song.id.startsWith("youtube:") || url.includes("/youtube-tracks/") || !canDownload()))) return null;
  const samples = await loadSamples(getMediaUrl(url));
  if (!samples) return null;
  const hits = await findHits(samples, () => new Promise((resolve) => window.setTimeout(resolve)));
  return hits.times.length > 8 ? hits : null;
}

async function fromRitmo(id: string): Promise<SongHits | null> {
  const state = await getRitmoChart(id);
  if (state.status !== "ready" || !(state.chart.beatsMs?.length > 8)) return null;
  return { times: state.chart.beatsMs.map((ms) => ms / 1000), force: state.chart.beatsMs.map((_, index) => (index % 4 === 0 ? 1 : 0.65)) };
}

function load(song: Song): Promise<SongHits | null> {
  let pending = known.get(song.id);
  if (!pending) {
    pending = analyze(song).catch(() => null).then((hits) => {
      if (hits) save(song.id, hits);
      return hits ?? fromRitmo(song.id).catch(() => null);
    });
    known.set(song.id, pending);
    // Sin golpes no se recuerda: en la próxima escucha se vuelve a mirar.
    void pending.then((hits) => { if (!hits) known.delete(song.id); });
  }
  return pending;
}

/** Golpes de la canción, o null mientras no se conocen. Se buscan cuando empieza a sonar. */
export function useSongHits(song: Song | null | undefined, playing: boolean, enabled = true): SongHits | null {
  const [found, setFound] = useState<{ id: string; hits: SongHits | null } | null>(null);
  const id = enabled && song?.url ? song.id : undefined;
  const url = song?.url;
  useEffect(() => {
    if (!id || !url || !playing) return;
    let current = true;
    const show = (hits: SongHits | null) => { if (current) setFound({ id, hits }); };
    const saved = readSaved()[id];
    if (!known.has(id) && saved && Date.now() - saved.at < FRESH_MS) known.set(id, Promise.resolve({ times: saved.times, force: saved.force }));
    const timer = window.setTimeout(() => void load({ id, url }).then(show), known.has(id) ? 0 : SETTLE_MS);
    return () => { current = false; window.clearTimeout(timer); };
  }, [id, url, playing]);
  return found && found.id === id ? found.hits : null;
}

const RISE = 0.035;
const FALL = 0.15;
/** Cuánto se nota el golpe en este instante (0-1): sube justo antes, cae suave y se queda en cero. */
export function hitLevel({ times, force }: SongHits, t: number) {
  const index = lastAtOrBefore(times, t);
  let level = 0;
  for (let i = Math.max(0, index - 1); i <= index; i += 1) level = Math.max(level, force[i] ** 1.5 * Math.exp((times[i] - t) / FALL));
  if (index + 1 < times.length) level = Math.max(level, force[index + 1] ** 1.5 * (1 - (times[index + 1] - t) / RISE));
  return level < 0.02 ? 0 : level;
}
