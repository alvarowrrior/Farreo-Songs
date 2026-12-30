"use client";

// Letras escritas a tinta para las canciones más relajadas. Aquí se prepara el lienzo y se le da el
// tiempo de la canción; la escritura y las manchas están en lib/lyricInk.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { La_Belle_Aurore } from "next/font/google";
import { coverInk } from "@/lib/coverInk";
import { useLyricClock, type LyricClockInput } from "@/lib/lyricClock";
import { createInk, planVerses, type InkCard, type InkRoom, type InkView } from "@/lib/lyricInk";
import styles from "./KineticLyrics.module.scss";

const hand = La_Belle_Aurore({ subsets: ["latin"], weight: "400", display: "swap", preload: false });
const PAPER = [1, 0.965, 0.91];

/** Lo que tarda en volver a escribirse cuando cambia de tamaño (al abrir un panel); mientras, se escala entero. */
const SETTLE_MS = 600;
const APPEAR_MS = 450;
const JUMP_SEC = 1.2;
/** Píxeles que se pintan como mucho en cada fotograma. */
const BUDGET = 3_200_000;
/** Píxeles por cada uno de la página: a 2 los bordes salen suaves en cualquier pantalla. Si el equipo no llega, se baja un escalón. */
const DENSITIES = [2, 1.4, 1, 0.75];
const SLOW_MS = 23;
const SAMPLE = 45;
/** Más desfase que este no se corrige poco a poco: es un salto. */
const DRIFT_SEC = 0.4;

let able: boolean | undefined;
export function canInk() {
  if (typeof document === "undefined") return false;
  if (able === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    able = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return able;
}

const densityOf = ({ width, height }: InkRoom, level: number) => Math.min(DENSITIES[level], Math.sqrt(BUDGET / Math.max(1, width * height)));

const remove = (view: { ink: InkView; canvas: HTMLCanvasElement } | null) => { view?.canvas.remove(); view?.ink.dispose(); };

export default function InkLyrics({ live, items, cover, room: next, time, playing, rate }: LyricClockInput & {
  /** Con `false` se queda quieto y se apaga: ya suena otra canción. */
  live: boolean;
  items: { card: InkCard }[];
  cover?: string | null;
  room: InkRoom;
}) {
  const host = useRef<HTMLDivElement>(null);
  // La hoja llena todo el escenario, no solo el hueco de la letra: así las manchas no se cortan.
  const [room, setRoom] = useState(next);
  const moved = JSON.stringify(room) !== JSON.stringify(next);
  useEffect(() => {
    if (!moved) return;
    const timer = window.setTimeout(() => setRoom(next), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [moved, next]);

  const verses = useMemo(() => planVerses(items.map(({ card }) => card)), [items]);
  const view = useRef<{ ink: InkView; canvas: HTMLCanvasElement } | null>(null);
  const leaving = useRef<typeof view.current>(null);
  const now = useRef(time);
  const frame = useRef(0);
  const gaps = useRef<number[]>([]);
  const level = useRef(0);
  // Cada vez que el navegador nos quita la tarjeta gráfica (pestañas abiertas mucho rato) se empieza con un lienzo nuevo.
  const [life, setLife] = useState(0);

  useEffect(() => {
    let gone = false;
    const canvas = document.createElement("canvas");
    const lost = () => { if (!gone) setLife((value) => value + 1); };
    // La letra se dibuja una vez por verso: hay que tenerla antes de empezar.
    void Promise.all([coverInk(cover), document.fonts.load(`40px ${hand.style.fontFamily}`)]).then(([wash]) => {
      if (gone || !host.current) return;
      const made = createInk(canvas, verses, hand.style.fontFamily, { ink: PAPER, wash });
      if (!made) return;
      made.resize(room, densityOf(room, level.current));
      made.paint(now.current);
      canvas.addEventListener("webglcontextlost", lost);
      host.current.append(canvas);
      // El de antes (otro tamaño, o la letra afinada con el audio) sigue pintando mientras se va, para que no se vean dos versos descuadrados.
      const last = view.current;
      remove(leaving.current);
      leaving.current = last;
      const clear = () => { if (leaving.current === last) { leaving.current = null; remove(last); } };
      last?.canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: APPEAR_MS / 2, easing: "ease-in", fill: "forwards" }).finished.then(clear, clear);
      canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APPEAR_MS, delay: last ? APPEAR_MS / 3 : 0, easing: "ease-out", fill: "backwards" });
      view.current = { ink: made, canvas };
    });
    return () => { gone = true; };
  }, [cover, life, room, verses]);
  useEffect(() => () => { [view, leaving].forEach((one) => { remove(one.current); one.current = null; }); }, []);

  const paint = useCallback((t: number) => {
    const at = Number(document.timeline.currentTime ?? performance.now());
    const gap = at - frame.current;
    frame.current = at;
    const off = t - now.current;
    if (Math.abs(off) > JUMP_SEC) host.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APPEAR_MS, easing: "ease-out" });
    if (!playing || Math.abs(off) > DRIFT_SEC) now.current = t;
    else if (gap > 0) {
      // Los avisos del reproductor llegan a saltitos, y con la cámara en marcha se notan: el tiempo
      // avanza al ritmo de la pantalla y el desfase se recupera poco a poco.
      const step = (gap / 1000) * (rate ?? 1);
      now.current += step + (off - step) * (1 - Math.exp(-gap / 350));
      gaps.current.push(gap);
      if (gaps.current.length >= SAMPLE) {
        const usual = gaps.current.sort((a, b) => a - b)[SAMPLE >> 1];
        gaps.current = [];
        if (usual > SLOW_MS && level.current < DENSITIES.length - 1) {
          level.current += 1;
          view.current?.ink.refine(densityOf(room, level.current));
        }
      }
    }
    view.current?.ink.paint(now.current);
    leaving.current?.ink.paint(now.current);
  }, [playing, rate, room]);
  useLyricClock({ time, playing, rate }, paint, live);

  // Mientras el hueco cambia de tamaño, la hoja se escala y se mueve entera con él.
  const [x, y, w, h] = room.box;
  const [, , wide, tall] = next.box;
  const scale = Math.min(wide / w, tall / h);
  const fit = moved ? `translate(${(wide - w * scale) / 2 + x - x * scale}px, ${(tall - h * scale) / 2 + y - y * scale}px) scale(${scale})` : undefined;
  return <div ref={host} className={styles.ink} data-gone={!live || undefined} style={{ width: room.width, height: room.height, left: -x, top: -y, transform: fit }} />;
}
