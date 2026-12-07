"use client";

// Tabla de estadisticas de resultados. Con varias filas (jugadores o
// canciones) es una tabla que resalta lo mejor de cada columna; con una sola
// fila se pinta en fichas. Lo que falta (partidas antiguas) sale como «—».

import type { CSSProperties } from "react";
import { hitsOf, type RitmoSongStats } from "@/lib/ritmo/stats";
import styles from "./RitmoStatsTable.module.scss";

export interface StatsRow {
  id: string;
  name: string;
  /** Texto pequeno bajo el nombre (nota, dificultad...). */
  sub?: string;
  me?: boolean;
  out?: boolean;
  avatarUrl?: string | null;
  /** Fila de totales: no compite por lo mejor de cada columna. */
  summary?: boolean;
  stats: RitmoSongStats | null;
}

type Better = "max" | "min";

interface Column {
  key: string;
  label: string;
  title: string;
  get: (s: RitmoSongStats) => number | undefined;
  show?: (s: RitmoSongStats, v: number) => string;
  better?: Better;
  accent?: string;
}

const fmt = (n: number) => n.toLocaleString("es-ES");

const COLUMNS: Column[] = [
  { key: "hits", label: "Aciertos", title: "Notas acertadas (perfecto, bien y ok)", get: hitsOf, better: "max", accent: "#1ed760" },
  { key: "miss", label: "Fallos", title: "Notas falladas", get: (s) => s.miss, better: "min", accent: "#ff4b4b" },
  { key: "perfect", label: "Perfectos", title: "Notas perfectas", get: (s) => s.perfect, better: "max", accent: "#ffd166" },
  {
    key: "pstreak",
    label: "Racha ★",
    title: "Mejor racha de perfectos seguidos",
    get: (s) => s.maxPerfectStreak,
    better: "max",
    accent: "#ffd166",
  },
  { key: "combo", label: "Racha", title: "Mejor racha de aciertos seguidos (combo)", get: (s) => s.maxCombo, show: (_, v) => `${fmt(v)}x`, better: "max", accent: "#7cc4ff" },
  {
    key: "acc",
    label: "Precisión",
    title: "Precisión ponderada",
    get: (s) => s.accuracy,
    show: (_, v) => `${v.toFixed(1)}%`,
    better: "max",
    accent: "#1ed760",
  },
  {
    key: "offset",
    label: "Desvío",
    title: "Desvío medio de tus aciertos respecto al ritmo",
    get: (s) => s.avgOffset,
    show: (_, v) => `±${v} ms`,
    better: "min",
    accent: "#c792ff",
  },
  {
    key: "timing",
    label: "Antes / tarde",
    title: "Aciertos no perfectos pulsados antes o después de tiempo",
    get: (s) => (s.early === undefined || s.late === undefined ? undefined : s.early + s.late),
    show: (s) => `${s.early} / ${s.late}`,
  },
  {
    key: "holds",
    label: "Largas",
    title: "Notas largas mantenidas hasta el final / soltadas antes",
    get: (s) => s.holdsDone,
    show: (s, v) => (s.holdsDropped ? `${v} / ${v + s.holdsDropped}` : `${v}`),
    better: "max",
    accent: "#ff9ad5",
  },
  {
    key: "lives",
    label: "Vidas",
    title: "Vidas perdidas",
    get: (s) => s.livesLost,
    show: (_, v) => (v ? `−${v}` : "0"),
    better: "min",
    accent: "#ff4b4b",
  },
];

function initials(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "?";
}

export function RitmoAvatar({ name, url, size = 28 }: { name: string; url?: string | null; size?: number }) {
  return (
    <span className={styles.avatar} style={{ width: size, height: size, fontSize: size * 0.42 } as CSSProperties} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" referrerPolicy="no-referrer" /> : initials(name)}
    </span>
  );
}

