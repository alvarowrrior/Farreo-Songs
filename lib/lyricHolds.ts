// De las notas sostenidas de la canción (lib/heldNotes.ts), cuáles son una palabra de la letra que
// el cantante alarga. Ante la duda, no: una palabra normal que se estira sin motivo se nota mucho más
// que una larga que se queda como siempre.

import { cueWords, type LyricCue, type LyricWord } from "@/lib/lyrics";
import { likely, LOUD_STEP, VOICE_STEP, VOWELS, type HeldNote, type VoiceRun } from "@/lib/heldNotes";

export interface SungWord extends LyricWord {
  /** Mientras dura la vocal alargada. */
  held?: HeldNote;
  /** Qué letra es la que se estira, si se ha oído claro. */
  vowel?: number;
  /** Otra vocal que se estira antes que esa: «miiinaaa». */
  first?: { vowel: number; held: HeldNote };
  /** Cuánto se va apagando la voz mientras la alarga, de 0 a 1. */
  fade?: number;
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
/** Con tiempos por palabra y oyendo su propia vocal quieta tanto rato, basta con que le sobre esto. */
const HEARD = 0.48;
const HEARD_EXTRA = 0.25;
/** Lo que tiene que parecerse un momento a la vocal que toca, y la ventaja que tiene que sacar una vocal a las otras. En logaritmos. */
const LIKELY = Math.log(0.25);
const SURE = 1;
/** Lo que resta cada segundo que falta o sobra para las demás sílabas. */
const MISFIT = 6;
/** Se estira casi siempre la del acento o la última; otra («aaamor»), solo si se oye clarísima. */
const UNUSUAL = 1;
/** Para estirar dos vocales de una palabra: lo que tiene que durar cada una, lo que se le perdona que se corte y cuánto de ese rato tiene que sonar a ella. */
const PART = 0.3;
const PART_BREAK = 0.12;
const PART_PURE = 0.7;
/** Lo que puede tardar en oírse la primera desde que empieza la nota (por cada sílaba que lleva delante, otro tanto), y la segunda desde que acaba la primera. */
const PART_LATE = 0.3;
const PART_APART = 1;
/** Los dB que tiene que caer el volumen a lo largo de la nota para que se note que se apaga, y con cuántos más se apaga del todo. */
const FADES = 4;
const FADES_OUT = 7;
/** Sin tiempos por palabra, si las alarga casi todas es que canta así: solo cuentan las que se salen de lo suyo. */
const USUAL = 0.35;

const bare = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Escrita ya alargada («nooo», «AY~») o una exclamación suelta («¡oh!»). */
const drawn = (text: string) => /([aeiou])\1{2,}|[aeiouy]~/.test(bare(text));
const syllables = (text: string) => Math.max(1, bare(text).replace(/([aeiou])\1+/g, "$1").match(/[aeiouy]+/g)?.length ?? 1);
const isCry = (text: string) => /^\P{L}*(?:w?[ou]+h*|a+h+|a+y+|e+h+|y?e+a+h+|w[ou]+a+h*)\P{L}*$/u.test(bare(text));

/** La letra con sus palabras y las que se alargan. Sin `notes` (no se pudo analizar) solo cuenta lo que está escrito. */
export function holdWords(cues: LyricCue[], notes?: HeldNote[], voice: VoiceRun[] = [], loud = ""): SungCue[] {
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
        const steady = steadyIn(voice, word.start, word.end, nucleiOf(word.text).map(({ vowel }) => vowel));
        const vowel = steady && steady.end - steady.start >= 0.3 ? vowelOf(word, steady, pace) : undefined;
        const heard = steady && extra >= HEARD_EXTRA && steady.end - steady.start >= HEARD ? steady : null;
        if (steady && vowel !== undefined) word.vowel = vowel;
        if (extra < EXTRA && !written && !isCry(word.text) && !heard) return;
        // Y si dura muchísimo, se alarga sin más. Menos ante una coma o si no pone cuándo acaba: lo que sobra puede ser la pausa.
        if (!word.openEnd && extra >= Math.max(CLEAR, pace * 4) && (word === last || !/[,.;:!?…]\P{L}*$/u.test(word.text))) {
          // Si la que se estira no es la última, se sabe desde cuándo y hasta cuándo.
          const plain = heldVowel({ ...word, vowel: undefined });
          word.held = steady && vowel !== undefined && vowel !== plain?.from ? [steady.start, steady.end] : [word.start + Math.min(0.2, said * 0.5) + (written ? 0 : said - pace), word.end];
          found.push(word);
          return;
        }
        const end = word === last ? limit : word.end;
        // Una nota que ya venía de antes de la palabra no es suya, ni la que empieza cuando ya ha acabado.
        const note = inside.filter(([from, to]) => from >= word.start - 0.06 && from < word.end && Math.min(to, end + 0.1) - from >= least(word))
          .sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
        // La que está escrita alargada lo está entera, aunque el vibrato la parta en varias notas.
        if (note) hold(word, [written ? Math.min(note[0], word.start + 0.2) : note[0], Math.min(note[1], end)]);
        else if (heard) hold(word, [heard.start, heard.end]);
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
    const steady = steadyIn(voice, note[0], Math.min(note[1], limit), nucleiOf(last.text).map(({ vowel }) => vowel));
    if (steady && steady.end - steady.start >= 0.3) last.vowel = vowelOf({ ...last, end: Math.min(note[1], limit) }, steady, pace);
    hold(last, note);
  });

  const guessed = found.filter((word) => sung.some((cue) => !cue.timed && cue.words.includes(word)));
  if (guessed.length > sung.length * USUAL) {
    const length = (word: SungWord) => word.held![1] - word.held![0];
    const usual = guessed.map(length).sort((a, b) => a - b)[guessed.length >> 1];
    guessed.forEach((word) => { if (length(word) < usual * 1.3) delete word.held; });
  }
  // Lo que ya está escrito alargado se alarga aunque no se haya podido oír, si se sabe cuándo se canta.
  sung.forEach(({ words, timed }) => timed && words.forEach((word) => {
    if (!word.held && drawn(word.text) && word.end - word.start >= 0.45) word.held = [word.start + Math.min(0.2, (word.end - word.start) * 0.3), word.end];
  }));
  sung.forEach(({ words }) => words.forEach((word) => {
    if (!word.held) return;
    const pair = drawn(word.text) ? null : pairIn(word, word.held, voice);
    if (pair) {
      word.first = pair[0];
      word.vowel = pair[1].vowel;
      word.held = pair[1].held;
    }
    word.fade = fadeOf(word.held, loud);
  }));
  return sung;
}

