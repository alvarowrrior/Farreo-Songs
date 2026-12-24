"use client";

// Reloj fino para las letras: el reproductor solo avisa del tiempo cada
// ~250 ms (y en la APK, cuando llega el estado nativo), poco para iluminar
// palabras o latir al ritmo. Entre avisos se extrapola con la velocidad de
// reproduccion, sin re-renderizar React: el llamador recibe el tiempo en cada
// fotograma y toca el DOM directamente.

import { useEffect, useLayoutEffect, useRef } from "react";

/** Como mucho se extrapola esto mas alla del ultimo aviso (un tiron de red no dispara las letras). */
const MAX_EXTRAPOLATION_SEC = 0.6;

export interface LyricClockInput {
  /** Ultimo tiempo conocido de la cancion, en segundos. */
  time: number;
  playing: boolean;
  /** Velocidad de reproduccion (pitch); 1 = normal. */
  rate?: number;
}

/**
 * Llama a `onFrame(t)` en cada fotograma mientras suena (y una vez al pausar
 * o saltar), con el tiempo de la cancion extrapolado. Devuelve nada: el
 * llamador guarda lo que necesite en refs.
 */
export function useLyricClock({ time, playing, rate = 1 }: LyricClockInput, onFrame: (seconds: number) => void, enabled = true) {
  const base = useRef({ time, at: 0, playing, rate });
  const frameRef = useRef(onFrame);

  useEffect(() => {
    frameRef.current = onFrame;
  }, [onFrame]);

  // Cada aviso del reproductor fija un nuevo punto de partida. Antes de pintar: despues,
  // lo que tarde la pagina en pintar se sumaria como retraso.
  useLayoutEffect(() => {
    base.current = { time, at: performance.now(), playing, rate: rate > 0 ? rate : 1 };
    if (enabled) frameRef.current(time);
  }, [time, playing, rate, enabled]);

  useEffect(() => {
    if (!enabled || !playing) return;
    let id = 0;
    const tick = () => {
      const b = base.current;
      const ahead = Math.min(MAX_EXTRAPOLATION_SEC, Math.max(0, (performance.now() - b.at) / 1000) * b.rate);
      frameRef.current(b.time + (b.playing ? ahead : 0));
      id = window.requestAnimationFrame(tick);
    };
    id = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(id);
  }, [enabled, playing]);
}

/** Indice del ultimo elemento <= t en una lista ordenada (o -1). */
export function lastAtOrBefore(sorted: number[], t: number) {
  let lo = 0;
  let hi = sorted.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}
