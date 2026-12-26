// De las notas sostenidas de la canción (lib/heldNotes.ts), cuáles son una palabra de la letra que
// el cantante alarga. Ante la duda, no: una palabra normal que se estira sin motivo se nota mucho más
// que una larga que se queda como siempre.

import { cueWords, type LyricCue, type LyricWord } from "@/lib/lyrics";
import type { HeldNote } from "@/lib/heldNotes";

export interface SungWord extends LyricWord {
  /** Mientras dura la vocal alargada. */
  held?: HeldNote;
}
export interface SungCue extends LyricCue {
  words: SungWord[];
  /** Tiempos por palabra de verdad, no repartidos a ojo. */
  timed: boolean;
}

const MIN_HOLD = 0.6;
/** Cuántas sílabas de las de esta canción tiene que durar. */
const MIN_BEATS = 2.2;
/** Lo que se puede salir de la frase una nota larga antes de que empiece la siguiente. */
const MAX_TAIL = 3;
/** Una nota así de larga se sigue hasta que acaba, aunque la frase quede muy atrás y haya un respiro en medio (uno: tras varios, lo que suena suele ser la música). */
export const LONG_HOLD = 2.4;
const LONG_TAIL = 10;
const BREATH = 0.8;
/** Con tiempos por palabra: lo que le tiene que sobrar a una alargada sobre lo que se tarda en decirla. Con `CLEAR` basta eso; con menos, hace falta además oír la nota. */
const EXTRA = 0.45;
const CLEAR = 1;
/** Si las alarga casi todas es que canta así: solo cuentan las que se salen de lo suyo. */
const USUAL = 0.35;

const bare = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Escrita ya alargada («nooo», «AY~») o una exclamación suelta («¡oh!»). */
const drawn = (text: string) => /([aeiou])\1{2,}|[aeiouy]~/.test(bare(text));
const syllables = (text: string) => Math.max(1, bare(text).replace(/([aeiou])\1+/g, "$1").match(/[aeiouy]+/g)?.length ?? 1);
const isCry = (text: string) => /^\P{L}*(?:w?[ou]+h*|a+h+|a+y+|e+h+|y?e+a+h+|w[ou]+a+h*)\P{L}*$/u.test(bare(text));

