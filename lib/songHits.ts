"use client";

// Los golpes de la canción que suena, para que las letras latan con ella, y sus notas sostenidas,
// para que se alarguen las palabras que se alargan (lib/lyricHolds.ts). Salen de analizar su
// archivo una vez (lib/bassHits.ts, lib/heldNotes.ts), no de escuchar: valen con el volumen a cero y en la APK.
// Si el archivo no se puede leer aparte, sirve la rejilla de Ritmo cuando la hay (solo se lee:
// nunca se pide preparar un chart por esto). Sin ninguna de las dos, las letras no laten.

import { useEffect, useState } from "react";
import { findHits, type BassHits } from "@/lib/bassHits";
import { playableUrl } from "@/lib/downloads";
import { listen, type HeldNote, type VoiceRun } from "@/lib/heldNotes";
import { lastAtOrBefore } from "@/lib/lyricClock";
import { getMediaUrl } from "@/lib/radioApi";
import { getRitmoChart } from "@/lib/ritmoCharts";
import { loadSamples, rest } from "@/lib/songSamples";

type Song = { id: string; url?: string };
export interface SongHits extends BassHits {
  /** Sin definir si no se pudo analizar el archivo. */
  held?: HeldNote[];
  /** A qué vocal suena cada momento quieto. */
  voice?: VoiceRun[];
  /** Su volumen a lo largo del tiempo. */
  loud?: string;
}

const STORE = "farreo-song-hits-v5";
const OLD_STORES = ["farreo-song-hits-v1", "farreo-song-hits-v2", "farreo-song-hits-v3", "farreo-song-hits-v4"];
const KEEP = 40;
// Por si se cambia el audio de una canción sin cambiarle el nombre.
const FRESH_MS = 14 * 24 * 60 * 60_000;
/** Quien pasa canciones rápido no se las baja todas. */
const SETTLE_MS = 1500;

type Saved = Record<string, SongHits & { at: number }>;
function readSaved(): Saved {
  try { return JSON.parse(window.localStorage.getItem(STORE) || "{}") as Saved; } catch { return {}; }
}
function save(id: string, hits: SongHits) {
  const entries = Object.entries({ ...readSaved(), [id]: { at: Date.now(), ...hits } }).sort((a, b) => b[1].at - a[1].at);
  try { OLD_STORES.forEach((store) => window.localStorage.removeItem(store)); window.localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(entries.slice(0, KEEP)))); } catch { /* sin sitio: se volverá a calcular */ }
}

/** Con datos móviles o ahorro de datos no se baja la canción otra vez solo para esto. */
function canDownload() {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean; type?: string } };
  return !connection?.saveData && connection?.type !== "cellular";
}

/** El audio de la canción para analizarla, o null si no se puede leer aparte. */
async function readSong(song: Song) {
  const url = playableUrl(song);
  const local = url.startsWith("blob:");
  // El audio de YouTube es un directo a través del servidor: abrirlo dos veces puede cortar el que suena.
  if (!url || (!local && (song.id.startsWith("youtube:") || url.includes("/youtube-tracks/") || !canDownload()))) return null;
  return loadSamples(getMediaUrl(url));
}

async function fromRitmo(id: string): Promise<BassHits | null> {
  const state = await getRitmoChart(id);
  if (state.status !== "ready" || !(state.chart.beatsMs?.length > 8)) return null;
  return { times: state.chart.beatsMs.map((ms) => ms / 1000), force: state.chart.beatsMs.map((_, index) => (index % 4 === 0 ? 1 : 0.65)) };
}

/** Primero los golpes, que se notan enseguida, y con ellos ya latiendo, las notas. */
interface Job { hits: Promise<SongHits | null>; all: Promise<SongHits | null> }
const known = new Map<string, Job>();

function load(song: Song): Job {
  let job = known.get(song.id);
  if (!job) {
    const samples = readSong(song).catch(() => null);
    const hits = samples.then(async (audio) => {
      const found = audio && await findHits(audio, rest);
      return found && found.times.length > 8 ? found : fromRitmo(song.id);
    }).catch(() => null);
    const all = hits.then(async (found) => {
      const audio = await samples;
      if (!audio) return found;
      const full = { ...(found ?? { times: [], force: [] }), ...await listen(audio, rest) };
      // Sin golpes no se guarda: puede que mañana Ritmo ya los tenga.
      if (full.times.length) save(song.id, full);
      return full;
    }).catch(() => hits);
    job = { hits, all };
    known.set(song.id, job);
    // Sin nada no se recuerda: en la próxima escucha se vuelve a mirar.
    void all.then((found) => { if (!found) known.delete(song.id); });
  }
  return job;
}

/** Golpes de la canción, o null mientras no se conocen. Se buscan cuando empieza a sonar. */
export function useSongHits(song: Song | null | undefined, playing: boolean, enabled = true): SongHits | null {
  const [found, setFound] = useState<{ id: string; hits: SongHits | null } | null>(null);
  const id = enabled && song?.url ? song.id : undefined;
  const url = song?.url;
  useEffect(() => {
    if (!id || !url) return;
    let current = true;
    const show = (hits: SongHits | null) => { if (current) setFound({ id, hits }); };
    const saved = readSaved()[id];
    if (!known.has(id) && saved && Date.now() - saved.at < FRESH_MS) known.set(id, { hits: Promise.resolve(saved), all: Promise.resolve(saved) });
    // Lo ya sabido vale también en pausa: así la letra no se rehace al darle al play.
    if (!playing && !known.has(id)) return;
    const timer = window.setTimeout(() => {
      const job = load({ id, url });
      void job.hits.then((hits) => { show(hits); void job.all.then(show); });
    }, known.has(id) ? 0 : SETTLE_MS);
    return () => { current = false; window.clearTimeout(timer); };
  }, [id, url, playing]);
  return found && found.id === id ? found.hits : null;
}

const RISE = 0.035;
const FALL = 0.15;
/** Cuánto se nota el golpe en este instante (0-1): sube justo antes, cae suave y se queda en cero. */
export function hitLevel({ times, force }: BassHits, t: number) {
  const index = lastAtOrBefore(times, t);
  let level = 0;
  for (let i = Math.max(0, index - 1); i <= index; i += 1) level = Math.max(level, force[i] ** 1.5 * Math.exp((times[i] - t) / FALL));
  if (index + 1 < times.length) level = Math.max(level, force[index + 1] ** 1.5 * (1 - (times[index + 1] - t) / RISE));
  return level < 0.02 ? 0 : level;
}
