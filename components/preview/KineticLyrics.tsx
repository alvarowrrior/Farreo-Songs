"use client";

// Letras gigantes de fondo en el escenario de Inicio. Cada frase se compone como
// un cartel: filas que encajan al ancho, palabras de tamaños distintos y una
// entrada diferente. La palabra que suena va nítida; el resto, borroso.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useMusicPlayer, useMusicPlayerTime } from "@/components/MusicPlayerProvider";
import { lastAtOrBefore, useLyricClock } from "@/lib/lyricClock";
import { cueWords, parseLyrics, type LyricCue, type LyricWord } from "@/lib/lyrics";
import { BY_LETTER, planEffects, type CardEffects, type EffectCard } from "@/lib/lyricEffects";
import { hitLevel, useSongHits } from "@/lib/songHits";
import styles from "./KineticLyrics.module.scss";

interface Card extends EffectCard {
  id: string;
  seed: number;
}
/** Un cartel con lo suyo: sigue entero aunque la canción ya sea otra. */
interface Item {
  key: string;
  track: string;
  card: Card;
  effects: CardEffects;
}
/** Una celda con dos palabras las apila en pequeño junto a la siguiente. */
type Row = number[][];
interface PlacedRow {
  cells: Row;
  size: number;
  align: string;
  echo?: boolean;
}

const MAX_WORDS = 6;
const LEAD = 0.1;
const HOLD = 1.4;
/** Lo que se tarda en quitar una frase ya apagada: la salida más larga y un margen. */
const LEAVE_MS = 1300;
const TRACKING = -0.045;
const LINE = 0.86;
const SMALL = 0.46;
const SCENES = ["rise", "zoom", "sides", "tilt"];
const ALIGNS = ["flex-start", "center", "flex-end"];

const hash = (text: string) => {
  let value = 7;
  for (let i = 0; i < text.length; i += 1) value = (value * 31 + text.charCodeAt(i)) >>> 0;
  return value;
};
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "").length;

/** Las frases largas se parten en varios carteles para que la letra siga siendo enorme. */
function toCards(cues: LyricCue[]): Card[] {
  return cues.flatMap((cue) => {
    const words = cueWords(cue)
      .map((word) => ({ ...word, text: word.text.replace(/^[«"“(\[]+|[,.;:»"”)\]]+$/g, "") }))
      .filter((word) => word.text);
    const parts = Math.ceil(words.length / MAX_WORDS);
    return Array.from({ length: parts }, (_, part) => {
      const chunk = words.slice(Math.round((part * words.length) / parts), Math.round(((part + 1) * words.length) / parts));
      return { id: `${cue.id}-${part}`, words: chunk, line: cue.text, last: part === parts - 1, timed: Boolean(cue.words?.length), start: chunk[0].start, end: chunk[chunk.length - 1].end, seed: hash(`${cue.id}${chunk[0].text}${part}`) };
    });
  });
}

function toRows(words: LyricWord[], seed: number): Row[] {
  const size = (index: number) => (index < words.length ? letters(words[index].text) : 99);
  const rows: Row[] = [];
  let i = 0;
  while (i < words.length) {
    if (size(i) <= 3 && size(i + 1) <= 3 && i + 2 < words.length) { rows.push([[i, i + 1], [i + 2]]); i += 3; }
    else if (i + 1 < words.length && (size(i) <= 3 || (size(i) + size(i + 1) <= 9 && (seed + i) % 2 === 0))) { rows.push([[i], [i + 1]]); i += 2; }
    else { rows.push([[i]]); i += 1; }
  }
  return rows;
}

function place(card: Card, width: number, height: number, measure: (text: string) => number): PlacedRow[] {
  const cellWidth = (cell: number[]) => Math.max(...cell.map((index) => measure(card.words[index].text))) * (cell.length > 1 ? SMALL : 1);
  const limit = Math.min(height * 0.5, width * 0.4);
  const rows = toRows(card.words, card.seed).map((cells, index): PlacedRow => {
    const natural = cells.reduce((sum, cell) => sum + cellWidth(cell), 0) + (cells.length - 1) * 0.16;
    return { cells, size: Math.min(limit, width / natural), align: ALIGNS[(card.seed + index) % 3] };
  });
  const total = rows.reduce((sum, row) => sum + row.size * LINE, 0);
  const scale = Math.min(1, height / total);
  rows.forEach((row) => { row.size *= scale; });
  // Frases de una o dos palabras: se repiten como un eco hasta llenar el fondo.
  let filled = total * scale;
  for (let copy = 0; card.words.length <= 2 && copy < 4 && filled < height; copy += 1) {
    const source = rows[copy % 2 === 0 ? rows.length - 1 : 0];
    const echo = { ...source, echo: true };
    if (copy % 2 === 0) rows.push(echo); else rows.unshift(echo);
    filled += source.size * LINE;
  }
  return rows;
}

/** El texto suelto en letras; `--c` es lo lejos que está cada una del centro de la palabra. */
const spread = (text: string) => Array.from(text.normalize("NFC")).map((letter, index, all) => (
  <u key={index} style={{ "--n": index, "--c": index - (all.length - 1) / 2 } as CSSProperties}>{letter}</u>
));

