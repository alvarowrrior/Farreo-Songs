"use client";

import { useMusicPlayer, useMusicPlayerTime } from "@/components/MusicPlayerProvider";
import { getLiveRadioPosition } from "@/lib/radioApi";

/** Por dónde va la radio: con el audio propio si ya se escucha, o con el reloj del servidor. */
export function useRadioProgress() {
  const { duration, playerMode, radioState } = useMusicPlayer();
  const { currentTime } = useMusicPlayerTime();
  const songDuration = radioState?.currentItem?.song.duration || 0;
  const position = playerMode === "radio" ? currentTime : getLiveRadioPosition(radioState);
  const total = playerMode === "radio" ? duration || songDuration : songDuration;
  return { position, total, progress: total > 0 ? Math.min(1, Math.max(0, position / total)) : 0 };
}

export const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
};