/** Las vocales que suenan en una palabra, una por sílaba, y en qué letra está cada una. `group`: las que van seguidas. */
interface Nucleus { at: number; vowel: number; group: number }
function nucleiOf(text: string): Nucleus[] {
  const raw = Array.from(text.normalize("NFC"));
  const letters = raw.map((letter) => bare(letter));
  const groups: number[][] = [];
  letters.forEach((letter, index) => {
    if (!/^[aeiouy]$/.test(letter) || (letter === "y" && /^[aeiou]$/.test(letters[index + 1] ?? ""))) return;
    if (letter === "u" && /^[qg]$/.test(letters[index - 1] ?? "") && /^[ei]$/.test(letters[index + 1] ?? "")) return;
    const group = groups[groups.length - 1];
    if (group && group[group.length - 1] === index - 1) group.push(index); else groups.push([index]);
  });
  // «House», «device»: esa última e no suena.
  if (groups.length > 1 && /(?:(?:ou|i)[sc]|tl)e$/.test(letters.join(""))) groups.pop();
  return groups.flatMap((all, group) => {
    // En un diptongo suena la fuerte; «real» o «día» son dos sílabas.
    const single = all.filter((index, place) => !place || letters[index] !== letters[all[place - 1]]);
    const strong = single.filter((index) => /[aeo]/.test(letters[index]) || /[íú]/i.test(raw[index]));
    return (strong.length ? strong : single.slice(-1)).map((at) => ({ at, vowel: VOWELS.indexOf(letters[at] === "y" ? "i" : letters[at]), group }));
  });
}

