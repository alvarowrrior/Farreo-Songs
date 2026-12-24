"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, DownloadIcon, Trash2Icon, XIcon } from "lucide-react";
import type { MusicTrack } from "@/components/MusicPlayerProvider";
import {
  cancelDownload, downloadCollection, downloadKey, removableBytes, removeDownload, syncDownload, useDownloads,
  type DownloadSource,
} from "@/lib/downloads";
import { canDownloadSong, formatBytes } from "@/lib/offlineStore";
import { usePreview } from "@/lib/preview";
import type { ApiSong } from "@/lib/radioApi";
import styles from "./Downloads.module.scss";

export const trackToSong = (track: MusicTrack): ApiSong => ({
  ...track,
  url: track.url || "",
  createdAt: track.createdAt instanceof Date ? track.createdAt.toISOString() : track.createdAt,
});

export function useDownloadStatus(source: Pick<DownloadSource, "id" | "type">, tracks: MusicTrack[]) {
  const downloads = useDownloads();
  const key = downloadKey(source);
  const list = downloads.lists.get(key);
  const job = downloads.jobs.get(key);
  const downloadable = tracks.map(trackToSong).filter(canDownloadSong);
  const have = downloadable.filter((song) => downloads.songs.has(song.id)).length;
  const state = job ? "running" as const
    : list && have >= downloadable.length ? "done" as const
      : list ? "partial" as const : "idle" as const;
  return { key, state, job, have, total: downloadable.length, freed: list ? removableBytes(key, downloads) : 0 };
}

function Ring({ value }: { value: number }) {
  const length = 2 * Math.PI * 9;
  return (
    <svg className={styles.ring} viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="11" cy="11" r="9" />
      <circle cx="11" cy="11" r="9" strokeDasharray={length} strokeDashoffset={length * (1 - value)} />
    </svg>
  );
}

/** «Descargar sin conexión» de una playlist o un álbum, con su progreso y su estado. */
export default function DownloadButton({ source, tracks, loading = false, compact = false }: {
  source: DownloadSource;
  tracks: MusicTrack[];
  loading?: boolean;
  compact?: boolean;
}) {
  const enabled = usePreview();
  const { key, state, job, have, total, freed } = useDownloadStatus(source, tracks);
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef(source);
  useEffect(() => { sourceRef.current = source; });

  // Una lista descargada se mantiene igual que la original: al abrirla se pone al día.
  useEffect(() => {
    if (enabled && !loading && tracks.length > 0) void syncDownload(sourceRef.current, tracks.map(trackToSong));
  }, [enabled, loading, tracks]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapRef.current?.contains(event.target)) setMenuOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menuOpen]);

  if (!enabled || loading || total === 0) return null;

  const start = () => void downloadCollection(source, tracks.map(trackToSong));
  const label = state === "running" ? (job?.running ? `${job.done} de ${job.total}` : "En cola")
    : state === "done" ? "Descargada"
      : state === "partial" ? `Completar (${have} de ${total})` : "Descargar";
  const title = state === "running" ? "Cancelar descarga"
    : state === "done" ? "Disponible sin conexión"
      : "Descargar para escuchar sin conexión";

  return (
    <div ref={wrapRef} className={styles.wrap}>
      <button
        type="button"
        className={`${styles.button} ${compact ? styles.compact : ""} ${state === "done" ? styles.done : ""}`}
        title={title}
        aria-label={title}
        onClick={() => {
          if (state === "running") cancelDownload(key);
          else if (state === "done") setMenuOpen((open) => !open);
          else start();
        }}
      >
        {state === "running" ? (
          <span className={styles.progress}><Ring value={job && job.total ? job.done / job.total : 0} /><XIcon size={10} /></span>
        ) : state === "done" ? <span className={styles.check}><CheckIcon size={12} strokeWidth={3} /></span>
          : <DownloadIcon size={17} />}
        <span className={styles.label}>{label}</span>
      </button>
      {menuOpen && state === "done" && (
        <div className={styles.menu} role="menu">
          <p>Se mantiene al día sola: si la lista cambia, la descarga también.</p>
          <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); removeDownload(key); }}>
            <Trash2Icon size={15} />
            <span>Quitar descarga<small>Libera {formatBytes(freed)}{freed === 0 ? " (todo se comparte con otras listas)" : ""}</small></span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Marca discreta de las canciones que ya están en el dispositivo. */
export function DownloadedMark({ songId }: { songId: string }) {
  const enabled = usePreview();
  const { songs } = useDownloads();
  if (!enabled || !songs.has(songId)) return null;
  return <span className={styles.mark} title="Descargada" aria-label="Descargada"><DownloadIcon size={14} /></span>;
}
