/**
 * Fundidos muy cortos al pausar y al seguir, para que la música no se corte en seco.
 * Van sobre el volumen del propio <audio>: Web Audio no está siempre conectado.
 */

const FADE_OUT_MS = 190;
const FADE_IN_MS = 240;
const STEP_MS = 12;

interface Fade { kind: "in" | "out"; timer: number; src: string }
const fades = new WeakMap<HTMLAudioElement, Fade>();

/** Ya se ha pedido la pausa, aunque el elemento siga sonando unas décimas. */
export const isFadingOut = (audio: HTMLAudioElement) => fades.get(audio)?.kind === "out";

/** Lo que suena de verdad para quien usa el botón: un fundido de salida ya cuenta como pausa. */
export const isAudible = (audio: HTMLAudioElement) => !audio.paused && !isFadingOut(audio);

export function cancelFade(audio: HTMLAudioElement) {
  const fade = fades.get(audio);
  if (fade) window.clearTimeout(fade.timer);
  fades.delete(audio);
}

/** Pone el volumen elegido; si hay un fundido en marcha, él mismo lo tendrá en cuenta. */
export function setChosenVolume(audio: HTMLAudioElement, volume: number) {
  if (!fades.has(audio)) audio.volume = volume;
}

/** Lleva el volumen de `from` a `to` (0–1, por encima del volumen elegido) y avisa al acabar. */
function ramp(audio: HTMLAudioElement, kind: Fade["kind"], from: number, to: number, ms: number, volume: () => number, done: () => void) {
  cancelFade(audio);
  const fade: Fade = { kind, timer: 0, src: audio.src };
  fades.set(audio, fade);
  const start = performance.now();
  const step = () => {
    // Otra canción en el mismo elemento, o alguien lo paró: aquí ya no hay nada que fundir.
    if (audio.src !== fade.src || audio.paused) {
      cancelFade(audio);
      audio.volume = volume();
      return;
    }
    const progress = Math.min(1, (performance.now() - start) / ms);
    const level = from + (to - from) * progress;
    const target = volume() * level * level;
    audio.volume = target;
    // En iPhone y iPad el volumen no se puede tocar: sin fundido, para o suena ya.
    if (progress < 1 && Math.abs(audio.volume - target) < 0.01) {
      fade.timer = window.setTimeout(step, STEP_MS);
      return;
    }
    fades.delete(audio);
    done();
  };
  step();
}

/** Por dónde va ahora el volumen respecto al elegido: un cambio de idea a medias sigue desde ahí. */
const levelNow = (audio: HTMLAudioElement, volume: number) => (volume > 0 ? Math.sqrt(Math.min(1, audio.volume / volume)) : 1);

export function fadeOutAndPause(audio: HTMLAudioElement, volume: () => number) {
  if (audio.paused || isFadingOut(audio)) return;
  // Con la pestaña oculta los temporizadores se frenan y la pausa llegaría tarde; a punto
  // de acabar, el fundido se cruzaría con el paso a la canción siguiente.
  if (document.hidden || audio.duration - audio.currentTime < 0.8) {
    cancelFade(audio);
    audio.pause();
    audio.volume = volume();
    return;
  }
  ramp(audio, "out", levelNow(audio, volume()), 0, FADE_OUT_MS, volume, () => {
    audio.pause();
    // El volumen vuelve cuando ya no queda sonido en el búfer; si no, se oiría un chasquido.
    window.setTimeout(() => { if (!fades.has(audio)) audio.volume = volume(); }, 80);
  });
}

export async function playWithFadeIn(audio: HTMLAudioElement, volume: () => number) {
  const rise = (from: number) => ramp(audio, "in", from, 1, FADE_IN_MS, volume, () => undefined);
  if (!audio.paused) {
    if (isFadingOut(audio)) rise(levelNow(audio, volume()));
    else setChosenVolume(audio, volume());
    return;
  }
  // Con la pestaña oculta y en silencio, el navegador frena los temporizadores: entra directa.
  if (document.hidden) {
    cancelFade(audio);
    audio.volume = volume();
    return audio.play();
  }
  cancelFade(audio);
  const waiting: Fade = { kind: "in", timer: 0, src: audio.src };
  fades.set(audio, waiting);
  audio.volume = 0;
  try {
    await audio.play();
  } catch (error) {
    if (fades.get(audio) === waiting) {
      fades.delete(audio);
      audio.volume = volume();
    }
    throw error;
  }
  if (fades.get(audio) === waiting) rise(0);
}
