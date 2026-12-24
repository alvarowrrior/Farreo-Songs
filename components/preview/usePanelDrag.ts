"use client";

import { useRef, type DragEvent, type MouseEvent, type PointerEvent } from "react";

const CLOSE_AT = 110;
const FLICK = 0.5;

/**
 * Cierra el panel derecho arrastrándolo hacia su borde. Los manejadores van en el contenedor;
 * se puede tirar de lo que lleve `data-panel-grip` o esté dentro, salvo enlaces y botones.
 */
export function usePanelDrag(onClose: () => void) {
  const drag = useRef<{ id: number; x: number; dx: number; at: number; speed: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  const end = (event: PointerEvent<HTMLElement>, cancelled = false) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    drag.current = null;
    if (!state.moved) return;
    // Al soltar vuelve la transición, que sigue desde donde se ha dejado.
    event.currentTarget.removeAttribute("data-dragging");
    event.currentTarget.style.removeProperty("--panel-x");
    if (!cancelled && (state.dx > CLOSE_AT || (state.dx > 48 && state.speed > FLICK && event.timeStamp - state.at < 80))) onClose();
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      dragged.current = false;
      const target = event.target as HTMLElement;
      if (event.button !== 0 || !target.closest("[data-panel-grip]") || target.closest("a, button:not([data-panel-grip])")) return;
      drag.current = { id: event.pointerId, x: event.clientX, dx: 0, at: event.timeStamp, speed: 0, moved: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const state = drag.current;
      if (!state || state.id !== event.pointerId) return;
      const dx = event.clientX - state.x;
      if (!state.moved) {
        if (Math.abs(dx) < 6) return;
        state.moved = dragged.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.setAttribute("data-dragging", "");
      }
      state.speed = (dx - state.dx) / Math.max(1, event.timeStamp - state.at);
      state.dx = dx;
      state.at = event.timeStamp;
      event.currentTarget.style.setProperty("--panel-x", `${Math.max(0, dx)}px`);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => end(event),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, true),
    // El clic que sigue a un arrastre no cuenta.
    onClickCapture: (event: MouseEvent) => {
      if (!dragged.current) return;
      dragged.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onDragStart: (event: DragEvent<HTMLElement>) => { if ((event.target as HTMLElement).tagName === "IMG") event.preventDefault(); },
  };
}
