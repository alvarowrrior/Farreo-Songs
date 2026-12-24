"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DownloadIcon, ExternalLinkIcon, Gamepad2Icon, HeartIcon, ListMusicIcon, PauseIcon, PlayIcon, PlusIcon, RadioIcon, Share2Icon, ThumbsDownIcon, TrashIcon } from "lucide-react";
import FarreoContextMenu, { type FarreoContextMenuItem } from "@/components/FarreoContextMenu";
import { useMusicPlayer, type MusicPlaylistSource, type MusicTrack } from "@/components/MusicPlayerProvider";
import { followAlbum, listAlbums, unfollowAlbum } from "@/lib/albums";
import { downloadKey, isDownloadable, showDownloadNotice, useDownloads, type DownloadSource } from "@/lib/downloads";
import { auth } from "@/lib/firebase";
import { followGlobalPlaylist, isFollowingGlobalPlaylist, unfollowGlobalPlaylist } from "@/lib/globalPlaylistFollows";
import { listShareUrl, toggleListDownload } from "@/lib/listActions";
import { SONG_NOTICE_EVENT, runNoRecommendAction, useNoRecommendIds } from "@/lib/noRecommend";
import { isPreviewOn } from "@/lib/preview";
import { addSongToPrivatePlaylist, listOwnPrivatePlaylists, type PrivatePlaylist } from "@/lib/privatePlaylists";
import { getMediaUrl, type RadioInsertAt } from "@/lib/radioApi";
import { addListToRadio } from "@/lib/radioLists";
import { openRitmoChooser } from "@/lib/ritmo/launch";
import { sourceHref } from "@/lib/sourceTracks";
import { useHiddenSongs } from "@/lib/useHiddenSongs";
import { youtubeSourceUrl } from "@/lib/youtubeTracks";

type MenuEvent = Pick<MouseEvent, "clientX" | "clientY" | "preventDefault" | "stopPropagation">;

interface Options {
  play?: () => void;
  playLabel?: string;
  /** Acciones del sitio donde está: `own` abre el menú y `extra` lo cierra. */
  own?: FarreoContextMenuItem[];
  extra?: FarreoContextMenuItem[];
}
interface SongOptions extends Options {
  source?: MusicPlaylistSource | null;
  /** En la radio se usan sus propias acciones en vez de «Añadir a la cola…». */
  queue?: boolean;
}
interface ListOptions extends Options {
  /** Solo si no es la página normal de la lista (una selección semanal). */
  href?: string;
  addToRadio?: (insertAt: RadioInsertAt, shuffle: boolean) => void;
}
type Target = { x: number; y: number } & (
  | { kind: "song"; track: MusicTrack; options: SongOptions }
  | { kind: "list"; source: MusicPlaylistSource; options: ListOptions });

const nothing = () => undefined;

/** El aviso del rediseño; en «Actual», el de siempre. */
const notify = (text: string, options?: { error?: boolean }) => {
  if (isPreviewOn()) showDownloadNotice(text, options);
  else window.dispatchEvent(new CustomEvent(SONG_NOTICE_EVENT, { detail: text }));
};
const report = (work: Promise<unknown>, done: string | null, failed: string) => void work.then(
  () => { if (done) notify(done); },
  (error: unknown) => notify(error instanceof Error && error.message ? error.message : failed, { error: true }),
);
const copy = (text: string | Promise<string>) =>
  report(Promise.resolve(text).then((value) => navigator.clipboard.writeText(value)), "Enlace copiado.", "No se pudo copiar el enlace.");

const PlaylistIcon = ({ url }: { url?: string | null }) => (url
  // eslint-disable-next-line @next/next/no-img-element
  ? <img src={getMediaUrl(url)} alt="" className="farreo-context-menu__playlist-icon" />
  : <span className="farreo-context-menu__playlist-icon farreo-context-menu__playlist-icon--fallback"><ListMusicIcon size={13} /></span>);

/**
 * Menú del clic derecho sobre una canción o sobre una lista, igual en toda la app.
 * `onLeave` se llama antes de las acciones que abren otra cosa (reproducir, cola, Ritmo).
 */
