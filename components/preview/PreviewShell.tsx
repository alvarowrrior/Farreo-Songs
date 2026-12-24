"use client";

import { useEffect, useLayoutEffect } from "react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { recordRecent } from "@/lib/recents";
import CommandPalette from "./CommandPalette";
import DownloadsDock from "./DownloadsDock";
import NowPlayingMenu from "./NowPlayingMenu";
import SongDragLayer from "./SongDragLayer";

/** Piezas globales del rediseño, montadas una vez en AppShell. */
export default function PreviewShell({ mobile, bare = false }: { mobile: boolean; bare?: boolean }) {
  const { currentSource, currentTrack, isPlaying } = useMusicPlayer();

  useEffect(() => {
    if (isPlaying) recordRecent(currentSource, currentTrack);
  }, [isPlaying, currentSource, currentTrack]);

  // data-preview (la pone antes lib/previewBoot.ts) da los estilos a todo menos a /login y
  // /offline. data-preview-ready quita la pantalla de carga: espera a que lo que solo sabe el
  // navegador (barra abierta, reproductor, panel) esté en su sitio, para que nada se mueva.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-preview", "");
    const frame = requestAnimationFrame(() => {
      void document.body.offsetWidth; // fija las medidas mientras aún no hay transiciones
      root.setAttribute("data-preview-ready", "");
    });
    return () => {
      cancelAnimationFrame(frame);
      root.removeAttribute("data-preview");
      root.removeAttribute("data-preview-ready");
    };
  }, []);

  // Ritmo en el móvil es solo el juego: los estilos, sin nada encima de las notas.
  if (bare) return null;
  return (
    <>
      <DownloadsDock mobile={mobile} />
      {!mobile && <CommandPalette />}
      {!mobile && <NowPlayingMenu />}
      {!mobile && <SongDragLayer />}
    </>
  );
}
