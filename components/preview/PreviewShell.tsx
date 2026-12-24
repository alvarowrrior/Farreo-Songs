"use client";

import { useEffect, useLayoutEffect } from "react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { isPreviewOn, usePreview } from "@/lib/preview";
import { recordRecent } from "@/lib/recents";
import CommandPalette from "./CommandPalette";
import DownloadsDock from "./DownloadsDock";
import NowPlayingMenu from "./NowPlayingMenu";

/** Piezas globales del rediseño, montadas una vez en AppShell. */
export default function PreviewShell({ mobile, bare = false }: { mobile: boolean; bare?: boolean }) {
  const enabled = usePreview();
  const { currentSource, currentTrack, isPlaying } = useMusicPlayer();

  useEffect(() => {
    if (enabled && isPlaying) recordRecent(currentSource, currentTrack);
  }, [enabled, isPlaying, currentSource, currentTrack]);

  // Los estilos del rediseño cuelgan de data-preview: sin ella no cambia nada. La pone antes
  // lib/previewBoot.ts, así que al hidratar (enabled aún en false) hay que respetarla.
  // data-preview-ready quita la pantalla de carga cuando lo que hay pintado ya es el rediseño.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-preview", isPreviewOn());
    root.toggleAttribute("data-preview-ready", enabled);
    return () => { root.removeAttribute("data-preview"); root.removeAttribute("data-preview-ready"); };
  }, [enabled]);

  // Ritmo en el móvil es solo el juego: los estilos, sin nada encima de las notas.
  if (bare) return null;
  return (
    <>
      {enabled && <DownloadsDock mobile={mobile} />}
      {enabled && !mobile && <CommandPalette />}
      {enabled && !mobile && <NowPlayingMenu />}
    </>
  );
}
