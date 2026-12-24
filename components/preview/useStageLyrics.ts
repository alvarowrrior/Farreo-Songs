"use client";

import { useEffect, type RefObject } from "react";

/** Mientras se ven las letras gigantes de este bloque, la línea del reproductor sobra. */
export function useStageLyrics(ref: RefObject<HTMLElement | null>, singing: boolean) {
  useEffect(() => {
    const stage = ref.current;
    if (!singing || !stage) return;
    const mark = (on: boolean) => document.documentElement.toggleAttribute("data-stage-lyrics", on);
    const observer = new IntersectionObserver(([entry]) => mark(entry.intersectionRatio > 0.35), { threshold: [0, 0.35, 0.7] });
    observer.observe(stage);
    return () => { observer.disconnect(); mark(false); };
  }, [ref, singing]);
}