/** Un trozo de canción en el que la vocal no se mueve, y lo que suena a cada una (de media, en logaritmo). */
interface Steady { start: number; end: number; sound: number[] }
/** El más largo que suena a alguna de esas vocales entre dos momentos. */
function steadyIn(voice: VoiceRun[], from: number, to: number, vowels: number[]): Steady | null {
  let best: Steady | null = null;
  voice.forEach(([start, sound]) => {
    const steps = sound.length / VOWELS.length;
    if (start > to || start + steps * VOICE_STEP < from) return;
    let first = -1;
    let last = -1;
    let sum = VOWELS.split("").map(() => 0);
    let heard = 0;
    const begin = Math.max(0, Math.floor((from - start) / VOICE_STEP));
    for (let step = begin; step < Math.min(steps, Math.ceil((to - start) / VOICE_STEP)); step += 1) {
      const marks = sound.slice(step * VOWELS.length, (step + 1) * VOWELS.length);
      if (marks[0] === " ") continue;
      const now = Array.from(marks, likely);
      if (Math.max(...vowels.map((vowel) => now[vowel])) < LIKELY) continue;
      if (first < 0 || step - last > 2) { first = step; sum = sum.map(() => 0); heard = 0; }
      last = step;
      heard += 1;
      sum = sum.map((value, vowel) => value + now[vowel]);
      const length = (last + 1 - first) * VOICE_STEP;
      if (!best || length > best.end - best.start) best = { start: start + first * VOICE_STEP, end: start + first * VOICE_STEP + length, sound: sum.map((value) => value / heard) };
    }
  });
  return best;
}

/** Si el volumen cae a lo largo de la nota (la recta que mejor lo sigue), cuánto. */
function fadeOf([start, end]: HeldNote, loud: string) {
  const drops = Array.from(loud.slice(Math.round(start / LOUD_STEP), Math.round(end / LOUD_STEP)), (mark) => parseInt(mark, 36));
  if (drops.length < 4) return 0;
  const middle = (drops.length - 1) / 2;
  const mean = drops.reduce((sum, value) => sum + value, 0) / drops.length;
  const slope = drops.reduce((sum, value, index) => sum + (index - middle) * (value - mean), 0) / drops.reduce((sum, _, index) => sum + (index - middle) ** 2, 0);
  const fall = slope * (drops.length - 1);
  return fall < FADES ? 0 : Math.min(1, 0.4 + (0.6 * (fall - FADES)) / FADES_OUT);
}

/** Qué vocal de `nuclei` lleva el acento. */
function stressOf(text: string, nuclei: Nucleus[]) {
  const letters = Array.from(text.normalize("NFC"));
  const written = nuclei.findIndex(({ at }) => /[áéíóú]/i.test(letters[at]));
  return written >= 0 ? written : nuclei.length - (/[aeiouns]\P{L}*$/iu.test(text) ? 2 : 1);
}

