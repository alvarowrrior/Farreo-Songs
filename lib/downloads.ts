"use client";

// Descargas de la app: una cola global que sigue viva al cambiar de página.
// Se apoya en offlineStore (el mismo almacén que usa /offline), así que un
// archivo de canción se guarda una sola vez aunque esté en varias listas.

import { useSyncExternalStore } from "react";
import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";
import { getNativeOfflineAudio, hasNativeYoutubeImport } from "@/lib/nativeAudio";
import {
  canDownloadSong,
  deleteOfflinePlaylist,
  deleteUnusedSongs,
  downloadSong,
  formatBytes,
  getOfflineSong,
  listOfflineAudio,
  listOfflinePlaylists,
  listOfflineSongs,
  requestPersistentStorage,
  saveOfflinePlaylist,
  setNativeOfflineBackend,
  type OfflinePlaylist,
} from "@/lib/offlineStore";
import { isPreviewOn } from "@/lib/preview";
import type { ApiSong } from "@/lib/radioApi";

export interface DownloadSource {
  id: string;
  type: "global" | "private" | "album";
  name: string;
  iconUrl?: string | null;
}

export interface DownloadJob {
  key: string;
  name: string;
  total: number;
  done: number;
  failed: number;
  running: boolean;
}

export interface DownloadNotice {
  id: number;
  text: string;
  error?: boolean;
  undo?: () => void;
}

interface State {
  ready: boolean;
  /** Canción descargada → bytes que ocupa. */
  songs: ReadonlyMap<string, number>;
  lists: ReadonlyMap<string, OfflinePlaylist>;
  jobs: ReadonlyMap<string, DownloadJob>;
  notice: DownloadNotice | null;
}

const EMPTY: State = { ready: false, songs: new Map(), lists: new Map(), jobs: new Map(), notice: null };
const PARALLEL = 2;
const UNDO_MS = 6000;

let state = EMPTY;
let hydration: Promise<void> | null = null;
const listeners = new Set<() => void>();
const audioUrls = new Map<string, string>();
const pending: Array<{ key: string; source: DownloadSource; songs: ApiSong[]; quiet: boolean; controller: AbortController }> = [];
/** Listas quitadas que aún se pueden recuperar con «Deshacer». */
const removals = new Map<string, number>();
let working = false;
let noticeId = 0;

const emit = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

export const downloadKey = (source: Pick<DownloadSource, "id" | "type">) =>
  source.type === "global" ? source.id : `${source.type}:${source.id}`;

export const isDownloadable = (source: MusicPlaylistSource | null | undefined): source is MusicPlaylistSource & DownloadSource =>
  source?.type === "global" || source?.type === "private" || source?.type === "album";

export function listSource(list: OfflinePlaylist): DownloadSource | null {
  if (list.kind === "local") return null;
  const type = list.kind ?? "global";
  return {
    id: type === "global" ? list.id : list.id.slice(type.length + 1),
    type, name: list.nombre, iconUrl: list.iconUrl,
  };
}

async function refresh() {
  const [songs, lists, audio] = await Promise.all([listOfflineSongs(), listOfflinePlaylists(), listOfflineAudio()]);
  const saved = new Set(songs.map((song) => song.id));
  // No se revocan las URL quitadas: podrían estar sonando. Se liberan al recargar.
  for (const id of audioUrls.keys()) if (!saved.has(id)) audioUrls.delete(id);
  for (const { id, audio: blob } of audio) if (!audioUrls.has(id)) audioUrls.set(id, URL.createObjectURL(blob));
  emit({
    ready: true,
    songs: new Map(songs.map((song) => [song.id, song.size])),
    lists: new Map(lists.filter((list) => !removals.has(list.id)).map((list) => [list.id, list])),
  });
}

function hydrate() {
  hydration ??= refresh().catch(() => emit({ ready: true }));
  return hydration;
}

export function showDownloadNotice(text: string, options: { error?: boolean; undo?: () => void } = {}) {
  const id = ++noticeId;
  emit({ notice: { id, text, ...options } });
  window.setTimeout(() => {
    if (state.notice?.id === id) emit({ notice: null });
  }, UNDO_MS);
}

