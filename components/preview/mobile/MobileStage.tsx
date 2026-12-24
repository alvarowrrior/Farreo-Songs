"use client";

// Portada de Inicio en el móvil: un cartel por pantalla que se pasa con el dedo.

import { useCallback, useEffect, useRef, type HTMLAttributes } from "react";
import { LoaderCircleIcon, PauseIcon, PlayIcon, SparklesIcon } from "lucide-react";
import type { MusicTrack } from "@/components/MusicPlayerProvider";
import { titleFit } from "@/lib/titleFit";
import { useLivePosition } from "@/lib/useLivePosition";
import ActArtwork from "../ActArtwork";
import CoverGlow from "../CoverGlow";
import { KineticCards } from "../KineticLyrics";
import RevealScene, { revealClass } from "../RevealScene";
import type { ActTarget, useStageActs } from "../useStageActs";
import type { MobilePlayback } from "./types";
import styles from "./MobileHome.module.scss";

const RECORD_SIZES = "280px";

export function LiveCards({ playback }: { playback: MobilePlayback }) {
  const { heard } = useLivePosition(playback.native, playback.position, playback.duration);
  if (!playback.track) return null;
  return <KineticCards track={playback.track} cues={playback.cues} time={heard} playing={playback.playing} rate={playback.rate} />;
}

export default function MobileStage({ stage, playback, onOpen, songProps }: {
  stage: ReturnType<typeof useStageActs>;
  playback: MobilePlayback;
  onOpen: (target: ActTarget) => void;
  songProps: (track: MusicTrack) => HTMLAttributes<HTMLElement>;
}) {
  const { acts, act, choose, reveal, isSounding, isLoading } = stage;
  const slidesRef = useRef<HTMLDivElement>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const settle = useRef(0);
  const recordRef = useRef<HTMLDivElement>(null);
  const at = act ? acts.indexOf(act) : -1;
  const current = act?.key;

  // Elegir desde código (una miniatura, una canción nueva) mueve los carteles…
  useEffect(() => {
    const slides = slidesRef.current;
    if (!slides || at < 0) return;
    const left = at * slides.clientWidth;
    if (Math.abs(slides.scrollLeft - left) > slides.clientWidth / 2) slides.scrollTo({ left, behavior: "smooth" });
    const thumb = thumbsRef.current?.children[at] as HTMLElement | undefined;
    thumbsRef.current?.scrollTo({ left: (thumb?.offsetLeft ?? 0) - 120, behavior: "smooth" });
  }, [at, current]);
  // …y pasarlos con el dedo elige, cuando se quedan quietos.
  const onScroll = useCallback(() => {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      const slides = slidesRef.current;
      const key = slides && acts[Math.round(slides.scrollLeft / slides.clientWidth)]?.key;
      if (key && key !== current) choose(key);
    }, 90);
  }, [acts, choose, current]);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  if (!act) return <section className={styles.stage} aria-busy="true" aria-label="Portada"><CoverGlow src={playback.track?.iconUrl} className={styles.backdrop} /></section>;
  const backdrop = act.art ?? act.collage?.[0]?.iconUrl;

  return (
    <section className={styles.stage} aria-label="Portada">
      <CoverGlow src={backdrop} className={styles.backdrop} />
      {reveal && <RevealScene reveal={reveal} target={recordRef} sizes={RECORD_SIZES} />}
      <div ref={slidesRef} className={styles.slides} onScroll={onScroll}>
        {acts.map((item) => {
          const singing = item.key === "now" && playback.cues.length > 0;
          const sounding = isSounding(item);
          return (
            <article key={item.key} className={styles.slide} data-singing={singing || undefined} inert={item !== act}>
              {item.key === "now" && item === act && playback.track && <div className={styles.lyrics}><LiveCards playback={playback} /></div>}
              <div
                ref={item.key === "daily" ? recordRef : undefined}
                className={`${styles.record} ${revealClass("record", item.key === "daily" ? reveal : null)}`} aria-hidden="true"
                data-sounding={sounding || undefined}
                {...(item.track ? songProps(item.track) : {})}
              >
                <i /><span><ActArtwork act={item} sizes={RECORD_SIZES} /></span>
              </div>
              <div className={`${styles.copy} ${revealClass("copy", item.key === "daily" ? reveal : null)}`}>
                <p>{item.tab}</p>
                <h2 data-long={item.title.length > 22 || undefined} style={titleFit(item.title)}>{item.title}</h2>
                <p>{item.detail}</p>
              </div>
              <div className={styles.actions}>
                {item.play && (
                  <button type="button" onClick={item.play}>
                    {isLoading(item) ? <LoaderCircleIcon size={20} className={styles.spin} />
                      : item.mystery ? <SparklesIcon size={20} />
                        : sounding ? <PauseIcon size={20} fill="currentColor" /> : <PlayIcon size={20} fill="currentColor" />}
                    {sounding ? "Pausar" : item.playLabel || "Reproducir"}
                  </button>
                )}
                {item.open && <button type="button" data-second={item.play ? true : undefined} onClick={() => onOpen(item.open!)}>{item.openLabel}</button>}
              </div>
            </article>
          );
        })}
      </div>
      <div ref={thumbsRef} className={styles.thumbs} role="group" aria-label="Qué poner en portada">
        {acts.map((item) => (
          <button key={item.key} type="button" aria-pressed={item === act} aria-label={`${item.tab}: ${item.mystery ? "sin descubrir" : item.title}`} onClick={() => choose(item.key)}>
            <ActArtwork act={item} sizes="48px" />
          </button>
        ))}
      </div>
    </section>
  );
}