/** Las dos vocales distintas que se estiran en una palabra, si se oyen las dos, una detrás de otra y en su orden. */
function pairIn(word: SungWord, held: HeldNote, voice: VoiceRun[]): { vowel: number; held: HeldNote }[] | null {
  const nuclei = nucleiOf(word.text);
  const vowels = [...new Set(nuclei.map(({ vowel }) => vowel))];
  if (vowels.length < 2) return null;
  const until = Math.max(word.end, held[1]);
  // Los momentos en que manda cada vocal, juntos en ratos.
  const spells = new Map(vowels.map((vowel) => [vowel, [] as { start: number; end: number; heard: number }[]]));
  voice.forEach(([start, sound]) => {
    for (let step = 0; step < sound.length / VOWELS.length; step += 1) {
      const at = start + step * VOICE_STEP;
      const marks = sound.slice(step * VOWELS.length, (step + 1) * VOWELS.length);
      if (at < word.start || at >= until || marks[0] === " ") continue;
      const now = Array.from(marks, likely);
      const top = vowels.reduce((best, vowel) => (now[vowel] > now[best] ? vowel : best));
      if (now[top] < LIKELY) continue;
      const list = spells.get(top)!;
      const last = list[list.length - 1];
      if (last && at - last.end <= PART_BREAK + 0.001) { last.end = at + VOICE_STEP; last.heard += VOICE_STEP; } else list.push({ start: at, end: at + VOICE_STEP, heard: VOICE_STEP });
    }
  });
  const stretched = (vowel: number) => spells.get(vowel)!.filter(({ start, end, heard }) => end - start >= PART - 0.001 && heard >= (end - start) * PART_PURE);
  const stress = stressOf(word.text, nuclei);
  let best: { vowel: number; held: HeldNote }[] | null = null;
  let most = 0;
  nuclei.forEach((one, i) => nuclei.slice(i + 1).forEach((two, j) => {
    if (one.vowel === two.vowel) return;
    stretched(one.vowel).forEach((a) => stretched(two.vowel).forEach((b) => {
      // Si la misma vocal está dos veces, antes la del acento.
      const score = a.end - a.start + b.end - b.start + (i === stress || i + 1 + j === stress ? 0.01 : 0);
      if (a.end > b.start + VOICE_STEP || b.start - a.end > PART_APART || a.start > held[0] + PART_LATE * (i + 1) || score <= most) return;
      most = score;
      best = [{ vowel: one.at, held: [a.start, a.end] }, { vowel: two.at, held: [b.start, Math.max(b.end, held[1])] }];
    }));
  }));
  return best;
}

/** Cuál de sus vocales es la que se estira: por cómo suena y por si antes y después queda tiempo para las demás sílabas. Si no está claro, ninguna. */
function vowelOf(word: SungWord, { start, end, sound }: Steady, pace: number): number | undefined {
  const nuclei = nucleiOf(word.text);
  const beat = pace * 0.7;
  const stress = stressOf(word.text, nuclei);
  const scores = nuclei.map(({ vowel }, index) => {
    const [before, after] = [start - word.start, word.end - end];
    const later = nuclei.length - 1 - index;
    const misfit = Math.max(0, index * beat - before) + Math.max(0, later * beat - after) + 0.5 * Math.max(0, before - (index + 1) * beat * 1.6) + 0.5 * Math.max(0, after - (later + 1) * beat * 1.6);
    return sound[vowel] - misfit * MISFIT - (index === stress || !later ? 0 : UNUSUAL);
  });
  const order = scores.map((_, index) => index).sort((a, b) => scores[b] - scores[a]);
  if (order.length < 2 || nuclei[order[0]].vowel === nuclei[order[1]].vowel || scores[order[0]] - scores[order[1]] < SURE) return undefined;
  return nuclei[order[0]].at;
}

/** Qué letras de la palabra son la vocal que se alarga (`to` sin incluir), o null si no tiene. */
export function heldVowel(word: SungWord): { from: number; to: number } | null {
  const text = Array.from(word.text.normalize("NFC"));
  const long = /([aeiou])\1{2,}/.exec(text.map((letter) => bare(letter)).join(""));
  if (long) return { from: long.index, to: long.index + long[0].length };
  if (word.vowel !== undefined) return { from: word.vowel, to: word.vowel + 1 };
  // Sin haberla oído, la última: la de la tilde si la lleva su grupo.
  const nuclei = nucleiOf(word.text);
  const last = nuclei.filter(({ group }) => group === nuclei[nuclei.length - 1].group);
  const at = (last.find((nucleus) => /[áéíóú]/i.test(text[nucleus.at])) ?? last[last.length - 1])?.at;
  return at === undefined ? null : { from: at, to: at + 1 };
}
