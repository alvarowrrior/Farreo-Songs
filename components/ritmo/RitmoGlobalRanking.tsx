"use client";

// Ranking global del menu: tarjeta con el podio y panel con la tabla entera.
// Puntos = suma de la mejor marca de cada jugador en cada cancion y
// dificultad (solo partidas que puntuan y del chart vigente).

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CrownIcon, TrophyIcon, XIcon } from "lucide-react";
import { getRitmoRanking, RITMO_SCORE_EVENT, type RitmoGlobalRanking, type RitmoGlobalRow } from "@/lib/ritmo/online";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
import { RitmoAvatar } from "./RitmoStatsTable";
import hub from "./RitmoHub.module.scss";
import styles from "./RitmoGlobalRanking.module.scss";

const formatPoints = (n: number) => n.toLocaleString("es-ES");

/** undefined: cargando; null: el servidor aun no tiene la ruta. */
function useGlobalRanking() {
  const user = useRitmoUser();
  const [data, setData] = useState<RitmoGlobalRanking | null | undefined>(undefined);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const onScore = () => setRefresh((n) => n + 1);
    window.addEventListener(RITMO_SCORE_EVENT, onScore);
    return () => window.removeEventListener(RITMO_SCORE_EVENT, onScore);
  }, []);

  useEffect(() => {
    // Con la sesion cambia «tu puesto»: se espera a saber quien es.
    if (user === undefined) return;
    const controller = new AbortController();
    getRitmoRanking(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setData(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setData((current) => current ?? { top: [], me: null, total: 0 });
      });
    return () => controller.abort();
  }, [user, refresh]);

  return { data, user };
}

export default function GlobalRankingCard() {
  const { data, user } = useGlobalRanking();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Servidor sin la ruta: se queda como «Proximamente».
  if (data === null) {
    return (
      <article className={`${hub.card} ${hub.soon} ${hub.global}`}>
        <span className={hub.soonChip}>Próximamente</span>
        <div className={`${hub.visual} ${hub.podium}`} aria-hidden="true">
          <span data-place="2">2</span>
          <span data-place="1">
            <CrownIcon size={16} className={hub.crown} />1
          </span>
          <span data-place="3">3</span>
        </div>
        <h2 className={hub.cardTitle}>Ranking global</h2>
        <p className={hub.desc}>Los mejores de Farreo, con los puntos de todas sus partidas.</p>
      </article>
    );
  }

  const top = data?.top ?? [];
  const podium: (RitmoGlobalRow | undefined)[] = [top[1], top[0], top[2]];
  const me = data?.me ?? null;

  return (
    <>
      <button type="button" className={`${hub.card} ${hub.global} ${styles.card}`} onClick={() => setOpen(true)}>
        <span className={styles.chip}>
          <TrophyIcon size={12} aria-hidden="true" /> {data ? `${data.total} ${data.total === 1 ? "jugador" : "jugadores"}` : "…"}
        </span>
        <div className={styles.podium} aria-hidden={top.length === 0 || undefined}>
          {podium.map((row, i) => {
            const place = i === 1 ? 1 : i === 0 ? 2 : 3;
            return (
              <div key={place} className={styles.step} data-place={place} data-empty={!row || undefined} data-me={row?.me || undefined}>
                <span className={styles.who}>{row ? row.name : "—"}</span>
                <span className={styles.block}>
                  {place === 1 ? <CrownIcon size={15} className={styles.crown} aria-hidden="true" /> : null}
                  {place}
                </span>
              </div>
            );
          })}
        </div>
        <h2 className={hub.cardTitle}>Ranking global</h2>
        <p className={styles.mine}>
          {me
            ? `Vas ${me.rank}º · ${formatPoints(me.points)} pts`
            : user
              ? top.length
                ? "Aún no has puntuado: termina una canción para entrar."
                : "Nadie ha puntuado todavía. ¡Estrena la tabla!"
              : "Inicia sesión para entrar en el ranking."}
        </p>
      </button>

      {open
        ? createPortal(
            <div className={styles.overlay} onClick={() => setOpen(false)}>
              <section
                className={styles.panel}
                role="dialog"
                aria-modal="true"
                aria-labelledby="ritmo-global-title"
                onClick={(event) => event.stopPropagation()}
              >
                <header className={styles.panelHead}>
                  <TrophyIcon size={20} className={styles.panelIcon} aria-hidden="true" />
                  <div>
                    <h2 id="ritmo-global-title">Ranking global</h2>
                    <p>
                      Suma de tu mejor marca en cada canción y dificultad. Cuenta toda canción terminada, con
                      o sin muerte y aunque pierdas vidas; caer del todo no cuenta. La velocidad multiplica los puntos (1,2× suma ×1,2). Si una canción se regenera, su tabla empieza de cero.
                    </p>
                  </div>
                  <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label="Cerrar">
                    <XIcon size={18} />
                  </button>
                </header>

                {top.length === 0 ? (
                  <p className={styles.empty}>Nadie ha puntuado todavía.</p>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Jugador</th>
                          <th title="Canciones y dificultades con marca">Marcas</th>
                          <th title="Primeros puestos">1º</th>
                          <th title="Marcas con nota S">S</th>
                          <th>Puntos</th>
                        </tr>
                      </thead>
                      <tbody>
                        {top.map((row) => (
                          <Row key={row.rank} row={row} />
                        ))}
                        {me && !top.some((row) => row.me) ? <Row row={me} gap /> : null}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function Row({ row, gap = false }: { row: RitmoGlobalRow; gap?: boolean }) {
  return (
    <tr data-me={row.me || undefined} data-gap={gap || undefined} data-place={row.rank <= 3 ? row.rank : undefined}>
      <td className={styles.rank}>{row.rank}</td>
      <td className={styles.name}>
        <span className={styles.nameCell}>
          <RitmoAvatar name={row.name} url={row.avatar} size={24} />
          <span>{row.name}</span>
        </span>
      </td>
      <td>{row.plays}</td>
      <td>{row.firsts}</td>
      <td>{row.s}</td>
      <td className={styles.points}>{formatPoints(row.points)}</td>
    </tr>
  );
}
