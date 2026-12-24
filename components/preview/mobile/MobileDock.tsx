"use client";

// Barra inferior del móvil: lo que suena y la navegación en una sola pieza.

import { useRef, type PointerEvent, type ReactNode } from "react";
import { Disc3Icon, HomeIcon, ListMusicIcon, LoaderCircleIcon, PauseIcon, PlayIcon, RadioIcon, SearchIcon, SkipForwardIcon, UserIcon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import { computeCurrentLyric } from "@/lib/lyrics";
import { useLivePosition } from "@/lib/useLivePosition";
import type { ListKind, MobilePlayback } from "./types";
import CoverGlow from "../CoverGlow";
import styles from "./MobileDock.module.scss";

export type DockTab = "home" | "search" | "radio" | "playlist" | "account";
const SWIPE = 64;

function MiniPlayer({ playback, onOpen }: { playback: MobilePlayback; onOpen: () => void }) {
  const { track, source, playing, loading, cues, canNext, canPrevious, swipe, onToggle, onNext, onPrevious } = playback;
  const { position, duration } = useLivePosition(playback.native, playback.position, playback.duration);
  const slideRef = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const moved = useRef(false);
  if (!track) return null;
  const lyric = loading ? null : computeCurrentLyric(cues, position, duration)?.text;

  // Un dedo de lado cambia de canción; hacia arriba, abre el reproductor.
  const shift = (x: number) => { if (slideRef.current) slideRef.current.style.transform = x ? `translateX(${x}px)` : ""; };
  const move = (event: PointerEvent) => {
    if (drag.current?.id !== event.pointerId) return;
    const x = event.clientX - drag.current.x;
    if (Math.hypot(x, event.clientY - drag.current.y) > 8) moved.current = true;
    if (moved.current) shift(swipe && (x < 0 ? canNext : canPrevious) ? x * 0.7 : x * 0.15);
  };
  const end = (event: PointerEvent) => {
    if (drag.current?.id !== event.pointerId) return;
    const x = event.clientX - drag.current.x;
    const y = event.clientY - drag.current.y;
    drag.current = null;
    shift(0);
    if (y < -40 && Math.abs(y) > Math.abs(x)) onOpen();
    else if (!swipe) return;
    else if (x < -SWIPE && canNext) onNext();
    else if (x > SWIPE && canPrevious) onPrevious();
  };

  return (
    <div className={styles.mini} data-playing={playing || undefined}>
      <button
        ref={slideRef} type="button" className={styles.song} aria-label={`Abrir el reproductor: ${track.name}`}
        onPointerDown={(event) => { drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; moved.current = false; event.currentTarget.setPointerCapture?.(event.pointerId); }}
        onPointerMove={move} onPointerUp={end} onPointerCancel={() => { drag.current = null; shift(0); }}
        onClick={() => { if (!moved.current) onOpen(); }}
      >
        <span className={styles.cover}><i /><SongArtwork src={track.iconUrl} alt="" sizes="48px" /></span>
        <span className={styles.text}>
          <strong>{track.name}</strong>
          <small data-lyric={lyric ? true : undefined}>{loading ? "Preparando audio…" : lyric || source?.name || "Farreo"}</small>
        </span>
      </button>
      <button type="button" className={styles.play} onClick={onToggle} aria-label={playing ? "Pausar" : "Reproducir"}>
        {loading ? <LoaderCircleIcon size={22} className={styles.spin} /> : playing ? <PauseIcon size={22} fill="currentColor" /> : <PlayIcon size={22} fill="currentColor" />}
      </button>
      <button type="button" className={styles.next} onClick={onNext} disabled={!canNext} aria-label="Siguiente canción"><SkipForwardIcon size={22} fill="currentColor" /></button>
      <span className={styles.progress} aria-hidden="true"><i style={{ transform: `scaleX(${duration > 0 ? Math.min(1, position / duration) : 0})` }} /></span>
    </div>
  );
}

export default function MobileDock({ tab, onTab, list, playback, onOpenPlayer }: {
  tab: DockTab;
  onTab: (tab: DockTab) => void;
  /** Lista abierta: se queda a mano como una pestaña más. */
  list: ListKind | null;
  playback: MobilePlayback;
  onOpenPlayer: () => void;
}) {
  const tabs: [DockTab, string, ReactNode][] = [
    ["home", "Inicio", <HomeIcon key="i" size={21} />],
    ["search", "Buscar", <SearchIcon key="i" size={21} />],
    ["radio", "Radio", <RadioIcon key="i" size={21} />],
    ...(list ? [["playlist", list === "album" ? "Álbum" : "Lista", list === "album" ? <Disc3Icon key="i" size={21} /> : <ListMusicIcon key="i" size={21} />] as [DockTab, string, ReactNode]] : []),
    ["account", "Cuenta", <UserIcon key="i" size={21} />],
  ];
  return (
    <div className={styles.dock}>
      {playback.track && <CoverGlow src={playback.track.iconUrl} className={styles.tint} sizes="128px" />}
      <MiniPlayer key={playback.track?.id} playback={playback} onOpen={onOpenPlayer} />
      <nav aria-label="Navegación">
        {tabs.map(([key, name, icon]) => (
          <button key={key} type="button" aria-current={tab === key ? "page" : undefined} onClick={() => onTab(key)}><span>{icon}</span>{name}</button>
        ))}
      </nav>
    </div>
  );
}
