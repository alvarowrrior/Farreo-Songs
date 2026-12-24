"use client";

// Reproductor a pantalla completa del móvil. Tres caras: la portada, la letra
// como cartel (la de Inicio en PC) y la letra entera para seguirla o saltar.

import { useEffect, useRef, useState, type InputHTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { ChevronDownIcon, DicesIcon, LoaderCircleIcon, MoreHorizontalIcon, PauseIcon, PlayIcon, ShuffleIcon, SkipBackIcon, SkipForwardIcon } from "lucide-react";
import LyricWords from "@/components/LyricWords";
import SongArtwork from "@/components/SongArtwork";
import { computeCurrentLyric } from "@/lib/lyrics";
import { getMediaUrl } from "@/lib/radioApi";
import { titleFit } from "@/lib/titleFit";
import { useLivePosition } from "@/lib/useLivePosition";
import { formatTime } from "@/lib/useRadioProgress";
import PitchReset from "../PitchReset";
import { LiveCards } from "./MobileStage";
import type { MobilePlayback } from "./types";
import CoverGlow from "../CoverGlow";
import styles from "./MobilePlayer.module.scss";

type View = "cover" | "poster" | "lines";
const VIEW_KEY = "farreo-mobile-player-view";
const VIEWS: [View, string][] = [["cover", "Portada"], ["poster", "Cartel"], ["lines", "Letra"]];
const readView = (): View => {
  try {
    const saved = window.localStorage.getItem(VIEW_KEY) as View;
    return VIEWS.some(([key]) => key === saved) ? saved : "cover";
  } catch {
    return "cover";
  }
};

/** Toda la letra: la línea que suena manda, y se puede tocar cualquiera para ir a ella. */
function Lines({ playback, onSeek }: { playback: MobilePlayback; onSeek: (position: number) => void }) {
  const { cues, track, playing, rate } = playback;
  const { heard, duration } = useLivePosition(playback.native, playback.position, playback.duration);
  const boxRef = useRef<HTMLDivElement>(null);
  const heldUntil = useRef(0);
  const current = computeCurrentLyric(cues, heard, duration)?.id;
  const index = cues.findIndex((cue) => cue.id === current);

  // Sigue la canción, salvo que alguien esté leyendo otra parte.
  useEffect(() => {
    const box = boxRef.current;
    const line = box?.children[index] as HTMLElement | undefined;
    if (!box || !line || Date.now() < heldUntil.current) return;
    box.scrollTo({ top: line.offsetTop - box.clientHeight * 0.36, behavior: "smooth" });
  }, [index]);

  if (cues.length === 0) return <pre className={styles.lines}>{track?.staticLyrics}</pre>;
  const hold = () => { heldUntil.current = Date.now() + 5000; };
  return (
    <div ref={boxRef} className={styles.lines} onPointerDown={hold} onTouchMove={hold} onWheel={hold}>
      {cues.map((cue, at) => (
        <button key={cue.id} type="button" data-state={at === index ? "now" : at < index ? "sung" : undefined} onClick={() => { heldUntil.current = 0; onSeek(cue.start); }}>
          {at === index && cue.words?.length ? <LyricWords text={cue.text} words={cue.words} time={heard} playing={playing} rate={rate} /> : cue.text}
        </button>
      ))}
    </div>
  );
}

export default function MobilePlayer({ playback, open, onClose, onMenu, onSeek, seekProps, pitch, pitchLocked, randomPitch, onRandomPitch, onResetPitch, pitchProps, shuffle, onShuffle, children }: {
  playback: MobilePlayback;
  open: boolean;
  onClose: () => void;
  onMenu: () => void;
  onSeek: (position: number) => void;
  /** Gestos ya ajustados para Android: arrastrar en vertical no mueve la canción. */
  seekProps: InputHTMLAttributes<HTMLInputElement>;
  pitch: number;
  pitchLocked: boolean;
  randomPitch: boolean;
  onRandomPitch: () => void;
  onResetPitch: () => void;
  pitchProps: InputHTMLAttributes<HTMLInputElement>;
  shuffle: boolean;
  onShuffle: () => void;
  children: ReactNode;
}) {
  const { playing, loading, cues, canNext, canPrevious, swipe, onToggle, onNext, onPrevious } = playback;
  const track = playback.track!;
  const { position, duration } = useLivePosition(playback.native, playback.position, playback.duration);
  const [chosen, setChosen] = useState<View>(readView);
  const [draft, setDraft] = useState<number | null>(null);
  const views = VIEWS.filter(([key]) => key === "cover" || cues.length > 0 || (key === "lines" && track.staticLyrics));
  const view = views.some(([key]) => key === chosen) ? chosen : "cover";
  const show = (next: View) => {
    setChosen(next);
    try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* solo es comodidad */ }
  };

  const clip = getMediaUrl(track.advancedCoverUrl);
  const isVideo = Boolean(clip) && (track.advancedCoverType?.startsWith("video") || /\.(mp4|webm|mov)(\?|#|$)/i.test(clip));

  // De lado cambia de canción, hacia abajo cierra y un toque enseña la letra.
  const artRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; axis: "x" | "y" | null; sheet: HTMLElement | null } | null>(null);
  const paint = (x: number, y: number) => {
    if (artRef.current) {
      artRef.current.style.transform = x ? `translateX(${x}px) rotate(${x * 0.03}deg)` : "";
      artRef.current.style.transition = x ? "none" : "";
    }
    const sheet = drag.current?.sheet;
    if (sheet) { sheet.style.transform = y ? `translateY(${y}px)` : ""; sheet.style.transition = y ? "none" : ""; }
  };
  const move = (event: PointerEvent) => {
    const now = drag.current;
    if (now?.id !== event.pointerId) return;
    const x = event.clientX - now.x;
    const y = event.clientY - now.y;
    if (!now.axis && Math.hypot(x, y) > 9) now.axis = Math.abs(x) > Math.abs(y) ? "x" : "y";
    if (now.axis === "x") paint(swipe && (x < 0 ? canNext : canPrevious) ? x : x * 0.2, 0);
    if (now.axis === "y") paint(0, Math.max(0, y));
  };
  const end = (event: PointerEvent, cancelled = false) => {
    const now = drag.current;
    if (now?.id !== event.pointerId) return;
    const x = event.clientX - now.x;
    const y = event.clientY - now.y;
    paint(0, 0);
    drag.current = null;
    if (cancelled) return;
    if (!now.axis) { if (cues.length > 0) show(view === "cover" ? "poster" : "cover"); }
    else if (now.axis === "y") { if (y > 90) onClose(); }
    else if (!swipe) return;
    else if (x < -70 && canNext) onNext();
    else if (x > 70 && canPrevious) onPrevious();
  };
  const gestures = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null, sheet: event.currentTarget.closest("section") };
    },
    onPointerMove: move,
    onPointerUp: (event: PointerEvent) => end(event),
    onPointerCancel: (event: PointerEvent) => end(event, true),
  };
  const at = draft ?? Math.min(position, duration || position);

  return (
    <>
      <div className={styles.page} data-view={view} data-clip={(clip && view === "cover") || undefined}>
        <CoverGlow src={track.iconUrl} className={styles.glow} />
        {clip && open && view === "cover" && (
          <div className={styles.clip} aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {isVideo ? <video src={clip} muted autoPlay loop playsInline /> : <img src={clip} alt="" />}
          </div>
        )}
        <header {...gestures}>
          <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={onClose} aria-label="Cerrar el reproductor"><ChevronDownIcon size={26} /></button>
          <p><small>Suena desde</small>{playback.source?.name || "Canción suelta"}</p>
          <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={onMenu} aria-label="Opciones de la canción"><MoreHorizontalIcon size={24} /></button>
        </header>

        {view === "lines" ? <div className={styles.zone}><Lines key={track.id} playback={playback} onSeek={onSeek} /></div> : (
          <div className={styles.zone} data-gestures {...gestures}>
            {view === "poster" && open && <div className={styles.poster}><LiveCards playback={playback} /></div>}
            {view === "cover" && !clip && (
              <div ref={artRef} className={styles.art}>
                <div key={track.id} className={styles.record} data-playing={playing || undefined}><i /><SongArtwork src={track.iconUrl} alt="" sizes="320px" eager /></div>
              </div>
            )}
          </div>
        )}

        <div className={styles.title}>
          {view !== "cover" && <SongArtwork src={track.iconUrl} alt="" sizes="64px" />}
          <h2 data-long={track.name.length > 24 || undefined} style={titleFit(track.name)}>{track.name}</h2>
        </div>

        <div className={styles.seek}>
          <input
            type="range" min={0} max={duration || 0} step={0.1} value={at} aria-label="Posición" aria-valuetext={formatTime(at)}
            style={{ backgroundSize: `${duration ? (at / duration) * 100 : 0}% 100%` }}
            {...seekProps}
            onPointerDown={(event) => { setDraft(at); seekProps.onPointerDown?.(event); }}
            onChange={(event) => { if (draft !== null) setDraft(Number(event.target.value)); seekProps.onChange?.(event); }}
            onPointerUp={(event) => { setDraft(null); seekProps.onPointerUp?.(event); }}
            onPointerCancel={(event) => { setDraft(null); seekProps.onPointerCancel?.(event); }}
          />
          <span>{formatTime(at)}</span><span>{formatTime(duration)}</span>
        </div>

        <div className={styles.controls}>
          <button type="button" aria-pressed={shuffle} onClick={onShuffle} aria-label="Orden aleatorio"><ShuffleIcon size={22} /></button>
          <button type="button" onClick={onPrevious} disabled={!canPrevious} aria-label="Canción anterior"><SkipBackIcon size={28} fill="currentColor" /></button>
          <button type="button" className={styles.play} onClick={onToggle} aria-label={playing ? "Pausar" : "Reproducir"}>
            {loading ? <LoaderCircleIcon size={32} className={styles.spin} /> : playing ? <PauseIcon size={32} fill="currentColor" /> : <PlayIcon size={32} fill="currentColor" />}
          </button>
          <button type="button" onClick={onNext} disabled={!canNext} aria-label="Siguiente canción"><SkipForwardIcon size={28} fill="currentColor" /></button>
          <button type="button" aria-pressed={randomPitch} onClick={onRandomPitch} disabled={pitchLocked} aria-label="Pitch aleatorio"><DicesIcon size={22} /></button>
        </div>

        <div className={styles.pitch}>
          <label htmlFor="mobile-pitch">Pitch<output>{pitch.toFixed(2)}×</output></label>
          <input id="mobile-pitch" type="range" min={0.5} max={1.5} step={0.01} value={pitch} disabled={pitchLocked} {...pitchProps} />
          <PitchReset pitch={pitch} disabled={pitchLocked} onReset={onResetPitch} />
        </div>

        {views.length > 1 && (
          <div className={styles.views} role="group" aria-label="Qué ver">
            {views.map(([key, name]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => show(key)}>{name}</button>)}
          </div>
        )}
      </div>
      <div className={styles.more}>
        <CoverGlow src={track.iconUrl} className={styles.moreGlow} />
        {children}
      </div>
    </>
  );
}
