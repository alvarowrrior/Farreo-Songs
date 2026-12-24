"use client";

// Paneles que se abren desde sitios distintos: el buscador (Ctrl+K) y la cola.

import { useSyncExternalStore } from "react";

type Panel = "search" | "queue";
const open: Record<Panel, boolean> = { search: false, queue: false };
const listeners = new Set<() => void>();

export function setPanel(panel: Panel, value: boolean | ((current: boolean) => boolean)) {
  open[panel] = typeof value === "function" ? value(open[panel]) : value;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function usePanel(panel: Panel): boolean {
  return useSyncExternalStore(subscribe, () => open[panel], () => false);
}
