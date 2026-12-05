// Puntos de entrada al modo Ritmo desde cualquier parte de Farreo.
// Los menus de cancion no conocen el juego: solo lanzan este evento y
// components/ritmo/RitmoHost.tsx (montado en AppShell) hace el resto.

import type { RitmoDifficulty } from "@/lib/ritmoCharts";

export interface RitmoSong {
  id: string;
  name: string;
  url?: string | null;
  iconUrl?: string | null;
  /** Velocidad (pitch) con la que se juega; 1 = original. */
  rate?: number;
}

export const RITMO_CHOOSER_EVENT = "farreo:ritmo-chooser";
export const RITMO_PLAY_EVENT = "farreo:ritmo-play";
export const RITMO_ROOM_EVENT = "farreo:ritmo-room";

/** Sala creada en /ritmo: varias canciones con los mismos ajustes. */
export interface RitmoRoom {
  /** Lo que suena: «Playlist · Nombre», «Álbum · Nombre» o la cancion. */
  title: string;
  songs: RitmoSong[];
  difficulty: RitmoDifficulty;
  noFail: boolean;
  /** Vidas para toda la sala (con muerte). 0 o ausente: cae al vaciarse la barra. */
  lives?: number;
}

/** Empieza una sala (de momento, individual). */
export function startRitmoRoom(room: RitmoRoom) {
  window.dispatchEvent(new CustomEvent<RitmoRoom>(RITMO_ROOM_EVENT, { detail: room }));
}

export interface RitmoChooserDetail {
  song: RitmoSong;
  x: number;
  y: number;
}

/** Abre el selector «Partida rápida / Modo avanzado» junto al menu. */
export function openRitmoChooser(detail: RitmoChooserDetail) {
  window.dispatchEvent(new CustomEvent<RitmoChooserDetail>(RITMO_CHOOSER_EVENT, { detail }));
}

/** Empieza directamente la partida individual de una cancion. */
export function playRitmoSong(song: RitmoSong) {
  window.dispatchEvent(new CustomEvent<RitmoSong>(RITMO_PLAY_EVENT, { detail: song }));
}

const CHOOSER_WIDTH = 200;

/**
 * Punto donde abrir el selector a partir de la opcion pulsada: a la derecha
 * de su menu, como un submenu; a la izquierda si no cabe.
 */
export function ritmoChooserPoint(item: Element): { x: number; y: number } {
  const menu = item.closest('.farreo-context-menu, .playlist-song-table__menu, [role="menu"]') ?? item;
  const box = menu.getBoundingClientRect();
  const top = item.getBoundingClientRect().top;
  const right = box.right + 6;
  const x = right + CHOOSER_WIDTH <= window.innerWidth - 8 ? right : Math.max(8, box.left - 6 - CHOOSER_WIDTH);
  return { x, y: Math.max(8, top - 4) };
}

// Mientras hay una partida abierta el teclado (y las teclas multimedia) son
// del juego: el reproductor de Farreo no debe reaccionar a Espacio, etc.
const KEYBOARD_ATTR = "data-ritmo-keyboard";

export function setRitmoKeyboardOwner(active: boolean) {
  document.documentElement.toggleAttribute(KEYBOARD_ATTR, active);
}

// En partida se ocultan el reproductor principal y las barras de la derecha;
// en el lobby de una sala solo las barras de la derecha. Se hace con CSS
// (ver _ritmo-focus.scss) y se lleva la cuenta porque el lobby y la partida
// pueden pedirlo a la vez.
type RitmoFocusMode = "game" | "room";
const FOCUS_ATTRS: Record<RitmoFocusMode, string> = { game: "data-ritmo-focus", room: "data-ritmo-room" };
const focusHolders: Record<RitmoFocusMode, number> = { game: 0, room: 0 };

export function holdRitmoFocus(mode: RitmoFocusMode = "game") {
  focusHolders[mode] += 1;
  document.documentElement.setAttribute(FOCUS_ATTRS[mode], "");
  let released = false;
  return () => {
    if (released) return;
    released = true;
    focusHolders[mode] = Math.max(0, focusHolders[mode] - 1);
    if (focusHolders[mode] === 0) document.documentElement.removeAttribute(FOCUS_ATTRS[mode]);
  };
}

export function ritmoOwnsKeyboard() {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(KEYBOARD_ATTR);
}

export function ritmoAdvancedHref(songId: string) {
  return `/ritmo?song=${encodeURIComponent(songId)}`;
}
