"use client";

// Letras gigantes de fondo en el escenario de Inicio. Cada frase se compone como
// un cartel: filas que encajan al ancho, palabras de tamaños distintos y una
// entrada diferente. La palabra que suena va nítida; el resto, borroso.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useMusicPlayer, useMusicPlayerTime } from "@/components/MusicPlayerProvider";
import { lastAtOrBefore, useLyricClock } from "@/lib/lyricClock";
import { cueWords, parseLyrics, type LyricCue, type LyricWord } from "@/lib/lyrics";
import { useSongBeats } from "@/lib/songBeats";
import styles from "./KineticLyrics.module.scss";

interface Card {
  id: string;
  words: LyricWord[];
  start: number;
  end: number;
  seed: number;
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
      return { id: `${cue.id}-${part}`, words: chunk, start: chunk[0].start, end: chunk[chunk.length - 1].end, seed: hash(`${cue.id}${chunk[0].text}${part}`) };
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

const CardView = memo(function CardView({ card, width, height, measure, active, time, playing, rate }: {
  card: Card; width: number; height: number; measure: (text: string) => number; active: boolean; time: number; playing: boolean; rate: number;
}) {
  const nodes = useRef<(HTMLSpanElement | null)[]>([]);
  // La composición es la del hueco en que nació: si cambia de tamaño (al abrir un panel),
  // el cartel escala entero en vez de recolocar las palabras en cada fotograma.
  const [born] = useState({ width, height });
  const rows = useMemo(() => place(card, born.width, born.height, measure), [born, card, measure]);
  const paint = useCallback((t: number) => {
    const now = lastAtOrBefore(card.words.map((word) => word.start - LEAD), t);
    nodes.current.forEach((node, index) => {
      const state = index < now ? "sung" : index === now ? "now" : "next";
      if (node && node.dataset.state !== state) node.dataset.state = state;
    });
  }, [card]);
  useLyricClock({ time, playing, rate }, paint, active);

  return (
    <div
      className={`${styles.card} ${active ? "" : styles.leaving}`}
      data-scene={SCENES[card.seed % SCENES.length]}
      style={{ width: born.width, height: born.height, "--w": born.width, "--h": born.height, "--life": `${Math.max(2.4, (card.end - card.start) / rate + 1.6)}s`, "--tilt": `${((card.seed >> 3) % 7) - 3}deg` } as CSSProperties}
    >
      {rows.map((row, rowIndex) => (
        <div key={rowIndex} className={`${styles.row} ${row.echo ? styles.echo : ""}`} style={{ fontSize: row.size, justifyContent: row.align, "--side": rowIndex % 2 ? 1 : -1 } as CSSProperties}>
          {row.cells.map((cell) => (
            <span key={cell[0]} className={cell.length > 1 ? styles.stack : styles.cell}>
              {cell.map((index) => (
                <span key={index} className={styles.word} data-state="next" ref={row.echo ? undefined : (node) => { nodes.current[index] = node; }}>
                  <i>{card.words[index].text}</i>
                  {!row.echo && <b>{card.words[index].text}</b>}
                </span>
              ))}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
});

interface Props {
  trackId: string;
  cues: LyricCue[];
  time: number;
  playing: boolean;
  rate: number;
  /** Espectro de lo que suena; sin él solo se late con los golpes ya analizados. */
  read?: () => Uint8Array | null;
}

/** Versión de escritorio: letra y tiempo salen del reproductor web. */
export default function KineticLyrics() {
  const { currentTrack, isPlaying, playbackPitch, getAudioFrequencyData } = useMusicPlayer();
  const { currentTime, lyricOffset } = useMusicPlayerTime();
  const cues = useMemo(() => parseLyrics(currentTrack?.lyricsSrt), [currentTrack?.lyricsSrt]);
  if (!currentTrack) return null;
  return <KineticCards trackId={currentTrack.id} cues={cues} time={currentTime + lyricOffset} playing={isPlaying} rate={playbackPitch} read={getAudioFrequencyData} />;
}

export function KineticCards({ trackId, cues, time, playing, rate, read }: Props) {
  const beats = useSongBeats(trackId);
  const cards = useMemo(() => toCards(cues), [cues]);
  const starts = useMemo(() => cards.map((card) => card.start - LEAD), [cards]);
  const pulseRef = useRef<HTMLDivElement>(null);
  const bass = useRef({ level: 0, average: 0 });
  const [box, setBox] = useState({ width: 0, height: 0, font: "" });
  const [shown, setShown] = useState<{ current: number; previous: number }>({ current: -1, previous: -1 });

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

  const frame = useCallback((t: number) => {
    let current = lastAtOrBefore(starts, t);
    if (current >= 0 && t > cards[current].end + HOLD) current = -1;
    setShown((value) => (value.current === current ? value : { current, previous: value.current }));

    const pulse = pulseRef.current;
    if (!pulse || reduced.current) return;
    let beat = 0;
    const index = beats ? lastAtOrBefore(beats, t) : -1;
    if (beats && index >= 0 && index < beats.length - 1) {
      // Golpes del análisis de Ritmo; el primero de cada cuatro pega más fuerte.
      beat = Math.exp(-((t - beats[index]) / Math.max(0.2, beats[index + 1] - beats[index])) * 5) * (index % 4 === 0 ? 1 : 0.55);
    } else {
      // Sin análisis: los graves de lo que suena, comparados con su propia media.
      const data = read?.();
      const level = data ? (data[1] + data[2] + data[3] + data[4]) / 1020 : 0;
      const memory = bass.current;
      // La primera medida fija la media: desde cero, todo parecería un golpe.
      memory.average += (level - memory.average) * (memory.average === 0 ? 1 : 0.03);
      memory.level = Math.max(memory.level * 0.88, Math.min(1, Math.max(0, level - memory.average) * 5));
      beat = memory.level;
    }
    pulse.style.transform = `scale(${(1 + beat * 0.045).toFixed(4)})`;
  }, [beats, cards, read, starts]);
  useLyricClock({ time, playing, rate }, frame, cards.length > 0);

  const visible = [shown.previous, shown.current].filter((index, position, list) => index >= 0 && index < cards.length && list.indexOf(index) === position);
  return (
    <div className={`${styles.lyrics} ${playing ? "" : styles.paused}`} aria-hidden="true">
      <div ref={pulseRef} className={styles.pulse}>
        {box.width > 0 && box.height > 0 && visible.map((index) => (
          <CardView
            key={`${trackId}-${cards[index].id}`}
            card={cards[index]}
            width={box.width}
            height={box.height}
            measure={measure}
            active={index === shown.current}
            time={index === shown.current ? time : 0}
            playing={playing}
            rate={rate}
          />
        ))}
      </div>
    </div>
  );
}
