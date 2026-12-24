"use client";

// Por donde va DE VERDAD la cancion, para que la letra no se despegue de la voz.
// Los MP3 de Farreo son de bitrate variable y su indice de saltos es muy basto: tras
// un salto (mover la barra, recargar a media cancion, entrar en la radio) el navegador
// cree estar en un segundo y suena otro, hasta medio segundo antes. Aqui se compara lo
// que suena con el propio archivo y se da la diferencia. Una cancion que empieza desde
// el principio va clavada, asi que hasta el primer salto no se descarga ni se mide nada.

import { useEffect, useRef, useState, type RefObject } from "react";
import { loadSamples, SAMPLE_RATE } from "@/lib/songSamples";

/** Muestras por segundo con las que se compara: de sobra para acertar al milisegundo. */
const RATE = 2_000;
const WINDOW = 32_768;
const MAX_ERROR_SEC = 1.5;
const MIN_LIKENESS = 0.85;
const MAX_DURATION_SEC = 900;
/** Lo que tarda la ventana del analizador en llenarse solo con lo de despues del salto. */
const SETTLE_MS = 1_000;
/** Si no se reconoce (silencio, volumen a cero), se vuelve a probar cada vez mas espaciado. */
const MAX_RETRY_MS = 30_000;
/** En una pausa larga el navegador puede soltar el audio y volver con un salto por su cuenta. */
const LONG_PAUSE_MS = 30_000;
/** La correccion entra poco a poco, esto en cada aviso de tiempo (~250 ms): de golpe, la letra daria un tiron. */
const GLIDE_SEC = 0.045;

export interface AudioTap { context: AudioContext; source: AudioNode }

const probes = new WeakMap<AudioNode, AnalyserNode>();
let reference: { url: string; value: Promise<Float32Array | null> } | null = null;

/** Reduce la señal promediando; `count` muestras de salida contadas desde el final. */
function shrink(data: Float32Array, factor: number, count = Math.floor(data.length / factor)) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const from = Math.max(0, Math.round(data.length - (count - i) * factor));
    const to = Math.max(from + 1, Math.round(data.length - (count - i - 1) * factor));
    let sum = 0;
    for (let k = from; k < to; k += 1) sum += data[k];
    out[i] = sum / (to - from);
  }
  return out;
}

function loadReference(url: string) {
  if (reference?.url === url) return reference.value;
  const factor = SAMPLE_RATE / RATE;
  const value = loadSamples(url).then((samples) => samples && shrink(samples.subarray(0, Math.floor(samples.length / factor) * factor), factor));
  reference = { url, value };
  return value;
}

/** Segundos que hay que sumar a `position` para saber que suena; `null` si no se reconoce. */
export function findError(song: Float32Array, heard: Float32Array, position: number) {
  const n = heard.length;
  const end = Math.round(position * RATE);
  const reach = MAX_ERROR_SEC * RATE;
  let energy = 0;
  for (let i = 0; i < n; i += 1) energy += heard[i] * heard[i];
  if (energy / n < 1e-7) return null;
  let best = MIN_LIKENESS;
  let found: number | null = null;
  const from = Math.max(0, end - reach - n);
  const to = Math.min(song.length - n, end + reach - n);
  for (let at = from; at <= to; at += 1) {
    let cross = 0;
    let own = 0;
    for (let i = 0; i < n; i += 1) {
      cross += song[at + i] * heard[i];
      own += song[at + i] * song[at + i];
    }
    const likeness = cross / Math.sqrt(own * energy + 1e-12);
    if (likeness > best) { best = likeness; found = (at + n - end) / RATE; }
  }
  return found;
}

/** El error de lo que esta sonando ahora mismo; `null` si no se reconoce. */
function measure(audio: HTMLAudioElement, { context, source }: AudioTap, song: Float32Array) {
  let probe = probes.get(source);
  if (!probe) {
    probe = context.createAnalyser();
    probe.fftSize = WINDOW;
    source.connect(probe);
    probes.set(source, probe);
    return null; // recien puesto: todavia no ha oido nada
  }
  const data = new Float32Array(WINDOW);
  const position = audio.currentTime;
  probe.getFloatTimeDomainData(data);
  return findError(song, shrink(data, context.sampleRate / (RATE * audio.playbackRate)), position);
}

/** `offset`: segundos que sumar al tiempo del reproductor. El resto son avisos de lo que hace el <audio>. */
export function useLyricOffset({ audioRef, tap, trackKey, enabled, playing }: {
  audioRef: RefObject<HTMLAudioElement | null>;
  tap: (audio: HTMLAudioElement) => AudioTap | null;
  trackKey: string | undefined;
  enabled: boolean;
  playing: boolean;
}) {
  const [state, setState] = useState({ trackKey, offset: 0, goal: 0, jumps: 0 });
  // Otra cancion: empieza desde cero y sin error.
  if (state.trackKey !== trackKey) setState({ trackKey, offset: 0, goal: 0, jumps: 0 });
  const pausedAt = useRef(0);
  const [signals] = useState(() => {
    const jumped = () => setState((value) => ({ ...value, jumps: value.jumps + 1 }));
    return {
      // Al principio del todo no hay error posible.
      seeked: (position: number) => (position < 1 ? setState((value) => ({ ...value, offset: 0, goal: 0, jumps: 0 })) : jumped()),
      // Junto al tiempo nuevo y no por su cuenta: sumada a un tiempo de hace un rato, la letra retrocederia.
      ticked: () => setState((value) => {
        const left = value.goal - value.offset;
        if (!left) return value;
        return { ...value, offset: Math.abs(left) <= GLIDE_SEC ? value.goal : value.offset + Math.sign(left) * GLIDE_SEC };
      }),
      paused: () => { pausedAt.current = performance.now(); },
      resumed: () => {
        if (pausedAt.current && performance.now() - pausedAt.current > LONG_PAUSE_MS) jumped();
        pausedAt.current = 0;
      },
    };
  });
  const tapRef = useRef(tap);
  useEffect(() => { tapRef.current = tap; });

  // Una medida buena por salto basta: sonando seguido el error no cambia.
  const { jumps } = state;
  useEffect(() => {
    if (!enabled || !playing || !jumps) return;
    let timer = 0;
    let active = true;
    let wait = SETTLE_MS;
    const check = async () => {
      const audio = audioRef.current;
      if (!audio || audio.duration > MAX_DURATION_SEC) return;
      const source = document.hidden ? null : tapRef.current(audio);
      const song = source && await loadReference(audio.currentSrc);
      if (!active) return;
      const offset = song && measure(audio, source, song);
      if (typeof offset === "number") { setState((value) => ({ ...value, goal: offset })); return; }
      timer = window.setTimeout(() => void check(), wait);
      wait = Math.min(MAX_RETRY_MS, wait * 1.6);
    };
    timer = window.setTimeout(() => void check(), SETTLE_MS);
    return () => { active = false; window.clearTimeout(timer); };
  }, [audioRef, enabled, jumps, playing, trackKey]);

  return { offset: state.offset, ...signals };
}
