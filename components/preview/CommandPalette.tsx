"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  ChartPieIcon, Disc3Icon, DownloadIcon, Gamepad2Icon, HouseIcon, ListMusicIcon, ListPlusIcon, RadioIcon, SearchIcon, TagIcon, UserIcon, XIcon,
} from "lucide-react";
import { useMusicPlayer, type MusicPlaylistSource } from "@/components/MusicPlayerProvider";
import SongArtwork from "@/components/SongArtwork";
import YouTubeSongImport from "@/components/YouTubeSongImport";
import { DownloadedMark } from "@/components/preview/DownloadButton";
import { listAlbums, type AlbumCard } from "@/lib/albums";
import { auth } from "@/lib/firebase";
import { showDownloadNotice } from "@/lib/downloads";
import { ritmoOwnsKeyboard } from "@/lib/ritmo/launch";
import { listOwnPrivatePlaylists, type PrivatePlaylist } from "@/lib/privatePlaylists";
import { radioGet, type ApiPlaylistInfo, type ApiSong } from "@/lib/radioApi";
import { useRecents } from "@/lib/recents";
import { getCatalogue, normalizeText, songToTrack, sourceHref } from "@/lib/sourceTracks";
import { getThemeDiscovery, type ThemeDiscoveryPayload } from "@/lib/themeDiscovery";
import { setPanel, usePanel } from "@/lib/uiPanels";
import { useHiddenSongs } from "@/lib/useHiddenSongs";
import { youtubeVideoId } from "@/lib/youtubeTracks";
import { songDragProps } from "@/lib/songDrag";
import { useItemMenu } from "./useItemMenu";
import { usePlaySource } from "./usePlaySource";
import styles from "./CommandPalette.module.scss";

type Section = "Seguir escuchando" | "Canciones" | "Playlists" | "Álbumes" | "Temas" | "Ir a";
type Scope = "Todo" | "Canciones" | "Playlists" | "Álbumes" | "Temas";
const SCOPES: Scope[] = ["Todo", "Canciones", "Playlists", "Álbumes", "Temas"];

interface Entry {
  key: string;
  section: Section;
  title: string;
  detail?: string;
  art?: string | null;
  icon?: ReactNode;
  song?: ApiSong;
  list?: MusicPlaylistSource;
  /** Canción por la que seguir la lista. */
  from?: string;
  run: () => void;
}

const PAGES = [
  { title: "Inicio", href: "/", icon: <HouseIcon size={18} /> },
  { title: "Radio", href: "/radio", icon: <RadioIcon size={18} /> },
  { title: "Ritmo", href: "/ritmo", icon: <Gamepad2Icon size={18} /> },
  { title: "Estadísticas", href: "/estadisticas", icon: <ChartPieIcon size={18} /> },
  { title: "Tu perfil", href: "/perfil", icon: <UserIcon size={18} /> },
  { title: "Descargas en modo sin red", href: "/offline", icon: <DownloadIcon size={18} />, reload: true },
];

/** 0 = empieza igual, 1 = empieza una palabra, 2 = aparece, -1 = no coincide. */
const rank = (values: string[], words: string[]) => {
  const text = values.map(normalizeText);
  const all = text.join(" ");
  if (!words.every((word) => all.includes(word))) return -1;
  const phrase = words.join(" ");
  if (text[0].startsWith(phrase)) return 0;
  return text[0].split(/\s+/).some((word) => word.startsWith(words[0])) ? 1 : 2;
};

function search<T>(items: T[], words: string[], values: (item: T) => string[], limit: number): T[] {
  return items
    .map((item) => ({ item, score: rank(values(item), words) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ item }) => item);
}