/** La letra con sus palabras y las que se alargan. Sin `notes` (no se pudo analizar) solo cuenta lo que está escrito. */
export function holdWords(cues: LyricCue[], notes?: HeldNote[]): SungCue[] {
  const sung = cues.map((cue): SungCue => ({ ...cue, timed: Boolean(cue.words?.length), words: cueWords(cue).map((word) => ({ ...word })) }));
  const paces = sung.flatMap((cue) => cue.words.map((word) => (word.end - word.start) / syllables(word.text))).sort((a, b) => a - b);
  const pace = Math.min(0.4, paces[paces.length >> 1] ?? 0.2);
  const least = (word: SungWord) => (drawn(word.text) || isCry(word.text) ? 0.4 : Math.max(MIN_HOLD, pace * MIN_BEATS));

  const found: SungWord[] = [];
  sung.forEach((cue, index) => {
    const { words } = cue;
    if (!words.length) return;
    const next = sung[index + 1]?.start ?? Infinity;
    const limit = Math.max(cue.end, Math.min(next, cue.end + MAX_TAIL));
    const last = words[words.length - 1];
    const hold = (word: SungWord, [start, until]: HeldNote) => {
      let end = until;
      if (word === last && end - start >= LONG_HOLD) {
        const reach = (to: number) => Math.max(end, Math.min(to, next, cue.end + LONG_TAIL));
        end = reach((notes ?? []).find(([from, to]) => from <= start && to >= end)?.[1] ?? end);
        end = reach((notes ?? []).find(([from, to, sure]) => sure && from > end && from <= end + BREATH && to - from >= 0.4)?.[1] ?? end);
      }
      word.held = [start, end];
      word.end = Math.max(word.end, end);
      found.push(word);
    };
    const around = (notes ?? []).filter(([start, end]) => start < limit && end > cue.start).map(([start, end, sure]): HeldNote => [start, Math.min(end, limit), sure]);
    const inside = around.filter(([, , sure]) => sure);
    if (cue.timed) {
      words.forEach((word) => {
        // La letra ya dice cuánto dura cada palabra: si se dice deprisa, la nota es de un instrumento.
        const said = syllables(word.text) * pace;
        const extra = word.end - word.start - said;
        const written = drawn(word.text);
        if (extra < EXTRA && !written && !isCry(word.text)) return;
        // Y si dura muchísimo, se alarga sin más. Menos ante una coma o si no pone cuándo acaba: lo que sobra puede ser la pausa.
        if (!word.openEnd && extra >= Math.max(CLEAR, pace * 4) && (word === last || !/[,.;:!?…]\P{L}*$/u.test(word.text))) {
          word.held = [word.start + Math.min(0.2, said * 0.5) + (written ? 0 : said - pace), word.end];
          found.push(word);
          return;
        }
        const end = word === last ? limit : word.end;
        // Una nota que ya venía de antes de la palabra no es suya, ni la que empieza cuando ya ha acabado.
        const note = inside.filter(([from, to]) => from >= word.start - 0.06 && from < word.end && Math.min(to, end + 0.1) - from >= least(word))
          .sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
        // La que está escrita alargada lo está entera, aunque el vibrato la parta en varias notas.
        if (note) hold(word, [written ? Math.min(note[0], word.start + 0.2) : note[0], Math.min(note[1], end)]);
      });
      return;
    }
    // Sin tiempos por palabra solo se sabe cuál es la última: la nota tiene que llegar hasta el final.
    const before = words.slice(0, -1).reduce((sum, word) => sum + syllables(word.text), 0);
    const note = inside.filter(([from, to]) => from >= cue.start + before * 0.1 && from < cue.end + 0.1 && to >= cue.end - 0.3 && to - from >= least(last)).pop()
      // Si está escrita alargada, basta con lo último que suene seguido antes de la frase siguiente.
      ?? (drawn(last.text) ? around.filter(([from, to]) => from >= cue.start + before * 0.1 && to - from >= 0.3).pop() : undefined);
    if (!note) return;
    // Y de paso se sabe cuándo se canta: las de antes se ajustan a ese hueco.
    const start = Math.max(cue.start, note[0] - 0.08 - (syllables(last.text) - 1) * 0.17);
    const scale = last.start > cue.start ? (start - cue.start) / (last.start - cue.start) : 1;
    words.slice(0, -1).forEach((word) => {
      word.start = cue.start + (word.start - cue.start) * scale;
      word.end = cue.start + (word.end - cue.start) * scale;
    });
    last.start = start;
    hold(last, note);
  });

  if (found.length > sung.length * USUAL) {
    const length = (word: SungWord) => word.held![1] - word.held![0];
    const usual = found.map(length).sort((a, b) => a - b)[found.length >> 1];
    found.forEach((word) => { if (length(word) < usual * 1.3) delete word.held; });
  }
  // Lo que ya está escrito alargado se alarga aunque no se haya podido oír, si se sabe cuándo se canta.
  sung.forEach(({ words, timed }) => timed && words.forEach((word) => {
    if (!word.held && drawn(word.text) && word.end - word.start >= 0.45) word.held = [word.start + Math.min(0.2, (word.end - word.start) * 0.3), word.end];
  }));
  return sung;
}

/** Qué letras de la palabra son la vocal que se alarga (`to` sin incluir), o null si no tiene. */
export function heldVowel(word: SungWord): { from: number; to: number } | null {
  const letters = Array.from(word.text.normalize("NFC")).map((letter) => bare(letter));
  const long = /([aeiou])\1{2,}/.exec(letters.join(""));
  if (long) return { from: long.index, to: long.index + long[0].length };
  const groups: number[][] = [];
  letters.forEach((letter, index) => {
    if (!/^[aeiouy]$/.test(letter) || (letter === "y" && /^[aeiou]$/.test(letters[index + 1] ?? ""))) return;
    if (letter === "u" && /^[qg]$/.test(letters[index - 1] ?? "") && /^[ei]$/.test(letters[index + 1] ?? "")) return;
    const group = groups[groups.length - 1];
    if (group && group[group.length - 1] === index - 1) group.push(index); else groups.push([index]);
  });
  // «House», «device»: esa última e no suena.
  if (groups.length > 1 && /(?:(?:ou|i)[sc]|tl)e$/.test(letters.join(""))) groups.pop();
  if (!groups.length) return null;
  const group = groups[groups.length - 1];
  const text = Array.from(word.text.normalize("NFC"));
  const at = group.find((index) => /[áéíóú]/i.test(text[index]))
    ?? group.filter((index) => /[aeo]/.test(letters[index])).pop() ?? group[group.length - 1];
  return { from: at, to: at + 1 };
}
