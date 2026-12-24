"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon, ListMusicIcon, Maximize2Icon, Minimize2Icon, PauseIcon, PlayIcon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import CoverGlow from "@/components/preview/CoverGlow";
import AdvancedCoverMedia from "@/components/AdvancedCoverMedia";
import { useMusicPlayer, useMusicPlayerTime, type MusicPlaylistSource, type MusicTrack } from "@/components/MusicPlayerProvider";
import { getMediaUrl } from "@/lib/radioApi";
import { parseLyrics, type LyricCue } from "@/lib/lyrics";
import LyricWords from "@/components/LyricWords";
import SongDiscoverySections from "@/components/SongDiscoverySections";
import { usePreview } from "@/lib/preview";
import { usePanelDrag } from "@/components/preview/usePanelDrag";
import { isAudioFirstTransition, onActiveAudioPlaying } from "@/lib/queueMediaPreload";

const SIDEBAR_VISIBILITY_KEY = "farreo-song-info-sidebar";
/** Lo que tarda en irse el panel del rediseño: --panel-time en _preview-player.scss. */
const LEAVE_MS = 460;

const formatTime = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${minutes}:${secs.toString().padStart(2, "0")}`;
};

const getSourceHref = (source: MusicPlaylistSource | null) => {
  if (!source) return null;
  if (source.type === "global") return `/playlist/${encodeURIComponent(source.id)}`;
  if (source.type === "private") return `/user-playlist/${encodeURIComponent(source.id)}`;
  if (source.type === "album") return `/album/${encodeURIComponent(source.id)}`;
  return null;
};

const formatCreatedAt = (value: unknown) => {
  if (!value) return "Desconocida";

  let date: Date;
  if (typeof value === "string") {
    date = new Date(value);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value === "object" && "seconds" in value) {
    const seconds = (value as { seconds?: unknown }).seconds;
    date = typeof seconds === "number" ? new Date(seconds * 1000) : new Date("");
  } else {
    date = new Date("");
  }

  if (Number.isNaN(date.getTime())) return "Desconocida";
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "2-digit" });
};

type LyricCueList = LyricCue[];

// Ventana de lyrics memoizada: el panel se re-renderiza con cada tick del
// audio (~4 veces/segundo), pero esta lista (que puede tener cientos de
// nodos) solo debe repintarse cuando cambia la linea activa o la cancion.
// Solo la linea que suena escucha el tiempo: la lista entera no se re-renderiza.
function LiveCueWords({ cue }: { cue: LyricCue }) {
  const { isPlaying, playbackPitch } = useMusicPlayer();
  const { visualCurrentTime, lyricOffset } = useMusicPlayerTime();
  return <LyricWords text={cue.text} words={cue.words} time={visualCurrentTime + lyricOffset} playing={isPlaying} rate={playbackPitch} />;
}

const LyricsWindow = memo(function LyricsWindow({
  trackId,
  dynamicLyrics,
  staticLyrics,
  activeLyricIndex,
  autoFollow,
  onSeek,
}: {
  trackId: string;
  dynamicLyrics: LyricCueList;
  staticLyrics: string[];
  activeLyricIndex: number;
  autoFollow: boolean;
  onSeek: (val: number) => void;
}) {
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);
  const lyricsWindowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!autoFollow || activeLyricIndex < 0) return;

    const lyricsWindow = lyricsWindowRef.current;
    const activeLyric = activeLyricRef.current;
    if (!lyricsWindow || !activeLyric) return;

    // No usamos scrollIntoView(): al haber dos ancestros con scroll
    // (la ventana de lyrics y el sidebar completo), el navegador puede mover
    // ambos. Calculamos la posición relativa y desplazamos SOLO las lyrics.
    const windowRect = lyricsWindow.getBoundingClientRect();
    const lyricRect = activeLyric.getBoundingClientRect();
    const lyricCenterInsideWindow =
      lyricsWindow.scrollTop
      + (lyricRect.top - windowRect.top)
      + (lyricRect.height / 2);

    const requestedTop =
      lyricCenterInsideWindow
      - (lyricsWindow.clientHeight / 2);

    const maxTop = Math.max(
      0,
      lyricsWindow.scrollHeight - lyricsWindow.clientHeight,
    );
    const nextTop = Math.max(0, Math.min(maxTop, requestedTop));

    lyricsWindow.scrollTo({
      top: nextTop,
      behavior: "smooth",
    });
  }, [activeLyricIndex, autoFollow]);

  useEffect(() => {
    lyricsWindowRef.current?.scrollTo({ top: 0 });
  }, [trackId]);

  return (
    <div ref={lyricsWindowRef} className="song-info-sidebar__lyrics-window">
      {dynamicLyrics.length > 0 ? (
        dynamicLyrics.map((cue, index) => (
          <button
            type="button"
            key={cue.id}
            ref={index === activeLyricIndex ? activeLyricRef : null}
            className={`song-info-sidebar__lyric-line ${index === activeLyricIndex ? "song-info-sidebar__lyric-line--active" : ""}`}
            onClick={() => onSeek(cue.start)}
            title={`Ir a ${formatTime(cue.start)}`}
          >
            <small>{formatTime(cue.start)}</small>
            <span>{index === activeLyricIndex && cue.words?.length ? <LiveCueWords cue={cue} /> : cue.text}</span>
          </button>
        ))
      ) : staticLyrics.length > 0 ? (
        <div className="song-info-sidebar__static-lyrics">
          {staticLyrics.map((line, index) => (
            <p key={`${line}-${index}`}>{line}</p>
          ))}
        </div>
      ) : (
        <p className="song-info-sidebar__empty">Esta canción no tiene letra.</p>
      )}
    </div>
  );
});

export default function SongInfoSidebar() {
  const { currentTrack, currentSource, duration, handleSeek, isPitchLocked, isPlaying, playbackPitch, playerMode, togglePlayPause, toggleTrack } = useMusicPlayer();
  const { visualCurrentTime, lyricOffset } = useMusicPlayerTime();
  const preview = usePreview();
  const [preferredOpen, setPreferredOpen] = useState(() => (
    typeof window === "undefined"
      ? true
      : window.localStorage.getItem(SIDEBAR_VISIBILITY_KEY) !== "closed"
  ));
  const [openedAlbumId, setOpenedAlbumId] = useState<string | null>(null);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);
  const [metadataOverride, setMetadataOverride] = useState<MusicTrack | null>(null);
  const [metadataRevision, setMetadataRevision] = useState(0);
  const [audioBufferedTrackId, setAudioBufferedTrackId] = useState<string | null>(null);
  useEffect(() => {
    setAudioBufferedTrackId(null);
    if (!currentTrack?.id || playerMode !== "local") return;
    return onActiveAudioPlaying(currentTrack.id, (ready) => {
      setAudioBufferedTrackId(ready ? currentTrack.id : null);
    });
  }, [currentTrack?.id, playerMode]);
  // The player is the sole authority for audio play/pause and optional
  // media synchronization. The sidebar must NEVER toggle playback
  // automatically: an audio-first transition would otherwise deadlock while
  // this sidebar waits for its own image/video to load.

  useEffect(() => {
    setMetadataOverride(null);
    setMetadataRevision(0);
  }, [currentTrack?.id]);


  useEffect(() => {
    const handleMetadataUpdate = (event: Event) => {
      const incoming = (event as CustomEvent<MusicTrack>).detail;
      if (!incoming?.id || incoming.id !== currentTrack?.id) return;
      setMetadataOverride((current) => ({
        ...(current || currentTrack || incoming),
        ...incoming,
      }));
      setMetadataRevision((value) => value + 1);
    };
    window.addEventListener("farreo:song-metadata-updated", handleMetadataUpdate);
    return () => window.removeEventListener("farreo:song-metadata-updated", handleMetadataUpdate);
  }, [currentTrack]);

  const displayTrack = metadataOverride?.id === currentTrack?.id ? metadataOverride : currentTrack;
  const dynamicLyrics = useMemo(() => parseLyrics(displayTrack?.lyricsSrt), [displayTrack?.lyricsSrt]);
  const staticLyrics = useMemo(() => (
    displayTrack?.staticLyrics
      ?.replace(/\r/g, "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean) || []
  ), [displayTrack?.staticLyrics]);
  const sourceHref = getSourceHref(currentSource);
  const heardTime = visualCurrentTime + lyricOffset;
  const activeLyricIndex = dynamicLyrics.findIndex((cue) => heardTime >= cue.start && heardTime <= cue.end);
  const advancedCoverUrl = displayTrack?.advancedCoverUrl ? getMediaUrl(displayTrack.advancedCoverUrl) : "";
  const albumFirstListenLocked = currentSource?.type === "album" && isPitchLocked;
  const open = currentSource?.type === "album"
    ? openedAlbumId === currentSource.id && preferredOpen
    : preferredOpen;
  // En el rediseño el panel sigue montado mientras se va, y entra deslizándose
  // (salvo al cargar la página, que ya está en su sitio).
  const [wasOpen, setWasOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const [entering, setEntering] = useState(false);
  if (wasOpen !== open) {
    setWasOpen(open);
    setLeaving(preview && !open);
    setEntering(preview && open);
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  // Artwork and animated covers continue loading independently. The provider
  // already waits for them when the user explicitly enables synchronized
  // advanced covers; this view must never add another playback gate.

  const hidePanel = () => {
    window.localStorage.setItem(SIDEBAR_VISIBILITY_KEY, "closed");
    setPreferredOpen(false);
    setOpenedAlbumId(null);
  };

  const showPanel = () => {
    if (albumFirstListenLocked) return;
    window.localStorage.setItem(SIDEBAR_VISIBILITY_KEY, "open");
    setPreferredOpen(true);
    if (currentSource?.type === "album") setOpenedAlbumId(currentSource.id);
  };

  const drag = usePanelDrag(hidePanel);

  if (!displayTrack) return null;

  const collapsed = !open && !albumFirstListenLocked;
  const hidden = !open || albumFirstListenLocked;

  return (
    <div className="song-info-dock" {...(preview ? drag : {})}>
    {collapsed && (
      <button
        type="button"
        className="song-info-sidebar song-info-sidebar--collapsed"
        onClick={showPanel}
        title="Ver canción actual"
      >
        <ChevronLeftIcon size={20} />
      </button>
    )}
    {(!collapsed || leaving) && (
    <aside
      className={`song-info-sidebar ${hidden ? "song-info-sidebar--locked-hidden" : "song-info-sidebar--open"}`}
      data-entering={entering || undefined}
      aria-label="Información de la canción actual"
      aria-hidden={hidden}
      inert={hidden}
    >
      {preview && <CoverGlow src={displayTrack.iconUrl} className="song-info-sidebar__glow" sizes="96px" />}
      <header className="song-info-sidebar__header" data-panel-grip>
        <button type="button" onClick={hidePanel} title="Plegar panel">
          <ChevronRightIcon size={18} />
        </button>
        {sourceHref ? (
          <Link href={sourceHref} className="song-info-sidebar__header-link">
            {currentSource?.name || "Canción actual"}
          </Link>
        ) : (
          <span>{currentSource?.name || "Canción actual"}</span>
        )}
      </header>

      <div className="song-info-sidebar__body">
        {advancedCoverUrl ? (
          <div className="song-info-sidebar__advanced-cover" data-panel-grip>
            <AdvancedCoverMedia
              src={advancedCoverUrl}
              mimeType={displayTrack.advancedCoverType}
              isPlaying={isPlaying}
              playbackRate={playbackPitch}
              // Never fetch competing cover video during the first critical
              // seconds of an audio-first queue transition. The sidebar NEVER
              // pauses the audio; manual and explicit-wait starts are unchanged.
              audioPriorityReady={playerMode !== "local"
                || !isAudioFirstTransition(displayTrack.id)
                || audioBufferedTrackId === displayTrack.id}
            />
            <div className="song-info-sidebar__advanced-cover-info">
              <SongArtwork
                src={displayTrack.iconUrl}
                alt={displayTrack.name}
                className="song-info-sidebar__advanced-cover-artwork"
                sizes="160px"
                eager
                nativeQuality
              />
              <div className="song-info-sidebar__advanced-cover-text">
                <h2>{displayTrack.name}</h2>
              </div>
            </div>
            <button
              type="button"
              className={`song-info-sidebar__play-toggle song-info-sidebar__play-toggle--floating ${isPlaying ? "song-info-sidebar__play-toggle--playing" : ""}`}
              onClick={togglePlayPause}
              title={isPlaying ? "Pausar" : "Reproducir"}
            >
              {isPlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
            </button>
          </div>
        ) : (
          <div className="song-info-sidebar__cover" data-panel-grip>
            <SongArtwork
              src={displayTrack.iconUrl}
              alt={displayTrack.name}
              className="song-info-sidebar__artwork"
              sizes="420px"
              eager
            />
          </div>
        )}

        {!advancedCoverUrl && (
          <section className="song-info-sidebar__song">
            <div>
              <h2>{displayTrack.name}</h2>
            </div>
            <button
              type="button"
              className={`song-info-sidebar__play-toggle ${isPlaying ? "song-info-sidebar__play-toggle--playing" : ""}`}
              onClick={togglePlayPause}
              title={isPlaying ? "Pausar" : "Reproducir"}
            >
              {isPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
            </button>
          </section>
        )}

        <section className={`song-info-sidebar__lyrics ${lyricsExpanded ? "song-info-sidebar__lyrics--expanded" : ""}`}>
          <div className="song-info-sidebar__section-header">
            <span><ListMusicIcon size={17} /> Lyrics</span>
            <div>
              {dynamicLyrics.length > 0 && (
                <button
                  type="button"
                  className={autoFollow ? "song-info-sidebar__chip song-info-sidebar__chip--active" : "song-info-sidebar__chip"}
                  onClick={() => setAutoFollow((value) => !value)}
                >
                  Seguir
                </button>
              )}
              <button
                type="button"
                className="song-info-sidebar__icon-btn"
                onClick={() => setLyricsExpanded((value) => !value)}
                title={lyricsExpanded ? "Compactar lyrics" : "Expandir lyrics"}
              >
                {lyricsExpanded ? <Minimize2Icon size={15} /> : <Maximize2Icon size={15} />}
              </button>
            </div>
          </div>

          <LyricsWindow
            trackId={displayTrack.id}
            dynamicLyrics={dynamicLyrics}
            staticLyrics={staticLyrics}
            activeLyricIndex={activeLyricIndex}
            autoFollow={autoFollow}
            onSeek={handleSeek}
          />
        </section>

        <section className="song-info-sidebar__meta">
          <div>
            <span>Duración</span>
            <strong>{duration > 0 ? formatTime(duration) : "Desconocida"}</strong>
          </div>
          <div>
            <span>Añadida a Farreo</span>
            <strong>{formatCreatedAt(displayTrack.createdAt)}</strong>
          </div>
        </section>

        <SongDiscoverySections
          key={`${displayTrack.id}:${metadataRevision}`}
          track={displayTrack}
          onPlaySong={(song) => toggleTrack({ ...song, url: getMediaUrl(song.url) }, [{ ...song, url: getMediaUrl(song.url) }], {
            id: song.id,
            name: "Canción suelta",
            type: "song",
          })}
        />
      </div>
    </aside>
    )}
    {preview && (!collapsed || leaving) && (
      <button type="button" className="song-info-sidebar__edge" data-panel-grip data-entering={entering || undefined} data-hidden={hidden || undefined} inert={hidden} onClick={hidePanel} title="Plegar panel (clic o arrastrar)">
        <ChevronRightIcon size={18} />
      </button>
    )}
    </div>
  );
}
