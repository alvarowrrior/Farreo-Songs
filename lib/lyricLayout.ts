// Cómo se reparte una frase en las letras gigantes: en cuántos carteles y, dentro de cada uno, en
// qué filas. Se corta por donde se haría una pausa al leerla en voz alta.

export interface LayoutWord {
  text: string;
  start: number;
  end: number;
  /** Lo que llevaba detrás: 2 si acaba una frase, 1 si es una coma o parecido. */
  stop: number;
  /** Empieza otro elemento de una enumeración (ver `markItems`). */
  item?: boolean;
}

const list = (text: string) => new Set(text.split(" "));
/** Piden la palabra siguiente: detrás de ellas no se corta. */
const LEANS = list(
  "y e o u ni que de del a al en con sin por para pa entre sobre desde hasta hacia tras segun contra " +
  "el la los las un una unos unas lo mi mis tu tus su sus nuestro nuestra nuestros nuestras este esta estos estas ese esa esos esas aquel aquella cada otro otra otros otras todo toda todos todas " +
  "me te se le les nos os no ya si como cuando donde porque pues pero aunque mientras muy tan mas es son era soy eres esta estoy estas estan he has ha han hemos habia voy vas va van " +
  "the an and or but of to in on at for with from by my your his her its our their this that these those i you he she we they it is are am was were be not dont im its ive ill youre so if when while as " +
  "gonna can cant could would should will wont have has had do does did",
);
/** Empiezan algo: justo antes se puede cortar. `STARTS` mejor que `JOINS`. */
const STARTS = list("y e o u ni que pero porque pues si cuando mientras como donde aunque para pa por con sin desde hasta and or but because when while if that with for from");
const JOINS = list("de del a al en entre sobre el la los las un una mi tu su me te se le les nos no es son esta the an my your in on at to of i you he she we they is are");

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/n\u0303/g, "ñ").replace(/[^a-zñ0-9]/g, "");
/** Con tilde son otra palabra («él», «sí», «tú», «qué»), y esas no se apoyan en la siguiente. */
const stressed = (text: string) => /^\P{L}*(?:él|sí|tú|mí|qué|cómo|cuándo|dónde|té|sé|dé)\P{L}*$/iu.test(text.normalize("NFC"));
const isIn = (set: ReadonlySet<string>, { text }: LayoutWord) => !stressed(text) && set.has(plain(text));
export const leans = (word: LayoutWord) => word.stop === 0 && isIn(LEANS, word);

const ANDS = list("y e o u ni and or");
/** Palabras que puede tener un elemento de una enumeración, y el primero o el último, que arrastran el resto de la frase. */
const ITEM_WORDS = 3;
const EDGE_WORDS = 4;

/** Marca dónde empieza cada elemento de una enumeración: tres o más seguidos separados por comas, el último quizá con «y». */
export function markItems<Word extends LayoutWord>(words: Word[]): Word[] {
  const starts = words.flatMap((word, index) => (index && words[index - 1].stop < 2 && (words[index - 1].stop || isIn(ANDS, word)) ? [index] : []));
  const items = new Set<number>();
  const from = (start: number) => (isIn(ANDS, words[start]) ? start + 1 : start);
  for (let first = 0; first < starts.length - 1; first += 1) {
    let last = first;
    // Una «y» sin coma solo puede ir delante del último.
    while (last + 1 < starts.length && words[starts[last] - 1].stop && starts[last + 1] - from(starts[last]) <= ITEM_WORDS && words.slice(starts[last], starts[last + 1] - 1).every(({ stop }) => stop < 2)) last += 1;
    if (last === first) continue;
    const before = Math.max(0, words.slice(0, starts[first]).findLastIndex(({ stop }, index) => stop === 2 && index < starts[first] - 1) + 1);
    const closes = words.findIndex(({ stop }, index) => index >= starts[last] && stop > 0);
    const after = closes < 0 ? words.length : closes + 1;
    if (starts[first] - before <= EDGE_WORDS && after - from(starts[last]) <= EDGE_WORDS) starts.slice(first, last + 1).forEach((start) => items.add(start));
    first = last - 1;
  }
  return items.size ? words.map((word, index) => (items.has(index) ? { ...word, item: true } : word)) : words;
}

/** Lo que cuesta cortar entre dos palabras seguidas: de 0,15 (punto) a 3 («de // la»). */
function cutCost(word: LayoutWord, next: LayoutWord) {
  if (word.stop) return word.stop === 2 ? 0.15 : 0.35;
  if (leans(word)) return 3;
  const cost = isIn(STARTS, next) ? 0.8 : isIn(JOINS, next) ? 1.1 : 1.5;
  return next.start - word.end > 0.35 ? cost * 0.5 : cost;
}

/** Letras que caben cómodas en un cartel; a partir de ahí, cada vez cuesta más no partir. */
const ROOMY = 36;
const MOST_WORDS = 11;
const TINY = 12;
/** Separar los elementos de una enumeración cuesta más que cualquier otra coma. */
const ITEM_CUT = 1.1;

