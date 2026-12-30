// La coreografía de las letras en un pasillo (lib/lyricRush.ts). Cada frase es una escena: sus palabras
// llegan de algún sitio, acompañan a la cámara bien encuadradas mientras se cantan y se quitan de en
// medio moviéndose: solo se apagan cuando ya han salido de la pantalla. Todo sale del tiempo de la canción.

import { GAP, leans, LINE, pickRows, rowWidth, type LayoutWord, type Row } from "@/lib/lyricLayout";
import { clamp, glide, inside, multiply, quat, type Pose } from "@/lib/pose";

/** Una frase entera que se va recolocando, un letrero que gira, un tambor de filas, losas que se levantan del suelo (o bajan del techo), carteles a los lados, una pared que corre con la voz, o de frente al fondo y ahí se dobla la esquina o el pasillo cae o sube. */
export type SceneKind = "block" | "ring" | "drum" | "road" | "signs" | "wall" | "corner" | "drop";
/** De dónde llega cada palabra de una frase: del fondo, como una puerta que se cierra, adelantando por arriba o por abajo, levantándose, desplegándose desde la anterior, dando la vuelta al túnel; o ya estaba ahí al doblar. */
export type Entrance = "far" | "door" | "over" | "under" | "hinge" | "page" | "orbit" | "there";
/** Cómo se quita: se abre en dos, unas filas por arriba y otras por abajo, por encima, por debajo o a un lado. */
export type Leave = "doors" | "jaws" | "rise" | "duck" | "whip";

export interface RushScene {
  kind: SceneKind;
  /** 1 a la derecha o abajo, -1 a la izquierda o arriba. */
  side: number;
  enter: Entrance;
  leave: Leave;
  start: number;
  /** Cuándo empieza la siguiente. */
  end: number;
}
/** Qué se ve de una fila en un instante. `scale` es sobre el tamaño de letra con que se compone. */
export interface Look { pose: Pose; scale: number; light: number }
export type Act = (t: number) => Look;
export interface Actor { row: Row; size: number; act: Act }
export interface TimedWord extends LayoutWord { start: number; end: number }
export interface Room { width: number; height: number; seed: number }
interface Track {
  /** El centro del pasillo a esa distancia por delante de la cámara. */
  ahead: (t: number, distance: number) => Pose;
  /** Lo que lleva recorrido. */
  gone: (t: number) => number;
  hall: (t: number) => Pose;
}

/** A qué distancia se lee: al llegar y justo antes de irse. */
const READ = [1.22, 0.86];
/** Cuánto antes de cantarse sale una palabra hacia su sitio. */
const EARLY = 0.52;
/** Lo deprisa que llega y, más despacio, lo que tarda en enderezarse: el giro termina de posarse cuando ya está en su sitio. */
const MOVE = 13.5;
const TURN = 10;
/** Lo que tarda en irse. */
const DEPART = 0.46;
/** Entre palabras sueltas, en letras de alto: cada una va por su lado y juntas del todo se leerían como una. */
const SPACE = GAP * 1.6;
/** Letras que caben en un letrero sin partirlo. */
const SIGN = 12;
/** Entre qué distancias se ve venir algo, y se quita lo que ya ha quedado detrás de la cámara. */
const FOG = [3.4, 2];
const CLOSE = [-0.45, -0.2];

