"use client";

import { ListMusicIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { setPanel, usePanel } from "@/lib/uiPanels";

/** Botón «Cola» del reproductor. */
export default function QueueToggle() {
  const open = usePanel("queue");
  const { playerMode } = useMusicPlayer();
  if (playerMode === "radio") return null;
  return (
    <button
      type="button"
      className={`playlist-admin__control-btn ${open ? "playlist-admin__control-btn--active" : ""}`}
      onClick={() => setPanel("queue", (value) => !value)}
      aria-pressed={open}
      title={open ? "Cerrar cola" : "Ver cola"}
    >
      <ListMusicIcon size={17} />
    </button>
  );
}
