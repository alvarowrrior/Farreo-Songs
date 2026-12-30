// Las partes rápidas del escenario 3D: cuando la letra encadena frases sin respirar, las paredes dejan
// paso a un pasillo que la cámara recorre corriendo. Nunca frena del todo ni retrocede. Aquí se traza el
// camino y se elige qué hace cada frase; cómo se mueven sus palabras está en lib/rushScenes.ts.

import { clamp, glide, inside, multiply, quat, rotate, type Pose, type Vec } from "@/lib/pose";
import { stageScene, suits, type Act, type Actor, type Entrance, type Leave, type Room, type RushScene, type SceneKind, type TimedWord } from "@/lib/rushScenes";

interface RushCard { start: number; end: number; seed: number; last: boolean; words: TimedWord[] }

/** Entre dos frases seguidas: lo que pueden separarse, y de comienzo a comienzo. */
const TIGHT = 0.3;
const STEP = 2.6;
/** Las que tiene que haber, lo que tienen que durar y cuánto más deprisa que el resto de la canción. */
const LEAST = 6;
const LASTS = 9;
const FASTER = 0.8;

/** Las partes rápidas de una letra: [primer cartel, último]. */
export function findRushes(cards: RushCard[]): [from: number, to: number][] {
  const lines: { from: number; to: number; start: number; end: number }[] = [];
  cards.forEach(({ start, end }, index) => {
    const line = lines[lines.length - 1];
    if (line && !cards[index - 1].last) { line.to = index; line.end = end; } else lines.push({ from: index, to: index, start, end });
  });
  const steps = lines.slice(1).map(({ start }, index) => start - lines[index].start);
  const runs: [number, number][] = [];
  let first = 0;
  lines.forEach((line, index) => {
    const next = lines[index + 1];
    if (next && next.start - line.end <= TIGHT && steps[index] <= STEP) return;
    if (index - first + 1 >= LEAST && line.end - lines[first].start >= LASTS) runs.push([first, index]);
    first = index + 1;
  });
  const calm = steps.filter((_, index) => !runs.some(([from, to]) => index >= from && index < to)).sort((a, b) => a - b);
  const usual = calm[calm.length >> 1] ?? 0;
  return runs.filter(([from, to]) => (lines[to].end - lines[from].start) / (to - from + 1) < usual * FASTER).map(([from, to]) => [lines[from].from, lines[to].to]);
}

const STRAIGHT: SceneKind[] = ["block", "signs", "drum", "block", "road", "ring", "block", "wall"];
const ENTRANCES: Entrance[] = ["far", "door", "over", "hinge", "page", "orbit", "under"];
const LEAVES: Leave[] = ["doors", "rise", "jaws", "whip", "duck"];
const atEnd = (kind: SceneKind) => kind === "corner" || kind === "drop";

export interface Rush {
  camera: (t: number) => Pose;
  /** El centro del pasillo a esa distancia del principio, y la que se lleva recorrida. */
  along: (distance: number) => Pose;
  gone: (t: number) => number;
  scenes: Map<number, RushScene>;
  /** Las filas de una frase y dónde está cada una en cada momento. `widths` es lo que ocupa cada palabra, en letras de alto. */
  lay: (index: number, words: TimedWord[], widths: number[], room: Room) => Actor[];
  /** Lo que hacen las filas de cada frase ya repartida, en su orden. */
  acts: Map<number, Act[]>;
  start: number;
  end: number;
  /** Desde dónde sigue el escenario de siempre. */
  exit: Pose;
}

