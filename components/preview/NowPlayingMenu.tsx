"use client";

import { useEffect } from "react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { isDownloadable } from "@/lib/downloads";
import { useItemMenu } from "./useItemMenu";
import { usePlaySource } from "./usePlaySource";

const SOURCE = ".playlist-admin__now-playing-source--link, .song-info-sidebar__header-link";
const SONG = ".playlist-admin__now-playing-inner, .song-info-sidebar__artwork, .song-info-sidebar__song, .song-info-sidebar__advanced-cover";

/** Clic derecho en lo que suena: el reproductor de abajo y el panel de la derecha. */
export default function NowPlayingMenu() {
  const { currentSource, currentTrack, playerMode, togglePlayPause } = useMusicPlayer();
  const { play } = usePlaySource();
  const { openSongMenu, openListMenu, menu } = useItemMenu();

  useEffect(() => {
    const onContext = (event: MouseEvent) => {
      const { target } = event;
      // Con la radio puesta, el reproductor propio espera aparte con otra canción.
      if (!(target instanceof Element) || !currentTrack || target.closest(".farreo-radio-local-snapshot")) return;
      if (target.closest(SOURCE) && isDownloadable(currentSource)) openListMenu(event, currentSource, { play: () => void play(currentSource) });
      // En la radio no se ofrece pausar: pararía para todos.
      else if (target.closest(SONG)) openSongMenu(event, currentTrack, { source: currentSource, play: playerMode === "radio" ? undefined : togglePlayPause });
    };
    document.addEventListener("contextmenu", onContext);
    return () => document.removeEventListener("contextmenu", onContext);
  });

  return menu;
}
