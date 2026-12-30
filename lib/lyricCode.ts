// Letras «dentro de la máquina»: la cámara vuela entre bloques de código, que son la propia letra en
// hexadecimal, y cada frase se descifra al llegar a su sitio. Aquí se decide todo a partir del tiempo
// de la canción: dónde está cada frase, por dónde se va a ella y qué hace cada letra. El dibujo está
// en lib/codeView.ts.
//
// Medidas: 1 es el ancho del hueco de la letra, visto desde `EYE`.

import { between, fresh, RATE, soften } from "@/lib/cameraTrack";
import type { HeldWord } from "@/lib/lyricEffects";
import { leans, type LayoutWord } from "@/lib/lyricLayout";
import { clamp, EYE, glide, inside, mix, multiply, quat, settled, type Pose } from "@/lib/pose";

export interface CodeCard { words: LayoutWord[]; start: number; end: number; seed: number; held: HeldWord[] }

/** Los signos por los que pasa una letra antes de descifrarse. */
export const NOISE = "0123456789abcdef<>/\\|=+*#%&$?:;[]{}";

/** Siempre el mismo número (0-1) para lo mismo. */
export function chance(a: number, b = 0, c = 0) {
  let value = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
  value = Math.imul(value ^ (value >>> 12), 0x297a2d39);
  return ((value ^ (value >>> 15)) >>> 0) / 4294967296;
}

interface Letter {
  sign: string;
  /** Su centro, y lo que mide. */
  x: number;
  y: number;
  size: number;
  /** Cuándo se canta. */
  born: number;
  word: number;
  /** Cuál es dentro de su palabra. */
  place: number;
}

/** Cada cuánto se repite una vocal que se sostiene, como una tecla pulsada, y cuántas veces como mucho. */
const REPEAT = 0.17;
const REPEATS = 5;
const RUN_REPEATS = 8;
/** Lo que encoge la última cuando la voz se apaga del todo. */
const FADE_SIZE = 0.5;
/** Lo más que tarda una letra en salir detrás de otra. */
const TYPING = 0.07;

/** Las letras de una palabra, con cuándo sale cada una. */
function spell(word: LayoutWord, held: HeldWord | undefined, until: number) {
  const typed: { sign: string; born: number; size: number }[] = [];
  if (!held) {
    const signs = Array.from(word.text);
    const pace = Math.min(TYPING, (Math.max(0.1, Math.min(word.end, until) - word.start) * 0.55) / signs.length);
    return signs.map((sign, index) => ({ sign, born: word.start + index * pace, size: 1 }));
  }
  const signs = Array.from(held.text);
  let from = 0;
  let clock = word.start;
  held.stretches.forEach((stretch, index) => {
    const lead = Math.min(TYPING, Math.max(0, stretch.start - clock) / Math.max(1, stretch.vowel - from));
    for (; from < stretch.vowel; from += 1) { typed.push({ sign: signs[from], born: clock, size: 1 }); clock += lead; }
    const most = held.runs && index === held.stretches.length - 1 ? RUN_REPEATS : REPEATS;
    const count = stretch.written ? stretch.copies : Math.min(most, Math.max(2, Math.round((stretch.end - stretch.start) / REPEAT)));
    const every = Math.max(0, stretch.end - clock) / (count + 1);
    for (let copy = 0; copy <= count; copy += 1) { typed.push({ sign: signs[stretch.vowel], born: clock, size: 1 - (stretch.fade * FADE_SIZE * copy) / count }); clock += every; }
    from = stretch.vowel + 1;
  });
  const size = typed[typed.length - 1].size;
  for (; from < signs.length; from += 1) { typed.push({ sign: signs[from], born: clock - 0.04, size }); clock += 0.045; }
  return typed;
}

/** De renglón a renglón, en letras de alto. */
const LEADING = 1.24;
const MOST_ROWS = 4;
/** Letra más grande que puede salir, en anchos y en altos del hueco. */
const LARGEST = [0.19, 0.36];

interface Sheet { letters: Letter[]; height: number; rows: number }

