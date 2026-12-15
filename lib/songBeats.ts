"use client";

// Golpes (beats) de la cancion que suena, para el efecto experimental de las
// letras al ritmo. Salen del chart de Ritmo si la cancion ya se analizo para
// el juego (beatsMs: tiempos reales, siguen los cambios de tempo entre
// secciones). Solo se lee (GET): nunca se pide generar un chart por esto.

import { useEffect, useState } from "react";
import { getRitmoChart } from "@/lib/ritmoCharts";

const known = new Map<string, number[] | null>();

/** Tiempos de los golpes en segundos (ordenados), o null si no se conocen. */
export function useSongBeats(songId: string | null | undefined, enabled = true): number[] | null {
  const [beats, setBeats] = useState<{ id: string; value: number[] | null } | null>(null);

  useEffect(() => {
    if (!songId || !enabled) return;
    if (known.has(songId)) return;
    const controller = new AbortController();
    void getRitmoChart(songId, controller.signal)
      .then((state) => {
        const value = state.status === "ready" && state.chart.beatsMs?.length > 8 ? state.chart.beatsMs.map((ms) => ms / 1000) : null;
        // Sin chart todavia no se recuerda: en la proxima escucha se vuelve a mirar.
        if (value) known.set(songId, value);
        setBeats({ id: songId, value });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [songId, enabled]);

  if (!songId || !enabled) return null;
  if (known.has(songId)) return known.get(songId) ?? null;
  return beats?.id === songId ? beats.value : null;
}
