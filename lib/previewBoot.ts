/**
 * Va en <head> y corre antes de pintar nada. El servidor manda todavía la interfaz anterior:
 * con esta marca, hasta que React arranca se ve la pantalla de carga del rediseño
 * (styles/layout/_preview-boot.scss) y no la versión vieja.
 */
export const PREVIEW_BOOT = `if(!/^\\/(login|offline)/.test(location.pathname))document.documentElement.setAttribute("data-preview","")`;