/** Anchos por segundo, al entrar y al salir: va a más. */
const SPEED = [1.35, 1.8];
/** Delante de una esquina levanta el pie. */
const BRAKE = 0.72;
const TURN = 66;
/** Lo que se inclina el pasillo al caer o subir. */
const SLOPE = 34;
const RATE = 60;
/** Segundos que se redondea cada giro y cada cambio de velocidad. */
const ROUND = 0.27;
const EASE = 0.38;
/** Lo que dura una caída. */
const FALL = 1.5;
/** Cada cuántas frases hay esquina o caída, como poco y como mucho. */
const CORNER = [2, 4];
/** Lo que tarda en doblar después de acabar la frase: así se lee entera y la siguiente aparece en plena curva. */
const HOLD = 0.16;
/** La cámara mira hacia donde el pasillo irá dentro de un momento, como quien conduce: así lo que lleva delante no se sale en las curvas. */
const LOOK = 0.32;

/** Una lista de valores suavizada con una campana de `width` segundos. */
function soften(values: Float32Array, width: number) {
  const reach = Math.ceil(width * RATE * 3);
  const bell = Array.from({ length: reach * 2 + 1 }, (_, index) => Math.exp(-0.5 * ((index - reach) / (width * RATE)) ** 2));
  const total = bell.reduce((sum, value) => sum + value, 0);
  return values.map((_, at) => bell.reduce((sum, weight, index) => sum + weight * values[Math.min(values.length - 1, Math.max(0, at + index - reach))], 0) / total);
}

/** De una lista, el primero que no ha salido hace poco, empezando por donde diga el dado. */
function fresh<Kind>(list: Kind[], recent: Kind[], pick: number, fits: (kind: Kind) => boolean = () => true) {
  const turned = list.map((_, index) => list[(index + pick) % list.length]);
  return turned.find((kind) => !recent.includes(kind) && fits(kind)) ?? turned.find(fits) ?? list[0];
}

function choose(cards: RushCard[], from: number, to: number) {
  const scenes = new Map<number, RushScene>();
  let turn = cards[from].seed % 2 ? 1 : -1;
  let side = -turn;
  let slope = turn;
  let bend: SceneKind = "drop";
  let kinds: SceneKind[] = [];
  let entrances: Entrance[] = [];
  let leaves: Leave[] = [];
  let left = CORNER[0];
  for (let index = from; index <= to; index += 1) {
    const { start, seed, words } = cards[index];
    const pick = (seed >>> 6) % 997;
    side = -side;
    const before = scenes.get(index - 1);
    const bends = left === 0 && index < to;
    let kind: SceneKind;
    if (bends) {
      // Más esquinas que caídas, y nunca dos caídas seguidas.
      bend = bend === "corner" && pick % 5 < 3 ? "drop" : "corner";
      if (bend === "drop") slope = -slope; else turn = pick % 4 ? -turn : turn;
      side = bend === "drop" ? slope : turn;
      kind = bend;
      left = CORNER[0] + (pick % (CORNER[1] - CORNER[0] + 1));
    } else {
      // Al otro lado de una esquina, la frase ya está puesta.
      kind = index === from || (before && atEnd(before.kind)) ? "block" : fresh(STRAIGHT, kinds, pick, (one) => suits(one, words));
      kinds = [kind, ...kinds].slice(0, 2);
      left = Math.max(0, left - 1);
    }
    const enter = before && atEnd(before.kind) ? "there" : index === from ? "far" : fresh(ENTRANCES, entrances, pick >> 2);
    const leave = fresh(LEAVES, leaves, pick >> 4);
    if (kind === "block" || atEnd(kind)) entrances = [enter, ...entrances].slice(0, 3);
    if (kind === "block") leaves = [leave, ...leaves].slice(0, 2);
    scenes.set(index, { kind, side, enter, leave, start, end: index < to ? cards[index + 1].start : cards[index].end + 0.35 });
  }
  return scenes;
}