/** Reparte la frase en renglones de consola: letra de ancho fijo, todos del mismo tamaño y con sangría. `advance`: lo que avanza una letra. */
function layOut({ words, held, seed }: CodeCard, tall: number, advance: number): Sheet {
  const spelled = words.map((word, index) => spell(word, held.find((one) => one.index === index), words[index + 1]?.start ?? Infinity));
  const wide = spelled.map((letters) => letters.reduce((sum, { size }) => sum + size, 0));
  const indent = (seed >>> 3) % 3 === 0 ? 0 : 2;
  let best = { score: -Infinity, size: 0.05, cuts: [0], long: 1 };
  const search = (cuts: number[]) => {
    const rows = cuts.map((from, row) => wide.slice(from, cuts[row + 1]).reduce((sum, one) => sum + one + 1, -1) + (row ? indent : 0));
    const long = Math.max(...rows);
    const size = Math.min(0.94 / (long * advance), (0.82 * tall) / (cuts.length * LEADING), LARGEST[0], LARGEST[1] * tall);
    const loose = cuts.filter((from) => from && leans(words[from - 1])).length;
    const score = size / LARGEST[0] - (1 - Math.min(...rows) / long) * 0.08 - loose * 0.12;
    if (score > best.score) best = { score, size, cuts, long };
    if (cuts.length < MOST_ROWS) for (let at = cuts[cuts.length - 1] + 1; at < words.length; at += 1) search([...cuts, at]);
  };
  search([0]);
  const { size, cuts, long } = best;
  const letters: Letter[] = [];
  cuts.forEach((from, row) => {
    let x = (-long / 2 + (row ? indent : 0)) * advance * size;
    const y = (row - (cuts.length - 1) / 2) * LEADING * size;
    for (let word = from; word < (cuts[row + 1] ?? words.length); word += 1) {
      spelled[word].forEach((letter, place) => {
        const step = advance * size * letter.size;
        // Las que menguan se apoyan en el mismo renglón que las demás.
        letters.push({ sign: letter.sign, born: letter.born, word, place, size: size * letter.size, x: x + step / 2, y: y + size * (1 - letter.size) * 0.34 });
        x += step;
      });
      x += advance * size;
    }
  });
  return { letters, height: cuts.length * LEADING * size, rows: cuts.length };
}

/** Por dónde se va a la frase siguiente. `line`: es otro renglón de la misma pantalla. */
type Hop = "ahead" | "bend" | "dive" | "climb" | "twist" | "line";
const HOPS: Hop[] = ["ahead", "bend", "dive", "bend", "twist", "ahead", "climb", "bend"];
/** Cómo se descifra una frase. */
type Entrance = "gather" | "rain" | "deep" | "stream" | "flip";
const ENTRANCES: Entrance[] = ["gather", "rain", "deep", "stream", "flip"];

/** Frases que se leen en la misma pantalla: tan seguidas que ir volando a cada una marearía. */
const QUICK = 2.4;
const TIGHT = 0.55;
const MOST_LINES = 3;
/** Lo que dura el vuelo, y pasar al renglón de abajo. */
const TRIP = [0.8, 2.3];
const DOWN = [0.5, 0.9];
/** Llega un poco después de que empiece la frase: la primera letra ya se lee de camino. */
const LAND = 0.26;
/** Con frases pegadas no se va hasta que casi acaba la palabra que se está cantando. */
const HOLD = 0.36;
/** Anchos que se recorren por cada segundo de vuelo. */
const PACE = 1.05;
const REACH = [1, 2.3];
/** Segundos que se redondean los cambios de rumbo. */
const ROUND = 0.2;
/** Lo que se adelanta cada letra a su voz: así ya está en su sitio cuando se canta. */
const AHEAD = 0.44;
/** En un silencio largo la máquina se apaga. */
const LINGER = 1.6;
const DIM = 2;
/** Luz del código de la pantalla siguiente mientras se lee esta. */
const COMING = 0.45;

function hopTo(kind: Hop, far: number, seed: number, side: number, drop: number): Pose {
  const dice = (n: number) => chance(seed, n) * 2 - 1;
  const loose = 0.12 * far;
  if (kind === "line") return { at: [0, drop, 0], turn: [0, 0, 0, 1] };
  if (kind === "bend") {
    const angle = 38 + 26 * chance(seed, 1);
    return { at: [-side * far * 0.62, dice(2) * loose, -far * 0.72], turn: multiply(quat(1, side * angle), quat(0, dice(3) * 7)) };
  }
  if (kind === "dive" || kind === "climb") {
    const way = kind === "dive" ? 1 : -1;
    return { at: [dice(2) * loose, way * far * 0.6, -far * 0.7], turn: multiply(quat(0, way * (30 + 18 * chance(seed, 1))), quat(1, dice(3) * 12)) };
  }
  const turn = multiply(quat(1, dice(1) * 13), quat(0, dice(3) * 8));
  return { at: [dice(2) * loose * 1.6, dice(4) * loose, -far], turn: kind === "twist" ? multiply(turn, quat(2, side * (16 + 12 * chance(seed, 5)))) : turn };
}

