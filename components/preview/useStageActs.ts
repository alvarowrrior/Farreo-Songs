"use client";

// Quién puede salir en la portada de Inicio y cuál está ahora. Lo comparten el
// escenario del PC y los carteles del móvil: cada uno pone su reproductor.

import { useEffect, useState } from "react";
import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";
import type { AlbumCard } from "@/lib/albums";
import { useNoRecommendIds } from "@/lib/noRecommend";
import { usePlayPicks } from "@/lib/playPicks";
import { radioGet, type ApiSong, type RadioState } from "@/lib/radioApi";
import { useRecents } from "@/lib/recents";
import { isDailyRecommendationRevealed, markDailyRecommendationRevealed, recommendationHref, type HomeRecommendations, type WeeklyRecommendation } from "@/lib/recommendations";
import { playRevealScore, REVEAL_END, REVEAL_HIT } from "@/lib/revealScore";
import { playRevealSound } from "@/lib/revealSound";
import { songToTrack, sourceHref } from "@/lib/sourceTracks";

/** Lo que Inicio necesita del reproductor, sea el web o el nativo de la APK. */
export interface HomePlayer {
  track: MusicTrack | null;
  source: MusicPlaylistSource | null;
  playing: boolean;
  /** En la radio compartida no se ofrece pausar: pararía para todos. */
  inRadio: boolean;
  volume: number;
  toggle: () => void;
  /** Pone una canción dentro de su lista; si ya es la que suena, pausa o sigue. */
  playTrack: (track: MusicTrack, tracks: MusicTrack[], source: MusicPlaylistSource) => void;
  /** Pone una lista entera, desde el principio o por una canción. */
  playList: (source: MusicPlaylistSource, fromTrackId?: string) => void;
  loadingId: string | null;
}

export type ActTarget = { type: "radio" } | { type: "list"; source: MusicPlaylistSource } | { type: "weekly"; item: WeeklyRecommendation };

export const targetHref = (target: ActTarget) => (target.type === "radio" ? "/radio"
  : target.type === "weekly" ? recommendationHref(target.item.shareToken) : sourceHref(target.source));

export interface Act {
  key: string;
  tab: string;
  title: string;
  detail: string;
  art?: string | null;
  collage?: ApiSong[];
  source?: MusicPlaylistSource;
  /** Canción suelta: se identifica por ella y admite menú contextual. */
  track?: MusicTrack;
  play?: () => void;
  playLabel?: string;
  open?: ActTarget;
  openLabel?: string;
  mystery?: boolean;
}

/** Descubrimiento en marcha: sube hasta el golpe y se apaga ya con la canción a la vista. */
export interface Reveal {
  phase: "rising" | "landed";
  startedAt: number;
  art?: string | null;
}

const riseNow = (art?: string | null): Reveal => ({ phase: "rising", startedAt: performance.now(), art });

const listTarget = (source: MusicPlaylistSource | null): ActTarget | undefined =>
  (source && ["global", "private", "album"].includes(source.type) ? { type: "list", source } : undefined);
const weeklySource = (item: WeeklyRecommendation): MusicPlaylistSource => ({ id: `recommendation:${item.shareToken}`, name: item.name, type: "song" });

/** Lo que se espera a lo que falta antes de enseñar la portada con lo que haya. */
const MAX_WAIT = 2500;

