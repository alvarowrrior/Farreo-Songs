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

// Un dedo sobre la raya entre dos carriles pulsa los dos (por defecto). Si se
// desactiva, cada dedo pulsa solo el carril bajo su centro.
const MULTI_LANE_KEY = "farreo-ritmo-touch-multilane";
const multiLaneListeners = new Set<() => void>();
let multiLane: boolean | null = null;

export function getRitmoMultiLane() {
  if (typeof window === "undefined") return true;
  if (multiLane === null) {
    try {
      multiLane = localStorage.getItem(MULTI_LANE_KEY) !== "0";
    } catch {
      multiLane = true;
    }
  }
  return multiLane;
}

export function setRitmoMultiLane(value: boolean) {
  multiLane = value;
  try {
    localStorage.setItem(MULTI_LANE_KEY, value ? "1" : "0");
  } catch {
    /* sin almacenamiento */
  }
  multiLaneListeners.forEach((listener) => listener());
}

export function useRitmoMultiLane() {
  return useSyncExternalStore(
    (onChange) => {
      multiLaneListeners.add(onChange);
      return () => {
        multiLaneListeners.delete(onChange);
      };
    },
    getRitmoMultiLane,
    () => true,
  );
}

/** Radio del dedo en px CSS: el que da la pantalla, o uno tipico si no lo da. */
function fingerRadius(event: PointerEvent) {
  return event.pointerType === "touch" && event.width > 2 ? event.width / 2 : 0;
}

export const useRitmoTouch = () => useMedia(RITMO_TOUCH_QUERY);
export const useRitmoPhone = () => useMedia(RITMO_PHONE_QUERY);

/** Margen (fraccion del carril) antes de soltar un carril al deslizar: el temblor en la raya no corta notas largas. */
const SLIDE_SLACK = 0.12;

/**
 * Toques sobre el canvas del juego. El momento del toque se toma de
 * event.timeStamp, no del fotograma en que se procesa. Con la opcion de varios
 * carriles, un dedo entre dos carriles pulsa los dos. Al deslizar, el dedo
 * pulsa los carriles a los que llega y suelta los que deja atras (con margen);
 * subir o bajar por la pantalla no suelta nada.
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
    const fingers = new Map<number, number[]>();
    const held = [0, 0, 0, 0];

    /** Carriles bajo el dedo; con `slack`, los que aun cuentan como pulsados. */
    const lanesUnder = (engine: RhythmEngine, event: PointerEvent, y: number, slack = 0) => {
      const x = event.clientX - canvas.getBoundingClientRect().left;
      if (event.pointerType !== "mouse" && getRitmoMultiLane()) return engine.lanesAt(x, y, fingerRadius(event), slack);
      if (slack) return engine.lanesAt(x, y, Number.MIN_VALUE, 0); // su carril y un 15 % de margen
      const lane = engine.laneAt(x, y);
      return lane < 0 ? [] : [lane];
    };
    const pressLane = (engine: RhythmEngine, lane: number, event: PointerEvent) => {
      held[lane]++;
      engine.press(lane, Math.max(0, performance.now() - event.timeStamp));
    };
    const releaseLane = (lane: number) => {
      held[lane] = Math.max(0, held[lane] - 1);
      // Dos dedos en el mismo carril: se suelta al levantar el ultimo.
      if (held[lane] === 0) engines.current?.release(lane);
    };

    const down = (event: PointerEvent) => {
      const engine = engines.current;
      if (!engine || (event.pointerType === "mouse" && event.button !== 0)) return;
      // Cualquier toque cuenta como gesto para desbloquear el audio (salas que arrancan solas).
      engine.unlockAudio();
      const state = engine.state;
      if (state !== "playing" && state !== "countdown") return;
      const lanes = lanesUnder(engine, event, event.clientY - canvas.getBoundingClientRect().top);
      if (!lanes.length) return;
      event.preventDefault();
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        /* sin captura */
      }
      fingers.set(event.pointerId, lanes);
      for (const lane of lanes) pressLane(engine, lane, event);
    };
    const move = (event: PointerEvent) => {
      const current = fingers.get(event.pointerId);
      const engine = engines.current;
      if (!current || !engine) return;
      // Solo cuenta el movimiento lateral: la altura se fija dentro de la zona de toque.
      const y = canvas.getBoundingClientRect().height - 1;
      const reach = new Set(lanesUnder(engine, event, y, SLIDE_SLACK));
      const under = lanesUnder(engine, event, y);
      const kept = current.filter((lane) => reach.has(lane));
      const added = under.filter((lane) => !kept.includes(lane));
      if (kept.length === current.length && !added.length) return;
      for (const lane of current) if (!reach.has(lane)) releaseLane(lane);
      for (const lane of added) pressLane(engine, lane, event);
      fingers.set(event.pointerId, [...kept, ...added]);
    };
    const up = (event: PointerEvent) => {
      const lanes = fingers.get(event.pointerId);
      if (!lanes) return;
      fingers.delete(event.pointerId);
      lanes.forEach(releaseLane);
    };
    const block = (event: Event) => event.preventDefault();

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("lostpointercapture", up);
    canvas.addEventListener("contextmenu", block);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("lostpointercapture", up);
      canvas.removeEventListener("contextmenu", block);
      fingers.forEach((lanes) => lanes.forEach((lane) => engines.current?.release(lane)));
    };
  }, [canvasRef, engineRef, enabled]);
}
