// El escenario 3D de las letras gigantes: cada frase es una pared puesta en el espacio y una cámara
// las recorre. Todo sale del tiempo de la canción, así que al pausar se para, al saltar cae en su
// sitio y en cada escucha hace el mismo camino.
//
// Medidas: 1 es el ancho de una pared. Ejes de CSS: x a la derecha, y hacia abajo, z hacia quien mira.

import type { LyricCue } from "@/lib/lyrics";

export type Vec = [x: number, y: number, z: number];
type Quat = [x: number, y: number, z: number, w: number];
export interface Pose { at: Vec; turn: Quat }

const RAD = Math.PI / 180;
const quat = (axis: 0 | 1 | 2, degrees: number): Quat => {
  const half = (degrees * RAD) / 2;
  const turn: Quat = [0, 0, 0, Math.cos(half)];
  turn[axis] = Math.sin(half);
  return turn;
};
const multiply = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];
const undo = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
const rotate = (turn: Quat, [x, y, z]: Vec): Vec => {
  const [rx, ry, rz] = multiply(multiply(turn, [x, y, z, 0]), undo(turn));
  return [rx, ry, rz];
};
/** Una postura contada desde otra. */
export const inside = (base: Pose, { at, turn }: Pose): Pose => {
  const [x, y, z] = rotate(base.turn, at);
  return { at: [base.at[0] + x, base.at[1] + y, base.at[2] + z], turn: multiply(base.turn, turn) };
};
const mix = (a: Pose, b: Pose, part: number): Pose => {
  const near = a.turn.reduce((sum, value, index) => sum + value * b.turn[index], 0);
  const sign = near < 0 ? -1 : 1;
  const angle = Math.acos(Math.min(1, Math.abs(near)));
  const [p, q] = angle < 0.001 ? [1 - part, part] : [Math.sin((1 - part) * angle) / Math.sin(angle), Math.sin(part * angle) / Math.sin(angle)];
  return {
    at: a.at.map((value, index) => value + (b.at[index] - value) * part) as Vec,
    turn: a.turn.map((value, index) => value * p + b.turn[index] * q * sign) as Quat,
  };
};

/** La postura como `matrix3d` de CSS. */
export function matrixOf({ at, turn: [x, y, z, w] }: Pose, unit: number) {
  const values = [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    at[0] * unit, at[1] * unit, at[2] * unit, 1,
  ];
  return `matrix3d(${values.map((value) => value.toFixed(5)).join(",")})`;
}
/** Dónde queda el mundo visto desde la cámara. */
const viewFrom = ({ at, turn }: Pose): Pose => {
  const back = undo(turn);
  return { at: rotate(back, [-at[0], -at[1], -at[2]]), turn: back };
};

function paceOf(cues: LyricCue[]) {
  const sung = cues.reduce((sum, { start, end }) => sum + Math.min(end - start, 6), 0);
  const words = cues.reduce((sum, { text }) => sum + text.split(/\s+/).length, 0);
  return {
    shouts: cues.filter(({ text }) => text.includes("!")).length / cues.length,
    /** Palabras por segundo mientras se canta, y contando también los silencios. */
    pace: words / sung,
    flow: words / (cues[cues.length - 1].end - cues[0].start),
    /** Lo que dura una frase. */
    line: sung / cues.length,
  };
}

/** Letra tranquila: sin gritos, pocas palabras por segundo y frases que dan tiempo a pasear por ellas. */
function isCalm(cues: LyricCue[]) {
  if (cues.length < 8) return false;
  const { shouts, pace, line } = paceOf(cues);
  return shouts <= 0.08 && pace <= 2.25 && line >= 1.9;
}

/** Letra que se lee como un poema: frases largas y con aire entre ellas. Va escrita a tinta (lib/lyricInk.ts). */
function isPoem(cues: LyricCue[]) {
  if (cues.length < 8) return false;
  const { shouts, flow, line } = paceOf(cues);
  // Cuanto más largas las frases, menos aire les hace falta.
  return shouts <= 0.08 && flow <= 1.6 && flow <= line * 0.45;
}

/** Cómo salen las letras en grande: tarjetas, paredes en 3D (components/preview/LyricStage.tsx) o a tinta. */
export const LYRIC_STYLES = ["cards", "stage", "ink"] as const;
export type LyricStyle = (typeof LYRIC_STYLES)[number];
/** El que le va a una letra cuando nadie lo ha elegido en su ficha. */
export const pickStyle = (cues: LyricCue[]): LyricStyle => (isPoem(cues) ? "ink" : isCalm(cues) ? "stage" : "cards");

/** Distancia a la que una pared se ve a su tamaño, en anchos. */
export const EYE = 0.92;

