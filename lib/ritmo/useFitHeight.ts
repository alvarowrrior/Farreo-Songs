"use client";

// Ajusta la altura de un contenedor al hueco visible que queda entre su borde
// superior y lo que haya fijo abajo (el reproductor de Farreo), para que la
// pagina no tenga que desplazarse y cada lista use su propio scroll.

import { useEffect, type RefObject } from "react";

const MIN_HEIGHT = 440;

function bottomInset(container: HTMLElement) {
  let bottom = window.innerHeight;
  const x = Math.min(window.innerWidth - 20, Math.max(20, container.getBoundingClientRect().left + container.clientWidth / 2));
  for (const node of document.elementsFromPoint(x, window.innerHeight - 3)) {
    if (container.contains(node)) continue;
    for (let el: Element | null = node; el && el !== document.body; el = el.parentElement) {
      const style = window.getComputedStyle(el);
      if (style.position === "fixed" || style.position === "sticky") {
        const top = el.getBoundingClientRect().top;
        // Solo barras de abajo (no capas que tapan toda la pantalla).
        if (top > window.innerHeight * 0.5) bottom = Math.min(bottom, top);
        break;
      }
    }
  }
  return bottom;
}

export function useFitHeight(ref: RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = el.getBoundingClientRect().top + window.scrollY;
        const height = Math.max(MIN_HEIGHT, Math.floor(bottomInset(el) - top));
        el.style.height = `${height}px`;
      });
    };
    fit();
    // El reproductor puede aparecer o cambiar de alto despues.
    const late = window.setTimeout(fit, 600);
    window.addEventListener("resize", fit);
    const observer = new ResizeObserver(fit);
    observer.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(late);
      window.removeEventListener("resize", fit);
      observer.disconnect();
      el.style.height = "";
    };
  }, [ref, enabled]);
}