interface Part { x: number; y: number; d: number; yaw?: number; pitch?: number; roll?: number; scale?: number; light?: number }
/** Como algo con peso: sale de parado, coge velocidad y se posa sin que se note cuándo (0-1). */
const settled = (time: number, pace: number) => { const x = Math.max(0, time) * pace; return 1 - (1 + x + (x * x) / 2) * Math.exp(-x); };
/** Sale despacio y ya no para. */
const push = (t: number, from: number) => { const part = Math.max(0, (t - from) / DEPART); return part * part; };
/** El menor de dos, sin esquina al pasar de uno a otro. */
const softMin = (a: number, b: number) => (a ** -5 + b ** -5) ** -0.2;
const turned = ({ yaw = 0, pitch = 0, roll = 0 }: Part) => multiply(quat(1, yaw), multiply(quat(0, pitch), quat(2, roll)));
/** Cuánto da la cara a la cámara (de -1, de espaldas, a 1): de lado del todo ya no se ve nada, y por detrás se leería del revés. */
function facing({ x, y, d, yaw = 0, pitch = 0 }: Part) {
  const [across, down] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
  return ((d * Math.cos(across) - x * Math.sin(across)) * Math.cos(down) + y * Math.sin(down)) / Math.max(0.01, Math.hypot(x, y, d));
}
/** Por qué fila va: sube uno en cada uno de esos momentos. Con palabras seguidas no llega a pararse. */
const counter = (times: number[]) => (t: number) => times.reduce((sum, time) => sum + settled(t - time + 0.33, 9.5), 0);

/** Lo que le falta para llegar, según de dónde venga. `left` (su sitio) y `twist` (su giro) van de 1 a 0, y `own` es lo suyo de cada palabra (0-1): dos seguidas no giran igual. */
function arrival(enter: Entrance, left: number, twist: number, own: number, side: number, width: number, height: number): Part {
  const more = 0.8 + own * 0.4;
  if (enter === "far") return { x: -side * 0.12 * left, y: 0, d: 2.6 * left };
  if (enter === "door") return { x: side * (0.75 + width / 2) * left, y: (own - 0.5) * 0.16 * left, d: 0.3 * left, yaw: -side * 58 * more * twist, roll: side * 5 * own * twist };
  if (enter === "over" || enter === "under") {
    const way = enter === "over" ? -1 : 1;
    return { x: (own - 0.5) * 0.2 * left, y: way * 0.34 * left, d: -0.84 * left, pitch: way * 34 * more * twist, roll: (own - 0.5) * 12 * twist };
  }
  if (enter === "hinge") {
    // Tumbada hacia el fondo, se levanta sobre su borde de abajo mientras se acerca.
    const angle = 68 * more * twist;
    const bend = (angle * Math.PI) / 180;
    return { x: 0, y: (height / 2) * (1 - Math.cos(bend)) + 0.07 * left, d: (height / 2) * Math.sin(bend) + 0.5 * left, pitch: angle, roll: (own - 0.5) * 10 * twist };
  }
  if (enter === "page") {
    const angle = 66 * more * twist;
    const bend = (angle * Math.PI) / 180;
    return { x: -(width / 2) * (1 - Math.cos(bend)) + 0.1 * left, y: (own - 0.5) * 0.08 * left, d: (width / 2) * Math.sin(bend) + 0.4 * left, yaw: angle, pitch: (own - 0.5) * 14 * twist };
  }
  if (enter === "orbit") {
    // Baja en espiral desde el fondo.
    const bend = (side * 52 * more * left * Math.PI) / 180;
    return { x: Math.sin(bend) * 0.62, y: (1 - Math.cos(bend)) * -0.62, d: 0.95 * left, roll: side * 38 * more * twist, yaw: -side * 18 * twist };
  }
  return { x: 0, y: 0, d: 0 };
}

/** Lo que se ha apartado de su sitio: crece sin parar hasta quedar fuera de cuadro y detrás de la cámara. `reach`: la mitad de lo que ocupa la frase, para que lo que se va junto no se cruce. */
function departure(leave: Leave, gone: number, side: number, row: number, home: Part, half: [x: number, y: number], reach: [x: number, y: number]): Part {
  const d = -gone;
  const bent = Math.min(1, gone);
  if (leave === "doors") return { x: side * (0.52 + Math.max(0, half[0] - side * home.x)) * gone, y: 0, d, yaw: -side * 58 * bent };
  if (leave === "whip") return { x: side * (0.52 + reach[0]) * gone, y: 0, d, yaw: -side * 58 * bent };
  if (leave === "jaws") { const way = row || side; return { x: 0, y: way * (0.54 + Math.max(0, half[1] - way * home.y)) * gone, d, pitch: way * 50 * bent }; }
  const way = leave === "rise" ? -1 : 1;
  return { x: 0, y: way * (0.54 + reach[1]) * gone, d, pitch: way * 50 * bent };
}

