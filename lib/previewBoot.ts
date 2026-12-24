/**
 * Va en <head> y corre antes de pintar nada. El servidor no sabe si la barra está abierta, qué
 * canción hay en el reproductor ni si es un móvil: con esta marca se ve la pantalla de carga
 * (styles/layout/_preview-boot.scss) hasta que React lo coloca, y nada se mueve a la vista.
 */
export const PREVIEW_BOOT = `if(!/^\\/(login|offline)/.test(location.pathname))document.documentElement.setAttribute("data-preview","")`;
