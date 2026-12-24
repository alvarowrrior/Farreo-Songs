"use client";

// Álbumes en revelación, a lo grande y justo debajo del escenario. Cada canción es una
// funda en la caja: precintada hasta que se descubre, y se descubre aquí mismo.

import { useEffect, useRef, useState, type HTMLAttributes } from "react";
import { LockIcon, SparklesIcon } from "lucide-react";
import type { MusicPlaylistSource } from "@/components/MusicPlayerProvider";
import SongArtwork from "@/components/SongArtwork";
import { getKnownAlbum, revealAlbumTrack, withRevealed, type AlbumCard, type AlbumDetail, type AlbumTrackEntry } from "@/lib/albums";
import { showDownloadNotice } from "@/lib/downloads";
import { playRevealSound } from "@/lib/revealSound";
import { songToTrack } from "@/lib/sourceTracks";
import { titleFit } from "@/lib/titleFit";
import { songDragProps } from "@/lib/songDrag";
import ActArtwork from "./ActArtwork";
import CoverGlow from "./CoverGlow";
import OpenTarget from "./OpenTarget";
import PlayGlyph from "./PlayGlyph";
import type { ActTarget, HomePlayer } from "./useStageActs";
import styles from "./RevealAlbums.module.scss";

interface Props {
  player: HomePlayer;
  isVisible: (songId: string) => boolean;
  /** Hasta saber quién es y qué está oculto no se enseña ni se pide nada. */
  ready: boolean;
  /** Cuenta conectada: cada una lleva descubiertas las suyas. */
  viewer: string | null;
  onOpen?: (target: ActTarget) => void;
  menuProps: (source: MusicPlaylistSource, play: () => void) => HTMLAttributes<HTMLElement>;
}

const songs = (count: number) => `${count} ${count === 1 ? "canción" : "canciones"}`;
const releaseDay = (value: string) => new Date(value).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
const releaseMoment = (value: string) => new Date(value).toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

function summary(album: AlbumCard, tracks: AlbumTrackEntry[] | null, sealed: number) {
  if (album.numCanciones === 0) return "Está al caer. Cuando lleguen sus canciones, las descubres aquí.";
  if (!tracks) return songs(album.numCanciones);
  if (sealed > 0) return sealed === tracks.length ? `${songs(sealed)} por descubrir` : `Te ${sealed === 1 ? "queda" : "quedan"} ${sealed} de ${tracks.length} por descubrir`;
  const next = tracks.flatMap((track) => (track.state === "scheduled" && track.releaseAt ? [track.releaseAt] : [])).sort()[0];
  return next ? `Al día. La próxima llega el ${releaseMoment(next)}` : `Ya has descubierto sus ${songs(tracks.length)}`;
}