/** Parte la frase en los carteles que hagan falta: una lista de [desde, hasta) sin contar `hasta`. `extra`: letras de más que va a ocupar el final. */
export function splitWords(words: LayoutWord[], extra = 0): [number, number][] {
  const best: { cost: number; from: number }[] = [{ cost: 0, from: 0 }];
  for (let to = 1; to <= words.length; to += 1) {
    best[to] = { cost: Infinity, from: to - 1 };
    let size = to === words.length ? extra : 0;
    for (let from = to - 1; from >= Math.max(0, to - MOST_WORDS); from -= 1) {
      size += words[from].text.length + 1;
      const whole = from === 0 && to === words.length;
      const short = !whole && (size < TINY || words[to - 1].end - words[from].start < 0.9);
      const cut = from === 0 ? 0 : words[from].item ? ITEM_CUT : cutCost(words[from - 1], words[from]);
      const cost = best[from].cost + (Math.max(0, size - ROOMY) / 10) ** 2 + (size / 60) ** 2 + (short ? 0.8 : 0) + cut;
      if (cost < best[to].cost) best[to] = { cost, from };
    }
  }
  const parts: [number, number][] = [];
  for (let to = words.length; to > 0; to = best[to].from) parts.unshift([best[to].from, to]);
  return parts;
}

/** Una fila son celdas; una celda con dos palabras cortas las apila en pequeño junto a la siguiente. */
export type Row = number[][];
export const SMALL = 0.46;
export const GAP = 0.16;
export const LINE = 0.86;
const MOST_PER_ROW = 4;
/** Tamaño máximo de una fila que solo lleva palabras de enlace: ni un «con» ni un «lo» gigantes. */
const LEAN_SIZE = 0.6;
/** Lo mismo con las filas de una enumeración. */
const ITEM_SIZE = 0.62;

interface Room {
  width: number;
  height: number;
  /** Tamaño máximo de letra. */
  limit: number;
  /** Ancho de cada palabra, en em. */
  widths: number[];
  /** La última va sola en su fila. */
  lastAlone: boolean;
  seed: number;
}

/** Ancho de una fila, en em. */
export const rowWidth = (row: Row, widths: number[]) => row.reduce((sum, cell) => sum + Math.max(...cell.map((index) => widths[index])) * (cell.length > 1 ? SMALL : 1), (row.length - 1) * GAP);

export interface SizedRow {
  row: Row;
  size: number;
}
/** De todas las formas de repartir las palabras en filas, la que mejor llena el sitio sin romper lo que va junto. */
export function pickRows(words: LayoutWord[], { width, height, limit, widths, lastAlone, seed }: Room): SizedRow[] {
  const count = words.length;
  // En una enumeración nada va enorme: sus elementos pesan parecido.
  const most = words.some(({ item }) => item) ? limit * ITEM_SIZE : limit;
  // Todas las filas que pueden empezar en cada palabra.
  const options = words.map((_, from) => {
    const rows: { row: Row; to: number; size: number; cost: number }[] = [];
    const add = (row: Row, to: number) => {
      const leaning = to < count && words.slice(from, to).every(leans);
      const size = Math.min(leaning ? limit * LEAN_SIZE : most, width / rowWidth(row, widths));
      let cost = to < count && !words[to].item ? Math.min(1, cutCost(words[to - 1], words[to]) / 3) : 0;
      if (leaning) cost += 0.8;
      rows.push({ row, to, size, cost });
    };
    for (let to = from + 1; to <= Math.min(count, from + MOST_PER_ROW); to += 1) {
      if (lastAlone && to === count && from < count - 1) break;
      const cells = Array.from({ length: to - from }, (__, index) => [from + index]);
      add(cells, to);
      const small = cells.length >= 3 && [from, from + 1].every((index) => words[index].text.length <= 4 && leans(words[index]));
      if (small) add([[from, from + 1], ...cells.slice(2)], to);
    }
    return rows;
  });
  let best: SizedRow[] = [];
  let top = -Infinity;
  const chosen: (typeof options)[number] = [];
  const search = (from: number) => {
    if (from < count) {
      for (const option of options[from]) { chosen.push(option); search(option.to); chosen.pop(); }
      return;
    }
    const scale = Math.min(1, height / chosen.reduce((sum, { size }) => sum + size * LINE, 0));
    let filled = 0;
    let cost = 0;
    let least = Infinity;
    let largest = 0;
    chosen.forEach(({ row, size, cost: own }) => {
      filled += rowWidth(row, widths) * (size * scale) ** 2 * LINE;
      cost += own;
      least = Math.min(least, size);
      largest = Math.max(largest, size);
    });
    // Contraste sí, pero sin que una fila se coma a las demás.
    const contrast = Math.max(0, largest / least - 1.9);
    const taste = (((seed >>> 5) * (chosen.length * 7 + chosen[0].to * 3 + 1)) % 97) / 97;
    const score = filled / (width * height) + (least * scale) / limit - cost * 0.42 - contrast * 0.25 + taste * 0.06;
    if (score > top) { top = score; best = chosen.map(({ row, size }) => ({ row, size: size * scale })); }
  };
  search(0);
  return best;
}