export default function RitmoStatsTable({
  rows,
  title,
  className,
  hideLives = false,
}: {
  rows: StatsRow[];
  title?: string;
  className?: string;
  /** Sin vidas en la partida («Sin muerte»): la columna sobra. */
  hideLives?: boolean;
}) {
  const withStats = rows.filter((r) => r.stats);
  // Columnas sin ningun dato (todo antiguo) no se ensenan.
  const columns = COLUMNS.filter(
    (c) => !(hideLives && c.key === "lives") && withStats.some((r) => typeof c.get(r.stats!) === "number"),
  );

  if (withStats.length === 0) return null;

  if (rows.length === 1) {
    const s = rows[0].stats!;
    return (
      <section className={`${styles.wrap} ${className ?? ""}`} aria-label={title ?? "Estadísticas"}>
        {title ? <h3 className={styles.title}>{title}</h3> : null}
        <ul className={styles.tiles}>
          {columns.map((c, i) => {
            const v = c.get(s);
            return (
              <li key={c.key} title={c.title} style={{ "--accent": c.accent ?? "#b3b3b3", "--i": i } as CSSProperties}>
                <span>{c.label}</span>
                <strong>{typeof v === "number" ? (c.show ? c.show(s, v) : fmt(v)) : "—"}</strong>
              </li>
            );
          })}
        </ul>
        <TimingBar stats={s} />
      </section>
    );
  }

  // Lo mejor de cada columna (si alguien destaca).
  const best = new Map<string, number>();
  for (const c of columns) {
    if (!c.better) continue;
    const values = withStats.filter((r) => !r.summary).map((r) => c.get(r.stats!)).filter((v): v is number => typeof v === "number");
    if (values.length < 2) continue;
    const top = c.better === "max" ? Math.max(...values) : Math.min(...values);
    if (values.filter((v) => v === top).length < values.length) best.set(c.key, top);
  }

  return (
    <section className={`${styles.wrap} ${className ?? ""}`} aria-label={title ?? "Estadísticas"}>
      {title ? <h3 className={styles.title}>{title}</h3> : null}
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th />
              {columns.map((c) => (
                <th key={c.key} title={c.title}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.id} data-me={row.me || undefined} data-out={row.out || undefined} data-summary={row.summary || undefined} style={{ "--i": i } as CSSProperties}>
                <th scope="row">
                  <span className={styles.who}>
                    <RitmoAvatar name={row.name} url={row.avatarUrl} size={26} />
                    <span className={styles.whoText}>
                      <span className={styles.name}>{row.name}</span>
                      {row.sub ? <small>{row.sub}</small> : null}
                    </span>
                  </span>
                </th>
                {columns.map((c) => {
                  const v = row.stats ? c.get(row.stats) : undefined;
                  const top = !row.summary && typeof v === "number" && best.get(c.key) === v;
                  return (
                    <td key={c.key} data-best={top || undefined} style={{ "--accent": c.accent ?? "#b3b3b3" } as CSSProperties}>
                      {typeof v === "number" ? (c.show ? c.show(row.stats!, v) : fmt(v)) : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Reparto de juicios: perfecto, bien, ok y fallo en una barra. */
function TimingBar({ stats }: { stats: RitmoSongStats }) {
  const total = stats.perfect + stats.good + stats.ok + stats.miss;
  if (!total) return null;
  const parts = [
    ["perfect", "Perfecto", stats.perfect],
    ["good", "Bien", stats.good],
    ["ok", "OK", stats.ok],
    ["miss", "Fallo", stats.miss],
  ] as const;
  return (
    <div className={styles.split}>
      <div className={styles.splitBar} aria-hidden="true">
        {parts.map(([key, , n]) => (n ? <i key={key} data-kind={key} style={{ flexGrow: n }} /> : null))}
      </div>
      <ul className={styles.splitLegend}>
        {parts.map(([key, label, n]) => (
          <li key={key} data-kind={key}>
            {label} <b>{fmt(n)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
