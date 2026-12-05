"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowLeftIcon, GaugeIcon } from "lucide-react";
import type { RitmoSong } from "@/lib/ritmo/launch";
import { readRitmoSync, type RitmoSync } from "@/lib/ritmo/sync";
import { DEFAULT_PREFS, readPrefs, savePrefs, type RitmoPrefs } from "./RitmoRules";
import styles from "./RitmoPage.module.scss";

// Piezas comunes del menu, la cancion rapida y el maraton.

// El minijuego de sincronia solo se descarga al abrirlo.
export const RitmoCalibration = dynamic(() => import("./RitmoCalibration"), {
  ssr: false,
});

const QUEUE_KEY = "farreo-ritmo-queue-v1";

/** La lista del maraton se guarda entre visitas, como una playlist. */
export function readQueue(): RitmoSong[] {
  try {
    const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((song) => song && typeof song.id === "string" && typeof song.name === "string")
      .map((song) => ({
        id: song.id,
        name: song.name,
        url: song.url ?? null,
        iconUrl: song.iconUrl ?? null,
        rate: Number(song.rate) || 1,
      }));
  } catch {
    return [];
  }
}

export function saveQueue(songs: RitmoSong[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(songs));
  } catch {
    /* sin almacenamiento */
  }
}

/** Ajustes guardados y sincronia, leidos tras el primer pintado. */
export function useRitmoPrefs() {
  const [prefs, setPrefs] = useState<RitmoPrefs>(DEFAULT_PREFS);
  const [sync, setSync] = useState<RitmoSync | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setPrefs(readPrefs());
      setSync(readRitmoSync());
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const update = (patch: Partial<RitmoPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch };
      savePrefs(next);
      return next;
    });
  };
  return { prefs, update, sync, setSync };
}

/** Boton de sincronia con su aviso (valores actuales). */
export function SyncButton({ sync, onClick }: { sync: RitmoSync | null; onClick: () => void }) {
  const sign = (n: number) => (n > 0 ? "+" : "");
  return (
    <button
      type="button"
      className={styles.syncBtn}
      onClick={onClick}
      aria-label="Ajustar sincronía"
      data-tip-end
      data-tip={`Ajustar sincronía${sync ? ` (flechas ${sign(sync.visual)}${sync.visual} ms, pulsación ${sign(sync.input)}${sync.input} ms)` : ""}`}
    >
      <GaugeIcon size={18} aria-hidden="true" />
    </button>
  );
}

export function BackToMenu() {
  return (
    <Link href="/ritmo" className={styles.backBtn} aria-label="Volver al menú de Ritmo">
      <ArrowLeftIcon size={18} aria-hidden="true" />
    </Link>
  );
}