export function dismissDownloadNotice() {
  emit({ notice: null });
}

/** De dónde debe sonar una canción: el archivo descargado si existe; si no, la red. */
export function playableUrl(track: Pick<MusicTrack, "id" | "url"> | null | undefined): string {
  if (!track?.url) return "";
  return (isPreviewOn() && audioUrls.get(track.id)) || track.url;
}

const setJob = (key: string, job: DownloadJob | null) => {
  const jobs = new Map(state.jobs);
  if (job) jobs.set(key, job);
  else jobs.delete(key);
  emit({ jobs });
};

/** En la APK, los archivos los guarda la parte nativa (igual que en /offline). */
async function enableNativeStorage() {
  const plugin = await getNativeOfflineAudio();
  if (plugin) setNativeOfflineBackend(plugin, await hasNativeYoutubeImport());
}

async function persistList(source: DownloadSource, songs: ApiSong[]) {
  const saved = new Set((await listOfflineSongs()).map((song) => song.id));
  const current = new Set(songs.map((song) => song.id));
  const previous = (await listOfflinePlaylists()).find((list) => list.id === downloadKey(source))?.songIds ?? [];
  await saveOfflinePlaylist({
    id: downloadKey(source),
    nombre: source.name,
    kind: source.type,
    iconUrl: source.iconUrl ?? null,
    songIds: songs.filter((song) => saved.has(song.id)).map((song) => song.id),
    remoteIds: songs.map((song) => song.id),
    tracks: songs,
    savedAt: Date.now(),
  });
  await deleteUnusedSongs(previous.filter((id) => !current.has(id)));
}

async function work() {
  if (working) return;
  working = true;
  try {
    await enableNativeStorage();
    void requestPersistentStorage();
    while (pending.length > 0) {
      const { key, source, songs, quiet, controller } = pending[0];
      const { signal } = controller;
      const downloadable = songs.filter(canDownloadSong);
      const shared = downloadable.filter((song) => state.songs.has(song.id));
      const missing = downloadable.filter((song) => !state.songs.has(song.id));
      const savedBytes = shared.reduce((sum, song) => sum + (state.songs.get(song.id) || 0), 0);
      const job: DownloadJob = { key, name: source.name, total: downloadable.length, done: shared.length, failed: 0, running: true };
      let full = false;
      setJob(key, { ...job });

      const next = async (): Promise<void> => {
        const song = missing.shift();
        if (!song || signal.aborted || full) return;
        try {
          await downloadSong(song, signal);
          job.done += 1;
        } catch (error) {
          if (signal.aborted) return;
          job.failed += 1;
          full = error instanceof DOMException && error.name === "QuotaExceededError";
        }
        setJob(key, { ...job });
        return next();
      };
      await Promise.all(Array.from({ length: PARALLEL }, next));

      if (job.done > 0) await persistList(source, songs);
      await refresh();
      pending.shift();
      setJob(key, null);

      const youtube = songs.length - downloadable.length;
      if (signal.aborted) showDownloadNotice(`Descarga de «${source.name}» cancelada. Lo ya bajado se conserva.`);
      else if (full) showDownloadNotice("No queda espacio en el dispositivo para más canciones.", { error: true });
      else if (job.failed) showDownloadNotice(`«${source.name}»: ${job.failed} canciones no se pudieron descargar.`, { error: true });
      else if (!quiet) {
        showDownloadNotice([
          `«${source.name}» ya suena sin conexión.`,
          shared.length ? `${shared.length} ya las tenías: ${formatBytes(savedBytes)} ahorrados.` : "",
          youtube ? `${youtube} de YouTube solo se pueden guardar en la app.` : "",
        ].filter(Boolean).join(" "));
      }
    }
  } finally {
    working = false;
  }
}

/** Pone una lista en la cola de descargas. `quiet`: sincronización automática, sin aviso al terminar. */
export async function downloadCollection(source: DownloadSource, songs: ApiSong[], quiet = false) {
  await hydrate();
  const key = downloadKey(source);
  if (pending.some((item) => item.key === key)) return;
  window.clearTimeout(removals.get(key));
  removals.delete(key);
  const total = songs.filter(canDownloadSong).length;
  if (total === 0) {
    if (!quiet) showDownloadNotice("Esta lista no tiene canciones que se puedan descargar aquí.", { error: true });
    return;
  }
  pending.push({ key, source, songs, quiet, controller: new AbortController() });
  setJob(key, { key, name: source.name, total, done: 0, failed: 0, running: false });
  void work();
}

