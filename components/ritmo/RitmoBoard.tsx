"use client";

// Clasificacion de una cancion y dificultad. Con un resultado valido y sesion
// iniciada, lo envia y muestra en que puesto ha quedado.

import { useEffect, useState } from "react";
import { TrophyIcon } from "lucide-react";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import type { RitmoResult } from "@/lib/ritmo/engine";
import { countsForBoard, getRitmoBoard, submitRitmoScore, type RitmoBoard as Board } from "@/lib/ritmo/online";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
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

  useEffect(() => {
    if (user === undefined) return;
    const controller = new AbortController();
    const eligible = Boolean(result && chartId && countsForBoard(result));
    const load = async () => {
      try {
        if (eligible && user && result && chartId) {
          const next = await submitRitmoScore(songId, chartId, result);
          if (controller.signal.aborted) return;
          setBoard(next);
          setNote(next.improved ? "¡Nueva mejor marca!" : "No has superado tu mejor marca.");
          return;
        }
        const next = await getRitmoBoard(songId, difficulty, controller.signal);
        if (controller.signal.aborted) return;
        setBoard(next);
        if (!result) setNote("");
        else if (!user) setNote("Inicia sesión para entrar en la clasificación.");
        else if (result.noFail) setNote("Las partidas «Sin muerte» no puntúan.");
        else if (result.failed) setNote("Termina la canción para puntuar.");
        else if (result.livesLost > 0) setNote("Solo puntúa si no pierdes ninguna vida.");
        else setNote("");
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };
    void load();
    return () => controller.abort();
  }, [chartId, difficulty, result, songId, user]);

  // Servidor sin clasificaciones todavia (backend sin actualizar): no se muestra.
  if (failed) return null;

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
              <span className={styles.name}>{row.name}</span>
              <b data-grade={row.grade}>{row.grade}</b>
              <span className={styles.score}>{row.score.toLocaleString("es-ES")}</span>
            </li>
          ))}
          {meOutside ? (
            <li className={`${styles.me} ${styles.gap}`}>
              <span className={styles.rank}>{meOutside.rank}</span>
              <span className={styles.name}>{meOutside.name}</span>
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
