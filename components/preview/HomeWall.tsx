"use client";

import { useEffect, useMemo, useRef, useState, type HTMLAttributes } from "react";
import { AudioLinesIcon, DicesIcon, ListRestartIcon, PauseIcon } from "lucide-react";
import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";
import SongArtwork from "@/components/SongArtwork";
import type { ApiSong } from "@/lib/radioApi";
import { songDragProps } from "@/lib/songDrag";
import { songToTrack } from "@/lib/sourceTracks";
import { getThemeDiscovery, type ThemeDiscoveryPayload } from "@/lib/themeDiscovery";
import type { HomePlayer } from "./useStageActs";
import { useSteadyScroll } from "./useSteadyScroll";
import styles from "./Home.module.scss";

const BIG = 5;
const THEMES = 9;
const HOPS = 13;

const shuffled = <T,>(items: T[]) => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
};

/** Todo el catálogo a la vista. Se pincha una portada y suena el muro desde ahí. */
export default function HomeWall({ songs, loading, player, menuProps, first = 64 }: {
  songs: ApiSong[];
  loading: boolean;
  player: HomePlayer;
  /** Cómo se abre el menú de una canción: clic derecho en PC, pulsación larga en el móvil. */
  menuProps: (track: MusicTrack, play: () => void, source: MusicPlaylistSource) => HTMLAttributes<HTMLElement>;
  first?: number;
}) {
  const { track: currentTrack, playing: isPlaying, playTrack } = player;
  const [discovery, setDiscovery] = useState<ThemeDiscoveryPayload | null>(null);
  const [theme, setTheme] = useState<string | null>(null);
  const [mix, setMix] = useState<Map<string, number> | null>(null);
  const [all, setAll] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef(0);
  useSteadyScroll(gridRef);

  useEffect(() => {
    getThemeDiscovery().then(setDiscovery).catch(() => undefined);
    return () => window.clearTimeout(timerRef.current);
  }, []);

  const byTheme = useMemo(() => {
    const visible = new Set(songs.map((song) => song.id));
    const ids = new Map<string, Set<string>>();
    discovery?.songs.forEach((song) => {
      if (visible.has(song.id)) song.themeIds.forEach((id) => ids.set(id, (ids.get(id) ?? new Set()).add(song.id)));
    });
    return ids;
  }, [discovery, songs]);
  const themes = useMemo(() => (discovery?.themes || [])
    .map((item) => ({ ...item, count: byTheme.get(item.id)?.size ?? 0 }))
    .filter((item) => item.count > 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, THEMES), [byTheme, discovery]);

  const wall = useMemo(() => {
    const ids = theme ? byTheme.get(theme) : null;
    const list = ids ? songs.filter((song) => ids.has(song.id)) : songs;
    return mix ? [...list].sort((a, b) => (mix.get(a.id) ?? 0) - (mix.get(b.id) ?? 0)) : list;
  }, [byTheme, mix, songs, theme]);
  const tracks = useMemo(() => wall.map(songToTrack), [wall]);

  const themeName = themes.find((item) => item.id === theme)?.name;
  const source: MusicPlaylistSource = { id: theme ? `muro:${theme}` : "muro", name: themeName ? `El muro: ${themeName}` : "El muro", type: "song" };
  // El último hueco es para «ver más», salvo que sobre una sola.
  const shown = all || wall.length <= first + 1 ? wall : wall.slice(0, first);

  // Al azar: se baraja el muro entero y la luz salta hasta la que va a sonar.
  const spin = () => {
    window.clearTimeout(timerRef.current);
    const order = shuffled(wall);
    if (order.length > 1 && order[0].id === currentTrack?.id) order.push(order.shift()!);
    const rank = new Map(order.map((song, index) => [song.id, index]));
    // La ganadora cae en cualquier hueco de los que se ven, no siempre en el primero.
    const slot = Math.floor(Math.random() * Math.min(order.length, 24));
    const winner = order[0];
    const swapped = order[slot];
    rank.set(winner.id, slot).set(swapped.id, 0);
    const list = [...order].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    setMix(rank);
    gridRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const finish = () => {
      setLit(null);
      playTrack(songToTrack(winner), list.map(songToTrack), source);
    };
    if (order.length < 3 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { finish(); return; }
    const hop = (step: number) => {
      const last = step >= HOPS;
      setLit(last ? winner.id : list[Math.floor(Math.random() * Math.min(list.length, 40))].id);
      timerRef.current = window.setTimeout(() => (last ? finish() : hop(step + 1)), last ? 520 : 55 + step * step * 1.7);
    };
    hop(0);
  };

  const pick = (id: string | null) => { window.clearTimeout(timerRef.current); setLit(null); setTheme(id); setAll(false); };

  if (!loading && songs.length === 0) return null;
  return (
    <section className={styles.wall} aria-labelledby="farreo-wall" aria-busy={loading}>
      <header>
        <div>
          <h2 id="farreo-wall">El muro</h2>
          <p>{loading ? "Colgando las portadas…" : `${wall.length} canciones. Toca una y suena desde ahí.`}</p>
        </div>
        {mix && <button type="button" className={styles.quiet} onClick={() => { window.clearTimeout(timerRef.current); setLit(null); setMix(null); }}><ListRestartIcon size={16} />Las nuevas primero</button>}
        <button type="button" className={styles.dice} disabled={loading || Boolean(lit)} onClick={spin}><DicesIcon size={19} />Que elija el muro</button>
      </header>
      {themes.length > 0 && (
        <div className={styles.themes} role="group" aria-label="Filtrar por tema">
          <button type="button" aria-pressed={!theme} onClick={() => pick(null)}>Todo</button>
          {themes.map((item) => (
            <button key={item.id} type="button" aria-pressed={theme === item.id} onClick={() => pick(theme === item.id ? null : item.id)}>{item.name}<small>{item.count}</small></button>
          ))}
        </div>
      )}
      <div ref={gridRef} className={`${styles.tiles} ${lit ? styles.spinning : ""}`}>
        {loading && Array.from({ length: 24 }, (_, index) => <span key={index} className={`${styles.ghost} ${index < BIG ? styles.big : ""}`} />)}
        {shown.map((song, index) => {
          const current = currentTrack?.id === song.id;
          const playSong = () => playTrack(tracks[index], tracks, source);
          return (
            <button
              key={song.id}
              type="button"
              className={`${styles.tile} ${index < BIG ? styles.big : ""} ${current ? styles.current : ""} ${lit === song.id ? styles.lit : ""}`}
              aria-label={current && isPlaying ? `Pausar ${song.name}` : `Reproducir ${song.name}`}
              onClick={playSong}
              {...songDragProps(tracks[index], source)}
              {...menuProps(tracks[index], playSong, source)}
            >
              <SongArtwork src={song.iconUrl} alt="" sizes={index < BIG ? "(min-width: 1400px) 300px, 240px" : "120px"} />
              <span>{song.name}</span>
              {current && (isPlaying ? <AudioLinesIcon size={18} /> : <PauseIcon size={18} />)}
            </button>
          );
        })}
        {shown.length < wall.length && (
          <button type="button" className={styles.more} onClick={() => setAll(true)} aria-label={`Ver las ${wall.length} canciones`}>+{wall.length - shown.length}</button>
        )}
      </div>
    </section>
  );
}
