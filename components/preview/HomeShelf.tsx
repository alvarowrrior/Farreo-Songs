"use client";

import Link from "next/link";
import { useState } from "react";
import { LoaderCircleIcon, PauseIcon, PlayIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import SongArtwork from "@/components/SongArtwork";
import type { AlbumCard } from "@/lib/albums";
import type { ApiPlaylistInfo } from "@/lib/radioApi";
import { sourceHref } from "@/lib/sourceTracks";
import { useItemMenu } from "./useItemMenu";
import { usePlaySource } from "./usePlaySource";
import styles from "./Home.module.scss";

/** Álbumes y playlists de Farreo como discos de canto: al pasar por uno, sale. */
export default function HomeShelf({ albums, playlists }: { albums: AlbumCard[]; playlists: ApiPlaylistInfo[] }) {
  const { currentSource, isPlaying } = useMusicPlayer();
  const { play, loadingId } = usePlaySource();
  const [open, setOpen] = useState(0);
  const { openListMenu, menu } = useItemMenu();

  const items = [
    ...albums.map((item) => ({ source: { id: item.id, name: item.nombre, type: "album" as const }, art: item.iconUrl, detail: `Álbum, ${item.numCanciones} canciones` })),
    ...playlists.map((item) => ({ source: { id: item.id, name: item.nombre, type: "global" as const }, art: item.iconUrl, detail: `Playlist, ${item.numCanciones} canciones` })),
  ];
  if (items.length === 0) return null;

  return (
    <section className={styles.shelf} aria-labelledby="farreo-shelf">
      <h2 id="farreo-shelf">La estantería</h2>
      <div className={styles.spines}>
        {items.map(({ source, art, detail }, index) => {
          const active = currentSource?.id === source.id && currentSource.type === source.type;
          const isOpen = index === Math.min(open, items.length - 1);
          return (
            <article
              key={`${source.type}:${source.id}`}
              className={`${styles.spine} ${isOpen ? styles.open : ""} ${active ? styles.current : ""}`}
              onPointerEnter={() => setOpen(index)}
              onFocus={() => setOpen(index)}
              onContextMenu={(event) => openListMenu(event, source, { play: () => void play(source) })}
            >
              <Link href={sourceHref(source)!}>
                <SongArtwork src={art} alt="" />
                <span><strong>{source.name}</strong><small>{detail}</small></span>
              </Link>
              <button type="button" tabIndex={isOpen ? 0 : -1} onClick={() => void play(source)} aria-label={active && isPlaying ? `Pausar ${source.name}` : `Reproducir ${source.name}`}>
                {loadingId === source.id ? <LoaderCircleIcon size={20} className={styles.spin} />
                  : active && isPlaying ? <PauseIcon size={20} fill="currentColor" /> : <PlayIcon size={20} fill="currentColor" />}
              </button>
            </article>
          );
        })}
      </div>
      {menu}
    </section>
  );
}
