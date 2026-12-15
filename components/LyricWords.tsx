"use client";

// Una linea de letra. Sin tiempos por palabra se pinta tal cual (como siempre);
// con ellos (LRC mejorado / WebVTT con palabras), la palabra que suena se
// ilumina mas que el resto: las cantadas quedan algo menos brillantes y las
// que faltan, atenuadas. El estado se cambia en el DOM en cada fotograma
// (useLyricClock), sin re-renderizar React.

import { memo, useCallback, useRef } from "react";
import type { LyricWord } from "@/lib/lyrics";
import { useLyricClock } from "@/lib/lyricClock";

export interface LyricWordsProps {
  text: string;
  words?: LyricWord[] | null;
  time: number;
  playing: boolean;
  rate?: number;
  /** false: la linea no es la que suena (lista de la barra lateral...): sin iluminar. */
  live?: boolean;
}

type WordState = "sung" | "now" | "next";

function LyricWordsInner({ text, words, time, playing, rate = 1, live = true }: LyricWordsProps) {
  const spans = useRef<(HTMLSpanElement | null)[]>([]);
  const states = useRef<WordState[]>([]);
  const timed = Boolean(live && words && words.length);

  const paint = useCallback(
    (t: number) => {
      if (!words) return;
      for (let i = 0; i < words.length; i += 1) {
        const span = spans.current[i];
        if (!span) continue;
        const word = words[i];
        const state: WordState = t >= word.end ? "sung" : t >= word.start ? "now" : "next";
        if (states.current[i] !== state) {
          states.current[i] = state;
          span.dataset.word = state;
        }
        if (state === "now") {
          const progress = Math.min(1, Math.max(0, (t - word.start) / Math.max(0.05, word.end - word.start)));
          span.style.setProperty("--word-progress", progress.toFixed(3));
        }
      }
    },
    [words],
  );

  useLyricClock({ time, playing, rate }, paint, timed);

  if (!timed || !words) return <>{text}</>;

  return (
    <span className="farreo-lyric-words" data-timed="">
      {words.map((word, index) => (
        <span
          key={`${index}-${word.start}`}
          ref={(node) => {
            spans.current[index] = node;
          }}
          className="farreo-lyric-word"
          data-word="next"
        >
          {word.text}
          {index < words.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );
}

const LyricWords = memo(LyricWordsInner);
export default LyricWords;
