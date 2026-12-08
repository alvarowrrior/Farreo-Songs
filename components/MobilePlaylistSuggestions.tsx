"use client";

// «Recomendadas» al final de una playlist propia en /mobile. Toque: suena
// sola. Pulsacion larga: el menu de una cancion. «+» la añade, «−» la quita
// de las sugerencias de esta playlist para siempre.

import { useEffect, useState, type HTMLAttributes } from "react";
import { AudioLinesIcon, MinusIcon, PlusIcon, SparklesIcon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import type { ApiSong } from "@/lib/radioApi";
import { dismissPlaylistSuggestion, getPlaylistSuggestions } from "@/lib/playlistSuggestions";
import { useNoRecommendIds } from "@/lib/noRecommend";
import styles from "./MobilePlaylistSuggestions.module.scss";

const formatDuration = (seconds?: number | null) => {
  if (!seconds || !Number.isFinite(seconds)) return "";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

interface Props {
  playlistId: string;
  songsKey: string;
  activeSongId: string | null;
  onPlay: (song: ApiSong) => void;
  onAdd: (song: ApiSong) => Promise<void>;
  longPress: (song: ApiSong) => HTMLAttributes<HTMLElement>;
  consumeLongPressClick: () => boolean;
}

export default function MobilePlaylistSuggestions({ playlistId, songsKey, activeSongId, onPlay, onAdd, longPress, consumeLongPressClick }: Props) {
  const [songs, setSongs] = useState<ApiSong[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const excluded = useNoRecommendIds();

  useEffect(() => {
    let cancelled = false;
    void getPlaylistSuggestions(playlistId)
      .then((list) => {
        if (!cancelled) {
          setSongs(list);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, songsKey]);

  const visible = (songs ?? []).filter((song) => !excluded.has(song.id));
  if (failed || !visible.length) return null;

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
    } catch {
      /* se queda quitada en pantalla; al volver se reintenta */
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className={styles.section} aria-label="Recomendadas">
      <h3>
        <SparklesIcon size={17} /> Recomendadas
      </h3>
      {visible.map((song) => {
        const active = activeSongId === song.id;
        return (
          <article key={song.id} className={`mobile-farreo__playlist-song ${styles.row}`} {...longPress(song)}>
            <button
              type="button"
              className={`mobile-farreo__song-row mobile-farreo__song-row--playlist ${active ? "mobile-farreo__song-row--current" : ""}`}
              onClick={() => {
                if (consumeLongPressClick()) return;
                onPlay(song);
              }}
            >
              <SongArtwork src={song.iconUrl} alt={song.name} className="mobile-farreo__song-art" />
              <span>
                <strong>
                  {active && <AudioLinesIcon size={18} />} {song.name}
                </strong>
                <small>{formatDuration(song.duration)}</small>
              </span>
            </button>
            <button
              type="button"
              data-no-long-press
              className={styles.add}
              aria-label={`Añadir ${song.name} a la playlist`}
              disabled={busy === song.id}
              onClick={() => void add(song)}
            >
              <PlusIcon size={18} />
            </button>
            <button
              type="button"
              data-no-long-press
              className={styles.remove}
              aria-label={`No recomendar ${song.name} en esta playlist`}
              disabled={busy === song.id}
              onClick={() => void dismiss(song)}
            >
              <MinusIcon size={18} />
            </button>
          </article>
        );
      })}
    </section>
  );
}
