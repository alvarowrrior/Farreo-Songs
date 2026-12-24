"use client";

// Pitch con el que se añaden canciones desde la página de la radio. Es una
// preferencia de este navegador: se conserva al recargar.

import { useSyncExternalStore } from "react";

const KEY = "farreo-radio-add-pitch-v1";
interface RadioPitch { random: boolean; pitch: number }
const DEFAULT: RadioPitch = { random: true, pitch: 1 };
const listeners = new Set<() => void>();
let cached: RadioPitch | null = null;

function read(): RadioPitch {
  if (cached) return cached;
  cached = DEFAULT;
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) || "null") as Partial<RadioPitch> | null;
    const pitch = Number(saved?.pitch);
    if (saved) cached = { random: saved.random !== false, pitch: pitch >= 0.5 && pitch <= 1.5 ? pitch : 1 };
  } catch {
    /* preferencia ilegible: vale la de siempre */
  }
  return cached;
}

export function setRadioPitch(change: Partial<RadioPitch>) {
  cached = { ...read(), ...change };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cached));
  } catch {
    /* sin espacio: dura hasta cerrar la pestaña */
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useRadioPitch = () => useSyncExternalStore(subscribe, read, () => DEFAULT);