const add = (a: Part, b: Part): Part => ({
  x: a.x + b.x, y: a.y + b.y, d: a.d + b.d, yaw: (a.yaw ?? 0) + (b.yaw ?? 0), pitch: (a.pitch ?? 0) + (b.pitch ?? 0), roll: (a.roll ?? 0) + (b.roll ?? 0),
  scale: a.scale, light: a.light,
});

/** Las palabras de una en una; las que se apoyan en la siguiente van con ella. */
function groupsOf(words: TimedWord[]) {
  const groups: number[][] = [];
  words.forEach((_, at) => {
    const group = groups[groups.length - 1];
    if (group && leans(words[at - 1]) && [...group, at].reduce((sum, one) => sum + words[one].text.length + 1, 0) <= SIGN) group.push(at); else groups.push([at]);
  });
  return groups;
}

/** Si la frase da para ese tipo de escena: una palabra que no dura nada no puede ir sola. */
export function suits(kind: SceneKind, words: TimedWord[]) {
  const letters = words.reduce((sum, { text }) => sum + text.length + 1, 0);
  const groups = groupsOf(words);
  const quickest = Math.min(...groups.slice(1).map(([at], index) => words[at].start - words[groups[index][0]].start), Infinity);
  if (kind === "ring") return groups.length >= 2 && groups.length <= 5 && quickest >= 0.26;
  if (kind === "signs") return groups.length >= 2 && groups.length <= 6 && quickest >= 0.24;
  if (kind === "drum" || kind === "road") return letters >= 12;
  if (kind === "wall") return words.length >= 4 && letters >= 16;
  return true;
}