const CardView = memo(function CardView({ item, width, height, measure, active, time, playing, rate, onGone }: {
  item: Item; width: number; height: number; measure: (text: string) => number; active: boolean; time: number; playing: boolean; rate: number; onGone: (key: string) => void;
}) {
  const { key, card, effects } = item;
  const nodes = useRef<(HTMLSpanElement | null)[]>([]);
  // La composición es la del hueco en que nació: si cambia de tamaño (al abrir un panel),
  // el cartel escala entero en vez de recolocar las palabras en cada fotograma.
  const [born] = useState({ width, height });
  const rows = useMemo(() => place(card, born.width, born.height, measure), [born, card, measure]);
  const paint = useCallback((t: number) => {
    const now = lastAtOrBefore(card.words.map((word) => word.start - LEAD), t);
    // Al saltar a otra parte de la canción, el cartel se va tal como estaba.
    if (now < 0 || t > card.end + HOLD) return;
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
  }, [card, effects]);
  useLyricClock({ time, playing, rate }, paint, active);
  // Se quita cuando ha terminado de irse, lleguen las frases que lleguen mientras tanto.
  useEffect(() => {
    if (active) return;
    const timer = window.setTimeout(() => onGone(key), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [active, key, onGone]);

  return (
    <div
      className={`${styles.card} ${active ? "" : styles.leaving}`}
      data-scene={SCENES[card.seed % SCENES.length]}
      data-exit={effects.exit}
      data-leave={effects.exit ? undefined : effects.leave}
      style={{ width: born.width, height: born.height, "--w": born.width, "--h": born.height, "--life": `${Math.max(2.4, (card.end - card.start) / rate + 1.6)}s`, "--tilt": `${((card.seed >> 3) % 7) - 3}deg`, "--way": card.seed % 2 ? 1 : -1 } as CSSProperties}
    >
      {rows.map((row, rowIndex) => (
        <div key={rowIndex} className={`${styles.row} ${row.echo ? styles.echo : ""}`} style={{ fontSize: row.size, justifyContent: row.align, "--side": rowIndex % 2 ? 1 : -1 } as CSSProperties}>
          {row.cells.map((cell, cellIndex) => (
            <span key={cell[0]} className={cell.length > 1 ? styles.stack : styles.cell}>
              {cell.map((index) => {
                const { text } = card.words[index];
                const effect = !row.echo && effects.word?.index === index ? effects.word : undefined;
                const dice = hash(`${text}${index}${card.seed}`);
                return (
                  <span
                    key={index}
                    className={styles.word}
                    data-state="next"
                    data-fx={effect?.name}
                    data-text={effect?.name === "crack" ? text : undefined}
                    data-final={(!row.echo && index === card.words.length - 1) || undefined}
                    style={{
                      "--fx": effect && `${effect.seconds / rate}s`, "--n": index, "--r": (dice % 200) / 100 - 1,
                      "--out": row.cells.length > 1 ? (cellIndex < row.cells.length / 2 ? -1 : 1) : (rowIndex + card.seed) % 2 ? 1 : -1,
                    } as CSSProperties}
                    ref={row.echo ? undefined : (node) => { nodes.current[index] = node; }}
                  >
                    <i>{text}</i>
                    {!row.echo && <b>{BY_LETTER.has(effect?.name ?? "") || BY_LETTER.has(effects.exit ?? "") ? spread(text) : text}</b>}
                  </span>
                );
              })}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
});

interface Props {
  track: { id: string; url?: string };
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
  const items = useMemo(() => {
    const cards = toCards(cues);
    const effects = planEffects(cards);
    return cards.map((card, index): Item => ({ key: `${track.id}-${card.id}`, track: track.id, card, effects: effects[index] }));
  }, [cues, track.id]);
  const starts = useMemo(() => items.map(({ card }) => card.start - LEAD), [items]);
  const pulseRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0, font: "" });
  const [shown, setShown] = useState<{ current: Item | null; leaving: Item[] }>({ current: null, leaving: [] });

  useLayoutEffect(() => {
    const host = pulseRef.current;
    if (!host) return;
    const update = () => {
      // Directo al estilo: por React, la escala llegaría un fotograma tarde.
      host.style.setProperty("--box-w", String(host.clientWidth));
      host.style.setProperty("--box-h", String(host.clientHeight));
      setBox({ width: host.clientWidth, height: host.clientHeight, font: getComputedStyle(host).fontFamily });
    };
    const observer = new ResizeObserver(update);
    observer.observe(host);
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
  useEffect(() => { reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches; }, []);

  const room = box.width > 0 && box.height > 0;
  const frame = useCallback((t: number) => {
    let current: Item | null = items[lastAtOrBefore(starts, t)] ?? null;
    if (current && t > current.card.end + HOLD) current = null;
    setShown((value) => (value.current?.key === current?.key ? value : {
      // Sin hueco (letra oculta) nadie se despide: se acumularían y saldrían todas al volver.
      current, leaving: room ? [...value.leaving, ...(value.current ? [value.current] : [])].filter((item) => item.key !== current?.key) : [],
    }));

    const pulse = pulseRef.current;
    if (!pulse || reduced.current) return;
    pulse.style.transform = `scale(${(1 + (hits ? hitLevel(hits, t) : 0) * 0.045).toFixed(4)})`;
  }, [hits, items, room, starts]);
  useLyricClock({ time, playing, rate }, frame, items.length > 0);
  const onGone = useCallback((key: string) => setShown(({ current, leaving }) => ({
    current: current?.key === key ? null : current, leaving: leaving.filter((item) => item.key !== key),
  })), []);

  // Al cambiar de canción (o quitar la letra), la que estaba deja de ser la actual sin esperar al reloj.
  const active = items.length > 0 && shown.current?.track === track.id ? shown.current : null;
  const visible = shown.current ? [...shown.leaving, shown.current] : shown.leaving;
  return (
    <div className={`${styles.lyrics} ${playing ? "" : styles.paused}`} aria-hidden="true">
      <div ref={pulseRef} className={styles.pulse}>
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
