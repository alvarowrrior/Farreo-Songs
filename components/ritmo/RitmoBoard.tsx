"use client";

// Clasificacion de una cancion y dificultad. Con un resultado valido y sesion
// iniciada, lo envia y muestra en que puesto ha quedado.

import { useEffect, useState } from "react";
import { TrophyIcon } from "lucide-react";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import type { RitmoResult } from "@/lib/ritmo/engine";
import {
  boardPoints,
  countsForBoard,
  getRitmoBoard,
  RITMO_SCORE_EVENT,
  submitRitmoScore,
  type RitmoBoard as Board,
} from "@/lib/ritmo/online";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
import { RitmoAvatar } from "./RitmoStatsTable";
import styles from "./RitmoBoard.module.scss";

const DIFF_LABEL: Record<RitmoDifficulty, string> = { easy: "Fácil", normal: "Normal", hard: "Difícil" };
const VISIBLE = 8;

export default function RitmoBoard({
  songId,
  difficulty,
  chartId,
  result,
  className,
}: {
  songId: string;
  difficulty: RitmoDifficulty;
  /** Chart con el que se ha jugado (para enviar el resultado). */
  chartId?: string | null;
  /** Resultado recien conseguido; sin el, solo se consulta. */
  result?: RitmoResult | null;
  className?: string;
}) {
  const user = useRitmoUser();
  const [board, setBoard] = useState<Board | null>(null);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  // Sube cuando se guarda una puntuacion de esta cancion en otra parte.
  const [refresh, setRefresh] = useState(0);

  // Solo consulta (menu, lobby): se recarga al guardarse una puntuacion nueva.
  useEffect(() => {
    if (result) return;
    const onScore = (event: Event) => {
      if ((event as CustomEvent<{ songId?: string }>).detail?.songId === songId) setRefresh((n) => n + 1);
    };
    window.addEventListener(RITMO_SCORE_EVENT, onScore);
    return () => window.removeEventListener(RITMO_SCORE_EVENT, onScore);
  }, [result, songId]);

  useEffect(() => {
    if (user === undefined) return;
    const controller = new AbortController();
    const eligible = Boolean(result && chartId && countsForBoard(result));
    const load = async () => {
      let rejected = "";
      if (eligible && user && result && chartId) {
        try {
          const next = await submitRitmoScore(songId, chartId, result);
          if (controller.signal.aborted) return;
          setBoard(next);
          const bonus =
            result.rate !== 1
              ? ` ${(next.score ?? boardPoints(result)).toLocaleString("es-ES")} pts (×${(next.rate ?? result.rate).toLocaleString("es-ES")} por la velocidad).`
              : "";
          const challenges = (next.challenges ?? [])
            .map((hit) => `${hit.name} (${hit.improved ? "nueva marca, " : ""}vas ${hit.rank}º)`)
            .join(", ");
          setNote(
            (next.improved ? "¡Nueva mejor marca!" : "No has superado tu mejor marca.") +
              bonus +
              (challenges ? ` Cuenta para: ${challenges}.` : ""),
          );
          return;
        } catch (reason) {
          if (controller.signal.aborted) return;
          // Se ensena por que no ha contado en vez de esconder la tabla.
          rejected = `No se ha guardado: ${reason instanceof Error ? reason.message : "error del servidor"}`;
        }
      }
      try {
        const next = await getRitmoBoard(songId, difficulty, controller.signal);
        if (controller.signal.aborted) return;
        setBoard(next);
        if (rejected) setNote(rejected);
        else if (!result) setNote("");
        else if (!user) setNote("Inicia sesión para entrar en la clasificación.");
        else if (result.failed) setNote("Termina la canción para puntuar.");
        else if (!chartId) setNote("No se ha podido identificar el chart de esta partida.");
        else setNote("");
      } catch {
        if (controller.signal.aborted) return;
        if (rejected) setNote(rejected);
        else setFailed(true);
      }
    };
    void load();
    return () => controller.abort();
  }, [chartId, difficulty, result, songId, user, refresh]);

  // Servidor sin clasificaciones todavia (backend sin actualizar): no se muestra.
  if (failed && !note) return null;

  const rows = board?.top.slice(0, VISIBLE) ?? [];
  const meOutside = board?.me && board.me.rank > VISIBLE ? board.me : null;

  return (
    <aside className={`${styles.board} ${className ?? ""}`} aria-label="Clasificación">
      <header className={styles.head}>
        <TrophyIcon size={15} aria-hidden="true" />
        <strong>Clasificación</strong>
        <span>{DIFF_LABEL[difficulty]}</span>
      </header>
      {board === null ? (
        <p className={styles.empty}>Cargando…</p>
      ) : rows.length === 0 ? (
        <p className={styles.empty}>Nadie ha puntuado todavía. ¡Sé el primero!</p>
      ) : (
        <ol className={styles.list}>
          {rows.map((row) => (
            <li key={`${row.rank}:${row.name}`} className={row.me ? styles.me : undefined}>
              <span className={styles.rank}>{row.rank}</span>
              <span className={styles.name}>
                <RitmoAvatar name={row.name} url={row.avatar} size={20} />
                <span>{row.name}</span>
              </span>
              <b data-grade={row.grade}>{row.grade}</b>
              <span className={styles.score}>{row.score.toLocaleString("es-ES")}</span>
            </li>
          ))}
          {meOutside ? (
            <li className={`${styles.me} ${styles.gap}`}>
              <span className={styles.rank}>{meOutside.rank}</span>
              <span className={styles.name}>
                <RitmoAvatar name={meOutside.name} url={meOutside.avatar} size={20} />
                <span>{meOutside.name}</span>
              </span>
              <b data-grade={meOutside.grade}>{meOutside.grade}</b>
              <span className={styles.score}>{meOutside.score.toLocaleString("es-ES")}</span>
            </li>
          ) : null}
        </ol>
      )}
      {note ? <p className={styles.note}>{note}</p> : null}
    </aside>
  );
}