function Palette() {
  const router = useRouter();
  const { addToPlaybackQueue, autoRandomPitch, playbackPitch, playQueue, playerMode } = useMusicPlayer();
  const { isVisible, loading: hiddenLoading } = useHiddenSongs();
  const recents = useRecents();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("Todo");
  const [theme, setTheme] = useState<{ id: string; name: string } | null>(null);
  const [selected, setSelected] = useState(0);
  const [songs, setSongs] = useState<ApiSong[] | null>(null);
  const [playlists, setPlaylists] = useState<ApiPlaylistInfo[]>([]);
  const [own, setOwn] = useState<PrivatePlaylist[]>([]);
  const [albums, setAlbums] = useState<AlbumCard[]>([]);
  const [discovery, setDiscovery] = useState<ThemeDiscoveryPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = () => setPanel("search", false);
  const { openSongMenu, openListMenu, menu } = useItemMenu(close);
  const { play } = usePlaySource();

  useEffect(() => {
    const previous = document.activeElement;
    inputRef.current?.focus();
    getCatalogue().then(setSongs).catch(() => setFailed(true));
    radioGet<ApiPlaylistInfo[]>("/playlists").then(setPlaylists).catch(() => undefined);
    listAlbums().then(setAlbums).catch(() => undefined);
    getThemeDiscovery().then(setDiscovery).catch(() => undefined);
    const uid = auth?.currentUser?.uid;
    if (uid) listOwnPrivatePlaylists(uid).then(setOwn).catch(() => undefined);
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);

  // Al cerrar el menú contextual, el teclado vuelve al buscador.
  const menuOpen = Boolean(menu);
  useEffect(() => { if (!menuOpen) inputRef.current?.focus(); }, [menuOpen]);

  const entries = useMemo<Entry[]>(() => {
    const words = normalizeText(query).split(/\s+/).filter(Boolean);
    const go = (href: string) => () => { close(); router.push(href); };
    const songEntry = (song: ApiSong): Entry => ({
      key: `song:${song.id}`, section: "Canciones", title: song.name, detail: song.variantes?.join(", "), art: song.iconUrl, song,
      run: () => {
        close();
        playQueue([songToTrack(song)], 0, { id: song.id, name: "Canción suelta", type: "song" });
      },
    });

    if (words.length === 0 && !theme && scope === "Todo") {
      return [
        ...recents.slice(0, 4).map((item): Entry => ({
          key: `recent:${item.source.type}:${item.source.id}`, section: "Seguir escuchando", title: item.source.name, list: item.source, from: item.trackId,
          ...(!hiddenLoading && isVisible(item.trackId) ? { detail: `Ibas por ${item.trackName}`, art: item.iconUrl } : {}), run: go(sourceHref(item.source) || "/"),
        })),
        ...PAGES.map((page): Entry => ({
          key: `page:${page.href}`, section: "Ir a", title: page.title, icon: page.icon,
          run: page.reload ? () => window.location.assign(page.href) : go(page.href),
        })),
      ];
    }

    const wants = (name: Scope) => scope === "Todo" || scope === name;
    const limit = (many: number) => (scope === "Todo" ? many : 80);
    const themeIds = theme ? new Set(discovery?.songs.filter((song) => song.themeIds.includes(theme.id)).map((song) => song.id)) : null;
    // Mientras no se sabe qué está oculto, no se enseña ninguna canción.
    const available = hiddenLoading ? [] : (songs || []).filter((song) => isVisible(song.id) && (!themeIds || themeIds.has(song.id)));
    const lists = [
      ...own.map((item) => ({ id: item.id, name: item.nombre, iconUrl: item.iconUrl, count: item.songIds.length, type: "private" as const })),
      ...playlists.map((item) => ({ id: item.id, name: item.nombre, iconUrl: item.iconUrl, count: item.numCanciones, type: "global" as const })),
    ];

    return [
      ...(wants("Canciones") ? search(available, words, (song) => [song.name, ...(song.variantes || [])], theme ? 80 : limit(7)).map(songEntry) : []),
      ...(wants("Playlists") && !theme ? search(lists, words, (item) => [item.name], limit(4)).map((item): Entry => ({
        key: `${item.type}:${item.id}`, section: "Playlists", title: item.name, list: { id: item.id, name: item.name, type: item.type },
        detail: `${item.count} canciones${item.type === "private" ? " · Tuya" : ""}`, art: item.iconUrl, icon: <ListMusicIcon size={18} />, run: go(sourceHref(item)!),
      })) : []),
      ...(wants("Álbumes") && !theme ? search(albums, words, (item) => [item.nombre], limit(4)).map((item): Entry => ({
        key: `album:${item.id}`, section: "Álbumes", title: item.nombre, list: { id: item.id, name: item.nombre, type: "album" }, detail: `${item.numCanciones} canciones`, art: item.iconUrl,
        icon: <Disc3Icon size={18} />, run: go(sourceHref({ id: item.id, type: "album" })!),
      })) : []),
      ...(wants("Temas") && !theme ? search(discovery?.themes || [], words, (item) => [item.name], limit(4)).map((item): Entry => ({
        key: `theme:${item.id}`, section: "Temas", title: item.name, detail: `${discovery?.songs.filter((song) => song.themeIds.includes(item.id) && isVisible(song.id)).length ?? 0} canciones`, icon: <TagIcon size={18} />,
        run: () => { setTheme({ id: item.id, name: item.name }); setScope("Todo"); setQuery(""); setSelected(0); inputRef.current?.focus(); },
      })) : []),
      ...(scope === "Todo" && !theme ? search(PAGES, words, (page) => [page.title], 3).map((page): Entry => ({
        key: `page:${page.href}`, section: "Ir a", title: page.title, icon: page.icon,
        run: page.reload ? () => window.location.assign(page.href) : go(page.href),
      })) : []),
    ];
  }, [albums, discovery, hiddenLoading, isVisible, own, playQueue, playlists, query, recents, router, scope, songs, theme]);

  const current = Math.min(selected, Math.max(0, entries.length - 1));
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const queueSong = (song: ApiSong) => {
    addToPlaybackQueue(songToTrack(song), "next", autoRandomPitch ? { kind: "random" } : { kind: "fixed", pitch: playbackPitch }, null);
    showDownloadNotice(`«${song.name}» sonará a continuación.`);
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Con el menú contextual abierto, Escape cierra solo el menú.
    if (event.key === "Escape") { event.preventDefault(); if (!menuOpen) close(); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (entries.length) setSelected((current + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length);
    } else if (event.key === "Backspace" && !query && theme) setTheme(null);
    else if (event.key === "Enter" && event.target === inputRef.current) {
      event.preventDefault();
      const entry = entries[current];
      if (!entry || youtubeVideoId(query)) return;
      if (event.shiftKey && entry.song && playerMode !== "radio") queueSong(entry.song);
      else entry.run();
    }
  };

  const loading = !songs && !failed;
  return (
    <div className={styles.overlay} onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className={styles.panel} role="dialog" aria-modal="true" aria-label="Buscar en Farreo" onKeyDown={onKeyDown}>
        <div className={styles.field}>
          <SearchIcon size={20} />
          {theme && <button type="button" className={styles.theme} onClick={() => setTheme(null)}><TagIcon size={12} />{theme.name}<XIcon size={12} /></button>}
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setSelected(0); }}
            placeholder={theme ? "Filtrar dentro del tema" : "Canciones, playlists, álbumes, temas o un enlace de YouTube"}
            aria-label="Buscar en Farreo"
            role="combobox"
            aria-expanded="true"
            aria-controls="farreo-palette-results"
            aria-activedescendant={entries[current] ? `farreo-palette-${current}` : undefined}
          />
          <button type="button" className={styles.close} onClick={close} aria-label="Cerrar buscador"><XIcon size={18} /></button>
        </div>
        <div className={styles.scopes}>
          {SCOPES.map((item) => (
            <button key={item} type="button" aria-pressed={scope === item} className={scope === item ? styles.scopeActive : ""}
              onClick={() => { setScope(item); setTheme(null); setSelected(0); inputRef.current?.focus(); }}>{item}</button>
          ))}
        </div>
        <YouTubeSongImport value={query} label="Reproducir desde YouTube" onImported={(song) => {
          close();
          playQueue([songToTrack(song)], 0, { id: song.id, name: "Canción suelta", type: "song" });
        }} />
        <div ref={listRef} id="farreo-palette-results" className={styles.results} role="listbox" aria-label="Resultados" onMouseDown={(event) => event.preventDefault()}>
          {entries.map((entry, index) => (
            <div key={entry.key}>
              {entries[index - 1]?.section !== entry.section && <h3>{entry.section}</h3>}
              <div id={`farreo-palette-${index}`} data-index={index} role="option" aria-selected={index === current}
                className={`${styles.row} ${index === current ? styles.selected : ""}`}
                onPointerMove={() => { if (index !== current) setSelected(index); }} onClick={entry.run}
                {...(entry.song ? songDragProps(songToTrack(entry.song)) : {})}
                onContextMenu={(event) => {
                  const { list } = entry;
                  if (entry.song || list) setSelected(index);
                  if (entry.song) openSongMenu(event, songToTrack(entry.song), { play: entry.run });
                  else if (list) openListMenu(event, list, { play: () => void play(list, entry.from), playLabel: entry.from ? "Seguir donde la dejaste" : undefined });
                }}>
                {entry.art ? <SongArtwork src={entry.art} alt="" className={styles.art} sizes="40px" /> : <span className={styles.icon}>{entry.icon ?? <ListMusicIcon size={18} />}</span>}
                <span className={styles.text}><strong>{entry.title}</strong>{entry.detail && <small>{entry.detail}</small>}</span>
                {entry.song && <DownloadedMark songId={entry.song.id} />}
                {entry.song && playerMode !== "radio" && (
                  <button type="button" tabIndex={-1} title="Que suene a continuación" aria-label={`Que ${entry.title} suene a continuación`}
                    onClick={(event) => { event.stopPropagation(); queueSong(entry.song!); }}><ListPlusIcon size={17} /></button>
                )}
              </div>
            </div>
          ))}
          {entries.length === 0 && !youtubeVideoId(query) && (
            <p className={styles.empty}>
              {failed ? "El servidor de música no responde. Prueba dentro de un momento." : loading || hiddenLoading ? "Cargando el catálogo…" : `Nada coincide con «${query}».`}
            </p>
          )}
        </div>
        {menu}
        <footer className={styles.footer}>
          <span><kbd>↑</kbd><kbd>↓</kbd> moverse</span><span><kbd>Intro</kbd> abrir</span><span><kbd>Mayús</kbd><kbd>Intro</kbd> a la cola</span><span><kbd>Esc</kbd> cerrar</span>
        </footer>
      </div>
    </div>
  );
}

/** Buscador global. Se abre con Ctrl+K (o Cmd+K) desde cualquier página. */
export default function CommandPalette() {
  const open = usePanel("search");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || ritmoOwnsKeyboard()) return;
      event.preventDefault();
      setPanel("search", (value) => !value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return open ? <Palette /> : null;
}