function RevealAlbum({ album, player, isVisible, ready, viewer, onOpen, menuProps }: Props & { album: AlbumCard }) {
  const [detail, setDetail] = useState<AlbumDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** La que se acaba de descubrir: se queda destapada delante. */
  const [fresh, setFresh] = useState<string | null>(null);
  const boxRef = useRef<HTMLOListElement>(null);
  const source: MusicPlaylistSource = { id: album.id, name: album.nombre, type: "album" };

  useEffect(() => {
    if (!ready || album.numCanciones === 0) return;
    let active = true;
    getKnownAlbum(album).then((value) => { if (active) setDetail(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [album, ready, viewer]);

  // En el orden de la página del álbum: lo último, primero.
  const tracks = detail && [...detail.tracks].reverse();
  const sealed = tracks?.filter((track) => track.state === "mystery") ?? [];
  const playable = (tracks ?? []).flatMap((track) => (track.song && isVisible(track.song.id) ? [songToTrack(track.song)] : []));
  const isCurrent = player.source?.id === album.id && player.source.type === "album";
  const freshTrack = playable.find((track) => track.albumEntryId === fresh);
  const nowPlaying = Boolean(isCurrent && player.playing && (!freshTrack || player.track?.id === freshTrack.id));

  const discover = async (entry: AlbumTrackEntry) => {
    if (busy) return;
    setBusy(entry.entryId);
    try {
      const { song } = await revealAlbumTrack(album.id, entry.entryId);
      setDetail((value) => value && withRevealed(value, entry.entryId, song));
      setFresh(entry.entryId);
      playRevealSound(player.volume);
      boxRef.current?.querySelector(`[data-entry="${entry.entryId}"]`)?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    } catch (error) {
      showDownloadNotice(error instanceof Error ? error.message : "No se pudo descubrir la canción.", { error: true });
    } finally {
      setBusy(null);
    }
  };
  const playAll = () => {
    if (freshTrack) player.playTrack(freshTrack, playable, source);
    else if (isCurrent) player.toggle();
    else if (playable[0]) player.playTrack(playable[0], playable, source);
  };

  return (
    <article className={styles.album} data-empty={album.numCanciones === 0 || undefined} style={titleFit(album.nombre)}>
      <CoverGlow src={album.iconUrl} className={styles.glow} />
      <div className={styles.cover} {...menuProps(source, playAll)}>
        <OpenTarget target={{ type: "list", source }} onOpen={onOpen}>
          <ActArtwork act={{ key: album.id, tab: "", title: album.nombre, detail: "", art: album.iconUrl }} sizes="280px" />
        </OpenTarget>
      </div>
      <div className={styles.head}>
        <p>Álbum en revelación</p>
        <h2>{album.nombre}</h2>
        <p aria-live="polite">{freshTrack ? <>Has descubierto <strong>{freshTrack.name}</strong></> : summary(album, tracks, sealed.length)}</p>
      </div>
      <div className={styles.actions}>
        {playable.length > 0 && (freshTrack || sealed.length === 0) && (
          <button type="button" onClick={playAll}><PlayGlyph loading={false} playing={nowPlaying} />{nowPlaying ? "Pausar" : freshTrack ? "Escucharla" : "Reproducir"}</button>
        )}
        {sealed.length > 0 && (
          <button type="button" data-second={freshTrack ? true : undefined} disabled={Boolean(busy)} onClick={() => void discover(sealed[0])}><SparklesIcon size={20} />{busy ? "Descubriendo…" : freshTrack ? "Descubrir otra" : playable.length > 0 ? "Descubrir la siguiente" : "Descubrir la primera"}</button>
        )}
        {/* Siempre dos botones como mucho: al descubrir una, el bloque no cambia de alto. */}
        {!(freshTrack && sealed.length > 0) && <OpenTarget target={{ type: "list", source }} onOpen={onOpen} className={styles.link}>Abrir el álbum</OpenTarget>}
      </div>
      {tracks && tracks.length > 0 && (
        <ol ref={boxRef} className={styles.box}>
          {tracks.map((entry, index) => {
            const track = playable.find((item) => item.albumEntryId === entry.entryId);
            const sounding = Boolean(track && isCurrent && player.track?.id === track.id);
            const label = entry.state === "mystery" ? `Descubrir la canción ${index + 1}`
              : track ? `${sounding && player.playing ? "Pausar" : "Reproducir"} ${track.name}`
                : entry.state === "scheduled" && entry.releaseAt ? `Canción ${index + 1}: se estrena el ${releaseMoment(entry.releaseAt)}` : `Canción ${index + 1}`;
            return (
              <li key={entry.entryId} data-entry={entry.entryId} data-state={track ? "open" : entry.state} data-fresh={fresh === entry.entryId || undefined} data-busy={busy === entry.entryId || undefined} data-current={sounding || undefined}>
                <button
                  type="button"
                  aria-label={label}
                  title={track?.name}
                  disabled={!track && entry.state !== "mystery"}
                  {...(track ? songDragProps(track, source) : {})}
                  onClick={() => { if (track) { setFresh(null); player.playTrack(track, playable, source); } else void discover(entry); }}
                >
                  <span className={styles.seal}>
                    <SongArtwork src={album.iconUrl} sizes="96px" />
                    <b>{index + 1}</b>
                    {entry.state === "scheduled" && <small><LockIcon size={13} />{entry.releaseAt && releaseDay(entry.releaseAt)}</small>}
                  </span>
                  {track && <span className={styles.face}><SongArtwork src={track.iconUrl} sizes="190px" /><small>{track.name}</small></span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </article>
  );
}

export default function RevealAlbums({ albums, ...props }: Props & { albums: AlbumCard[] }) {
  const shown = albums.filter((album) => album.revelationEnabled);
  if (shown.length === 0) return null;
  // Cada cuenta lleva sus propias canciones descubiertas: al cambiar, se empieza de nuevo.
  return <section className={styles.albums} aria-label="Álbumes en revelación">{shown.map((album) => <RevealAlbum key={`${props.viewer}:${album.id}:${album.revelationVersion}`} album={album} {...props} />)}</section>;
}
