"use client";

// Arrastrar una canción desde cualquier sitio hasta una cola. Quien la enseña solo pone
// `songDragProps`; el gesto entero (fantasma, destino, soltar) lo lleva SongDragLayer.
// Los destinos se marcan en el HTML:
//   data-song-drop="personal|radio|list"  zona donde se puede soltar
//   data-song-slot="id"                   cada fila, en orden
//   data-song-now                         aquí suena ya (con el nombre de la cola si va aparte)

import { useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";

export type SongZone = "personal" | "radio" | "list";

/** Dónde caería: el puesto entre las filas (`before`, la que quedaría detrás) o encima de lo que suena. */
export interface SongPlace { zone: SongZone; at: number | "now"; before: string | null }

export interface DraggedSong {
  track: MusicTrack;
  source: MusicPlaylistSource | null;
  /** Si lo que se enseña es solo un resumen, cómo conseguir la canción entera al soltarla. */
  resolve?: () => Promise<MusicTrack>;
  /** Lista propia: soltarla dentro la cambia de sitio. */
  reorder?: (before: string | null) => void;
}

interface SongDragState { song: DraggedSong | null; place: SongPlace | null; /** La cola se enseña sola mientras dura. */ peek: boolean }

const IDLE: SongDragState = { song: null, place: null, peek: false };
let state = IDLE;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function setSongDrag(change: Partial<SongDragState>) {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
}

export const useSongDrag = () => useSyncExternalStore(subscribe, () => state, () => IDLE);
/** Solo el puesto, y solo si es en esta zona: así una lista larga no se repinta por las demás. */
export const useSongPlace = (zone: SongZone) => useSyncExternalStore(subscribe, () => (state.place?.zone === zone ? state.place : null), () => null);

/** Raya de «aquí caería» para la fila `index` de `count`. */
export const dropLine = (place: SongPlace | null, index: number, count: number) => (
  place?.at === index ? "before" : place?.at === count && index === count - 1 ? "after" : undefined);

type Begin = (event: PointerEvent, song: DraggedSong) => void;
let begin: Begin | null = null;
/** La pone SongDragLayer. En el móvil no se monta, y arrastrar no hace nada. */
export function setSongDragHost(host: Begin | null) { begin = host; }

export function beginSongDrag(event: PointerEvent, song: DraggedSong) {
  // Con el dedo, arrastrar es desplazar la página y mantener pulsado abre el menú.
  if (event.button !== 0 || event.pointerType === "touch") return;
  if (event.target instanceof Element && event.target.closest("input, select, textarea")) return;
  begin?.(event, song);
}

/** Para poner en la fila o portada de una canción. */
export const songDragProps = (track: MusicTrack, source: MusicPlaylistSource | null = null, more?: Pick<DraggedSong, "resolve" | "reorder">) => ({
  onPointerDown: (event: ReactPointerEvent) => beginSongDrag(event.nativeEvent, { track, source, ...more }),
});
