"use client";

import { useEffect } from "react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { isDownloadable } from "@/lib/downloads";
import { beginSongDrag } from "@/lib/songDrag";
import { useItemMenu } from "./useItemMenu";
import { usePlaySource } from "./usePlaySource";

const SOURCE = ".playlist-admin__now-playing-source--link, .song-info-sidebar__header-link";
const SONG = ".playlist-admin__now-playing-inner, .song-info-sidebar__artwork, .song-info-sidebar__song, .song-info-sidebar__advanced-cover";

/** Lo que suena, abajo y en el panel de la derecha: menú con clic derecho y, desde abajo, arrastrarlo. */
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
    // La portada del panel no: arrastrarla cierra el panel.
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && currentTrack && event.target.closest(".playlist-admin__now-playing-inner") && !event.target.closest(".farreo-radio-local-snapshot")) {
        beginSongDrag(event, { track: currentTrack, source: currentSource });
      }
    };
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("contextmenu", onContext); document.removeEventListener("pointerdown", onDown); };
  });

  return menu;
}