export function useItemMenu(onLeave?: () => void): {
  openSongMenu: (event: MenuEvent, track: MusicTrack, options?: SongOptions) => void;
  openListMenu: (event: MenuEvent, source: MusicPlaylistSource, options?: ListOptions) => void;
  menu: ReactNode;
} {
  const router = useRouter();
  const { autoRandomPitch, currentSource, currentTrack, isPlaying, playbackPitch, playerMode } = useMusicPlayer();
  const noRecommendIds = useNoRecommendIds();
  const downloads = useDownloads();
  const { isVisible } = useHiddenSongs();
  const [target, setTarget] = useState<Target | null>(null);
  const [playlists, setPlaylists] = useState<PrivatePlaylist[]>([]);
  // null hasta saber si se sigue la lista abierta.
  const [following, setFollowing] = useState<boolean | null>(null);
  const opened = useRef(0);

  const open = (event: MenuEvent, next: Target) => {
    event.preventDefault();
    event.stopPropagation();
    opened.current += 1;
    setTarget(next);
  };

  const openSongMenu = (event: MenuEvent, track: MusicTrack, options: SongOptions = {}) => {
    open(event, { kind: "song", x: event.clientX, y: event.clientY, track, options });
    const uid = auth?.currentUser?.uid;
    if (uid) listOwnPrivatePlaylists(uid).then(setPlaylists).catch(nothing);
    else setPlaylists([]);
  };

  const openListMenu = (event: MenuEvent, source: MusicPlaylistSource, options: ListOptions = {}) => {
    open(event, { kind: "list", x: event.clientX, y: event.clientY, source, options });
    setFollowing(null);
    const uid = auth?.currentUser?.uid;
    if (!uid || (source.type !== "global" && source.type !== "album")) return;
    const turn = opened.current;
    (source.type === "global" ? isFollowingGlobalPlaylist(uid, source.id)
      : listAlbums().then((albums) => Boolean(albums.find((album) => album.id === source.id)?.isFollowing)))
      .then((value) => { if (opened.current === turn) setFollowing(value); })
      .catch(nothing);
  };

  const playItem = ({ play, playLabel }: Options, sounding: boolean): FarreoContextMenuItem[] => (play ? [{
    label: sounding ? "Pausar" : playLabel || "Reproducir",
    icon: sounding ? <PauseIcon size={15} /> : <PlayIcon size={15} />,
    onSelect: () => { onLeave?.(); play(); },
  }] : []);

  const songItems = (track: MusicTrack, options: SongOptions, x: number, y: number): FarreoContextMenuItem[] => {
    const { source = null, queue = true, own = [], extra = [] } = options;
    const signedIn = Boolean(auth?.currentUser);
    const youtube = youtubeSourceUrl(track.id);
    const radio = playerMode === "radio";
    return [
      ...own,
      ...playItem(options, isPlaying && currentTrack?.id === track.id),
      ...(queue ? [{
        label: radio ? "Añadir a la radio…" : "Añadir a la cola…",
        icon: radio ? <RadioIcon size={15} /> : <ListMusicIcon size={15} />,
        onSelect: () => {
          onLeave?.();
          window.dispatchEvent(new CustomEvent("farreo:open-song-queue-composer", { detail: { song: track, source, x, y } }));
        },
      }] : []),
      {
        label: signedIn ? (playlists.length ? "Añadir a playlist" : "Sin playlists propias") : "Inicia sesión para añadir a playlist",
        icon: <PlusIcon size={15} />,
        disabled: playlists.length === 0,
        onSelect: nothing,
        children: playlists.map((playlist) => ({
          label: playlist.nombre,
          icon: <PlaylistIcon url={playlist.iconUrl} />,
          onSelect: () => report(
            addSongToPrivatePlaylist(playlist.id, track.id).then(() => window.dispatchEvent(new Event("farreo:library-updated"))),
            `«${track.name}» añadida a «${playlist.nombre}».`, "No se pudo añadir la canción.",
          ),
        })),
      },
      {
        label: "Compartir",
        icon: <Share2Icon size={15} />,
        onSelect: nothing,
        children: [
          { label: "Copiar enlace de Farreo", onSelect: () => copy(`${window.location.origin}/play?song=${encodeURIComponent(track.id)}`) },
          { label: youtube ? "Copiar enlace de YouTube" : "Copiar enlace MP3", onSelect: () => copy(youtube || getMediaUrl(track.url || "")) },
        ],
      },
      {
        label: "Jugar en Ritmo…",
        icon: <Gamepad2Icon size={15} />,
        onSelect: () => {
          onLeave?.();
          openRitmoChooser({ song: { id: track.id, name: track.name, url: track.url, iconUrl: track.iconUrl ?? null }, x, y });
        },
      },
      ...(signedIn ? [{
        label: noRecommendIds.has(track.id) ? "Volver a recomendar" : "No recomendar",
        icon: <ThumbsDownIcon size={15} />,
        onSelect: () => runNoRecommendAction(track, notify),
      }] : []),
      ...extra,
    ];
  };

  const follow = async (source: DownloadSource, on: boolean) => {
    const user = auth?.currentUser;
    if (!user) return;
    if (source.type === "album") await (on ? followAlbum(source.id) : unfollowAlbum(source.id));
    else if (on) await followGlobalPlaylist({ userId: user.uid, userEmail: user.email, playlistId: source.id });
    else await unfollowGlobalPlaylist(user.uid, source.id);
    window.dispatchEvent(new Event("farreo:library-updated"));
  };

  /** Lo que solo tiene una lista de verdad, no una selección semanal. */
  const realListItems = (source: DownloadSource, { addToRadio }: ListOptions): FarreoContextMenuItem[] => {
    const downloaded = downloads.lists.has(downloadKey(source));
    const add = addToRadio ?? ((insertAt: RadioInsertAt, shuffle: boolean) => report(
      addListToRadio(source, { insertAt, shuffle, randomPitch: autoRandomPitch, pitch: autoRandomPitch ? undefined : playbackPitch }),
      `«${source.name}» añadida a la radio.`, "No se pudo añadir a la radio.",
    ));
    return [
      {
        label: "Añadir a la radio",
        icon: <RadioIcon size={15} />,
        onSelect: nothing,
        children: [
          { label: "A continuación", onSelect: () => add("next", false) },
          { label: "Al final de la cola", onSelect: () => add("last", false) },
          { label: "Al final, mezclada", onSelect: () => add("last", true) },
        ],
      },
      ...(auth?.currentUser && source.type !== "private" ? [{
        label: following ? "Dejar de seguir" : "Seguir",
        icon: <HeartIcon size={15} fill={following ? "currentColor" : "none"} />,
        disabled: following === null,
        onSelect: () => report(follow(source, !following), following ? `Ya no sigues «${source.name}».` : `Sigues «${source.name}».`, "No se pudo actualizar el seguimiento."),
      }] : []),
      // «Actual» no tiene dónde enseñar las descargas.
      ...(isPreviewOn() ? [{
        label: downloaded ? "Quitar descarga" : "Descargar sin conexión",
        icon: downloaded ? <TrashIcon size={15} /> : <DownloadIcon size={15} />,
        onSelect: () => report(toggleListDownload(source, downloaded, isVisible), null, "No se pudo descargar la lista."),
      }] : []),
    ];
  };

  const listItems = (source: MusicPlaylistSource, options: ListOptions): FarreoContextMenuItem[] => {
    const { href = sourceHref(source), own = [], extra = [] } = options;
    const real = isDownloadable(source) ? source : null;
    return [
      ...own,
      ...playItem(options, isPlaying && currentSource?.id === source.id && currentSource.type === source.type),
      ...(href ? [{ label: "Abrir", icon: <ExternalLinkIcon size={15} />, onSelect: () => { onLeave?.(); router.push(href); } }] : []),
      ...(real ? realListItems(real, options) : []),
      ...(real || href ? [{ label: "Compartir", icon: <Share2Icon size={15} />, onSelect: () => copy(real ? listShareUrl(real) : `${window.location.origin}${href}`) }] : []),
      ...extra,
    ];
  };

  return {
    openSongMenu,
    openListMenu,
    menu: target && (
      <FarreoContextMenu
        key={`${target.kind === "song" ? target.track.id : target.source.id}:${target.x}:${target.y}`}
        x={target.x}
        y={target.y}
        complete
        items={target.kind === "song" ? songItems(target.track, target.options, target.x, target.y) : listItems(target.source, target.options)}
        onClose={() => setTarget(null)}
      />
    ),
  };
}
