"use client";

// Cuenta las veces que alguien pone una canción a propósito (una portada, una
// fila, el buscador…). El paso automático a la siguiente de la cola no cuenta.

import { useSyncExternalStore } from "react";

let picks = 0;
const listeners = new Set<() => void>();

export function notePick() {
  picks += 1;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const usePlayPicks = () => useSyncExternalStore(subscribe, () => picks, () => 0);
