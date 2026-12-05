// Puntos de entrada al modo Ritmo desde cualquier parte de Farreo.
// Los menus de cancion no conocen el juego: solo lanzan este evento y
// components/ritmo/RitmoHost.tsx (montado en AppShell) hace el resto.

export interface RitmoSong {
  id: string;
  name: string;
  url?: string | null;
  iconUrl?: string | null;
}

export const RITMO_CHOOSER_EVENT = "farreo:ritmo-chooser";
export const RITMO_PLAY_EVENT = "farreo:ritmo-play";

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

export function ritmoAdvancedHref(songId: string) {
  return `/ritmo?song=${encodeURIComponent(songId)}`;
}
