"use client";

// Escenario 3D de las letras gigantes: pone cada frase como una pared y mueve la cámara entre ellas
// (lib/lyricStage.ts). Los carteles son los de siempre (KineticLyrics.tsx): aquí solo se colocan.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLyricClock, type LyricClockInput } from "@/lib/lyricClock";
import { EYE, firstLit, inside, matrixOf, planPath, shotAt, type Path, type Shot, type StageCard } from "@/lib/lyricStage";
import styles from "./KineticLyrics.module.scss";

interface Box { width: number; height: number }
interface StageItem { key: string; card: StageCard }

/** Lo que tarda en rehacerse el escenario cuando cambia de tamaño (al abrir un panel); mientras, se escala entero. */
const SETTLE_MS = 600;
/** Aparece así al empezar y al saltar a otra parte de la canción: de una pared a otra lejana no hay viaje. */
const APPEAR_MS = 450;
const JUMP_SEC = 1.2;
/** Motas de polvo alrededor de cada pared: sin ellas, al volar entre dos no se nota que se avanza. */
const MOTES = 34;

/** Siempre las mismas para la misma pared. */
function* dice(seed: number) {
  let value = seed || 1;
  for (;;) {
    value = (value * 1664525 + 1013904223) >>> 0;
    yield value / 4294967296;
  }
}

function drawDust(canvas: HTMLCanvasElement, path: Path, cards: StageCard[], { view, index, gone, air }: Shot, unit: number) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#fff";
  for (let wall = Math.max(0, index - 2); wall <= Math.min(cards.length - 1, index + 1); wall += 1) {
    // Cada zona empalma con la siguiente cuando la cámara pasa de pared.
    const seen = air * (wall > index ? 0.5 * gone : wall === index ? 0.5 + 0.5 * gone : wall === index - 1 ? 1 - 0.4 * gone : 0.6 * (1 - gone));
    if (seen < 0.02) continue;
    const roll = dice(cards[wall].seed);
    const next = () => roll.next().value as number;
    for (let mote = 0; mote < MOTES; mote += 1) {
      const at: [number, number, number] = [next() * 3 - 1.5, next() * 1.8 - 0.9, next() * 2.4 - 1.5];
      const size = 0.0012 + next() * 0.0026;
      const [x, y, z] = inside(view, inside(path.walls[wall], { at, turn: [0, 0, 0, 1] })).at;
      if (z > -0.12) continue;
      const near = EYE / -z;
      context.globalAlpha = seen * Math.min(0.5, 0.2 * near) * Math.min(1, (-z - 0.12) * 3);
      context.beginPath();
      context.arc(width / 2 + x * near * unit, height / 2 + y * near * unit, Math.min(7, size * near * unit), 0, Math.PI * 2);
      context.fill();
    }
  }
}

export default function LyricStage<Item extends StageItem>({ live, items, box, time, playing, rate, children }: LyricClockInput & {
  /** Con `false` se queda quieto y se apaga: ya suena otra canción. */
  live: boolean;
  items: Item[];
  box: Box;
  /** El cartel de una frase, con el tamaño de las paredes. */
  children: (item: Item, size: Box) => ReactNode;
}) {
  const [size, setSize] = useState(box);
  useEffect(() => {
    if (size.width === box.width && size.height === box.height) return;
    const timer = window.setTimeout(() => setSize(box), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [box, size]);

  const cards = useMemo(() => items.map(({ card }) => card), [items]);
  const path = useMemo(() => planPath(cards, size.height / size.width), [cards, size]);
  const [at, setAt] = useState(0);
  const rig = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const dust = useRef<HTMLCanvasElement>(null);
  const walls = useRef(new Map<number, HTMLDivElement>());
  const last = useRef(0);
  const appear = useCallback(() => { rig.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APPEAR_MS, easing: "ease-out" }); }, []);
  useLayoutEffect(appear, [appear, size]);
  // Con otras frases, las filas pueden ser nuevas: se les vuelve a dar su luz.
  useLayoutEffect(() => { walls.current.forEach((wall) => { delete wall.dataset.light; }); }, [items, size]);
  const paint = useCallback((t: number) => {
    if (Math.abs(t - last.current) > JUMP_SEC) appear();
    last.current = t;
    const shot = shotAt(path, cards, t);
    setAt(shot.index);
    if (world.current) world.current.style.transform = `translateZ(${EYE * size.width}px) ${matrixOf(shot.view, size.width)}`;
    walls.current.forEach((wall, index) => {
      const light = (index > shot.index ? 0 : shot.light(index)).toFixed(3);
      if (wall.dataset.light === light) return;
      wall.dataset.light = light;
      wall.style.visibility = Number(light) < 0.01 ? "hidden" : "visible";
      // En las filas y no en la pared: con opacidad, un elemento deja de tener fondo para sus hijos.
      wall.querySelectorAll<HTMLElement>("[data-row]").forEach((row) => { row.style.opacity = light; });
    });
    if (dust.current) drawDust(dust.current, path, cards, shot, size.width);
  }, [appear, cards, path, size]);
  useLyricClock({ time, playing, rate }, paint, live);

  const fit = Math.min(box.width / size.width, box.height / size.height);
  const from = firstLit(path, Math.min(at, items.length - 1));
  return (
    <div ref={rig} className={styles.rig} data-gone={!live || undefined} style={{ perspective: EYE * size.width, scale: fit }}>
      <canvas ref={dust} className={styles.dust} width={Math.round(size.width * 2)} height={Math.round(size.height * 1.6)} />
      <div ref={world} className={styles.world}>
        {items.slice(from, at + 2).map((item, offset) => {
          const index = from + offset;
          return (
            <div
              key={`${item.key}-${size.width}-${size.height}`}
              className={styles.wall}
              style={{ transform: matrixOf(path.walls[index], size.width) }}
              ref={(node) => { if (!node) return; walls.current.set(index, node); return () => { walls.current.delete(index); }; }}
            >
              {children(item, size)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