export function cancelDownload(key: string) {
  const index = pending.findIndex((item) => item.key === key);
  if (index < 0) return;
  pending[index].controller.abort();
  // La que está en marcha la retira work(); las que esperaban, aquí.
  if (index > 0 || !working) {
    pending.splice(index, 1);
    setJob(key, null);
  }
}

/** Lo que se liberaría al quitar una lista (sin contar lo que comparte con otras). */
export function removableBytes(key: string, current: State = state) {
  const list = current.lists.get(key);
  if (!list) return 0;
  const used = new Set([...current.lists.values()].filter((item) => item.id !== key).flatMap((item) => item.songIds));
  return list.songIds.reduce((sum, id) => sum + (used.has(id) ? 0 : current.songs.get(id) || 0), 0);
}

/** Quita una descarga. Se puede deshacer unos segundos: el borrado real espera. */
export function removeDownload(key: string) {
  const list = state.lists.get(key);
  if (!list) return;
  const freed = removableBytes(key);
  const lists = new Map(state.lists);
  lists.delete(key);
  emit({ lists });
  removals.set(key, window.setTimeout(() => {
    void enableNativeStorage()
      .then(() => deleteOfflinePlaylist(key))
      .finally(() => removals.delete(key))
      .then(refresh);
  }, UNDO_MS));
  showDownloadNotice(`Descarga de «${list.nombre}» quitada: ${formatBytes(freed)} libres.`, {
    undo: () => {
      window.clearTimeout(removals.get(key));
      removals.delete(key);
      emit({ lists: new Map(state.lists).set(key, list), notice: null });
    },
  });
}

/**
 * Pone al día una lista descargada con su versión actual: baja lo que se ha
 * añadido y suelta lo que se ha quitado. Lo que el usuario borró a mano en
 * /offline no se vuelve a bajar.
 */
export async function syncDownload(source: DownloadSource, songs: ApiSong[]) {
  await hydrate();
  const key = downloadKey(source);
  const list = state.lists.get(key);
  if (!list || songs.length === 0 || state.jobs.has(key)) return;
  const known = new Set(list.remoteIds ?? songs.map((song) => song.id));
  const current = new Set(songs.map((song) => song.id));
  const added = songs.some((song) => !known.has(song.id) && canDownloadSong(song));
  const removed = list.songIds.filter((id) => !current.has(id));
  if (added) {
    await downloadCollection(source, songs, true);
    return;
  }
  if (removed.length === 0 && list.remoteIds?.length === songs.length && list.tracks) return;
  await enableNativeStorage();
  await persistList(source, songs);
  await refresh();
}

/** Copia guardada de una lista, para cuando el servidor no responde. */
export async function getDownloadedList(source: Pick<DownloadSource, "id" | "type">): Promise<{ list: OfflinePlaylist; songs: ApiSong[] } | null> {
  await hydrate();
  const list = state.lists.get(downloadKey(source));
  if (!list) return null;
  const byId = new Map((list.tracks || []).map((song) => [song.id, song]));
  const songs = await Promise.all(list.songIds.map(async (id): Promise<ApiSong | null> => {
    const known = byId.get(id);
    if (known) return known;
    // Descargas hechas desde /offline: solo guardan lo básico.
    const record = await getOfflineSong(id);
    return record ? { id, name: record.name, variantes: record.variantes, duration: record.duration, url: audioUrls.get(id) || "" } : null;
  }));
  return { list, songs: songs.filter((song): song is ApiSong => song !== null) };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (isPreviewOn()) void hydrate();
  return () => { listeners.delete(listener); };
};

export function useDownloads(): State {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

/** Solo si el almacén ya está abierto: no repinta con cada canción que baja. */
export function useDownloadsReady(): boolean {
  return useSyncExternalStore(subscribe, () => state.ready, () => false);
}