/** Un instante de una letra, contado desde su frase. */
export interface Glyph { sign: string; x: number; y: number; z: number; size: number; light: number; white: number }

export interface CodeWorld {
  camera(t: number): Pose;
  /** Dónde está cada frase. */
  places: Pose[];
  /** A qué pantalla pertenece, y su primera frase. */
  screens: number[];
  /** Lo que se vuela hasta cada frase, en anchos. */
  hops: number[];
  /** La frase a la que mira o hacia la que va. */
  indexAt(t: number): number;
  /** Las letras de una frase en este instante. */
  glyphs(index: number, t: number): Glyph[];
  /** Cuánto se ven los bloques de código de una pantalla (0-1). */
  light(first: number, t: number): number;
}

export function planWorld(cards: CodeCard[], tall: number, advance: number): CodeWorld {
  const sheets = cards.map((card) => layOut(card, tall, advance));
  const places: Pose[] = [];
  const screens: number[] = [];
  const hops: number[] = [];
  const trips: [from: number, to: number][] = [];
  const enters: Entrance[] = [];
  const sides: number[] = [];
  let recentHops: Hop[] = [];
  let recentEnters: Entrance[] = [];
  let side = cards[0].seed % 2 ? 1 : -1;
  cards.forEach(({ start, seed }, index) => {
    // Con varios renglones, la lluvia caería por encima de los que ya se leen.
    const enter = fresh(ENTRANCES, recentEnters, (seed >>> 5) % 97, (one) => one !== "rain" || sheets[index].rows === 1);
    recentEnters = [enter, ...recentEnters].slice(0, 2);
    enters.push(enter);
    const to = start + LAND;
    const before = cards[index - 1];
    if (!before) {
      places.push({ at: [0, 0, 0], turn: [0, 0, 0, 1] });
      screens.push(0);
      hops.push(REACH[0]);
      sides.push(side);
      trips.push([start - TRIP[1], to]);
      return;
    }
    const gap = start - before.end;
    const same = start - before.start < QUICK && gap < TIGHT && index - screens[index - 1] < MOST_LINES;
    const [least, most] = same ? DOWN : TRIP;
    const length = Math.min(most, Math.max(least, gap + LAND + 0.3));
    const from = Math.max(trips[index - 1][1], to - length, before.end - HOLD);
    // Con frases muy seguidas llega un poco tarde antes que dar un latigazo.
    trips.push([from, Math.max(to, from + least)]);
    const far = Math.min(REACH[1], Math.max(REACH[0], length * PACE));
    let kind: Hop = "line";
    if (!same) {
      kind = fresh(HOPS, recentHops, (seed >>> 9) % 89);
      recentHops = [kind, ...recentHops].slice(0, 2);
      side = chance(seed, 7) < 0.7 ? -side : side;
    }
    sides.push(side);
    hops.push(same ? 0 : far);
    screens.push(same ? screens[index - 1] : index);
    places.push(inside(places[index - 1], hopTo(kind, far, seed, side, (sheets[index - 1].height + sheets[index].height) / 2 + 0.045)));
  });

  const screenEnd = screens.map((first) => cards[screens.lastIndexOf(first)].end);
  const screenNext = screens.map((first) => cards[screens.lastIndexOf(first) + 1]?.start ?? Infinity);
  /** Delante de una pantalla la cámara la rodea sin pararse nunca, cada vez de otra manera. */
  const facing = (index: number, t: number): Pose => {
    const first = screens[index];
    const { start, seed } = cards[first];
    const [end, next] = [screenEnd[index], screenNext[index]];
    const part = Math.tanh((t - (start + end) / 2) / Math.max(1.5, Math.min(5, next - start)));
    const dice = (n: number) => chance(seed, n) * 2 - 1;
    const yaw = sides[first] * ((11 + 7 * chance(seed, 11)) * part - 4 * chance(seed, 12));
    const pitch = dice(13) * 7 + dice(14) * 6 * part;
    const around = multiply(multiply(quat(1, yaw), quat(0, pitch)), quat(2, dice(15) * 2.5 * part));
    // Unas veces se acerca mientras se lee y otras se va apartando.
    return inside(inside(places[index], { at: [0, 0, 0], turn: around }), { at: [0, 0, EYE * (1.1 + (chance(seed, 16) < 0.7 ? -0.07 : 0.06) * part)], turn: [0, 0, 0, 1] });
  };
  const indexAt = (t: number) => {
    let [low, high] = [0, cards.length - 1];
    while (low < high) { const middle = (low + high + 1) >> 1; if (trips[middle][0] <= t) low = middle; else high = middle - 1; }
    return low;
  };
  const goneTo = (index: number, t: number) => glide((t - trips[index][0]) / (trips[index][1] - trips[index][0]));

  const zero = trips[0][0] - 1;
  const count = Math.ceil((cards[cards.length - 1].end + 8 - zero) * RATE);
  const lists = Array.from({ length: 7 }, () => new Float32Array(count));
  let last: Pose["turn"] = [0, 0, 0, 1];
  for (let i = 0; i < count; i += 1) {
    const t = zero + i / RATE;
    const index = indexAt(t);
    const gone = goneTo(index, t);
    const here = facing(index, t);
    const pose = index === 0 ? inside(here, { at: [0, 0, (1 - gone) * 0.9], turn: [0, 0, 0, 1] }) : gone < 1 ? mix(facing(index - 1, t), here, gone) : here;
    const sign = pose.turn.reduce((sum, value, axis) => sum + value * last[axis], 0) < 0 ? -1 : 1;
    last = pose.turn.map((value) => value * sign) as Pose["turn"];
    pose.at.forEach((value, axis) => { lists[axis][i] = value; });
    last.forEach((value, axis) => { lists[axis + 3][i] = value; });
  }
  const track = lists.map((list) => soften(list, ROUND));
  const poses = Array.from({ length: count }, (_, i): Pose => {
    const turn = [3, 4, 5, 6].map((list) => track[list][i]);
    const long = Math.hypot(...turn);
    return { at: [track[0][i], track[1][i], track[2][i]], turn: turn.map((value) => value / long) as Pose["turn"] };
  });

  /** Lo que queda encendido en un silencio tras una frase. */
  const lit = (index: number, t: number) => 1 - glide((t - screenEnd[index] - LINGER) / DIM);
  const light = (first: number, t: number) => {
    const index = indexAt(t);
    const gone = goneTo(index, t);
    const now = screens[index];
    if (first < now) return screens[now - 1] === first ? lit(first, trips[now][0]) * (index === now ? 1 - glide((gone - 0.45) / 0.55) : 0) : 0;
    // La que toca se enciende por el camino; la de después, se adivina al fondo desde que se llega.
    const before = now ? COMING * lit(now - 1, trips[now][0]) : 0;
    const arrived = index === now ? before + (1 - before) * gone : 1;
    if (first === now) return arrived * lit(now, t);
    return COMING * (now === index ? gone : 1) * lit(now, t);
  };

  const glyphs = (index: number, t: number): Glyph[] => {
    const { start, seed } = cards[index];
    const { letters } = sheets[index];
    const now = indexAt(t);
    if (t < start - AHEAD || now > index + MOST_LINES) return [];
    const next = screens.lastIndexOf(screens[index]) + 1;
    // Al irse la cámara vuelve a ser código; en su pantalla, los renglones ya cantados quedan en penumbra.
    const away = next < cards.length ? clamp((t - trips[next][0]) / (trips[next][1] - trips[next][0])) : 0;
    if (away >= 1) return [];
    const older = screens[index + 1] === screens[index] ? goneTo(index + 1, t) : 0;
    const shine = (1 - 0.6 * older) * lit(index, t) * (1 - glide((away - 0.4) / 0.6));
    if (shine <= 0.002) return [];
    const made: Glyph[] = [];
    letters.forEach(({ sign, x, y, size, born, word, place }, n) => {
      const age = t - born;
      if (age < -AHEAD) return;
      const own = chance(seed, n, 1);
      const out = 1 - settled(age + AHEAD, 13);
      const enter = enters[index];
      let [dx, dy, dz] = [0, 0, 0];
      if (enter === "gather") [dx, dy, dz] = [(own - 0.5) * 0.34, (chance(seed, n, 2) - 0.5) * (sheets[index].rows > 1 ? 0.15 : 0.3), -0.35 - 0.5 * chance(seed, n, 3)];
      else if (enter === "rain") [dx, dy, dz] = [0, -0.2 - 0.12 * own, -0.12];
      else if (enter === "deep") [dx, dy, dz] = [(chance(seed, word, 4) - 0.5) * 0.3, (chance(seed, word, 5) - 0.5) * 0.24, -1 - 0.08 * place];
      else if (enter === "stream") [dx, dy, dz] = [0.42 + 0.055 * place, (chance(seed, word, 6) - 0.5) * 0.12, -0.55];
      else dz = -0.1;
      const beat = Math.floor(t * 15 + own * 5);
      const noisy = age < (enter === "flip" ? -0.02 - 0.06 * own : -0.1);
      const back = glide((away * 1.6 - 0.45 - own * 0.45) / 0.6);
      const hot = Math.exp(-Math.max(0, age) * 3.2);
      const seen = glide((age + AHEAD) / 0.3) * shine;
      made.push({
        sign: noisy || back > 0.45 ? NOISE[Math.floor(chance(n, index, beat) * NOISE.length)] : sign,
        x: x + dx * out, y: y + dy * out, z: dz * out, size,
        light: seen * (0.9 + 0.1 * hot) * (1 - 0.45 * back), white: (0.6 + 0.4 * hot) * (1 - 0.85 * back) * (1 - 0.3 * older),
      });
      // En la lluvia, cada letra deja su estela de signos por la columna.
      if (enter === "rain" && out > 0.02) for (let step = 1; step <= 4; step += 1) {
        made.push({ sign: NOISE[Math.floor(chance(n, step, beat) * NOISE.length)], x, y: y + dy * out - step * size * 0.8, z: dz, size: size * 0.7, light: seen * glide(out * 1.6) * (0.4 - step * 0.08), white: 0.1 });
      }
    });
    return made;
  };
  return { camera: (t) => between(poses, (t - zero) * RATE), places, screens, hops, indexAt, glyphs, light };
}

