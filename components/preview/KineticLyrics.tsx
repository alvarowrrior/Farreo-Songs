"use client";

// Letras gigantes de fondo en el escenario de Inicio. Cada frase se compone como
// un cartel: filas que encajan al ancho, palabras de tamaños distintos y una
// entrada diferente. La palabra que suena va nítida; el resto, borroso.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useMusicPlayer, useMusicPlayerTime } from "@/components/MusicPlayerProvider";
import { lastAtOrBefore, useLyricClock } from "@/lib/lyricClock";
import { parseLyrics, type LyricCue } from "@/lib/lyrics";
import { holdWords, LONG_HOLD, type SungCue, type SungWord } from "@/lib/lyricHolds";
import { LINE, markItems, pickRows, SMALL, splitWords, type LayoutWord, type Row } from "@/lib/lyricLayout";
import { BY_COPY, BY_LETTER, planEffects, type CardEffects, type EffectCard, type HeldWord, type Stretch } from "@/lib/lyricEffects";
import { hitLevel, useSongHits } from "@/lib/songHits";
import { pickStyle, type LyricStyle } from "@/lib/lyricStage";
import type { Rush } from "@/lib/lyricRush";
import type { InkRoom } from "@/lib/lyricInk";
import CanvasLyrics, { canPaint, type CanvasStyle } from "./CanvasLyrics";
import LyricStage from "./LyricStage";
import styles from "./KineticLyrics.module.scss";

interface Card extends EffectCard {
  words: (SungWord & LayoutWord)[];
  id: string;
  seed: number;
  /** Se entiende sola: no es un trozo de una frase que sigue en otro cartel. */
  whole: boolean;
}
/** Un cartel con lo suyo: sigue entero aunque la canción ya sea otra. */
interface Item {
  key: string;
  track: string;
  card: Card;
  effects: CardEffects;
}
/** Dónde va cada vocal repetida, en em desde la vocal de la palabra. `tail`: detrás de ella cabe el final de la palabra. */
interface Slot {
  x: number;
  line: number;
  tail: boolean;
  /** Su tamaño: menos de 1 si la voz se apaga. */
  size: number;
}
interface Plan {
  rows: PlacedRow[];
  /** Dónde sale cada vocal de las palabras que se alargan, en el orden de `effects.held`. */
  holds: Hold[];
  /** Alto de las filas y de cada línea de más, en px. */
  height: number;
  line: number;
}
interface Hold {
  held: HeldWord;
  parts: Part[];
}
/** Una de sus vocales largas. */
interface Part {
  stretch: Stretch;
  slots: Slot[];
  /** Lo que ocupa cada vocal, en em. */
  step: number;
  /** Lo que ocupan las letras de detrás, en em. */
  after: number;
}
interface PlacedRow {
  cells: Row;
  size: number;
  align: string;
  echo?: boolean;
}


const LEAD = 0.1;
/** Lo que sigue encendida la última palabra de una pared. */
const WALL_HOLD = 0.35;
const HOLD = 1.4;
/** Lo que se tarda en quitar una frase ya apagada: la salida más larga y un margen. */
const LEAVE_MS = 1300;
/** Lo mismo con el escenario 3D al cambiar de canción (.rig[data-gone] en el SCSS). */
const STAGE_LEAVE_MS = 700;
/** Fotogramas y tiempo seguidos sin que cambie el hueco para darlo por quieto. */
const STILL_FRAMES = 10;
const STILL_MS = 120;
const TRACKING = -0.045;
const SCENES = ["rise", "zoom", "sides", "tilt"];
const ALIGNS = ["flex-start", "center", "flex-end"];

const hash = (text: string) => {
  let value = 7;
  for (let i = 0; i < text.length; i += 1) value = (value * 31 + text.charCodeAt(i)) >>> 0;
  return value;
};

/** Lo que lleva detrás una palabra: 2 si acaba una frase, 1 si es una coma o parecido. */
const stopOf = (text: string) => (/[.!?…][»"”)\]]*$/.test(text) ? 2 : /[,;:)\]][»"”]*$/.test(text) ? 1 : 0);
/** Letras de más que cuenta una última palabra que va a seguir en otras líneas. */
const RUN_LETTERS = 8;

