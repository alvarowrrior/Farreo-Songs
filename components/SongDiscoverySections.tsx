"use client";

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDownIcon, Disc3Icon, ListMusicIcon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import type { MusicTrack } from "@/components/MusicPlayerProvider";
import { useItemMenu } from "@/components/preview/useItemMenu";
import { usePlaySource } from "@/components/preview/usePlaySource";
import { listSongAlbums, type AlbumCard } from "@/lib/albums";
import { getMediaUrl, type ApiSong } from "@/lib/radioApi";
import { listSimilarSongs } from "@/lib/songDiscovery";
import { songToTrack } from "@/lib/sourceTracks";
import { songDragProps } from "@/lib/songDrag";

interface SongDiscoverySectionsProps {
  track: MusicTrack;
  onPlaySong: (song: ApiSong) => void;
  variant?: "desktop" | "mobile";
  onMobileAlbumActions?: (album: AlbumCard) => void;
  onOpenMobileAlbum?: (album: AlbumCard) => void;
  onMobileSongActions?: (song: ApiSong) => void;
}

function Collapsible({
  title,
  icon,
  children,
  revealOnOpen = false,
  onOpen,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  revealOnOpen?: boolean;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open || !revealOnOpen) return;
    const frame = window.requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, revealOnOpen]);

  const toggle = () => {
    const next = !open;
    setOpen(next);

    // onOpen puede actualizar estado del componente padre (por ejemplo,
    // setSimilarLoading). Nunca debe ejecutarse dentro del updater de setOpen:
    // React puede evaluar ese updater durante render y marcarlo como
    // "setState while rendering a different component".
    if (next) onOpen?.();
  };

  return (
    <section ref={sectionRef} className={`song-discovery ${open ? "song-discovery--open" : ""}`}>
      <button type="button" className="song-discovery__heading" onClick={toggle} aria-expanded={open}>
        <span>{icon}{title}</span>
        <ChevronDownIcon size={17} />
      </button>
      {open ? <div className="song-discovery__list">{children}</div> : null}
    </section>
  );
}

export default function SongDiscoverySections({ track, onPlaySong, variant = "desktop", onMobileAlbumActions, onOpenMobileAlbum, onMobileSongActions }: SongDiscoverySectionsProps) {
  const [albums, setAlbums] = useState<AlbumCard[]>([]);
  const [albumsLoaded, setAlbumsLoaded] = useState(false);
  const [albumsLoading, setAlbumsLoading] = useState(false);
  const [similar, setSimilar] = useState<ApiSong[]>([]);
  const [similarLoaded, setSimilarLoaded] = useState(false);
  const [similarLoading, setSimilarLoading] = useState(false);
  const { openSongMenu, openListMenu, menu } = useItemMenu();
  const { play } = usePlaySource();

  // Álbumes y similares se piden al abrir su sección, no en cada cambio de canción.
  useEffect(() => {
    setAlbums([]);
    setAlbumsLoaded(false);
    setAlbumsLoading(false);
    setSimilar([]);
    setSimilarLoaded(false);
    setSimilarLoading(false);
  }, [track.id]);

  const loadAlbums = () => {
    if (albumsLoaded || albumsLoading) return;
    setAlbumsLoading(true);
    void listSongAlbums(track.id)
      .then(setAlbums)
      .catch(() => setAlbums([]))
      .finally(() => {
        setAlbumsLoaded(true);
        setAlbumsLoading(false);
      });
  };

  const loadSimilar = () => {
    if (similarLoaded || similarLoading) return;
    setSimilarLoading(true);
    void listSimilarSongs(track.id)
      .then(setSimilar)
      .catch(() => setSimilar([]))
      .finally(() => {
        setSimilarLoaded(true);
        setSimilarLoading(false);
      });
  };

  const openAlbumMenu = (event: MouseEvent, album: AlbumCard) => {
    const source = { id: album.id, name: album.nombre, type: "album" as const };
    openListMenu(event, source, { play: () => void play(source) });
  };

  return (
    <>
      <Collapsible key={`albums:${track.id}`} title="Álbumes" icon={<Disc3Icon size={17} />} revealOnOpen={variant === "desktop"} onOpen={loadAlbums}>
        {albumsLoading ? <p className="song-discovery__empty">Cargando álbumes…</p> : null}
        {!albumsLoading && albumsLoaded && albums.length === 0 ? <p className="song-discovery__empty">Esta canción no aparece en ningún álbum disponible.</p> : null}
        {albums.map((album) => (
          <div
            key={album.id}
            className="song-discovery__row"
            onContextMenu={variant === "desktop" ? (event) => openAlbumMenu(event, album) : undefined}
          >
            {variant === "mobile" ? (
              <button type="button" className="song-discovery__play-row" onClick={() => onOpenMobileAlbum?.(album)}>
                {album.iconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={getMediaUrl(album.iconUrl)} alt="" loading="lazy" />
                ) : <span className="song-discovery__fallback"><Disc3Icon size={17} /></span>}
                <span><strong>{album.nombre}</strong><small>{album.numCanciones} canciones</small></span>
              </button>
            ) : (
              <Link className="song-discovery__play-row" href={`/album/${encodeURIComponent(album.id)}`}>
                {album.iconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={getMediaUrl(album.iconUrl)} alt="" loading="lazy" />
                ) : <span className="song-discovery__fallback"><Disc3Icon size={17} /></span>}
                <span><strong>{album.nombre}</strong><small>{album.numCanciones} canciones</small></span>
              </Link>
            )}
            {variant === "mobile" && onMobileAlbumActions ? (
              <button type="button" onClick={(event) => { event.preventDefault(); onMobileAlbumActions(album); }} aria-label="Opciones del álbum">•••</button>
            ) : null}
          </div>
        ))}
      </Collapsible>

      <Collapsible key={`similar:${track.id}`} title="Canciones similares" icon={<ListMusicIcon size={17} />} revealOnOpen={variant === "desktop"} onOpen={loadSimilar}>
        {similarLoading ? <p className="song-discovery__empty">Buscando canciones similares…</p> : null}
        {!similarLoading && similarLoaded && similar.length === 0 ? <p className="song-discovery__empty">No hay canciones similares etiquetadas.</p> : null}
        {similar.map((song) => (
          <div
            key={song.id}
            className="song-discovery__row"
            {...songDragProps(songToTrack(song))}
            onContextMenu={variant === "desktop" ? (event) => openSongMenu(event, songToTrack(song), { play: () => onPlaySong(song) }) : undefined}
          >
            <button type="button" className="song-discovery__play-row" onClick={() => onPlaySong(song)}>
              <SongArtwork src={song.iconUrl} alt={song.name} />
              <span><strong>{song.name}</strong><small>{song.variantes?.slice(0, 2).join(", ") || "Canción"}</small></span>
            </button>
            {variant === "mobile" && onMobileSongActions ? (
              <button type="button" onClick={() => onMobileSongActions(song)} aria-label="Opciones de la canción">•••</button>
            ) : null}
          </div>
        ))}
      </Collapsible>

      {menu}
    </>
  );
}
