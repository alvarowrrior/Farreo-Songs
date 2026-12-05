"use client";

// Marcador animado de final de cancion y de final de sala. Los puntos suben
// tramo a tramo (en el orden en que se ganaron durante la cancion), las filas
// se adelantan unas a otras en directo y, al acabar, lo de la cancion se suma
// al total de la sala, que vuelve a reordenarse. Con sonidos y saltable.

import { useEffect, useMemo, useRef, useState } from "react";
import { CrownIcon, FastForwardIcon, Volume2Icon, VolumeXIcon } from "lucide-react";
import {
  playCoin,
  playFanfare,
  playOvertake,
  playTick,
  playWhoosh,
  revealMuted,
  setRevealMuted,
} from "@/lib/ritmo/revealSounds";
import styles from "./RitmoScoreReveal.module.scss";

export interface RevealEntry {
  id: string;
  name: string;
  me?: boolean;
  /** Nota (S, A...) o marca corta que se ensena al terminar. */
  badge?: string | null;
  /** Puntos acumulados al final de cada tramo; el ultimo es el resultado. */
  steps: number[];
  /** Total de la sala antes de esta cancion. Sin el, no hay fase de suma. */
  base?: number;
  /** Eliminado o sin jugar: va al final y en gris. */
  out?: boolean;
}

type Phase = "count" | "merge" | "done";

const ROW_H = 46;
const MERGE_MS = 1500;

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Valor a mitad de los tramos: `pos` va de 0 a steps.length. */
function valueAt(steps: number[], pos: number) {
  const n = steps.length;
  if (n === 0) return 0;
  if (pos >= n) return steps[n - 1];
  const k = Math.floor(pos);
  const prev = k > 0 ? steps[k - 1] : 0;
  return Math.round(prev + (steps[k] - prev) * easeOut(pos - k));
}

/** Rellena huecos (servidores antiguos o tramos sin datos) hasta el resultado final. */
export function completeSteps(raw: (number | null | undefined)[] | undefined, final: number, buckets = 20) {
  if (!raw || raw.length === 0) {
    return Array.from({ length: buckets }, (_, i) => Math.round((final * (i + 1)) / buckets));
  }
  const out: number[] = [];
  let last = 0;
  for (let i = 0; i < buckets; i++) {
    const v = raw[i];
    if (typeof v === "number" && Number.isFinite(v)) last = Math.max(last, v);
    out.push(last);
  }
  out[buckets - 1] = Math.max(out[buckets - 1], final);
  return out;
}

