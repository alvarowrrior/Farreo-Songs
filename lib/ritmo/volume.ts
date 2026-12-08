"use client";

// Volumen de la cancion en Ritmo (0-1), guardado en el navegador. El motor lo
// aplica con un GainNode; la barra del juego lo cambia con RitmoVolume.

import { useSyncExternalStore } from "react";

const KEY = "farreo-ritmo-volume";
/** Volumen mientras el usuario no elija otro. */
export const DEFAULT_RITMO_VOLUME = 0.5;
const listeners = new Set<(volume: number) => void>();
let current: number | null = null;

function read(): number {
  if (current !== null) return current;
  let value = DEFAULT_RITMO_VOLUME;
  try {
    const stored = Number(localStorage.getItem(KEY));
    if (localStorage.getItem(KEY) !== null && Number.isFinite(stored)) value = Math.min(1, Math.max(0, stored));
  } catch {
    /* sin almacenamiento */
  }
  current = value;
  return value;
}

export const getRitmoVolume = () => (typeof window === "undefined" ? DEFAULT_RITMO_VOLUME : read());

export function setRitmoVolume(volume: number) {
  current = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : DEFAULT_RITMO_VOLUME));
  try {
    localStorage.setItem(KEY, String(current));
  } catch {
    /* sin almacenamiento */
  }
  listeners.forEach((listener) => listener(current!));
}

export function onRitmoVolume(listener: (volume: number) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Ganancia que se aplica: curva cuadratica, que se nota pareja al oido. */
export const volumeGain = (volume: number) => volume * volume;

export function useRitmoVolume() {
  return useSyncExternalStore(onRitmoVolume, getRitmoVolume, () => DEFAULT_RITMO_VOLUME);
}
