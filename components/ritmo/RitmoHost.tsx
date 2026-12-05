"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Gamepad2Icon, SlidersHorizontalIcon } from "lucide-react";
import dynamic from "next/dynamic";
import FarreoContextMenu from "@/components/FarreoContextMenu";
import {
  RITMO_CHOOSER_EVENT,
  RITMO_PLAY_EVENT,
  playRitmoSong,
  ritmoAdvancedHref,
  type RitmoChooserDetail,
  type RitmoSong,
} from "@/lib/ritmo/launch";

// El juego (motor + canvas) solo se descarga cuando alguien juega.
const RitmoGame = dynamic(() => import("./RitmoGame"), { ssr: false });

// Escucha los eventos de lib/ritmo/launch.ts: muestra el selector junto al
// menu de la cancion y monta la partida a pantalla completa.
export default function RitmoHost() {
  const router = useRouter();
  const [chooser, setChooser] = useState<RitmoChooserDetail | null>(null);
  const [song, setSong] = useState<RitmoSong | null>(null);

  useEffect(() => {
    const onChooser = (event: Event) => setChooser((event as CustomEvent<RitmoChooserDetail>).detail);
    const onPlay = (event: Event) => {
      setChooser(null);
      setSong((event as CustomEvent<RitmoSong>).detail);
    };
    window.addEventListener(RITMO_CHOOSER_EVENT, onChooser);
    window.addEventListener(RITMO_PLAY_EVENT, onPlay);
    return () => {
      window.removeEventListener(RITMO_CHOOSER_EVENT, onChooser);
      window.removeEventListener(RITMO_PLAY_EVENT, onPlay);
    };
  }, []);

  const closeChooser = useCallback(() => setChooser(null), []);
  const closeGame = useCallback(() => setSong(null), []);

  return (
    <>
      {chooser ? (
        <FarreoContextMenu
          x={chooser.x}
          y={chooser.y}
          onClose={closeChooser}
          items={[
            {
              label: "Partida rápida",
              icon: <Gamepad2Icon size={16} />,
              onSelect: () => playRitmoSong(chooser.song),
            },
            {
              label: "Modo avanzado",
              icon: <SlidersHorizontalIcon size={16} />,
              onSelect: () => router.push(ritmoAdvancedHref(chooser.song.id)),
            },
          ]}
        />
      ) : null}
      {song ? <RitmoGame key={song.id} song={song} onClose={closeGame} /> : null}
    </>
  );
}
