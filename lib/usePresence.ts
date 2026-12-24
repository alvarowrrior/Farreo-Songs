"use client";

import { useEffect, useState } from "react";

/** Sigue en pantalla `ms` después de cerrarse, para que se vea salir. */
export function usePresence(shown: boolean, ms: number) {
  const [present, setPresent] = useState(shown);
  if (shown && !present) setPresent(true);
  useEffect(() => {
    if (shown) return undefined;
    const timer = window.setTimeout(() => setPresent(false), ms);
    return () => window.clearTimeout(timer);
  }, [ms, shown]);
  return present;
}
