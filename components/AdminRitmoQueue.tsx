"use client";

// Panel de admin de la cola de charts de Ritmo (/admin/ritmo): que se esta
// preparando y que espera, con quitar y priorizar.

import { useCallback, useEffect, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpIcon, GaugeIcon, LoaderCircleIcon, Music2Icon, XIcon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import { getChartQueue, moveInChartQueue, removeFromChartQueue, type ChartQueue, type ChartQueueJob } from "@/lib/ritmoChartQueue";
import styles from "./AdminRitmoQueue.module.scss";

const POLL_MS = 3000;

const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

function origin(job: ChartQueueJob) {
  const who = job.requestedBy ? ` ${job.requestedBy}` : "";
  if (job.source === "reto") return "Por adelantado para un reto";
  return job.source === "sala" ? `Por adelantado para una sala${who ? ` de${who}` : ""}` : `Pedida por${who || " alguien"}`;
}

export default function AdminRitmoQueue() {
  const [queue, setQueue] = useState<ChartQueue | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // Diferencia con el reloj del servidor, para el tiempo que lleva el actual.
  const [clock, setClock] = useState({ offset: 0, now: 0 });

  const apply = useCallback((next: ChartQueue) => {
    setQueue(next);
    setClock({ offset: next.serverNow - Date.now(), now: Date.now() });
    setError("");
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () =>
      getChartQueue().then(
        (next) => {
          if (alive) apply(next);
        },
        (reason: unknown) => {
          if (alive) setError(reason instanceof Error ? reason.message : "No se pudo cargar la cola.");
        },
      );
    void load();
    const poll = window.setInterval(() => void load(), POLL_MS);
    const tick = window.setInterval(() => setClock((c) => ({ ...c, now: Date.now() })), 1000);
    return () => {
      alive = false;
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [apply]);

  const act = async (songId: string, action: () => Promise<ChartQueue>) => {
    setBusy(songId);
    try {
      apply(await action());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo cambiar la cola.");
      void getChartQueue().then(apply, () => undefined);
    } finally {
      setBusy(null);
    }
  };

  const remove = (job: ChartQueueJob) => {
    if (job.state === "processing" && !window.confirm(`«${job.name}» se está preparando ahora. ¿Cortarla y quitarla de la cola?`)) return;
    void act(job.songId, () => removeFromChartQueue(job.songId));
  };

  const jobs = queue?.jobs ?? [];
  const waiting = jobs.filter((job) => job.state === "queued");
  const serverNow = clock.now + clock.offset;

  return (
    <section className={styles.page}>
      <header className={styles.head}>
        <h1>
          <GaugeIcon size={24} /> Cola de charts de Ritmo
        </h1>
        <p>
          Las flechas de cada canción se preparan de una en una. Las salas piden por adelantado las que van a jugar; si quitas una de esas, la sala no la vuelve a pedir
          hasta que le toque jugarla (o hasta que alguien la pida a mano).
        </p>
      </header>

      {error ? <p className={styles.error}>{error}</p> : null}

      {!queue && !error ? (
        <p className={styles.muted}>
          <LoaderCircleIcon size={16} className={styles.spin} /> Cargando la cola…
        </p>
      ) : null}

      {queue && jobs.length === 0 ? <p className={styles.empty}>La cola está vacía: no se está preparando nada.</p> : null}

      {jobs.length ? (
        <ol className={styles.list}>
          {jobs.map((job) => {
            const index = waiting.indexOf(job);
            const disabled = busy !== null;
            return (
              <li key={job.songId} className={styles.row} data-processing={job.state === "processing" || undefined}>
                <span className={styles.position}>{job.position}</span>
                <SongArtwork src={job.iconUrl} alt={job.name} className={styles.art} />
                <span className={styles.info}>
                  <strong title={job.songId}>{job.name}</strong>
                  <small>
                    {job.state === "processing" ? (
                      <>
                        <LoaderCircleIcon size={13} className={styles.spin} /> Preparándose · {job.startedAt ? elapsed(serverNow - job.startedAt) : "…"}
                      </>
                    ) : (
                      <>
                        <Music2Icon size={13} /> En espera
                      </>
                    )}
                    {" · "}
                    {origin(job)}
                  </small>
                </span>
                <span className={styles.actions}>
                  {job.state === "queued" ? (
                    <>
                      <button type="button" title="Que sea la siguiente" aria-label={`Poner ${job.name} la siguiente`} disabled={disabled || index === 0} onClick={() => void act(job.songId, () => moveInChartQueue(job.songId, 0))}>
                        <ChevronsUpIcon size={16} />
                      </button>
                      <button type="button" title="Subir" aria-label={`Subir ${job.name}`} disabled={disabled || index === 0} onClick={() => void act(job.songId, () => moveInChartQueue(job.songId, index - 1))}>
                        <ArrowUpIcon size={16} />
                      </button>
                      <button
                        type="button"
                        title="Bajar"
                        aria-label={`Bajar ${job.name}`}
                        disabled={disabled || index === waiting.length - 1}
                        onClick={() => void act(job.songId, () => moveInChartQueue(job.songId, index + 1))}
                      >
                        <ArrowDownIcon size={16} />
                      </button>
                    </>
                  ) : null}
                  <button type="button" className={styles.remove} title="Quitar de la cola" aria-label={`Quitar ${job.name} de la cola`} disabled={disabled} onClick={() => remove(job)}>
                    <XIcon size={16} />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}
