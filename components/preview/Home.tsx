"use client";

import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useMusicPlayer, type MusicPlaylistSource } from "@/components/MusicPlayerProvider";
import { listAlbums, type AlbumCard } from "@/lib/albums";
import { radioGet, type ApiPlaylistInfo, type ApiSong } from "@/lib/radioApi";
import { getCatalogue } from "@/lib/sourceTracks";
import { songCreatedAtMs } from "@/lib/themeDiscovery";
import { useHiddenSongs } from "@/lib/useHiddenSongs";
import { useHomeRecommendations } from "@/lib/useHomeRecommendations";
import ContinueListening from "./ContinueListening";
import HomeShelf from "./HomeShelf";
import HomeStage from "./HomeStage";
import HomeWall from "./HomeWall";
import RevealAlbums from "./RevealAlbums";
import { usePlaySource } from "./usePlaySource";
import { useItemMenu } from "./useItemMenu";
import { targetHref, useStageActs, type HomePlayer } from "./useStageActs";
import WeeklyPicks from "./WeeklyPicks";
import styles from "./Home.module.scss";

/** Portada del rediseño: escenario, álbumes por descubrir, lo que se tiene entre manos, muro y estantería. */
export default function Home() {
  const recommendations = useHomeRecommendations();
  const { isVisible, loading: hiddenLoading } = useHiddenSongs();
  const { currentSource, currentTrack, isPlaying, playerMode, togglePlayPause, toggleTrack, volume } = useMusicPlayer();
  const { play, loadingId } = usePlaySource();
  const { openListMenu, openSongMenu, menu } = useItemMenu();
  const player: HomePlayer = {
    track: currentTrack, source: currentSource, playing: isPlaying, inRadio: playerMode === "radio", volume,
    toggle: togglePlayPause, playTrack: toggleTrack, playList: (source, from) => void play(source, from), loadingId,
  };
  const [songs, setSongs] = useState<ApiSong[]>([]);
  const [failed, setFailed] = useState(false);
  const [albums, setAlbums] = useState<AlbumCard[]>([]);
  const [albumsReady, setAlbumsReady] = useState(false);
  const [playlists, setPlaylists] = useState<ApiPlaylistInfo[] | null>(null);

  useEffect(() => {
    let active = true;
    getCatalogue().then((value) => { if (active) setSongs(value); }).catch(() => { if (active) setFailed(true); });
    radioGet<ApiPlaylistInfo[]>("/playlists").then((value) => { if (active) setPlaylists(value); }).catch(() => { if (active) setPlaylists([]); });
    return () => { active = false; };
  }, []);

  // Los álbumes llevan «siguiendo» de cada cuenta: se piden cuando se sabe quién es.
  const { authReady, viewer } = recommendations;
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    listAlbums().then((value) => { if (active) setAlbums(value); }).catch(() => undefined)
      .finally(() => { if (active) setAlbumsReady(true); });
    return () => { active = false; };
  }, [authReady, viewer]);

  // Hasta saber qué está oculto no se enseña ninguna canción.
  const visible = useMemo(() => (hiddenLoading ? [] : songs)
    .filter((song) => isVisible(song.id))
    .sort((a, b) => songCreatedAtMs(b) - songCreatedAtMs(a)), [hiddenLoading, isVisible, songs]);

  const settled = !recommendations.loading && albumsReady && playlists !== null && (failed || songs.length > 0);
  const stage = useStageActs({ data: recommendations.data, newest: visible[0] ?? null, albums, isVisible, ready: !hiddenLoading, settled, player });
  // Primero lo que se sigue o se ha abierto hace poco.
  const shelf = albums.filter((album) => !album.revelationEnabled);
  const touched = (album: AlbumCard) => Number(Boolean(album.isFollowing)) + Number(Boolean(album.lastOpenedAt));
  const fill = [
    ...shelf.filter(touched).sort((a, b) => touched(b) - touched(a) || (b.lastOpenedAt ?? "").localeCompare(a.lastOpenedAt ?? "")).map((item) => ({ type: "album" as const, item })),
    ...(playlists ?? []).map((item) => ({ type: "global" as const, item })),
    ...shelf.filter((album) => !touched(album)).map((item) => ({ type: "album" as const, item })),
  ].map(({ type, item }) => ({ source: { id: item.id, name: item.nombre, type }, iconUrl: item.iconUrl, count: item.numCanciones }));
  const listMenu = (source: MusicPlaylistSource, playList: () => void) => ({ onContextMenu: (event: MouseEvent) => openListMenu(event, source, { play: playList }) });

  return (
    <main className={`playlist-admin ${styles.home}`}>
      <HomeStage stage={stage} loading={recommendations.loading} player={player} />
      <div className={styles.body} data-waiting={!stage.open || undefined}>
        <RevealAlbums albums={albums} player={player} isVisible={isVisible} ready={!hiddenLoading && authReady} viewer={viewer} menuProps={listMenu} />
        <div className={styles.mine}>
          <ContinueListening player={player} fill={fill} isVisible={isVisible} ready={!hiddenLoading} menuProps={listMenu} />
          <WeeklyPicks stage={stage} menuProps={({ source, play: playAct, open }) => ({ onContextMenu: (event) => { if (source) openListMenu(event, source, { play: playAct, href: open && targetHref(open) || undefined }); } })} />
        </div>
        <HomeWall songs={visible} loading={!failed && (hiddenLoading || songs.length === 0)} player={player}
          menuProps={(track, playSong, source) => ({ onContextMenu: (event) => openSongMenu(event, track, { play: playSong, source }) })} />
        <HomeShelf albums={shelf} playlists={playlists ?? []} />
      </div>
      {menu}
    </main>
  );
}
