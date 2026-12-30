"use client";

// Las letras que se pintan en un lienzo propio: a tinta (lib/lyricInk.ts) y dentro de la máquina
// (lib/lyricCode.ts). Aquí se prepara el lienzo y se le da el tiempo de la canción.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { JetBrains_Mono, La_Belle_Aurore } from "next/font/google";
import { atlasFor, createCode } from "@/lib/codeView";
import { coverInk, type Rgb } from "@/lib/coverInk";
import { useLyricClock, type LyricClockInput } from "@/lib/lyricClock";
import type { CodeCard } from "@/lib/lyricCode";
import type { CardEffects } from "@/lib/lyricEffects";
import { createInk, planVerses, type InkRoom, type InkView } from "@/lib/lyricInk";
import styles from "./KineticLyrics.module.scss";

const hand = La_Belle_Aurore({ subsets: ["latin"], weight: "400", display: "swap", preload: false });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: "700", display: "swap", preload: false });
const PAPER = [1, 0.965, 0.91];

export type CanvasStyle = "ink" | "code";
interface CanvasItem { card: Omit<CodeCard, "held">; effects: CardEffects }

/** Deja listo lo que necesita cada estilo y devuelve cómo crear su lienzo. */
async function prepare(kind: CanvasStyle, items: CanvasItem[]): Promise<(canvas: HTMLCanvasElement, wash: Rgb) => InkView | null> {
  const family = (kind === "ink" ? hand : mono).style.fontFamily;
  await document.fonts.load(`${kind === "ink" ? 400 : 700} 40px ${family}`);
  if (kind === "ink") {
    const verses = planVerses(items.map(({ card }) => card));
    return (canvas, wash) => createInk(canvas, verses, family, { ink: PAPER, wash });
  }
  const cards = items.map(({ card, effects }) => ({ ...card, held: effects.held }));
  const atlas = await atlasFor(cards.flatMap(({ words }) => words.map(({ text }) => text)).join(""), family);
  return (canvas, wash) => createCode(canvas, cards, atlas, wash);
}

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
export function canPaint() {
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

export default function CanvasLyrics({ kind, live, items, cover, room: next, beat, time, playing, rate }: LyricClockInput & {
  kind: CanvasStyle;
  /** Con `false` se queda quieto y se apaga: ya suena otra canción. */
  live: boolean;
  items: CanvasItem[];
  cover?: string | null;
  room: InkRoom;
  /** Con cuánta fuerza golpea el bajo en cada momento (0-1). */
  beat?: (t: number) => number;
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

  const ready = useMemo(() => (typeof document === "undefined" ? null : prepare(kind, items)), [items, kind]);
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
    void Promise.all([coverInk(cover), ready]).then(([wash, create]) => {
      if (gone || !host.current) return;
      const made = create?.(canvas, wash);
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
  }, [cover, life, ready, room]);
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
    const force = beat?.(now.current);
    view.current?.ink.paint(now.current, force);
    leaving.current?.ink.paint(now.current, force);
  }, [beat, playing, rate, room]);
  useLyricClock({ time, playing, rate }, paint, live);

  // Mientras el hueco cambia de tamaño, la hoja se escala y se mueve entera con él.
  const [x, y, w, h] = room.box;
  const [, , wide, tall] = next.box;
  const scale = Math.min(wide / w, tall / h);
  const fit = moved ? `translate(${(wide - w * scale) / 2 + x - x * scale}px, ${(tall - h * scale) / 2 + y - y * scale}px) scale(${scale})` : undefined;
  return <div ref={host} className={styles.canvas} data-gone={!live || undefined} style={{ width: room.width, height: room.height, left: -x, top: -y, transform: fit }} />;
}