/** Reparte una frase en filas sueltas y dice dónde está cada una en cada momento. */
export function stageScene(scene: RushScene, before: RushScene | undefined, words: TimedWord[], widths: number[], { width, height, seed }: Room, track: Track): Actor[] {
  const { kind, side, enter, leave, start } = scene;
  const tall = height / width;
  const until = Math.max(words[words.length - 1].end - 0.12, scene.end - 0.1);
  const bends = kind === "corner" || kind === "drop";
  /** Cuánto lleva de la frase; algo menos de 0 y algo más de 1 a los lados, para que nada se pare. */
  const part = (t: number) => Math.min(1.4, Math.max(-0.4, (t - start) / Math.max(0.7, until - start)));
  const near = (t: number) => READ[0] + (READ[1] - READ[0]) * part(t);
  /** La frase entera se ve algo de lado, y va girando mientras se acerca. */
  const lean = (t: number, at: Part): Part => {
    const yaw = side * (27 - 36 * part(t));
    const pitch = ((seed >>> 3) % 19) - 9 - side * 7 * part(t);
    const [across, down] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
    return { ...add(at, { x: 0, y: 0, d: 0, yaw, pitch }), x: at.x * Math.cos(across), y: at.y * Math.cos(down), d: at.d + at.x * Math.sin(across) - at.y * Math.sin(down) };
  };

  // Delante de una esquina se queda en su pared; si no, acompaña a la cámara.
  const corner = track.hall(until);
  const frame = (t: number, d: number): Pose => {
    if (!bends) return track.ahead(t, d);
    const late = Math.max(0, t - until);
    const ride = track.gone(Math.min(t, until)) - track.gone(until) + (track.gone(until + 0.1) - track.gone(until)) * 10 * 0.12 * Math.tanh(late / 0.12);
    return inside(corner, { at: [0, 0, -ride - d], turn: [0, 0, 0, 1] });
  };
  const show = (t: number, part: Part): Look => {
    const pose = inside(frame(t, part.d), { at: [part.x, part.y, 0], turn: turned(part) });
    const light = (part.light ?? 1) * glide(facing(part) / 0.1) * glide((FOG[0] - part.d) / (FOG[0] - FOG[1])) * (bends ? 1 - glide((t - until - 1) / 0.4) : glide((part.d - CLOSE[0]) / (CLOSE[1] - CLOSE[0])));
    return { pose, scale: part.scale ?? 1, light };
  };
  const spanOf = (row: Row, size: number) => rowWidth(row, widths) * (size / width);
  const single = (limit: number, wide: number) => groupsOf(words).map((group) => {
    const row = group.map((at) => [at]);
    return { row, group, size: Math.min(height * limit, width * limit * 0.9, (width * wide) / rowWidth(row, widths)) };
  });
  const lines = (share: number) => pickRows(words, { width: width * 0.86, height: Math.min(height, width * 0.9) * share, limit: width * 0.24, widths, lastAlone: false, seed });
  const beginOf = (row: Row) => words[row[0][0]].start;

  if (kind === "ring") {
    // Un letrero que da vueltas: cada palabra pasa por delante cuando le toca.
    const signs = single(0.34, 0.8);
    const turn = counter([...signs.map(({ group }) => words[group[0]].start), until + 0.12]);
    // El eje va algo torcido, y con el impulso se vence un poco.
    const rush = (t: number) => (turn(t + 0.03) - turn(t - 0.03)) / 0.06;
    const radius = Math.max(0.42, ...signs.map(({ row, size }) => spanOf(row, size) * 0.62));
    return signs.map(({ row, size }, index) => ({ row, size, act: (t) => {
      const angle = (index + 1 - turn(t)) * 92;
      const bend = (angle * Math.PI) / 180;
      const out = push(t, until + 0.05);
      return show(t, { x: Math.sin(bend) * radius, y: Math.sin(bend) * 0.08 * side + side * 0.3 * out, d: near(t) + (1 - Math.cos(bend)) * radius - out, yaw: angle, roll: side * 1.7 * rush(t), light: Math.abs(angle) < 100 ? 1 : 0 });
    } }));
  }
  if (kind === "drum") {
    // Las filas dan la vuelta a un rodillo.
    const rows = lines(1.15);
    const turn = counter([...rows.map(({ row }) => beginOf(row)), until + 0.12]);
    /** Llega rodando desde más atrás. */
    const waiting = (t: number) => 0.8 * (1 - settled(t - start + 0.7, 8));
    const radius = Math.max(0.24, ...rows.map(({ size }) => (size / width) * LINE * 1.05));
    return rows.map(({ row, size }, index) => ({ row, size, act: (t) => {
      const angle = (index + 1 - turn(t) + waiting(t)) * 58 * side;
      const bend = (angle * Math.PI) / 180;
      const out = push(t, until + 0.05);
      return show(t, { x: 0, y: Math.sin(bend) * radius - side * 0.4 * out, d: near(t) + (1 - Math.cos(bend)) * radius - out, pitch: -angle, light: Math.abs(angle) < 110 ? glide((t - start + 0.6) / 0.3) : 0 });
    } }));
  }
  if (kind === "road") {
    // Losas tumbadas en el suelo o en el techo: la que toca se levanta, y la cámara pasa por encima o por debajo.
    const rows = lines(1.05);
    const sway = (t: number) => side * (4 - 7 * part(t));
    const turn = counter([...rows.slice(1).map(({ row }) => beginOf(row)), until + 0.12]);
    return rows.map(({ row, size }, index) => ({ row, size, act: (t) => {
      const left = index - turn(t) + 2.2 * (1 - glide((t - start + 0.75) / 0.8));
      if (left < 0) { const out = left * left; return show(t, { x: 0, y: side * (0.05 + (0.52 + size / width / 2) * out), d: near(t) + 0.95 * left - 0.5 * out, pitch: side * (16 + 44 * out), roll: sway(t) }); }
      const flat = 1 - Math.exp(-((left * 1.7) ** 2));
      return show(t, { x: 0, y: side * (0.05 + 0.26 * Math.min(1, tall / 0.8) * flat), d: near(t) + 0.95 * left, pitch: side * (16 + 46 * flat), roll: sway(t) });
    } }));
  }
  if (kind === "signs") {
    // Una a cada lado: llegan del fondo y pasan de largo por el suyo.
    const signs = single(0.28, 0.58);
    return signs.map(({ row, size, group }, index) => {
      const way = index % 2 ? -side : side;
      const span = spanOf(row, size);
      const from = words[group[0]].start;
      const next = signs[index + 1] ? words[signs[index + 1].group[0]].start - 0.1 : until;
      const high = ((index * 2 + (seed % 3)) % 3 - 1) * 0.13 * Math.min(1, tall / 0.8);
      return { row, size, act: (t) => {
        const left = 1 - settled(t - from + EARLY, MOVE);
        const out = push(t, next);
        const calm = 0.98 - 0.12 * clamp((t - from) / Math.max(0.3, next - from));
        const spot: Part = { x: way * Math.max(0.06, 0.43 - span / 2) * (1 - left * 0.5), y: high * (1 - left * 0.5), d: calm + 2.4 * left, yaw: -way * (24 + 22 * (1 - settled(t - from + EARLY, TURN))) };
        return show(t, add(spot, departure("doors", out, way, 0, spot, [span / 2, 0], [0, 0])));
      } };
    });
  }
  if (kind === "wall") {
    // Una sola línea en la pared de la izquierda: corre con la voz.
    const size = Math.min(height * 0.3, width * 0.22, (width * 0.56) / Math.max(...widths));
    const spots: { row: Row; middle: number; from: number; to: number }[] = [];
    let edge = 0;
    words.forEach((_, at) => { const span = widths[at] * (size / width); spots.push({ row: [[at]], middle: edge + span / 2, from: edge, to: edge + span }); edge += span + SPACE * (size / width); });
    const voice = (t: number) => {
      let place = spots[0].from;
      words.forEach(({ start: at, end }, index) => { const next = words[index + 1]?.start ?? end; place += clamp((t - at) / Math.max(0.05, next - at)) * ((spots[index + 1]?.from ?? spots[index].to) - spots[index].from); });
      return place;
    };
    const smooth = (t: number) => [-0.2, -0.13, -0.07, 0, 0.07, 0.13, 0.2].reduce((sum, shift) => sum + voice(t + shift + 0.02), 0) / 7;
    const angle = 48;
    const bend = (angle * Math.PI) / 180;
    return spots.map(({ row, middle }) => ({ row, size, act: (t) => {
      const left = 1 - settled(t - start + 0.6, 10.5);
      const along = middle - smooth(t) - 1.7 * push(t, until) + 1.6 * left;
      return show(t, { x: 0.07 + along * Math.cos(bend), y: 0, d: 0.94 + along * Math.sin(bend), yaw: angle });
    } }));
  }

  // La frase entera: la primera palabra sale enorme y se va encogiendo y apartando para hacer sitio a las demás.
  const rows = pickRows(words, { width: width * 0.8, height: Math.min(height * 0.86, width * 0.95), limit: width * 0.26, widths, lastAlone: false, seed });
  const whole = enter === "there";
  const cells = rows.map(({ row, size }) => row.map((cell) => ({ cell, span: spanOf([cell], size), from: words[cell[0]].start })));
  const gap = rows.map(({ size }) => SPACE * (size / width));
  // Una palabra sola puede crecer hasta esto; se compone a ese tamaño para que no se vea borrosa.
  const tops = rows.map(({ size }) => Math.max(1, Math.min(2, (Math.min(tall, 1.1) * 0.52) / ((size / width) * LINE))));
  const settle = (t: number) => {
    const spans = rows.map((_, line) => {
      const here = cells[line].map(({ from }) => (whole ? 1 : settled(t - from + EARLY, MOVE)));
      const wide = here.reduce((sum, part, at) => sum + part * (cells[line][at].span + (at ? gap[line] : 0)), 0);
      const full = cells[line].reduce((sum, { span }, at) => sum + span + (at ? gap[line] : 0), 0);
      const scale = whole ? 1 : softMin(tops[line], full / Math.max(full * 0.05, wide));
      return { here, wide, scale, high: (rows[line].size / width) * LINE * scale * Math.max(...here) };
    });
    const total = spans.reduce((sum, { high }) => sum + high, 0);
    // Si no cabe a lo alto, se aleja todo un poco.
    const zoom = total > 0 ? softMin(1.02, (Math.min(tall, 1.1) * 0.9) / total) : 1;
    return { spans, total, zoom };
  };
  // Todas las palabras de la frase lo piden en el mismo instante: se calcula una vez.
  let known = NaN;
  let last = settle(start);
  const layout = (t: number) => { if (t !== known) { known = t; last = settle(t); } return last; };
  const swing = before && (before.kind === "corner" ? before.side : 0);
  return rows.flatMap(({ size }, line) => cells[line].map(({ cell, span, from }, at): Actor => {
    const wayOut = cells[line].length > 1 ? (at < cells[line].length / 2 ? -1 : 1) : (line % 2 ? -side : side);
    const wayIn = enter === "door" ? wayOut : at % 2 ? -side : side;
    const middle = (rows.length - 1) / 2;
    const level = Math.sign(line - middle);
    // Se va toda junta, o al subir, de arriba abajo: si no, unas filas cruzarían por encima de otras.
    const off = until - (leave === "rise" ? 0.07 * (rows.length - 1 - line) : 0);
    const top = tops[line];
    const own = (((seed >>> 4) + cell[0] * 37) % 89) / 88;
    return { row: [cell], size: size * top, act: (t) => {
      const { spans, total, zoom } = layout(t);
      const { here, wide, scale } = spans[line];
      let x = -wide / 2;
      for (let one = 0; one < at; one += 1) x += here[one] * (cells[line][one].span + (one ? gap[line] : 0));
      x += here[at] * ((at ? gap[line] : 0) + span / 2);
      let y = -total / 2;
      for (let one = 0; one < line; one += 1) y += spans[one].high;
      y += spans[line].high / 2;
      const real = scale * zoom;
      const home: Part = { x: x * real, y: y * zoom, d: near(t), scale: real / top };
      if (whole) {
        // Ya estaba al otro lado de la esquina: entra en cuadro al doblar.
        const left = 1 - settled(t - start + 0.32, 11);
        home.x += (swing || 0) * 0.6 * left;
        home.y += (swing ? 0 : (before?.side ?? 1) * 0.75) * left;
        home.d += 0.45 * left;
        home.yaw = -(swing || 0) * 34 * (1 - settled(t - start + 0.32, 7.5));
        home.light = glide((t - start + 0.26) / 0.2);
      } else {
        const time = t - from + EARLY;
        // Lo que va debajo llega por debajo: por arriba pasaría por delante de lo que se está cantando.
        const coming = arrival(enter === "over" && line ? "under" : enter, 1 - settled(time, MOVE), 1 - settled(time, TURN), own, wayIn, span * real, (size / width) * LINE * real);
        Object.assign(home, add(home, coming), { light: glide(time / 0.26) });
      }
      const seen = lean(t, home);
      if (bends) {
        // Al doblar se aparta hacia fuera, para no pasar por delante de la que ya se ve al otro lado.
        const away = push(t, until + 0.12) * -0.55 + 0.07 * glide((t - until + 0.7) / 0.6);
        return show(t, add(seen, kind === "corner" ? { x: side * away, y: 0, d: 0 } : { x: 0, y: side * away, d: 0 }));
      }
      const way = leave === "whip" ? side : wayOut;
      return show(t, add(seen, departure(leave, push(t, off), way, level, home, [(span * real) / 2, ((size / width) * LINE * real) / 2], [0.45, total / 2])));
    } };
  }));
}
