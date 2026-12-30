"use client";

// Reloj fino para las letras: el reproductor solo avisa del tiempo cada
// ~250 ms (y en la APK, cuando llega el estado nativo), poco para iluminar
// palabras o latir al ritmo. Entre avisos se extrapola con la velocidad de
// reproduccion, sin re-renderizar React: el llamador recibe el tiempo en cada
// fotograma y toca el DOM directamente.

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

/** Como mucho se extrapola esto mas alla del ultimo aviso (un tiron de red no dispara las letras). */
const MAX_EXTRAPOLATION_SEC = 0.6;
/** Un aviso que llega un pelo por detras de lo ya pintado no hace retroceder la letra; mas que esto es un salto. */
const MAX_HOLD_SEC = 0.12;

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
  const painted = useRef(time);

  const paint = useCallback((t: number) => {
    const back = painted.current - t;
    if (!(back > 0 && back < MAX_HOLD_SEC)) painted.current = t;
    frameRef.current(painted.current);
  }, []);

  // En pausa no hay fotogramas: si cambia lo que toca pintar, se repinta aqui o se quedaria lo de antes hasta el play.
  useLayoutEffect(() => {
    if (frameRef.current === onFrame) return;
    frameRef.current = onFrame;
    if (enabled && !playing) onFrame(painted.current);
  }, [onFrame, enabled, playing]);

  // Cada aviso del reproductor fija un nuevo punto de partida. Antes de pintar: despues,
  // lo que tarde la pagina en pintar se sumaria como retraso.
  useLayoutEffect(() => {
    // Al apagarse conserva el ultimo tiempo bueno: aun puede quedar un fotograma pedido.
    if (!enabled) return;
    base.current = { time, at: performance.now(), playing, rate: rate > 0 ? rate : 1 };
    paint(time);
  }, [time, playing, rate, enabled, paint]);

  useEffect(() => {
    if (!enabled || !playing) return;
    let id = 0;
    const tick = () => {
      const b = base.current;
      const ahead = Math.min(MAX_EXTRAPOLATION_SEC, Math.max(0, (performance.now() - b.at) / 1000) * b.rate);
      paint(b.time + (b.playing ? ahead : 0));
      id = window.requestAnimationFrame(tick);
    };
    id = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(id);
  }, [enabled, playing, paint]);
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
