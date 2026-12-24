"use client";

import { useEffect, useRef } from "react";

const MENUS = ".farreo-context-menu, .playlist-song-table__menu, [role='menu']";

/**
 * Un menú contextual es fijo: si se desplaza lo que tiene debajo, deja de señalar
 * a su canción, así que se cierra. No cuentan los de otras zonas (la letra que
 * avanza sola, el propio submenú) ni los que no llegan a mover el elemento.
 */
export function useCloseOnScroll(point: { x: number; y: number } | null, onClose: () => void) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const x = point?.x;
  const y = point?.y;

  useEffect(() => {
    if (x === undefined || y === undefined) return;
    const under = document.elementsFromPoint(x, y).find((node) => !node.closest(MENUS));
    const start = under?.getBoundingClientRect();
    const onScroll = ({ target }: Event) => {
      if (!under?.isConnected || !start) { closeRef.current(); return; }
      if (!(target instanceof Node) || !target.contains(under)) return;
      const now = under.getBoundingClientRect();
      if (Math.abs(now.top - start.top) > 4 || Math.abs(now.left - start.left) > 4) closeRef.current();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, [x, y]);
}
