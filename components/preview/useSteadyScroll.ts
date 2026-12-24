"use client";

import { useEffect, type RefObject } from "react";

/**
 * Al abrir o cerrar un panel, una rejilla de portadas cambia de alto poco a poco. Aquí se
 * corrige el desplazamiento a la vez, antes de pintar, para que lo que se está mirando no se
 * vaya de la pantalla. El navegador no lo hace solo si lo que se anima es el margen de la página.
 */
export function useSteadyScroll(gridRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    let { width, height } = grid.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const before = { width, height };
      const box = grid.getBoundingClientRect();
      ({ width, height } = box);
      // Filtrar o ver más canciones cambia el alto, no el ancho: eso no se corrige.
      if (Math.abs(width - before.width) < 0.1 || before.height === 0) return;
      const grown = height - before.height;
      // Si la página encoge estando abajo del todo, el navegador ya la ha movido con ella.
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
      if (grown < 0 && atEnd) return;
      const seen = Math.min(1, Math.max(0, (window.innerHeight / 2 - box.top) / before.height));
      if (Math.abs(seen * grown) >= 0.1) window.scrollBy({ top: seen * grown, behavior: "instant" });
    });
    observer.observe(grid);
    return () => observer.disconnect();
  }, [gridRef]);
}
