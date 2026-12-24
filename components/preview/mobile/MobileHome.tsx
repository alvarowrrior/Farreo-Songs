"use client";

import Link from "next/link";
import { useMemo, type HTMLAttributes } from "react";
import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";
import type { AlbumCard } from "@/lib/albums";
import type { ApiSong } from "@/lib/radioApi";
import type { HomeRecommendations, WeeklyRecommendation } from "@/lib/recommendations";
import { songCreatedAtMs } from "@/lib/themeDiscovery";
import ContinueListening from "../ContinueListening";
import HomeWall from "../HomeWall";
import RevealAlbums from "../RevealAlbums";
import WeeklyPicks from "../WeeklyPicks";
import { useStageActs, type ActTarget, type HomePlayer } from "../useStageActs";
import MobileShelf from "./MobileShelf";
import MobileStage from "./MobileStage";
import type { ListCard, ListKind, MobilePlayback } from "./types";
import home from "../Home.module.scss";
import styles from "./MobileHome.module.scss";

// Aquí las selecciones semanales se identifican como en su página del móvil.
const sourceOfWeekly = (item: WeeklyRecommendation) => ({ id: item.id, name: item.name, type: "song" as const });

/** Inicio del rediseño en el móvil: carteles, álbumes por descubrir, lo tuyo, lo de la semana, estantería, Ritmo y el muro. */
export default function MobileHome({ data, songs, ready, isVisible, albums, own, globals, albumCards, player, playback, signedIn, viewer, onOpen, onOpenList, onCreate, onSignIn, songProps, listProps }: {
  data: HomeRecommendations | null;
  songs: ApiSong[];
  /** Hasta saber qué está oculto no se enseña ninguna canción. */
  ready: boolean;
  isVisible: (songId: string) => boolean;
  albums: AlbumCard[];
  own: ListCard[];
  globals: ListCard[];
  albumCards: ListCard[];
  player: HomePlayer;
  playback: MobilePlayback;
  signedIn: boolean;
  viewer: string | null;
  onOpen: (target: ActTarget) => void;
  onOpenList: (list: ListCard) => void;
  onCreate: () => void;
  onSignIn: () => void;
  songProps: (track: MusicTrack) => HTMLAttributes<HTMLElement>;
  listProps: (list: ListCard) => HTMLAttributes<HTMLElement>;
}) {
  const visible = useMemo(() => (ready ? songs : [])
    .filter((song) => isVisible(song.id))
    .sort((a, b) => songCreatedAtMs(b) - songCreatedAtMs(a)), [isVisible, ready, songs]);
  const stage = useStageActs({ data, newest: visible[0] ?? null, albums, isVisible, ready, settled: songs.length > 0, player, sourceOfWeekly });

  const fill = [...own, ...globals, ...albumCards].flatMap(({ id, name, kind, iconUrl, count, revelationEnabled }) => (
    kind === "recommendation" || count === 0 || revelationEnabled ? [] : [{ source: { id, name, type: kind }, iconUrl, count }]));
  const listMenu = (source: MusicPlaylistSource) => listProps({ id: source.id, name: source.name, kind: source.type as ListKind, count: 0 });

  return (
    <div className={`${home.phone} ${styles.home}`} data-waiting={!stage.open || undefined}>
      <MobileStage stage={stage} playback={playback} onOpen={onOpen} songProps={songProps} />
      <div className={styles.blocks}>
        <RevealAlbums albums={albums} player={player} isVisible={isVisible} ready={ready} viewer={viewer} onOpen={onOpen} menuProps={listMenu} />
        <ContinueListening phone player={player} fill={fill} isVisible={isVisible} ready={ready} onOpen={onOpen} menuProps={listMenu} />
        <WeeklyPicks stage={stage} onOpen={onOpen} menuProps={({ source }) => (source?.type === "album" ? listMenu(source) : {})} />
      </div>
      <MobileShelf own={own} globals={globals} albums={albumCards} player={player} signedIn={signedIn} onOpen={onOpenList} onCreate={onCreate} onSignIn={onSignIn} listProps={listProps} />
      <Link href="/ritmo" className={styles.ritmo}>
        <span aria-hidden="true"><i /><i /><i /><i /></span>
        <strong>Ritmo</strong>
        <small>Juega con tus canciones, solo o en sala</small>
      </Link>
      <HomeWall songs={visible} loading={!ready || songs.length === 0} player={player} first={31} menuProps={(track) => songProps(track)} />
    </div>
  );
}
