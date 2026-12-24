"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import AlbumDiscBackdrop from "@/components/AlbumDiscBackdrop";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import {
  DEFAULT_DISC_VISUAL_MODE,
  DISC_VISUAL_CHANGE_EVENT,
  DISC_VISUAL_STORAGE_KEY,
  getDiscVisualMode,
  isDiscVisualMode,
  type DiscVisualMode,
} from "@/lib/discVisualPreference";
import styles from "./DesktopDiscVisualController.module.scss";

const decodeRouteSegment = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const routeIdAfter = (pathname: string, prefix: string) => {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).split("/")[0] || "";
  return rest ? decodeRouteSegment(rest) : null;
};

export default function DesktopDiscVisualController() {
  const pathname = usePathname();
  const {
    currentSource,
    currentTrack,
    isPlaying,
  } = useMusicPlayer();

  const [mode, setMode] = useState<DiscVisualMode>(DEFAULT_DISC_VISUAL_MODE);
  const [backgroundHost, setBackgroundHost] = useState<HTMLElement | null>(null);

  const isDesktop = !pathname.startsWith("/mobile") && !pathname.startsWith("/admin");

  const albumRouteId = routeIdAfter(pathname, "/album/");
  const globalPlaylistId = routeIdAfter(pathname, "/playlist/");
  const privatePlaylistId = routeIdAfter(pathname, "/user-playlist/");
  const recommendationToken = routeIdAfter(pathname, "/recommendation/");

  const inMatchingGlobalPlaylist = Boolean(
    mode === "always"
    && globalPlaylistId
    && currentTrack
    && currentSource?.type === "global"
    && currentSource.id === globalPlaylistId,
  );

  const inMatchingPrivatePlaylist = Boolean(
    mode === "always"
    && privatePlaylistId
    && currentTrack
    && currentSource?.type === "private"
    && currentSource.id === privatePlaylistId,
  );

  const inMatchingWeeklySelection = Boolean(
    mode === "always"
    && recommendationToken
    && currentTrack
    && currentSource?.type === "song"
    && currentSource.id === `recommendation:${recommendationToken}`,
  );

  const showBackgroundDisc = Boolean(
    isDesktop
    && (inMatchingGlobalPlaylist || inMatchingPrivatePlaylist || inMatchingWeeklySelection),
  );

  useEffect(() => {
    setMode(getDiscVisualMode());

    const onPreference = (event: Event) => {
      const next = (event as CustomEvent<DiscVisualMode>).detail;
      if (isDiscVisualMode(next)) setMode(next);
      else setMode(getDiscVisualMode());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === DISC_VISUAL_STORAGE_KEY) setMode(getDiscVisualMode());
    };

    window.addEventListener(DISC_VISUAL_CHANGE_EVENT, onPreference);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DISC_VISUAL_CHANGE_EVENT, onPreference);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useLayoutEffect(() => {
    if (!isDesktop) {
      document.documentElement.classList.remove(styles.discStyleMarker);
      delete document.documentElement.dataset.farreoDiscMode;
      delete document.documentElement.dataset.farreoDiscController;
      setBackgroundHost(null);
      return;
    }

    // Same purity bridge as the Radio island: the hashed local class on <html>
    // makes all global layout selectors valid CSS-module selectors.
    document.documentElement.classList.add(styles.discStyleMarker);
    document.documentElement.dataset.farreoDiscMode = mode;

    if (showBackgroundDisc) {
      document.documentElement.dataset.farreoDiscController = "background";
      setBackgroundHost(document.querySelector<HTMLElement>(".app-main .playlist-admin"));
    } else {
      delete document.documentElement.dataset.farreoDiscController;
      setBackgroundHost(null);
    }

    return () => {
      document.documentElement.classList.remove(styles.discStyleMarker);
      delete document.documentElement.dataset.farreoDiscController;
    };
  }, [isDesktop, mode, pathname, showBackgroundDisc]);

  return showBackgroundDisc && backgroundHost && currentTrack
    ? createPortal(<AlbumDiscBackdrop artworkUrl={currentTrack.iconUrl} isPlaying={isPlaying} visible />, backgroundHost)
    : null;
}
