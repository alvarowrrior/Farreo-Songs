"use client";

// El rediseño es la interfaz de todos. El servidor aún pinta la anterior, así que el primer
// render tiene que coincidir con ella: hasta que React arranca, la tapa lib/previewBoot.ts.

import { useSyncExternalStore } from "react";

export const isPreviewOn = (): boolean => typeof window !== "undefined";

const subscribe = () => () => undefined;

export function usePreview(): boolean {
  return useSyncExternalStore(subscribe, isPreviewOn, () => false);
}