/** Lo que se aparta el código del centro, donde se lee, y hasta dónde llega. */
const CLEAR = [0.64, 0.14];
const SPREAD = [1, 0.75];
/** Los que rodean el camino y los que se ven detrás de la frase. */
const BLOCKS = 26;
const BEHIND = 9;
const BYTES = 8;

/** Los bloques de código que rodean una pantalla, contados desde ella: la propia letra en hexadecimal. */
export function codeAround(text: string, seed: number, hop: number, tall: number, advance: number): Glyph[] {
  const bytes = Array.from(new TextEncoder().encode(`${text} `));
  const made: Glyph[] = [];
  for (let block = 0; block < BLOCKS + BEHIND; block += 1) {
    const dice = (n: number) => chance(seed, block, n);
    const angle = ((block * 0.618 + dice(1) * 0.12) % 1) * Math.PI * 2;
    const behind = block >= BLOCKS;
    const z = behind ? -0.9 - 1.5 * dice(2) : 0.6 * hop - (0.6 * hop + 1.5) * ((block + dice(2)) / BLOCKS);
    // Casi todos pequeños; alguno, grande y suelto.
    const big = !behind && dice(5) < 0.14;
    const size = big ? 0.05 + 0.03 * dice(6) : 0.019 + 0.014 * dice(6);
    const rows = big ? 1 + Math.floor(dice(7) * 2) : 5 + Math.floor(dice(7) * 8);
    const wide = big ? 3 : BYTES;
    const signs = big ? 0 : BYTES;
    const long = wide * 3 + (signs ? signs + 1 : -1);
    // Ni un bloque ancho llega a donde se lee.
    const half = (long * advance * size) / 2;
    const [cx, cy] = behind ? [(dice(3) - 0.5) * 2.6, (dice(4) - 0.5) * 2.2 * tall]
      : [Math.cos(angle) * (CLEAR[0] + half * Math.abs(Math.cos(angle)) + dice(3) * SPREAD[0]), Math.sin(angle) * (tall / 2 + CLEAR[1] + dice(4) * SPREAD[1])];
    let from = Math.floor(dice(8) * bytes.length);
    for (let row = 0; row < rows; row += 1, from += wide) {
      // Renglones más cortos y huecos, como en un volcado de verdad.
      if (!big && chance(seed, block * 31 + row, 9) < 0.14) continue;
      const light = (0.45 + 0.55 * chance(seed, block * 31 + row, 10)) * (behind ? 0.6 : 1);
      const put = (sign: string, column: number) => { if (sign !== " ") made.push({ sign, x: cx + (column - long / 2) * advance * size, y: cy + (row - rows / 2) * size * 1.3, z, size, light, white: 0 }); };
      for (let one = 0; one < wide; one += 1) {
        const byte = bytes[(from + one) % bytes.length];
        const hex = byte.toString(16).padStart(2, "0");
        put(hex[0], one * 3);
        put(hex[1], one * 3 + 1);
        if (signs) put(byte > 32 && byte < 127 ? String.fromCharCode(byte) : byte === 32 ? " " : ".", wide * 3 + 1 + one);
      }
    }
  }
  return made;
}
