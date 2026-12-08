"use client";

// Volumen de la cancion en Ritmo: altavoz en la barra del juego (al pulsarlo
// se abre el slider) o, con inline, el slider siempre a la vista (menus de
// pausa). Se guarda en el navegador (lib/ritmo/volume.ts).

import { useEffect, useRef, useState } from "react";
import { Volume1Icon, Volume2Icon, VolumeXIcon } from "lucide-react";
import { DEFAULT_RITMO_VOLUME, setRitmoVolume, useRitmoVolume } from "@/lib/ritmo/volume";
import styles from "./RitmoVolume.module.scss";

export default function RitmoVolume({ className = "", inline = false }: { className?: string; inline?: boolean }) {
  const volume = useRitmoVolume();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Volumen antes de silenciar, para recuperarlo.
  const lastRef = useRef(volume > 0 ? volume : DEFAULT_RITMO_VOLUME);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  const Icon = volume === 0 ? VolumeXIcon : volume < 0.5 ? Volume1Icon : Volume2Icon;
  const percent = Math.round(volume * 100);

  const toggleMute = () => {
    if (volume > 0) {
      lastRef.current = volume;
      setRitmoVolume(0);
    } else {
      setRitmoVolume(lastRef.current || DEFAULT_RITMO_VOLUME);
    }
  };

  const slider = (
    <>
      <button type="button" className={styles.mute} onClick={toggleMute} aria-label={volume === 0 ? "Quitar silencio" : "Silenciar"}>
        <Icon size={16} />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={percent}
        aria-label="Volumen"
        style={{ ["--fill" as string]: `${percent}%` }}
        onChange={(event) => setRitmoVolume(Number(event.target.value) / 100)}
        onPointerUp={(event) => event.currentTarget.blur()}
        onKeyDown={(event) => {
          // Con el slider enfocado, las teclas no tocan carriles ni pausan.
          event.stopPropagation();
          if (event.key === "Escape" || event.key === "Enter") {
            event.currentTarget.blur();
            setOpen(false);
          }
        }}
      />
      <span className={styles.value}>{percent}</span>
    </>
  );

  if (inline) {
    return (
      <div className={`${styles.inline} ${className}`} role="group" aria-label="Volumen de la canción">
        <span className={styles.inlineLabel}>Volumen</span>
        {slider}
      </div>
    );
  }

  return (
    <div ref={rootRef} className={`${styles.root} ${className}`}>
      <button
        type="button"
        className={styles.button}
        aria-label={`Volumen: ${percent} %`}
        aria-expanded={open}
        title="Volumen"
        onClick={(event) => {
          setOpen((value) => !value);
          // Las flechas y el espacio siguen siendo del juego.
          event.currentTarget.blur();
        }}
      >
        <Icon size={17} />
      </button>
      {open ? (
        <div className={styles.popover} role="group" aria-label="Volumen de la canción">
          {slider}
        </div>
      ) : null}
    </div>
  );
}