export function useStageActs({ data, newest, albums, isVisible, ready, settled, player, sourceOfWeekly = weeklySource }: {
  data: HomeRecommendations | null;
  newest: ApiSong | null;
  albums: AlbumCard[];
  isVisible: (songId: string) => boolean;
  ready: boolean;
  /** Ya ha llegado (o fallado) todo lo que puede ir en portada. */
  settled: boolean;
  player: HomePlayer;
  sourceOfWeekly?: (item: WeeklyRecommendation) => MusicPlaylistSource;
}) {
  const { track: currentTrack, source: currentSource, playing, inRadio, volume } = player;
  const recents = useRecents();
  const noRecommendIds = useNoRecommendIds();
  const [chosen, setChosen] = useState<string | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const revealing = reveal?.phase === "rising";
  const [radio, setRadio] = useState<RadioState | null>(null);

  // Solo se mira si hay alguien en antena; escuchar o mandar es cosa de la radio.
  useEffect(() => {
    let active = true;
    radioGet<RadioState>("/radio").then((state) => { if (active) setRadio(state); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!ready || settled) return;
    const timer = window.setTimeout(() => setWaited(true), MAX_WAIT);
    return () => window.clearTimeout(timer);
  }, [ready, settled]);

  // Lo que suena sube al escenario; al pausar se queda, para no cambiar de protagonista.
  const [heard, setHeard] = useState(false);
  if (playing && !heard) setHeard(true);
  // Poner una canción a propósito la trae a portada. El paso a la siguiente de la
  // cola respeta lo elegido, salvo que fuera justo la canción que acaba de terminar.
  const picks = usePlayPicks();
  const [seen, setSeen] = useState({ picks, trackId: currentTrack?.id });
  const nowPlaying = heard && ready && currentTrack && isVisible(currentTrack.id) ? currentTrack : null;

  const recommendable = (song: ApiSong) => ready && isVisible(song.id) && !noRecommendIds.has(song.id);
  const daily = data?.dailySong && recommendable(data.dailySong) ? data.dailySong : null;
  const mystery = Boolean(data && daily && data.dailySongUnheard && !isDailyRecommendationRevealed(data.dayKey, daily.id));

  const single = (song: ApiSong, name: string): Pick<Act, "track" | "play" | "source"> => {
    const track = songToTrack(song);
    const source: MusicPlaylistSource = { id: song.id, name, type: "song" };
    return { track, source, play: () => player.playTrack(track, [track], source) };
  };

  const acts: Act[] = [];
  if (nowPlaying) {
    const own = { key: "now", title: nowPlaying.name, art: nowPlaying.iconUrl, track: nowPlaying, source: { id: nowPlaying.id, name: nowPlaying.name, type: "song" as const } };
    acts.push(inRadio
      ? { ...own, tab: "En la radio", detail: "Todos escuchando lo mismo a la vez", open: { type: "radio" }, openLabel: "Ir a la radio" }
      : { ...own, tab: playing ? "Sonando ahora" : "En pausa", detail: currentSource?.name || "Canción suelta", play: player.toggle, open: listTarget(currentSource), openLabel: "Ver la lista" });
  }
  const recent = recents[0];
  if (recent && !(nowPlaying && currentSource?.id === recent.source.id)) {
    const shown = ready && isVisible(recent.trackId);
    acts.push({
      key: "recent", tab: "Sigue escuchando", title: recent.source.name, detail: shown ? `Ibas por ${recent.trackName}` : "La última lista que pusiste", art: shown ? recent.iconUrl : null,
      source: recent.source, play: () => player.playList(recent.source, recent.trackId), playLabel: "Seguir", open: listTarget(recent.source), openLabel: "Ver la lista",
    });
  }
  albums.filter((album) => album.revelationEnabled).forEach((album) => acts.push({
    key: `reveal:${album.id}`, tab: "Por descubrir", title: album.nombre, detail: album.numCanciones > 0 ? `Álbum en revelación, ${album.numCanciones} canciones` : "Álbum en revelación, muy pronto", art: album.iconUrl,
    open: { type: "list", source: { id: album.id, name: album.nombre, type: "album" } }, openLabel: "Abrir el álbum",
  }));
  if (data && daily) {
    acts.push(mystery ? {
      key: "daily", tab: "Canción del día", title: "Hoy toca una que no has oído", detail: "Una canción al día, elegida para ti", mystery: true, playLabel: revealing ? "Descubriendo…" : "Descubrirla",
      play: () => {
        if (revealing) return;
        setChosen("daily");
        const land = (next: Reveal | null) => { markDailyRecommendationRevealed(data.dayKey, daily.id); setReveal(next); };
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { playRevealSound(volume); land(null); return; }
        const started: Reveal = riseNow(daily.iconUrl);
        setReveal(started);
        playRevealScore(volume);
        window.setTimeout(() => land({ ...started, phase: "landed" }), REVEAL_HIT * 1000);
        window.setTimeout(() => setReveal((now) => (now?.startedAt === started.startedAt ? null : now)), REVEAL_END * 1000);
      },
    } : { key: "daily", tab: "Canción del día", title: daily.name, detail: daily.variantes?.join(", ") || "Elegida para ti", art: daily.iconUrl, ...single(daily, "Canción del día") });
  }
  // Lo de la semana no sube al escenario: tiene su sitio fijo, siempre en el mismo orden.
  const weekly: Act[] = [];
  (data?.weeklyPlaylists || []).slice(0, 3).forEach((item) => {
    const songs = item.songs.filter(recommendable);
    if (songs.length === 0) return;
    const source = sourceOfWeekly(item);
    weekly.push({
      key: item.id, tab: "Selección semanal", title: item.name, detail: `${songs.length} canciones`, collage: songs, source,
      play: () => {
        const tracks = songs.map(songToTrack).reverse();
        const active = currentSource?.id === source.id && currentTrack;
        player.playTrack(active || tracks[0], tracks, source);
      },
      open: { type: "weekly", item }, openLabel: "Ver la lista",
    });
  });
  if (data?.weeklyAlbum) {
    const album = data.weeklyAlbum;
    const source: MusicPlaylistSource = { id: album.id, name: album.nombre, type: "album" };
    weekly.push({
      key: "album", tab: "Álbum de la semana", title: album.nombre, detail: "Álbum de la semana", art: album.iconUrl,
      source, play: () => player.playList(source), open: { type: "list", source }, openLabel: "Ver el álbum",
    });
  }
  if (newest) {
    acts.push({ key: "newest", tab: "Recién llegada", title: newest.name, detail: newest.variantes?.join(", ") || "Lo último que se ha subido", art: newest.iconUrl, ...single(newest, "Recién llegada") });
  }
  if (ready && !inRadio && radio?.status === "playing" && radio.currentItem) {
    const { song } = radio.currentItem;
    const shown = isVisible(song.id);
    acts.push({
      key: "radio", tab: "En la radio", title: shown ? song.name : "La radio está sonando", detail: "Todos escuchando lo mismo a la vez", art: shown ? song.iconUrl : null,
      open: { type: "radio" }, openLabel: "Entrar en la radio",
    });
  }

  if (seen.picks !== picks || seen.trackId !== currentTrack?.id) {
    const finished = acts.find((item) => item.key === chosen)?.track?.id === seen.trackId;
    setSeen({ picks, trackId: currentTrack?.id });
    if (chosen && (seen.picks !== picks || finished)) setChosen(null);
  }

  // Al cargar, cada dato llega por su lado: elegir con lo que haya haría pasar varias canciones
  // por la portada en un parpadeo. Se elige una vez y lo que llegue tarde no la quita.
  const [lead, setLead] = useState<string | null>(null);
  const open = Boolean(nowPlaying) || (ready && (settled || waited || lead !== null));
  if (open && !lead && acts.length > 0) setLead(acts[0].key);
  const byKey = (key: string | null) => acts.find((item) => item.key === key);
  const act = open ? byKey(chosen) ?? (nowPlaying ? undefined : byKey(lead)) ?? acts[0] as Act | undefined : undefined;

  const isCurrent = (item: Act) => (item.track && item.source?.type === "song"
    ? currentTrack?.id === item.track.id
    : Boolean(item.source && currentSource?.id === item.source.id && currentSource.type === item.source.type));
  return {
    acts,
    weekly,
    act,
    /** Hasta entonces, Inicio no enseña nada que luego vaya a cambiar de sitio. */
    open,
    choose: setChosen,
    /** Solo mientras la canción del día sigue en portada. */
    reveal: act?.key === "daily" ? reveal : null,
    nowPlaying,
    isSounding: (item: Act) => isCurrent(item) && playing,
    isLoading: (item: Act) => Boolean((item.source && player.loadingId === item.source.id) || (item.mystery && revealing)),
  };
}