export function planRush(cards: RushCard[], from: number, to: number, base: Pose): Rush {
  const start = cards[from].start;
  const end = cards[to].end;
  const scenes = choose(cards, from, to);
  const zero = start - 3;
  // Tras la última frase sigue avanzando despacio hasta que llegue la siguiente, por mucho que tarde.
  const next = cards[to + 1]?.start ?? end;
  const count = Math.ceil((Math.max(end, next) + 4 - zero) * RATE);
  const list = () => new Float32Array(count);
  const [speeds, turns, slopes] = [list(), list(), list()];
  const span = (values: Float32Array, a: number, b: number, value: number, times = false) => {
    for (let i = Math.max(0, Math.round((a - zero) * RATE)); i < Math.min(count, (b - zero) * RATE); i += 1) values[i] = times ? values[i] * value : values[i] + value;
  };
  for (let i = 0; i < count; i += 1) {
    const t = zero + i / RATE;
    speeds[i] = (SPEED[0] + (SPEED[1] - SPEED[0]) * Math.min(1, Math.max(0, (t - start) / (end - start)))) * (0.1 + 0.9 * glide((t - start + 1.1) / 1.2) * (1 - glide((t - end + 0.2) / 1.7)));
  }
  scenes.forEach(({ kind, side, start: at, end: until }) => {
    if (atEnd(kind)) {
      span(speeds, at - 0.1, until, BRAKE, true);
      if (kind === "corner") span(turns, until + HOLD, Infinity, -side * TURN);
      else span(slopes, until + HOLD, until + FALL, side * SLOPE);
    }
  });
  const speed = soften(speeds, EASE);
  const heading = soften(turns, ROUND);
  const slope = soften(slopes, ROUND);
  const far = list();
  const halls: Pose[] = [];
  const cameras: Pose[] = [];
  let at: Vec = [0, 0, 0];
  const behind = Math.round(LOOK * RATE);
  for (let i = 0; i < count; i += 1) {
    const past = Math.max(0, i - behind);
    const turn = multiply(quat(1, heading[past]), quat(0, slope[past]));
    const step = speed[i] / RATE;
    if (i) {
      const [x, y, z] = rotate(turn, [0, 0, -step]);
      at = [at[0] + x, at[1] + y, at[2] + z];
      far[i] = far[i - 1] + step;
    }
    const hall = inside(base, { at, turn });
    halls.push(hall);
    // En las curvas se tumba, como una moto.
    const lean = -((heading[Math.min(count - 1, i + 1)] - heading[Math.max(0, i - 1)]) * RATE) / 2 * 0.085;
    cameras.push({ at: hall.at, turn: multiply(base.turn, multiply(multiply(quat(1, heading[i]), quat(0, slope[i])), quat(2, lean))) });
  }
  const between = (poses: Pose[], place: number): Pose => {
    const index = Math.min(count - 2, Math.max(0, Math.floor(place)));
    const part = clamp(place - index);
    const [a, b] = [poses[index], poses[index + 1]];
    return { at: a.at.map((value, axis) => value + (b.at[axis] - value) * part) as Vec, turn: a.turn.map((value, axis) => value + (b.turn[axis] - value) * part) as Pose["turn"] };
  };
  const placeOf = (t: number) => (t - zero) * RATE;
  const hall = (t: number) => between(halls, placeOf(t));
  const gone = (t: number) => {
    const place = Math.min(count - 1.001, Math.max(0, placeOf(t)));
    const index = Math.floor(place);
    return far[index] + (far[index + 1] - far[index]) * (place - index);
  };
  const along = (distance: number) => {
    let [low, high] = [0, count - 1];
    while (high - low > 1) { const middle = (low + high) >> 1; if (far[middle] < distance) low = middle; else high = middle; }
    return between(halls, low + (distance - far[low]) / Math.max(1e-6, far[high] - far[low]));
  };
  const ahead = (t: number, distance: number) => along(gone(t) + distance);
  const acts: Rush["acts"] = new Map();
  const lay: Rush["lay"] = (index, words, widths, room) => {
    const actors = stageScene(scenes.get(index)!, scenes.get(index - 1), words, widths, room, { ahead, gone, hall });
    acts.set(index, actors.map(({ act }) => act));
    return actors;
  };
  return { camera: (t) => between(cameras, placeOf(t)), along, gone, scenes, lay, acts, start, end, exit: hall(Math.max(end + 1.2, next)) };
}