function toCards(cues: SungCue[]): Card[] {
  return cues.flatMap((cue) => {
    const words = markItems(cue.words
      .map((word) => {
        const opens = /^[«"“(\[]*/.exec(word.text)![0].length;
        return { ...word, stop: stopOf(word.text), text: word.text.slice(opens).replace(/[,.;:»"”)\]]+$/, ""), vowel: word.vowel === undefined ? undefined : word.vowel - opens, first: word.first && { ...word.first, vowel: word.first.vowel - opens } };
      })
      .filter((word) => word.text));
    const held = words.at(-1)?.held;
    return splitWords(words, held && held[1] - held[0] >= LONG_HOLD ? RUN_LETTERS : 0).map(([from, to], part, parts) => {
      const chunk = words.slice(from, to);
      return { id: `${cue.id}-${part}`, words: chunk, line: cue.text, last: part === parts.length - 1, whole: parts.length === 1 || chunk[chunk.length - 1].stop === 2, timed: cue.timed, start: chunk[0].start, end: chunk[chunk.length - 1].end, seed: hash(`${cue.id}${chunk[0].text}${part}`) };
    });
  });
}

const CLOSE = 0.45;
const smooth = (value: number) => { const x = Math.min(1, Math.max(0, value)); return x * x * (3 - 2 * x); };
/** Con dos vocales largas en la palabra, a cada una le toca menos rato: salen más deprisa. */
const PAIR_PACE = 2;
/** Cuánto se ha abierto una vocal (0-1): no para mientras dura la nota y, al soltar la palabra, vuelve suave. */
function openness(t: number, { stretches, runs }: HeldWord, { start, end, written }: Stretch) {
  const sung = Math.max(0, Math.min(t, end) - start) * (stretches.length > 1 ? PAIR_PACE : 1);
  // Las que ya están escritas salen todas, dure lo que dure la nota.
  const reach = written ? Math.min(1, sung / ((end - start) * 0.85)) : Math.min(1.1, Math.log1p(1.4 * sung) / Math.log1p(1.4 * 4));
  return reach * (runs ? 1 : 1 - smooth((t - stretches[stretches.length - 1].end) / CLOSE));
}

/** Aire entre vocales repetidas: tan juntas como las demás letras, una «I» tras otra es una mancha. */
const COPY_GAP = 0.035;
/** Cuánto ha salido ya cada vocal repetida (0-1): de una en una. */
const copiesOut = (open: number, count: number) => Array.from({ length: count }, (_, index) => smooth(open * (count + 0.4) - index));
const sumOf = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
/** Lo que avanza una letra dentro de la palabra (`measure` deja un margen al final). */
const advance = (text: string, measure: (text: string) => number) => (text ? measure(text) - 0.04 : 0);

/** Cada cuánto sale una vocal en una nota muy larga, y cuántas líneas de más puede llenar. */
const RUN_STEP = 0.32;
const RUN_LINES = 3;
/** Lo más que se aleja el cartel para que quepan; si aún falta sitio, lo de arriba se pierde por el borde. */
const RUN_ZOOM = 0.7;
/** Y lo que se levanta además del margen de siempre. */
const RUN_FLOOR = 0.08;

/** Lo que encoge la última vocal cuando la voz se apaga del todo. */
const FADE_SIZE = 0.62;

const widthOf = (letters: string[], measure: (text: string) => number) => letters.reduce((sum, letter) => sum + advance(letter, measure), 0);

function toPart(held: HeldWord, stretch: Stretch, room: number, measure: (text: string) => number, extra: number): Part {
  const letters = Array.from(held.text);
  const step = advance(letters[stretch.vowel], measure) + COPY_GAP;
  const after = widthOf(letters.slice(stretch.vowel + 1), measure);
  const long = held.runs && stretch === held.stretches[held.stretches.length - 1];
  // Las que de verdad van a salir: con ellas se reparte lo que encoge.
  const shown = long ? Math.max(stretch.copies, Math.round((stretch.end - stretch.start) / RUN_STEP)) : Math.max(1, Math.round(sumOf(copiesOut(openness(stretch.end, held, stretch), stretch.copies))));
  const sizeOf = (index: number) => 1 - stretch.fade * FADE_SIZE * Math.min(1, (index + 1) / shown);
  const slots: Slot[] = [];
  if (!long) {
    for (let x = step; slots.length < stretch.copies;) {
      const size = sizeOf(slots.length);
      slots.push({ x, line: 0, tail: true, size });
      x += step * size;
    }
    return { stretch, slots, step, after };
  }
  const before = widthOf(letters.slice(0, stretch.vowel), measure) + extra;
  let x = step;
  let line = 0;
  while (slots.length < shown) {
    const size = sizeOf(slots.length);
    if (before + x + step * size > room) {
      if (line === RUN_LINES) break;
      line += 1;
      x = -before;
    }
    slots.push({ x, line, tail: before + x + (step + after) * size <= room, size });
    x += step * size;
  }
  // Ni un final que no cabe ni una vocal suelta en la última línea.
  for (let last = slots.length - 1; last > 0 && (!slots[last].tail || (slots[last].line > slots[last - 1].line && slots[last - 1].tail)); last -= 1) slots.pop();
  return { stretch, slots, step, after };
}

/** Cómo está una vocal larga en cada momento: cuánto ha salido cada copia, dónde va lo que sigue (`x`), a qué tamaño y cuántas líneas de más hay. */
function pose(held: HeldWord, { stretch, slots, step }: Part, t: number) {
  // Lo que se mueve lo de detrás cuando ya ha salido una copia.
  const pushOf = (slot?: Slot) => (slot ? slot.x + step * (slot.size - 1) : 0);
  if (!held.runs || stretch !== held.stretches[held.stretches.length - 1]) {
    const parts = copiesOut(openness(t, held, stretch), slots.length);
    const size = 1 + sumOf(parts.map((part, index) => part * (slots[index].size - (slots[index - 1]?.size ?? 1))));
    return { parts, x: sumOf(parts.map((part, index) => part * (pushOf(slots[index]) - pushOf(slots[index - 1])))), size, line: 0, tail: 1, lines: 0 };
  }
  // No se recoge al acabar la nota: se va entera con su cartel.
  const every = (stretch.end - stretch.start) / slots.length;
  const since = (index: number) => t - stretch.start - index * every;
  const parts = slots.map((_, index) => smooth(since(index) / Math.min(every, 0.45)));
  const lines = sumOf(slots.map((slot, index) => (slot.line > (slots[index - 1]?.line ?? 0) ? smooth((since(index) + 0.3) / 0.7) : 0)));
  const at = parts.findLastIndex((part) => part > 0);
  if (at < 0) return { parts, x: 0, size: 1, line: 0, tail: 1, lines };
  const now = slots[at];
  const last = slots[at - 1];
  const [lastLine, lastTail, lastSize] = last ? [last.line, last.tail, last.size] : [0, true, 1];
  const part = parts[at];
  if (now.line === lastLine) return { parts, x: pushOf(last) + (pushOf(now) - pushOf(last)) * part, size: lastSize + (now.size - lastSize) * part, line: now.line, tail: (lastTail ? 1 - part : 0) + (now.tail ? part : 0), lines };
  // Al cambiar de línea, el final se apaga arriba y se enciende abajo.
  return part < 0.5 ? { parts, x: pushOf(last), size: lastSize, line: lastLine, tail: lastTail ? 1 - part * 2 : 0, lines } : { parts, x: pushOf(now), size: now.size, line: now.line, tail: now.tail ? part * 2 - 1 : 0, lines };
}

/** Sitio libre por debajo, donde el fondo se funde y en el móvil asoma la portada. */
const FLOOR = 0.1;
/** Aire a los lados: el cartel va girado y crece un poco mientras dura. */
const SIDES = 0.95;

/** Lo que crece una palabra con sus vocales, sin contar las que siguen en otras líneas. */
const growthOf = (word: HeldWord, stretches: Stretch[], measure: (text: string) => number) => sumOf(stretches.map((stretch) => {
  const part = toPart({ ...word, runs: false }, stretch, Infinity, measure, 0);
  return pose({ ...word, runs: false }, part, stretch.end).x;
}));

/** El reparto de una frase en un pasillo (lib/rushScenes.ts): filas sueltas, cada una con su movimiento. */
function placeRush({ card, effects }: Item, rush: Rush, index: number, width: number, height: number, measure: (text: string) => number): Plan {
  // Aquí nada sigue en otras líneas: no hay dónde.
  const held = effects.held.map((word) => ({ ...word, runs: false }));
  const widths = card.words.map((word, at) => {
    const long = held.find((one) => one.index === at);
    // Las letras se juntan lo mismo a cualquier tamaño: en grande, casi nada. Aquí cada palabra va suelta y tiene que caber de verdad.
    const real = -word.text.length * TRACKING;
    return real + (long ? measure(long.text) + growthOf(long, long.stretches, measure) : measure(word.text));
  });
  return {
    rows: rush.lay(index, card.words, widths, { width, height, seed: card.seed }).map(({ row, size }) => ({ cells: row, size, align: "center" })),
    holds: held.map((word) => ({ held: word, parts: word.stretches.map((stretch) => toPart(word, stretch, Infinity, measure, 0)) })),
    height: 0, line: 0,
  };
}

function place(item: Item, width: number, height: number, measure: (text: string) => number): Plan {
  const { card, effects: { held } } = item;
  const growth = (word: HeldWord, stretches: Stretch[]) => growthOf(word, stretches, measure);
  const runs = held.some((word) => word.runs);
  // A la que se alarga se le guarda el sitio: al crecer llena la fila en vez de salirse.
  const wordWidth = (index: number) => {
    const long = held.find((word) => word.index === index);
    if (!long) return measure(card.words[index].text);
    if (!long.runs) return measure(long.text) + growth(long, long.stretches);
    return measure(long.text) + growth(long, long.stretches.slice(0, -1)) + 3 * (advance(Array.from(long.text)[long.stretches[long.stretches.length - 1].vowel], measure) + COPY_GAP);
  };
  const widths = card.words.map((_, index) => wordWidth(index));
  // La que sigue en otras líneas va sola en su fila y empieza por la izquierda, como un texto.
  const picked = pickRows(card.words, { width, height, limit: Math.min(height * 0.5, width * 0.4), widths, lastAlone: runs, seed: card.seed });
  const rows = picked.map(({ row, size }, index): PlacedRow => ({ cells: row, size, align: ALIGNS[runs && index === picked.length - 1 ? 0 : (card.seed + index) % 3] }));
  // Frases de una o dos palabras: se repiten como un eco hasta llenar el fondo. Un trozo de una más larga no: se leería dos veces en medio de la frase.
  let filled = rows.reduce((sum, row) => sum + row.size * LINE, 0);
  const { size } = rows[rows.length - 1];
  const plan: Plan = { rows, holds: held.map((word) => ({ held: word, parts: word.stretches.map((stretch) => toPart(word, stretch, width / size, measure, growth(word, word.stretches.slice(0, -1)))) })), height: filled, line: size * LINE };
  if (runs) return plan;
  for (let copy = 0; card.words.length <= 2 && card.whole && copy < 4 && filled < height; copy += 1) {
    const source = rows[copy % 2 === 0 ? rows.length - 1 : 0];
    const echo = { ...source, echo: true };
    if (copy % 2 === 0) rows.push(echo); else rows.unshift(echo);
    filled += source.size * LINE;
  }
  return plan;
}

/** Lo que se aparta cada celda de una fila, en px, para hacer sitio a las vocales de las demás. `grown`: lo que ha crecido cada palabra, en em. */
function makeRoom({ cells, size, align }: PlacedRow, grown: Map<number, number>) {
  const anchor = ALIGNS.indexOf(align) / 2;
  const grew = cells.map((cell) => Math.max(...cell.map((index) => grown.get(index) ?? 0)) * size * (cell.length > 1 ? SMALL : 1));
  return cells.map((_, cell) => grew.reduce((sum, width, other) => sum + (other === cell ? 0 : other < cell ? width * (1 - anchor) : -width * anchor), 0));
}

/** El texto suelto en letras; `--c` es lo lejos que está cada una del centro de la palabra. */
const spread = (text: string) => Array.from(text.normalize("NFC")).map((letter, index, all) => (
  <u key={index} style={{ "--n": index, "--c": index - (all.length - 1) / 2 } as CSSProperties}>{letter}</u>
));

/** Las letras de una palabra que repite sus vocales: las copias salen de detrás y empujan lo que sigue. `anchor`: el lado de la fila que no se mueve (0 izquierda, 1 derecha). */
function repeatVowels({ held, parts }: Hold, anchor: number, measure: (text: string) => number) {
  const letters = Array.from(held.text);
  const last = parts[parts.length - 1].stretch.vowel;
  return letters.map((letter, index) => {
    const pushes = parts.flatMap(({ stretch }, part) => (index > stretch.vowel ? [`var(--go${part}, 0)`] : []));
    const after = index > last;
    // Si la voz se apaga, lo de detrás encoge y se junta con ello.
    if (after) pushes.push(`(var(--size, 1) - 1) * ${widthOf(letters.slice(last + 1, index), measure).toFixed(3)}`);
    const own = parts.findIndex(({ stretch }) => stretch.vowel === index);
    return (
      <u key={index} style={{ "--n": index, "--c": index - (letters.length - 1) / 2, "--shift": `calc(${[...pushes, `var(--grown, 0) * ${-anchor}`].join(" + ")})`, "--after": after ? 1 : 0, "--big": after ? "var(--size, 1)" : 1 } as CSSProperties}>
        {letter}
        {parts[own]?.slots.map(({ x, line, size }, copy, slots) => (
          <s key={copy} style={{ "--in": `var(--p${own}-${copy}, 0)`, "--x": x.toFixed(3), "--y": line * LINE, "--from": (parts[own].step * size).toFixed(3), "--big": size.toFixed(3), zIndex: -1 - copy, "--dim": (1 - ((copy + 1) * (held.runs ? 0.4 : 0.6)) / slots.length) * (0.5 + size / 2) } as CSSProperties}>
            {letter.normalize("NFD").replace(/[\u0300-\u036f]/g, "")}
          </s>
        ))}
      </u>
    );
  });
}

/** El escenario de una canción: a tinta o en 3D. */
interface Scene { key: string; items: Item[]; canvas: CanvasStyle | null; cover?: string | null }

const CardView = memo(function CardView({ item, width, height, measure, active, wall = false, rush, index = 0, time, playing, rate, onGone }: {
  item: Item; width: number; height: number; measure: (text: string) => number; active: boolean; time: number; playing: boolean; rate: number;
  /** Es una pared del escenario 3D: ni se mueve sola ni se va. */
  wall?: boolean;
  /** Va por un pasillo, y qué frase es. */
  rush?: Rush;
  index?: number;
  onGone?: (key: string) => void;
}) {
  const { key, card, effects: planned } = item;
  // En un pasillo las palabras ya tienen su forma de llegar: dos a la vez se estorban.
  const effects = useMemo(() => (rush ? { ...planned, word: undefined } : planned), [planned, rush]);
  const nodes = useRef<(HTMLSpanElement | null)[]>([]);
  const body = useRef<HTMLDivElement>(null);
  // La composición es la del hueco en que nació: si cambia de tamaño (al abrir un panel),
  // el cartel escala entero en vez de recolocar las palabras en cada fotograma.
  const [born] = useState({ width, height });
  const room = born.height * (1 - FLOOR);
  const plan = useMemo(() => (rush ? placeRush(item, rush, index, born.width, born.height, measure) : place(item, born.width * SIDES, room, measure)), [born, index, item, measure, room, rush]);
  const paint = useCallback((t: number) => {
    const sung = lastAtOrBefore(card.words.map((word) => word.start - LEAD), t);
    // Al saltar a otra parte de la canción, el cartel se va tal como estaba.
    if (!wall && (sung < 0 || t > card.end + HOLD)) return;
    const now = wall && t > card.end + WALL_HOLD ? card.words.length : sung;
    nodes.current.forEach((node, index) => {
      const state = index < now ? "sung" : index === now ? "now" : "next";
      if (!node) return;
      if (node.dataset.state !== state) {
        // Solo si le llega su turno: al saltar por la canción, lo ya cantado aparece quieto.
        if (state === "now" && effects.word?.index === index) node.dataset.hit = "";
        else if (state === "next") delete node.dataset.hit;
        node.dataset.state = state;
      }
      if (node.dataset.hit === "" && effects.word && t > card.words[index].start + effects.word.seconds) delete node.dataset.hit;
    });
    const grown = new Map<number, number>();
    plan.holds.forEach(({ held, parts }) => {
      const { index, runs, stretches } = held;
      const node = nodes.current[index];
      if (!node) return;
      const set = (name: string, value: number) => {
        const text = value.toFixed(4);
        if (node.style.getPropertyValue(name) !== text) node.style.setProperty(name, text);
      };
      const poses = parts.map((part) => pose(held, part, t));
      poses.forEach((now, part) => {
        now.parts.forEach((out, copy) => set(`--p${part}-${copy}`, out));
        set(`--go${part}`, now.x);
      });
      // Las líneas de más y lo que encoge son cosa de la última.
      const { size, line, tail, lines } = poses[poses.length - 1];
      const x = sumOf(poses.map((now) => now.x)) + (size - 1) * parts[parts.length - 1].after;
      set("--grown", x);
      set("--size", size);
      set("--line", line * LINE);
      set("--tail", tail);
      node.toggleAttribute("data-open", t > stretches[0].start && (runs || t < stretches[stretches.length - 1].end + CLOSE));
      if (!runs) grown.set(index, x);
      else if (body.current) {
        // Lo de arriba sube para que el conjunto siga centrado, y se aleja si no cabe.
        const extra = lines * plan.line;
        const floor = room * RUN_FLOOR * Math.min(1, lines);
        const zoom = Math.max(RUN_ZOOM, Math.min(1, (room - floor) / (plan.height + extra)));
        const over = Math.max(0, (plan.height + extra - (room - floor * 2) / zoom) / 2);
        body.current.style.transform = `scale(${zoom.toFixed(4)}) translateY(${(-extra / 2 - over).toFixed(2)}px)`;
      }
    });
    if (grown.size) plan.rows.forEach((row) => {
      if (row.echo || row.cells.length < 2 || !row.cells.some((cell) => cell.some((index) => grown.has(index)))) return;
      makeRoom(row, grown).forEach((shift, cell) => {
        const box = nodes.current[row.cells[cell][0]]?.parentElement;
        const text = shift ? `${shift.toFixed(2)}px` : "";
        if (box && box.style.translate !== text) box.style.translate = text;
      });
    });
  }, [card, effects, plan, room, wall]);
  useLyricClock({ time, playing, rate }, paint, active);
  // Se quita cuando ha terminado de irse, lleguen las frases que lleguen mientras tanto.
  useEffect(() => {
    if (active) return;
    const timer = window.setTimeout(() => onGone?.(key), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [active, key, onGone]);

  return (
    <div
      className={`${styles.card} ${active || wall ? "" : styles.leaving}`}
      data-wall={wall || undefined}
      data-rush={rush ? "" : undefined}
      data-scene={wall ? undefined : SCENES[card.seed % SCENES.length]}
      data-exit={wall ? undefined : effects.exit}
      data-leave={wall || effects.exit ? undefined : effects.leave}
      style={{ width: born.width, height: born.height, paddingBottom: born.height * FLOOR, "--w": born.width, "--h": born.height, "--life": `${Math.max(2.4, (card.end - card.start) / rate + 1.6)}s`, "--tilt": `${((card.seed >> 3) % 7) - 3}deg`, "--way": card.seed % 2 ? 1 : -1 } as CSSProperties}
    >
      <div ref={body} className={styles.body}>
        {plan.rows.map((row, rowIndex) => (
          <div key={rowIndex} data-row className={`${styles.row} ${row.echo ? styles.echo : ""}`} style={{ fontSize: row.size, justifyContent: row.align, "--side": rowIndex % 2 ? 1 : -1 } as CSSProperties}>
            {row.cells.map((cell, cellIndex) => (
              <span key={cell[0]} className={cell.length > 1 ? styles.stack : styles.cell}>
                {cell.map((index) => {
                  const hold = plan.holds.find(({ held }) => held.index === index);
                  const text = hold?.held.text ?? card.words[index].text;
                  const effect = !row.echo && effects.word?.index === index ? effects.word : undefined;
                  const dice = hash(`${text}${index}${card.seed}`);
                  return (
                    <span
                      key={index}
                      className={styles.word}
                      data-state="next"
                      data-fx={effect?.name}
                      data-text={effect && BY_COPY.has(effect.name) ? text : undefined}
                      data-final={(!row.echo && index === card.words.length - 1) || undefined}
                      style={{
                        "--fx": effect && `${effect.seconds / rate}s`, "--n": index, "--r": (dice % 200) / 100 - 1,
                        "--out": row.cells.length > 1 ? (cellIndex < row.cells.length / 2 ? -1 : 1) : (rowIndex + card.seed) % 2 ? 1 : -1,
                      } as CSSProperties}
                      ref={row.echo ? undefined : (node) => { nodes.current[index] = node; }}
                    >
                      <i>{text}</i>
                      {!row.echo && <b>{hold ? repeatVowels(hold, ALIGNS.indexOf(row.align) / 2, measure) : BY_LETTER.has(effect?.name ?? "") || BY_LETTER.has(effects.exit ?? "") ? spread(text) : text}</b>}
                    </span>
                  );
                })}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
});

const wantsStill = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Props {
  track: { id: string; url?: string; iconUrl?: string | null; lyricsStyle?: LyricStyle | null };
  cues: LyricCue[];
  time: number;
  playing: boolean;
  rate: number;
}

/** Versión de escritorio: letra y tiempo salen del reproductor web. Con `on` a false, la frase que quede se despide. */
export default function KineticLyrics({ on }: { on: boolean }) {
  const { currentTrack, isPlaying, playbackPitch } = useMusicPlayer();
  const { currentTime, lyricOffset } = useMusicPlayerTime();
  const cues = useMemo(() => (on ? parseLyrics(currentTrack?.lyricsSrt) : []), [currentTrack?.lyricsSrt, on]);
  if (!currentTrack) return null;
  return <KineticCards track={currentTrack} cues={cues} time={currentTime + lyricOffset} playing={isPlaying} rate={playbackPitch} />;
}

export function KineticCards({ track, cues, time, playing, rate }: Props) {
  const hits = useSongHits(track, playing, cues.length > 0);
  const held = hits?.held;
  const items = useMemo(() => {
    const cards = toCards(holdWords(cues, held, hits?.voice, hits?.loud));
    const effects = planEffects(cards, Boolean(held));
    // Con movimiento reducido las vocales no salen: la palabra se queda como está escrita.
    if (wantsStill()) effects.forEach((effect) => { effect.held = []; });
    return cards.map((card, index): Item => ({ key: `${track.id}-${card.id}`, track: track.id, card, effects: effects[index] }));
  }, [cues, held, hits?.voice, hits?.loud, track.id]);
  const starts = useMemo(() => items.map(({ card }) => card.start - LEAD), [items]);
  const pulseRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0, font: "" });
  /** El escenario entero, con el hueco de las letras dentro. */
  const [area, setArea] = useState<InkRoom | null>(null);
  const [shown, setShown] = useState<{ current: Item | null; leaving: Item[] }>({ current: null, leaving: [] });

  useLayoutEffect(() => {
    const host = pulseRef.current;
    if (!host) return;
    const update = () => {
      // Directo al estilo: por React, la escala llegaría un fotograma tarde.
      host.style.setProperty("--box-w", String(host.clientWidth));
      host.style.setProperty("--box-h", String(host.clientHeight));
      setBox({ width: host.clientWidth, height: host.clientHeight, font: getComputedStyle(host).fontFamily });
      const { clientWidth: width = 0, clientHeight: height = 0 } = host.parentElement ?? {};
      setArea({ width, height, box: [host.offsetLeft, host.offsetTop, host.clientWidth, host.clientHeight] });
    };
    const observer = new ResizeObserver(update);
    observer.observe(host);
    if (host.parentElement) observer.observe(host.parentElement);
    // Las medidas dependen de Inter: se repiten cuando termina de cargar.
    void document.fonts.ready.then(update);
    return () => observer.disconnect();
  }, []);

  const measure = useMemo(() => {
    const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (context) context.font = `900 100px ${box.font || "sans-serif"}`;
    return (text: string) => (context ? context.measureText(text).width / 100 : text.length * 0.6) + text.length * TRACKING + 0.04;
  }, [box.font]);

  const reduced = useRef(false);
  useEffect(() => { reduced.current = wantsStill(); }, []);

  const room = box.width > 0 && box.height > 0;
  // El elegido en la ficha de la canción o, si no, el que le va a su letra.
  const style = useMemo(() => track.lyricsStyle ?? pickStyle(cues), [cues, track.lyricsStyle]);
  const cards = style === "cards" || wantsStill();
  // Al cargar la página o empezar una canción, el hueco aún se está ensanchando (se va la portada, se
  // abre un panel): la letra espera a que se quede quieto y sale ya con su tamaño. Luego lo sigue.
  const wanted = room && items.length > 0;
  const [ready, setReady] = useState(false);
  if (ready && !wanted) setReady(false);
  useEffect(() => {
    if (ready || !wanted) return;
    // También por fotogramas: con la página atascada cargando, los cambios de tamaño llegan tarde.
    const since = performance.now();
    let left = STILL_FRAMES;
    let id = window.requestAnimationFrame(function wait() {
      left -= 1;
      if (left > 0 || performance.now() - since < STILL_MS) id = window.requestAnimationFrame(wait);
      else setReady(true);
    });
    return () => window.cancelAnimationFrame(id);
  }, [box.width, box.height, ready, wanted]);
  const stage = !cards && wanted && ready;
  // Sin tarjeta gráfica no hay lienzo: van las paredes.
  const canvas = (style === "ink" || style === "code") && canPaint() ? style : null;
  // Al cambiar de canción, el escenario de la anterior se queda quieto mientras se apaga.
  const [scenes, setScenes] = useState<{ now: Scene | null; gone: Scene | null }>({ now: null, gone: null });
  if (scenes.now?.key !== (stage ? track.id : undefined)) setScenes({ now: stage ? { key: track.id, items, canvas, cover: track.iconUrl } : null, gone: scenes.now });
  else if (scenes.now && (scenes.now.items !== items || scenes.now.canvas !== canvas)) setScenes({ now: { key: track.id, items, canvas, cover: track.iconUrl }, gone: scenes.gone });
  useEffect(() => {
    if (!scenes.gone) return;
    const timer = window.setTimeout(() => setScenes(({ now }) => ({ now, gone: null })), STAGE_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [scenes.gone]);

  const frame = useCallback((t: number) => {
    let current: Item | null = items[lastAtOrBefore(starts, t)] ?? null;
    // En los otros estilos las frases las pone su escenario, también antes de saberse cuánto mide.
    if (!cards || !ready || (current && t > current.card.end + HOLD)) current = null;
    setShown((value) => (value.current?.key === current?.key ? value : {
      // Sin hueco (letra oculta) nadie se despide: se acumularían y saldrían todas al volver.
      current, leaving: room ? [...value.leaving, ...(value.current ? [value.current] : [])].filter((item) => item.key !== current?.key) : [],
    }));

    const pulse = pulseRef.current;
    if (!pulse || reduced.current) return;
    // Lo escrito a mano no late, y en la máquina lo que late es el código.
    pulse.style.transform = `scale(${(1 + (hits && !(stage && canvas) ? hitLevel(hits, t) : 0) * 0.045).toFixed(4)})`;
  }, [canvas, cards, hits, items, ready, room, stage, starts]);
  useLyricClock({ time, playing, rate }, frame, items.length > 0);
  const beat = useCallback((t: number) => (hits ? hitLevel(hits, t) : 0), [hits]);
  const onGone = useCallback((key: string) => setShown(({ current, leaving }) => ({
    current: current?.key === key ? null : current, leaving: leaving.filter((item) => item.key !== key),
  })), []);

  // Al cambiar de canción (o quitar la letra), la que estaba deja de ser la actual sin esperar al reloj.
  const active = items.length > 0 && shown.current?.track === track.id ? shown.current : null;
  const visible = shown.current ? [...shown.leaving, shown.current] : shown.leaving;
  return (
    <div className={`${styles.lyrics} ${playing ? "" : styles.paused}`} data-stage={stage || undefined} aria-hidden="true">
      <div ref={pulseRef} className={styles.pulse}>
        {[scenes.gone, scenes.now].map((scene) => scene && (scene.canvas ? area && (
          <CanvasLyrics key={scene.key} kind={scene.canvas} beat={beat} live={scene === scenes.now} items={scene.items} cover={scene.cover} room={area} time={time} playing={playing} rate={rate} />
        ) : (
          <LyricStage key={scene.key} live={scene === scenes.now} items={scene.items} box={box} time={time} playing={playing} rate={rate}>
            {(item, size, rush, index) => <CardView rush={rush} index={index} item={item} width={size.width} height={size.height} measure={measure} active={scene === scenes.now} wall time={time} playing={playing} rate={rate} />}
          </LyricStage>
        )))}
        {room && visible.map((item) => (
          <CardView
            key={item.key}
            item={item}
            width={box.width}
            height={box.height}
            measure={measure}
            active={item === active}
            time={item === active ? time : 0}
            playing={playing}
            rate={rate}
            onGone={onGone}
          />
        ))}
      </div>
    </div>
  );
}
