"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { RhythmEngine } from "@/lib/ritmo/engine";

// Ritmo en pantallas tactiles: pista en perspectiva y toques por columnas.
// Las reglas (ventanas de acierto, puntos, vidas) son las mismas que en PC.

/** Dispositivo tactil: se juega con la pista en perspectiva. */
export const RITMO_TOUCH_QUERY = "(pointer: coarse)";
/**
 * Movil o tablet: Ritmo a pantalla completa, sin las barras de escritorio y con
 * vuelta a Farreo. Cuenta cualquier pantalla tactil, una ventana estrecha o una
 * pantalla vertical de tablet (un PC casi nunca esta en vertical).
 */
export const RITMO_PHONE_QUERY = "(max-width: 767px), (pointer: coarse), (max-width: 1024px) and (orientation: portrait)";

function useMedia(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const useRitmoTouch = () => useMedia(RITMO_TOUCH_QUERY);
export const useRitmoPhone = () => useMedia(RITMO_PHONE_QUERY);

/**
 * Toques sobre el canvas del juego. Cada dedo queda fijado al carril donde
 * empezo (si se desliza no suelta la nota larga) y el momento del toque se toma
 * de event.timeStamp, no del fotograma en que se procesa.
 */
export function useRitmoLaneTouch(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  engineRef: RefObject<RhythmEngine | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled) return;
    // El motor puede recrearse: se lee siempre el actual, tambien al limpiar.
    const engines = engineRef;
    const fingers = new Map<number, number>();
    const held = [0, 0, 0, 0];

    const down = (event: PointerEvent) => {
      const engine = engines.current;
      if (!engine || (event.pointerType === "mouse" && event.button !== 0)) return;
      // Cualquier toque cuenta como gesto para desbloquear el audio (salas que arrancan solas).
      engine.unlockAudio();
      const state = engine.state;
      if (state !== "playing" && state !== "countdown") return;
      const rect = canvas.getBoundingClientRect();
      const lane = engine.laneAt(event.clientX - rect.left, event.clientY - rect.top);
      if (lane < 0) return;
      event.preventDefault();
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        /* sin captura */
      }
      fingers.set(event.pointerId, lane);
      held[lane]++;
      engine.press(lane, Math.max(0, performance.now() - event.timeStamp));
    };
    const up = (event: PointerEvent) => {
      const lane = fingers.get(event.pointerId);
      if (lane === undefined) return;
      fingers.delete(event.pointerId);
      held[lane] = Math.max(0, held[lane] - 1);
      // Dos dedos en el mismo carril: se suelta al levantar el ultimo.
      if (held[lane] === 0) engines.current?.release(lane);
    };
    const block = (event: Event) => event.preventDefault();

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("lostpointercapture", up);
    canvas.addEventListener("contextmenu", block);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("lostpointercapture", up);
      canvas.removeEventListener("contextmenu", block);
      fingers.forEach((lane) => engines.current?.release(lane));
    };
  }, [canvasRef, engineRef, enabled]);
}