/** Lo que se aparta la cámara de una pared para cantarla. */
const BACK = EYE * 1.13;
/** De una caja a la siguiente. */
const AHEAD = 2.7;

export interface StageCard {
  start: number;
  end: number;
  seed: number;
  /** La frase entera; si es larga ocupa varias paredes y `last` marca la última. */
  line: string;
  last: boolean;
}

const MAX_WALLS = 4;
const JOIN = 0.6;

/** Reparte las frases en cajas: las que van unidas comparten una, y se cambia donde se cierra una idea. */
export function toBoxes(cards: StageCard[]): number[][] {
  const gaps = cards.slice(1).map((card, index) => Math.max(0, card.start - cards[index].end));
  const usual = Math.max(0.3, [...gaps].sort((a, b) => a - b)[gaps.length >> 1] ?? 0);
  const opens = (line: string) => /^[^\p{L}]*\p{Lu}/u.test(line);
  // La mayúscula solo dice algo si en esta letra hay versos que empiezan sin ella.
  const capitals = cards.filter(({ line }) => opens(line)).length < cards.length * 0.9;
  const boxes: number[][] = [];
  cards.forEach((card, index) => {
    const box = boxes.at(-1);
    const before = cards[index - 1];
    if (!box || !before) { boxes.push([index]); return; }
    const gap = gaps[index - 1];
    let apart = [-0.35, 0.15, 0.45][box.length - 1] ?? 0;
    apart += Math.min(0.8, Math.max(-0.3, (gap / usual - 1) * 0.5)) + (gap > 2.5 ? 0.6 : 0);
    if (/[.!?…]["»”)\]]*$/.test(before.line)) apart += 0.6;
    else if (/[,;:]$/.test(before.line)) apart -= 0.4;
    if (capitals) apart += opens(card.line) ? 0.35 : -0.35;
    if (box.length < MAX_WALLS && (!before.last || apart < JOIN)) box.push(index);
    else boxes.push([index]);
  });
  return boxes;
}

/** Hacia dónde se mira desde el centro de la caja: grados a la izquierda y hacia abajo. */
type Look = [left: number, down: number];
/** Cómo se colocan las paredes de una caja y por dónde se sale: siempre entre medias de dos. */
function furnish(count: number, seed: number, tall: number): { looks: Look[]; exit: Look } {
  // Lo justo para que el techo o el foso no se monte con la pared de enfrente.
  const tilt = (seed & 1 ? -1 : 1) * Math.max(50, (2 * Math.atan(tall / 2 / BACK)) / RAD + 8);
  const side = seed & 2 ? 1 : -1;
  if (count === 1) return { looks: [[0, 0]], exit: [side * 38, 0] };
  if (count === 2) return seed % 5 ? { looks: [[42, 0], [-42, 0]], exit: [0, 0] } : { looks: [[0, 0], [0, tilt]], exit: [0, tilt / 2] };
  if (count === 3) return seed % 3 ? { looks: [[64, 0], [0, 0], [-64, 0]], exit: [-32, 0] } : { looks: [[42, 0], [-42, 0], [0, tilt]], exit: [0, 0] };
  return { looks: [[64, 0], [0, 0], [-64, 0], [0, tilt]], exit: [0, tilt / 2] };
}
const toward = ([left, down]: Look, far: number): Pose => {
  const turn = multiply(quat(1, left), quat(0, down));
  return { at: rotate(turn, [0, 0, -far]), turn };
};

export interface Path {
  walls: Pose[];
  /** Hacia dónde sigue girando la cámara delante de cada pared: 1 a la izquierda, -1 a la derecha. */
  ways: number[];
  /** Viaje hasta cada pared: cuándo sale y cuándo ha llegado. */
  trips: [from: number, to: number][];
  /** Número de la primera pared de su caja. */
  boxes: number[];
}

const LAND = 0.3;
const TRIP = [0.8, 1.9];
/** Lo menos que puede durar un giro dentro de la caja, y pasar a otra. */
const QUICKEST = [0.6, 0.8];

export function planPath(cards: StageCard[], tall: number): Path {
  const path: Path = { walls: [], ways: [], trips: [], boxes: [] };
  let center: Pose = { at: [0, 0, 0], turn: [0, 0, 0, 1] };
  toBoxes(cards).forEach((box) => {
    const seed = cards[box[0]].seed >>> 3;
    const { looks, exit } = furnish(box.length, seed, tall);
    let heading = 0;
    box.forEach((index, place) => {
      const { start, seed: dice } = cards[index];
      const [left] = looks[place];
      path.walls.push(inside(center, toward(looks[place], BACK)));
      // Sigue girando hacia donde iba: la llegada no frena en seco.
      path.ways.push(Math.sign(left - heading) || (dice % 2 ? 1 : -1));
      path.boxes.push(box[0]);
      heading = left;
      const to = start + LAND;
      if (!index) { path.trips.push([start - 2, to]); return; }
      const length = Math.min(TRIP[1], Math.max(TRIP[0], start - cards[index - 1].end + 0.75));
      const from = Math.max(path.trips[index - 1][1], to - length);
      // Con frases muy seguidas llega un poco tarde antes que dar un latigazo.
      path.trips.push([from, Math.max(to, from + QUICKEST[place ? 0 : 1])]);
    });
    center = inside(center, toward(exit, AHEAD));
  });
  return path;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
/** Arranca y frena sin que se note cuándo. */
const glide = (value: number) => { const x = clamp(value); return x * x * x * (x * (x * 6 - 15) + 10); };

/** Delante de una pared la cámara la mira de lado, haciendo esquina, y la va encarando mientras se acerca. */
function facing({ walls, ways }: Path, cards: StageCard[], index: number, t: number): Pose {
  const { start, end, seed } = cards[index];
  const next = cards[index + 1]?.start ?? end + 2;
  // Nunca se para del todo, ni en un silencio largo.
  const part = Math.tanh((t - (start + end) / 2) / Math.max(1.4, Math.min(5, next - start)));
  const around = multiply(quat(1, ways[index] * (14 * part - 19)), quat(0, ((seed >>> 3) % 13) - 6 - part * 5));
  const from: Pose = { at: walls[index].at, turn: multiply(walls[index].turn, multiply(around, quat(2, -ways[index] * part * 1.6))) };
  return inside(from, { at: [0, 0, BACK - EYE * 0.05 * part], turn: [0, 0, 0, 1] });
}

export interface Shot {
  /** El mundo visto desde la cámara. */
  view: Pose;
  /** La pared a la que mira o hacia la que va. */
  index: number;
  /** Cuánto lleva del viaje hasta ella (0-1). */
  gone: number;
  /** Luz del ambiente (0-1): se apaga en los silencios largos. */
  air: number;
  /** Cuánto se ve cada pared de alrededor (0-1), por su número. */
  light: (wall: number) => number;
}

/** Lo que queda encendida una pared ya cantada mientras se está en la siguiente. */
const AFTER = 0.6;

/** La primera pared que aún se ve: las de su caja y, mientras viaja a otra, las de la que deja. */
export const firstLit = ({ boxes }: Path, index: number) => (boxes[index] === index && index ? boxes[index - 1] : boxes[index]);

/** Qué ve la cámara en este instante. */
export function shotAt(path: Path, cards: StageCard[], t: number): Shot {
  let index = 0;
  while (index + 1 < cards.length && t >= path.trips[index + 1][0]) index += 1;
  const [from, to] = path.trips[index];
  const gone = glide((t - from) / (to - from));
  const here = facing(path, cards, index, t);
  let camera = here;
  if (index === 0) camera = inside(here, { at: [0, 0, (1 - gone) * 0.9], turn: [0, 0, 0, 1] });
  else if (gone < 1) {
    camera = mix(facing(path, cards, index - 1, t), here, gone);
    // Dentro de la caja, a medio giro se aleja para que se vean las dos paredes; al salir va derecha.
    if (path.boxes[index] !== index) camera = inside(camera, { at: [0, 0, 0.62 * (4 * gone * (1 - gone)) ** 1.5], turn: [0, 0, 0, 1] });
  }
  const view = viewFrom(camera);
  // En un silencio largo se apaga el escenario, y lo que se apagó no vuelve al viajar a la siguiente.
  const lit = (wall: number) => {
    let left = 1;
    for (let one = wall; one <= index; one += 1) left *= 1 - glide(((one === index ? t : path.trips[one + 1][0]) - cards[one].end - 1.4) / 1.8);
    return left;
  };
  const air = lit(index) + (index ? (lit(index - 1) - lit(index)) * (1 - gone) : 0);
  const light = (wall: number) => {
    const leaving = path.boxes[index] === index;
    const kept = wall === index - 1 ? 1 - (leaving ? 0 : (1 - AFTER) * gone) : AFTER;
    const fade = wall === index ? glide((t - from) / (to - from) * 1.6)
      : wall < firstLit(path, index) || wall > index ? 0
        : leaving ? kept * (1 - glide((gone - 0.45) / 0.55)) : kept;
    // Al pasar a su lado, desaparece antes de darse contra ella.
    const depth = -inside(view, path.walls[wall]).at[2];
    return fade * lit(wall) * glide((depth - 0.3) / 0.5);
  };
  return { view, index, gone, air, light };
}
