"use client";

// «Recomendadas» al final de una playlist propia: 5 canciones que encajan con
// ella. «+» la añade, «−» la quita de aqui para siempre (solo en esta
// playlist). Clic: suena sola. Clic derecho: el menu de una cancion buscada.

import { useEffect, useState, type MouseEvent } from "react";
import { LoaderCircleIcon, MinusIcon, Music2Icon, PauseIcon, PlayIcon, PlusIcon, ShareIcon, SparklesIcon } from "lucide-react";
import FarreoContextMenu, { type FarreoContextMenuItem } from "@/components/FarreoContextMenu";
import SongArtwork from "@/components/SongArtwork";
import { useMusicPlayer, type MusicTrack } from "@/components/MusicPlayerProvider";
import { getMediaUrl, type ApiSong } from "@/lib/radioApi";
import { dismissPlaylistSuggestion, getPlaylistSuggestions } from "@/lib/playlistSuggestions";
import { useNoRecommendIds } from "@/lib/noRecommend";
import { songDragProps } from "@/lib/songDrag";
import type { PrivatePlaylist } from "@/lib/privatePlaylists";
import styles from "./PlaylistSuggestions.module.scss";

const SOURCE = { id: "playlist-suggestions", name: "Recomendadas", type: "song" as const };

const toTrack = (song: ApiSong): MusicTrack => ({ ...song, url: getMediaUrl(song.url) }) as MusicTrack;

const formatDuration = (seconds?: number | null) => {
  if (!seconds || !Number.isFinite(seconds)) return "";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

interface Props {
  playlistId: string;
  /** Cambia cuando cambian las canciones de la playlist: se piden de nuevo. */
  songsKey: string;
  onAdd: (song: ApiSong) => Promise<void>;
  onShare: (song: ApiSong) => void;
  otherPlaylists: PrivatePlaylist[];
  onAddToPlaylist: (playlistId: string, song: ApiSong) => void;
}

export default function PlaylistSuggestions({ playlistId, songsKey, onAdd, onShare, otherPlaylists, onAddToPlaylist }: Props) {
  const { currentTrack, isPlaying, toggleTrack } = useMusicPlayer();
  const [songs, setSongs] = useState<ApiSong[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; song: ApiSong } | null>(null);
  const excluded = useNoRecommendIds();

  useEffect(() => {
    let cancelled = false;
    void getPlaylistSuggestions(playlistId)
      .then((list) => {
        if (!cancelled) {
          setSongs(list);
          setError("");
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "No se pudieron cargar las recomendadas.");
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, songsKey]);

  const visible = (songs ?? []).filter((song) => !excluded.has(song.id));
  if (error || (songs && !visible.length)) return null;

  const play = (song: ApiSong) => {
    const track = toTrack(song);
    toggleTrack(track, [track], SOURCE);
  };

  const add = async (song: ApiSong) => {
    setBusy(song.id);
    try {
      await onAdd(song);
      setSongs((list) => (list ? list.filter((item) => item.id !== song.id) : list));
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async (song: ApiSong) => {
    setBusy(song.id);
    setSongs((list) => (list ? list.filter((item) => item.id !== song.id) : list));
    try {
      setSongs(await dismissPlaylistSuggestion(playlistId, song.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar.");
    } finally {
      setBusy(null);
    }
  };

  const openMenu = (event: MouseEvent, song: ApiSong) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, song });
  };

  const menuItems = (song: ApiSong): FarreoContextMenuItem[] => [
    { label: "Reproducir", icon: <PlayIcon size={15} />, onSelect: () => play(song) },
    { label: "Añadir a esta playlist", icon: <PlusIcon size={15} />, onSelect: () => void add(song) },
    {
      label: "Añadir a otra playlist",
      icon: <Music2Icon size={15} />,
      disabled: !otherPlaylists.length,
      onSelect: () => undefined,
      children: otherPlaylists.map((playlist) => ({ label: playlist.nombre, onSelect: () => onAddToPlaylist(playlist.id, song) })),
    },
    { label: "Compartir", icon: <ShareIcon size={15} />, onSelect: () => onShare(song) },
  ];

  return (
    <section className={styles.section} aria-label="Recomendadas">
      <header>
        <h2>
          <SparklesIcon size={18} /> Recomendadas
        </h2>
        <p>Según esta playlist y lo que escuchas</p>
      </header>
      {!songs ? (
        <p className={styles.loading}>
          <LoaderCircleIcon size={15} className={styles.spin} /> Buscando canciones…
        </p>
      ) : (
        <ul>
          {visible.map((song) => {
            const active = currentTrack?.id === song.id;
            return (
              <li
                key={song.id}
                className={`playlist-suggestions__row ${styles.row}`}
                data-farreo-song-id={song.id}
                data-active={active || undefined}
                {...songDragProps(toTrack(song), SOURCE)}
                onClick={() => play(song)}
                onContextMenu={(event) => openMenu(event, song)}
              >
                <span className={styles.art}>
                  <SongArtwork src={song.iconUrl} alt={song.name} />
                  <span className={styles.playState} aria-hidden="true">
                    {active && isPlaying ? <PauseIcon size={16} fill="currentColor" /> : <PlayIcon size={16} fill="currentColor" />}
                  </span>
                </span>
                <strong>{song.name}</strong>
                <span className={styles.duration}>{formatDuration(song.duration)}</span>
                <button
                  type="button"
                  className={styles.add}
                  title="Añadir a la playlist"
                  aria-label={`Añadir ${song.name} a la playlist`}
                  disabled={busy === song.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    void add(song);
                  }}
                >
                  <PlusIcon size={17} />
                </button>
                <button
                  type="button"
                  className={styles.remove}
                  title="Quitar: no volver a recomendarla en esta playlist"
                  aria-label={`No recomendar ${song.name} en esta playlist`}
                  disabled={busy === song.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    void dismiss(song);
                  }}
                >
                  <MinusIcon size={17} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {menu ? <FarreoContextMenu x={menu.x} y={menu.y} items={menuItems(menu.song)} onClose={() => setMenu(null)} /> : null}
    </section>
  );
}