export default function RitmoScoreReveal({
  entries,
  title,
  stepLabels,
  totalLabel = "Total sala",
  countMs,
  className,
}: {
  entries: RevealEntry[];
  title: string;
  /** Nombre de cada tramo (canciones de la sala); sin ellos se usan minutos. */
  stepLabels?: string[];
  totalLabel?: string;
  /** Duracion del recuento; por defecto depende del numero de tramos. */
  countMs?: number;
  className?: string;
}) {
  const steps = Math.max(1, ...entries.map((e) => e.steps.length));
  const hasMerge = entries.some((e) => typeof e.base === "number");
  const duration = countMs ?? Math.max(2600, Math.min(6000, steps * 220));

  const [phase, setPhase] = useState<Phase>("count");
  const [elapsed, setElapsed] = useState(0);
  const [muted, setMuted] = useState(() => revealMuted());
  // Filas que acaban de adelantar a alguien (destello verde un momento).
  const [risen, setRisen] = useState<Record<string, true>>({});

  // Reloj de la animacion.
  const startRef = useRef(0);
  const phaseRef = useRef<Phase>("count");
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (phase === "done") return;
    let frame = 0;
    startRef.current = performance.now();
    const loop = (now: number) => {
      const t = now - startRef.current;
      setElapsed(t);
      if (phase === "count" && t >= duration) {
        if (hasMerge) {
          playWhoosh();
          setPhase("merge");
        } else setPhase("done");
        return;
      }
      if (phase === "merge" && t >= MERGE_MS) {
        playCoin();
        setPhase("done");
        return;
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [phase, duration, hasMerge]);

  const countT = phase === "count" ? Math.min(1, elapsed / duration) : 1;
  const mergeT = phase === "merge" ? easeInOut(Math.min(1, elapsed / MERGE_MS)) : phase === "done" ? 1 : 0;
  // El recuento acelera al principio y frena al final, como un contador de verdad.
  const pos = easeInOut(countT) * steps;

  const rows = useMemo(() => {
    return entries.map((e) => {
      const song = valueAt(e.steps, pos);
      const final = e.steps[e.steps.length - 1] ?? 0;
      const transferred = Math.round(final * mergeT);
      const total = typeof e.base === "number" ? e.base + transferred : song;
      return { ...e, song, final, total, shownSong: phase === "merge" ? song - transferred : song };
    });
  }, [entries, pos, mergeT, phase]);

  // Orden: por puntos de la cancion mientras se cuenta; por total al sumar.
  const order = useMemo(() => {
    const key = (r: (typeof rows)[number]) => (phase === "count" || !hasMerge ? r.song : r.total);
    return [...rows]
      .sort((a, b) => Number(Boolean(a.out)) - Number(Boolean(b.out)) || key(b) - key(a) || a.name.localeCompare(b.name))
      .map((r) => r.id);
  }, [rows, phase, hasMerge]);

  // Sonidos: tic mientras cambian los numeros, y adelantamientos.
  const lastOrderRef = useRef<string[]>([]);
  const lastTickRef = useRef(0);
  const lastSumRef = useRef(0);
  useEffect(() => {
    const sum = rows.reduce((acc, r) => acc + r.song + r.total, 0);
    const now = performance.now();
    if (sum !== lastSumRef.current && phase !== "done" && now - lastTickRef.current > 70) {
      lastTickRef.current = now;
      playTick(phase === "merge" ? 0.6 + mergeT * 0.4 : countT);
    }
    lastSumRef.current = sum;

    const previous = lastOrderRef.current;
    if (previous.length === order.length && previous.join() !== order.join()) {
      const ids = order.filter((id, rank) => previous.indexOf(id) > rank);
      if (ids.length) {
        playOvertake(ids.some((id) => entries.find((e) => e.id === id)?.me));
        setRisen((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, true as const])) }));
        window.setTimeout(() => {
          setRisen((current) => {
            const next = { ...current };
            for (const id of ids) delete next[id];
            return next;
          });
        }, 700);
      }
    }
    lastOrderRef.current = order;
  }, [rows, order, phase, countT, mergeT, entries]);

  // Fanfarria al terminar.
  const leader = order[0];
  const playedEndRef = useRef(false);
  useEffect(() => {
    if (phase !== "done" || playedEndRef.current) return;
    playedEndRef.current = true;
    const winner = entries.find((e) => e.id === leader);
    playFanfare(Boolean(winner?.me) || entries.length === 1);
  }, [phase, leader, entries]);

  const skip = () => {
    if (phase === "done") return;
    setPhase("done");
  };

  const toggleMute = () => {
    setRevealMuted(!muted);
    setMuted(!muted);
  };

  const stepIndex = Math.min(steps - 1, Math.floor(pos));
  const stepText =
    phase === "count"
      ? stepLabels?.[stepIndex] ?? `Tramo ${stepIndex + 1} de ${steps}`
      : phase === "merge"
        ? `Sumando al ${totalLabel.toLowerCase()}…`
        : hasMerge
          ? totalLabel
          : "Resultado";

  return (
    <section className={`${styles.reveal} ${className ?? ""}`} data-phase={phase} aria-label={title}>
      <header className={styles.head}>
        <h3>{title}</h3>
        <button type="button" className={styles.iconBtn} onClick={toggleMute} aria-label={muted ? "Activar sonido" : "Silenciar"}>
          {muted ? <VolumeXIcon size={16} /> : <Volume2Icon size={16} />}
        </button>
        {phase !== "done" ? (
          <button type="button" className={styles.skip} onClick={skip}>
            <FastForwardIcon size={14} /> Saltar
          </button>
        ) : null}
      </header>

      <div className={styles.meter} aria-hidden="true">
        <div className={styles.segments} style={{ gridTemplateColumns: `repeat(${steps}, 1fr)` }}>
          {Array.from({ length: steps }, (_, i) => (
            <span key={i} data-on={i < pos || undefined} data-now={(phase === "count" && i === stepIndex) || undefined} />
          ))}
        </div>
        <span className={styles.stepText}>{stepText}</span>
      </div>

      <div className={styles.cols} aria-hidden="true">
        <span />
        <span>{hasMerge ? "Canción" : "Puntos"}</span>
        {hasMerge ? <span>{totalLabel}</span> : null}
      </div>

      <ol className={styles.board} style={{ height: entries.length * ROW_H }} data-merge={hasMerge || undefined}>
        {rows.map((r) => {
          const rank = order.indexOf(r.id);
          const up = Boolean(risen[r.id]);
          return (
            <li
              key={r.id}
              className={styles.row}
              style={{ transform: `translateY(${rank * ROW_H}px)` }}
              data-me={r.me || undefined}
              data-out={r.out || undefined}
              data-first={(phase === "done" && rank === 0 && !r.out) || undefined}
              data-up={up || undefined}
            >
              <span className={styles.rank}>{phase === "done" && rank === 0 && !r.out ? <CrownIcon size={16} /> : rank + 1}</span>
              <span className={styles.name}>
                {r.name}
                {r.me ? <small> (tú)</small> : null}
              </span>
              {phase === "done" && r.badge ? (
                <b className={styles.badge} data-grade={r.badge}>
                  {r.badge}
                </b>
              ) : null}
              <span className={styles.song} data-draining={phase === "merge" || undefined} data-merged={(hasMerge && phase === "done") || undefined}>
                {hasMerge && phase === "done" ? `+${r.final.toLocaleString("es-ES")}` : r.shownSong.toLocaleString("es-ES")}
              </span>
              {hasMerge ? <span className={styles.total}>{r.total.toLocaleString("es-ES")}</span> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
