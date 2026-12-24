"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { AudioLinesIcon, Disc3Icon, DownloadIcon, ListMusicIcon, PlusIcon } from "lucide-react";
import type { FarreoContextMenuItem } from "@/components/FarreoContextMenu";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { downloadKey, listSource, useDownloads } from "@/lib/downloads";
import { formatBytes } from "@/lib/offlineStore";
import { getMediaUrl } from "@/lib/radioApi";
import { sourceHref } from "@/lib/sourceTracks";
import { useItemMenu } from "./useItemMenu";
import { usePlaySource } from "./usePlaySource";
import styles from "./SidebarLibrary.module.scss";

export interface SidebarLibraryItem {
  id: string;
  type: "private" | "global" | "album";
  name: string;
  iconUrl?: string | null;
  detail: string;
  /** Acciones propias al final de su menú (editar y borrar las tuyas). */
  extra?: FarreoContextMenuItem[];
}

type Filter = "Playlists" | "Álbumes" | "Descargas";
const FILTERS: Filter[] = ["Playlists", "Álbumes", "Descargas"];

/** Biblioteca siempre a la vista en la barra lateral, con filtros y descargas integradas. */
export default function SidebarLibrary({ items, expanded, signedIn, onCreate }: {
  items: SidebarLibraryItem[];
  expanded: boolean;
  signedIn: boolean;
  onCreate: () => void;
}) {
  const pathname = usePathname();
  const { currentSource, isPlaying } = useMusicPlayer();
  const downloads = useDownloads();
  const { play } = usePlaySource();
  const { openListMenu, menu } = useItemMenu();
  const [filter, setFilter] = useState<Filter | null>(null);

  const known = new Set(items.map((item) => downloadKey(item)));
  // Una lista descargada pero no seguida también tiene que poder encontrarse.
  const onlyDownloaded = [...downloads.lists.values()].flatMap((list): SidebarLibraryItem[] => {
    const source = listSource(list);
    return !source || known.has(list.id) ? [] : [{ ...source, detail: `${list.songIds.length} canciones` }];
  });
  const shown = [...items, ...onlyDownloaded].filter((item) => (
    filter === "Playlists" ? item.type !== "album"
      : filter === "Álbumes" ? item.type === "album"
        : filter === "Descargas" ? downloads.lists.has(downloadKey(item)) : true
  ));
  const bytes = [...downloads.songs.values()].reduce((sum, size) => sum + size, 0);

  return (
    <section className={`${styles.library} ${expanded ? "" : styles.collapsed}`} aria-label="Tu biblioteca">
      <div className={styles.head} inert={!expanded}>
        <div>
          <header>
            <h2>Tu biblioteca</h2>
            {signedIn && <button type="button" onClick={onCreate} title="Crear playlist" aria-label="Crear playlist"><PlusIcon size={18} /></button>}
          </header>
          <div className={styles.filters}>
            {FILTERS.map((item) => (
              <button key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(filter === item ? null : item)}>{item}</button>
            ))}
          </div>
        </div>
      </div>
      <div className={styles.list}>
        {shown.map((item) => {
          const href = sourceHref(item)!;
          const source = { id: item.id, name: item.name, type: item.type };
          const playing = currentSource?.id === item.id && currentSource.type === item.type;
          const saved = downloads.lists.has(downloadKey(item));
          return (
            <Link
              key={`${item.type}:${item.id}`}
              href={href}
              className={`${styles.item} ${decodeURIComponent(pathname) === decodeURIComponent(href) ? styles.current : ""} ${playing ? styles.playing : ""}`}
              title={expanded ? undefined : item.name}
              onContextMenu={(event) => openListMenu(event, source, { play: () => void play(source), extra: item.extra })}
            >
              {item.iconUrl
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={getMediaUrl(item.iconUrl)} alt="" loading="lazy" />
                : <span className={styles.fallback}>{item.type === "album" ? <Disc3Icon size={18} /> : <ListMusicIcon size={18} />}</span>}
              <span className={styles.text}>
                <span><strong>{item.name}</strong>{saved && <i title="Descargada" aria-label="Descargada"><DownloadIcon size={13} /></i>}</span>
                <span><small>{item.detail}</small>{playing && isPlaying && <AudioLinesIcon size={14} />}</span>
              </span>
            </Link>
          );
        })}
        {shown.length === 0 && (
          <p inert={!expanded}>
            {filter === "Descargas" ? "Abre una playlist o un álbum y pulsa «Descargar» para tenerlo aquí sin conexión."
              : !signedIn ? <><Link href="/login">Inicia sesión</Link> para ver tus playlists y lo que sigues.</>
                : filter === "Álbumes" ? "Aquí saldrán los álbumes que sigas." : "Crea tu primera playlist con el botón +."}
          </p>
        )}
      </div>
      {bytes > 0 && (
        // Recarga completa a propósito: /offline funciona sin red y fuera del shell.
        <a href="/offline" className={styles.storage} inert={!expanded}><DownloadIcon size={14} />{formatBytes(bytes)} en {downloads.songs.size} canciones</a>
      )}
      {menu}
    </section>
  );
}
