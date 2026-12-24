"use client";

import Link from "next/link";
import { useRef, type MouseEvent } from "react";
import { LoaderCircleIcon, PauseIcon, PlayIcon, SparklesIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { songDragProps } from "@/lib/songDrag";
import { titleFit } from "@/lib/titleFit";
import ActArtwork from "./ActArtwork";
import CoverGlow from "./CoverGlow";
import KineticLyrics from "./KineticLyrics";
import RevealScene, { revealClass } from "./RevealScene";
import { useItemMenu } from "./useItemMenu";
import { targetHref, type Act, type HomePlayer, type useStageActs } from "./useStageActs";
import { useStageLyrics } from "./useStageLyrics";
import styles from "./Home.module.scss";

const RECORD_SIZES = "(min-width: 1200px) 400px, 300px";

/** Un solo protagonista a pantalla completa; el resto espera en el cartel de abajo. */
export default function HomeStage({ stage, loading, player }: { stage: ReturnType<typeof useStageActs>; loading: boolean; player: HomePlayer }) {
  const { hasCurrentLyrics, lyricsEnabled } = useMusicPlayer();
  const stageRef = useRef<HTMLElement>(null);
  const { openSongMenu, openListMenu, menu } = useItemMenu();
  const recordRef = useRef<HTMLDivElement>(null);
  const { acts, act, choose, reveal, nowPlaying, isSounding, isLoading } = stage;
  const singing = Boolean(nowPlaying && lyricsEnabled && hasCurrentLyrics);
  useStageLyrics(stageRef, singing);

  // La canción sin descubrir y la radio no tienen menú: no hay nada que ofrecer aún.
  const openMenu = (event: MouseEvent, { track, source, play, playLabel, open, mystery }: Act) => {
    if (mystery) return;
    const list = source ?? (open?.type === "list" ? open.source : null);
    if (track) openSongMenu(event, track, { play, source });
    else if (list) openListMenu(event, list, { play, playLabel, href: open && targetHref(open) || undefined });
  };

  const dragProps = ({ track, source, mystery }: Act) => (track && !mystery ? songDragProps(track, source) : {});

  // Mientras se decide qué va en portada, el fondo ya lleva los colores de lo último que sonó.
  if (!act) return <section className={styles.stage} aria-busy={loading} aria-label="Portada"><CoverGlow src={player.track?.iconUrl} className={styles.backdrop} /></section>;

  const sounding = isSounding(act);
  const backdrop = act.art ?? act.collage?.[0]?.iconUrl;
  // La misma portada ya está en el panel de la derecha: si está abierto, aquí le deja el sitio
  // a la letra (Home.module.scss). Sin letra que enseñar, se queda.
  const repeated = Boolean(singing && act.art && act.art === player.track?.iconUrl && !reveal);
  const href = act.open && targetHref(act.open);

  return (
    <section ref={stageRef} className={`${styles.stage} ${singing ? styles.singing : ""}`} data-repeated={repeated || undefined} aria-label="Portada">
      <CoverGlow src={backdrop} className={styles.backdrop} />
      {reveal && <RevealScene reveal={reveal} target={recordRef} sizes={RECORD_SIZES} />}
      <div className={styles.front}>
      <KineticLyrics on={singing && !reveal} />
      <div key={act.key} className={styles.act} {...dragProps(act)} onContextMenu={(event) => openMenu(event, act)}>
        <div className={`${styles.copy} ${revealClass("copy", reveal)}`}>
          <p>{act.tab}</p>
          <h1 className={act.title.length > 26 ? styles.long : ""} style={titleFit(act.title)}>{act.title}</h1>
          <p>{act.detail}</p>
          <div className={styles.actions}>
            {act.play && (
              <button type="button" onClick={act.play}>
                {isLoading(act) ? <LoaderCircleIcon size={20} className={styles.spin} />
                  : act.mystery ? <SparklesIcon size={20} />
                    : sounding ? <PauseIcon size={20} fill="currentColor" /> : <PlayIcon size={20} fill="currentColor" />}
                {sounding ? "Pausar" : act.playLabel || "Reproducir"}
              </button>
            )}
            {href && <Link href={href} className={act.play ? "" : styles.main}>{act.openLabel}</Link>}
          </div>
        </div>
        <div ref={recordRef} className={`${styles.record} ${sounding ? styles.sounding : ""} ${revealClass("record", reveal)}`} aria-hidden="true">
          <span className={styles.disc} />
          <span className={styles.sleeve}><ActArtwork act={act} sizes={RECORD_SIZES} /></span>
        </div>
      </div>
      </div>
      <div className={styles.bill} role="group" aria-label="Qué poner en portada">
        {acts.map((item) => (
          <button key={item.key} type="button" aria-pressed={item === act} onClick={() => choose(item.key)} {...dragProps(item)} onContextMenu={(event) => openMenu(event, item)}>
            <span className={styles.thumb}><ActArtwork act={item} sizes="48px" /></span>
            <span><strong>{item.tab}</strong><small>{item.mystery ? "Sin descubrir" : item.title}</small></span>
          </button>
        ))}
      </div>
      {menu}
    </section>
  );
}
