// La cámara de las letras a tinta (lib/lyricInk.ts): dónde va cada verso en la hoja y con qué planos se
// recorre. Un plano dura uno o varios versos y tiene su propio movimiento; no se repite hasta haber
// pasado por otros. Todo sale del tiempo de la canción y de la semilla de cada verso.

export type Pair = [x: number, y: number];
export interface Place { at: Pair; angle: number }
/** Qué punto de la hoja se mira, la inclinación en grados y la distancia. */
interface View { x: number; y: number; yaw: number; pitch: number; roll: number; far: number }
type Tilt = Pick<View, "yaw" | "pitch" | "roll" | "far">;

export interface Subject {
  start: number;
  end: number;
  seed: number;
  /** Sigue la estrofa del anterior, que se queda a la vista. */
  joined: boolean;
  carved: boolean;
  /** Medio tamaño de lo que hay que ver. */
  half: Pair;
  /** Por dónde va la pluma, desde el centro del verso. */
  path: { time: number; at: Pair }[];
}

interface Move { from: Tilt; to: Tilt; /** Empieza pegado a la pluma y se aparta hasta verlo entero. */ follow?: boolean }
const tilt = (yaw: number, pitch: number, roll: number, far: number): Tilt => ({ yaw, pitch, roll, far });
const MOVES: Move[] = [
  // Acercarse despacio.
  { from: tilt(9, 32, -3, 1.28), to: tilt(14, 33, 1, 0.96) },
  // Rodear la hoja.
  { from: tilt(-36, 12, -4, 1.04), to: tilt(30, 24, 4, 1) },
  // De ras del papel a verlo desde arriba.
  { from: tilt(12, 52, 3, 1), to: tilt(-16, 14, -3, 1.03) },
  // A ras, casi quieta.
  { from: tilt(-12, 47, -4, 1.04), to: tilt(-22, 42, -2, 0.98) },
  // Cenital que baja girando.
  { from: tilt(3, -5, 14, 1.34), to: tilt(-12, 10, -5, 0.98) },
  // Desde el otro lado de la mesa: lo de arriba, cerca.
  { from: tilt(14, -38, 5, 1.05), to: tilt(30, -27, 1, 0.98) },
  // De costado.
  { from: tilt(40, 5, 3, 1), to: tilt(33, 24, -2, 1.02) },
  // Con la pluma.
  { from: tilt(20, 36, -5, 0.94), to: tilt(-14, 30, 2, 0.99), follow: true },
  // Alejarse hasta que cabe todo.
  { from: tilt(-20, 26, 6, 0.95), to: tilt(-29, 20, 1, 1.05) },
];

function roller(seed: number) {
  let value = seed || 1;
  return () => { value = (value * 1664525 + 1013904223) >>> 0; return value / 4294967296; };
}
const mix = (a: number, b: number, part: number) => a + (b - a) * part;
const glide = (value: number) => { const x = Math.min(1, Math.max(0, value)); return x * x * x * (x * (x * 6 - 15) + 10); };
const RAD = Math.PI / 180;

/** Cuándo acaba de escribirse. */
const writtenAt = ({ path }: Subject) => path[path.length - 1].time;

/** Pone los versos en la hoja: los de una estrofa, uno debajo de otro; los demás, hacia cualquier lado. */
export function placeVerses(subjects: Subject[], width: number, height: number) {
  const places: Place[] = [];
  subjects.forEach(({ seed, joined, carved, half }, index) => {
    const next = roller(seed ^ 0x5bd1);
    next();
    const last = places[index - 1];
    if (!last) { places.push({ at: [0, 0], angle: (next() - 0.5) * 9 }); return; }
    if (joined) {
      const angle = Math.max(-11, Math.min(11, last.angle + (next() - 0.5) * 9));
      places.push({ at: [last.at[0] + (next() - 0.5) * width * 0.22, last.at[1] + subjects[index - 1].half[1] + half[1] + height * 0.04], angle });
      return;
    }
    // El calado cae casi encima del anterior, que su mancha se traga.
    // Más hacia arriba o abajo que hacia los lados: cae fuera del anterior sin tener que irse lejos.
    const way = (next() < 0.5 ? 1 : -1) * (40 + next() * 100) * RAD;
    // Con el anterior recién escrito no da tiempo a ir lejos.
    const spare = subjects[index].start - writtenAt(subjects[index - 1]);
    const reach = carved ? 0.2 : mix(0.46, 0.62 + next() * 0.2, glide(spare / 1.6));
    places.push({ at: [last.at[0] + Math.cos(way) * width * reach, last.at[1] + Math.sin(way) * height * reach], angle: (next() - 0.5) * 20 });
  });
  return places;
}

/** Hacia dónde apuntan la derecha, el abajo y el frente de la cámara. */
function axes({ yaw, pitch, roll }: Tilt) {
  const [sa, ca, sb, cb, sc, cc] = [yaw, pitch, roll].flatMap((degrees) => [Math.sin(degrees * RAD), Math.cos(degrees * RAD)]);
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([px, py, pz]) => {
    const [rx, ry] = [px * cc - py * sc, px * sc + py * cc];
    const [ty, tz] = [ry * cb - pz * sb, ry * sb + pz * cb];
    return [rx * ca + tz * sa, ty, -rx * sa + tz * ca];
  });
}

/** De la pantalla (desde el centro de la letra) a la hoja, en columnas para el sombreador. */
function lensOf(view: View, eye: number) {
  const [right, down, front] = axes(view);
  const back = front.map((value) => -value * eye * view.far);
  return [right, down, front.map((value) => value * eye)].flatMap(([dx, dy, dz]) => [
    (view.x + back[0]) * dz - dx * back[2], (view.y + back[1]) * dz - dy * back[2], dz,
  ]);
}

/** Desde dónde se ven enteros unos puntos con una inclinación: lo inclinado ocupa menos y hay que acercarse. */
function frame(points: Pair[], tilt: Tilt, eye: number, width: number, height: number) {
  const [right, down, front] = axes(tilt);
  let x = points.reduce((sum, point) => sum + point[0], 0) / points.length;
  let y = points.reduce((sum, point) => sum + point[1], 0) / points.length;
  let far = 1;
  for (let pass = 0; pass < 7; pass += 1) {
    const seen = points.map(([px, py]) => {
      const [dx, dy] = [px - x, py - y];
      const depth = dx * front[0] + dy * front[1] + eye * far;
      const scale = eye / Math.max(depth, eye * 0.2);
      return [(dx * right[0] + dy * right[1]) * scale, (dx * down[0] + dy * down[1]) * scale];
    });
    const [xs, ys] = [seen.map((point) => point[0]), seen.map((point) => point[1])];
    const [left, wide, top, tall] = [Math.min(...xs), Math.max(...xs) - Math.min(...xs), Math.min(...ys), Math.max(...ys) - Math.min(...ys)];
    const [mx, my] = [(left + wide / 2) * far, (top + tall / 2) * far];
    x += mx * right[0] + my * down[0];
    y += mx * right[1] + my * down[1];
    far *= Math.max(wide / (width * 0.96), tall / (height * 0.92), 0.5);
  }
  return { x, y, far: Math.max(0.72, far) };
}

const TRAIL_STEP = 1 / 60;
const TRACK_STEP = 1 / 30;
/** El recorrido de la pluma, muestreado y suavizado. */
function trailOf(path: Subject["path"]) {
  const from = path[0].time - 1.5;
  const until = path[path.length - 1].time + 1.5;
  let next = 0;
  const points = Array.from({ length: Math.ceil((until - from) / TRAIL_STEP) + 1 }, (_, index): Pair => {
    const time = from + index * TRAIL_STEP;
    while (next < path.length && path[next].time <= time) next += 1;
    const [a, b] = [path[Math.max(0, next - 1)], path[Math.min(path.length - 1, next)]];
    const part = b.time > a.time ? Math.min(1, Math.max(0, (time - a.time) / (b.time - a.time))) : 0;
    return [mix(a.at[0], b.at[0], part), mix(a.at[1], b.at[1], part)];
  });
  return { from, points: smooth(points, 24) };
}

interface Shot { move: Move; side: 1 | -1; start: number; length: number }
interface Step { shot: Shot; from: View; to: View; /** El viaje hasta aquí. */ begin: number; travel: number; follow: boolean }

/** Lo más que gira por segundo dentro de un plano, en grados, y lo que tarda un viaje: más cuanto más cambia. */
const TURN = 6;
const TRAVEL = { least: 2.2, most: 4.2, page: 1.5, degrees: 34 };
const apart = (a: Tilt, b: Tilt) => Math.hypot(a.yaw - b.yaw, a.pitch - b.pitch, (a.roll - b.roll) * 0.7);

const KEYS = ["x", "y", "yaw", "pitch", "roll", "far"] as const;
/** Por dónde va un plano. Arranca y frena despacio, y si el verso se queda no llega a pararse. */
function poseOf(from: View, to: View, { start, length }: Shot, t: number): View {
  const past = Math.max(0, (t - start + 1) / length);
  const part = (past * past) / (past * past + 0.45 * past + 0.18);
  const view = { ...from };
  KEYS.forEach((key) => { view[key] = mix(from[key], to[key], part); });
  return view;
}

/** Pasa varias medias seguidas por una lista de puntos: ni saltos ni cambios secos de velocidad. */
function smooth(points: number[][], reach: number, passes = 3) {
  const count = reach * 2 + 1;
  for (let pass = 0; pass < passes; pass += 1) {
    const at = (index: number) => points[Math.min(points.length - 1, Math.max(0, index))];
    const sum = points[0].map(() => 0);
    for (let index = -reach; index <= reach; index += 1) sum.forEach((_, axis) => { sum[axis] += at(index)[axis]; });
    points = points.map((_, index) => {
      const mean = sum.map((value) => value / count);
      sum.forEach((_, axis) => { sum[axis] += at(index + reach + 1)[axis] - at(index - reach)[axis]; });
      return mean;
    });
  }
  return points;
}

export function planCamera(subjects: Subject[], places: Place[], width: number, height: number) {
  const eye = Math.max(width, height) * 0.8;
  const corners = (index: number): Pair[] => {
    const { at, angle } = places[index];
    const [cos, sin] = [Math.cos(angle * RAD), Math.sin(angle * RAD)];
    const [w, h] = subjects[index].half;
    return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [at[0] + x * cos - y * sin, at[1] + x * sin + y * cos]);
  };

  const used: Move[] = [];
  let shot: Shot | null = null;
  let held = 0;
  /** Cómo queda la cámara al acabar el verso anterior. */
  let last: View | null = null;
  const steps = subjects.map((subject, index): Step => {
    const next = roller(subject.seed ^ 0x2c1b);
    next();
    const writing = subject.path[subject.path.length - 1].time - subject.start;
    const fresh = !shot || !subject.joined || held >= 3 || next() < 0.45;
    if (!shot || fresh) {
      const open = MOVES.filter((move) => !used.includes(move) && (!move.follow || (writing > 1.6 && !subject.carved)) && (!subject.carved || Math.abs(move.from.pitch) < 40));
      // Se corta a un plano que empiece cerca de donde está la cámara: variar no es dar un bandazo.
      const near = open.flatMap((move) => ([1, -1] as const).map((side) => {
        const from = { ...move.from, yaw: move.from.yaw * side, roll: move.from.roll * side };
        return { move, side, far: last ? apart(from, last) : 0 };
      })).sort((a, b) => a.far - b.far);
      const { move, side } = near[Math.floor(next() * Math.min(near.length, last ? 5 : near.length))];
      used.push(move);
      if (used.length > 4) used.shift();
      shot = { move, side, start: subject.start, length: 0 };
      held = 0;
    }
    held += 1;
    shot.length = Math.max((apart(shot.move.from, shot.move.to) * 1.4) / TURN, (subjects[index + 1]?.start ?? subject.end + 3) - shot.start);
    // En una estrofa se ven los dos versos.
    const points = subject.joined ? [...corners(index - 1), ...corners(index)] : corners(index);
    const { side, move } = shot;
    const look = (tilt: Tilt): View => {
      const turned = { ...tilt, yaw: tilt.yaw * side, roll: tilt.roll * side + places[index].angle * 0.5 };
      const { x, y, far } = frame(points, turned, eye, width, height);
      return { ...turned, x, y, far: far * tilt.far };
    };
    const [from, to] = [look(move.from), look(move.to)];
    const arrive = poseOf(from, to, shot, subject.start);
    const change = last ? Math.hypot(arrive.x - last.x, arrive.y - last.y) / width * TRAVEL.page + apart(arrive, last) / TRAVEL.degrees : 0;
    const travel = Math.min(TRAVEL.most, TRAVEL.least + change);
    last = poseOf(from, to, shot, subjects[index + 1]?.start ?? subject.end);
    // Sale con tiempo, pero no antes de que se acabe de escribir el anterior.
    const written = index ? writtenAt(subjects[index - 1]) : -Infinity;
    const begin = Math.max(subject.start - travel * 0.68, Math.min(written - 0.7, subject.start - travel * 0.5));
    return { shot, from, to, travel, begin, follow: Boolean(move.follow) && fresh };
  });

  /** Dónde mira la cámara que sigue a la pluma: la pluma cruza de un renglón a otro de golpe, y ella no. */
  const trails = steps.map(({ follow }, index) => (follow ? trailOf(subjects[index].path) : null));
  const penAt = (index: number, t: number): Pair => {
    const { from, points } = trails[index]!;
    const spot = Math.min(points.length - 1.001, Math.max(0, (t - from) / TRAIL_STEP));
    const [a, b] = [points[Math.floor(spot)], points[Math.floor(spot) + 1]];
    const [x, y] = [mix(a[0], b[0], spot % 1), mix(a[1], b[1], spot % 1)];
    const { at, angle } = places[index];
    return [at[0] + x * Math.cos(angle * RAD) - y * Math.sin(angle * RAD), at[1] + x * Math.sin(angle * RAD) + y * Math.cos(angle * RAD)];
  };

  const poseAt = (index: number, t: number): View => {
    const { shot, from, to, follow } = steps[index];
    const view = poseOf(from, to, shot, t);
    if (follow) {
      const { path } = subjects[index];
      const near = 0.35 * (1 - glide((t - path[0].time - 0.2) / Math.max(1.2, path[path.length - 1].time - path[0].time)));
      const [x, y] = penAt(index, t);
      view.x = mix(view.x, x, near);
      view.y = mix(view.y, y, near);
    }
    return view;
  };

  /** La vista sin pulir. Un viaje puede empezar antes de acabar otro. */
  const roughAt = (t: number) => {
    const first = Math.max(0, steps.findLastIndex(({ begin, travel }) => t >= begin + travel));
    const view = poseAt(first, t);
    for (let step = first + 1; step < steps.length; step += 1) {
      const part = glide((t - steps[step].begin) / steps[step].travel);
      if (part <= 0) continue;
      const pose = poseAt(step, t);
      KEYS.forEach((key) => { view[key] = mix(view[key], pose[key], part); });
    }
    return KEYS.map((key) => view[key]);
  };
  // Toda la canción de una vez y suavizada entera: así dos viajes seguidos se funden en uno.
  const opening = (subjects[0]?.start ?? 0) - 2;
  const total = subjects.length ? Math.ceil((subjects[subjects.length - 1].end + 8 - opening) / TRACK_STEP) : 0;
  const track = total ? smooth(Array.from({ length: total }, (_, index) => roughAt(opening + index * TRACK_STEP)), 7) : [];

  return {
    /** La vista en un momento. */
    lensAt(t: number) {
      const spot = Math.min(track.length - 1.001, Math.max(0, (t - opening) / TRACK_STEP));
      const [at, part] = [Math.floor(spot), spot % 1];
      const near = [-1, 0, 1, 2].map((step) => track[Math.min(track.length - 1, Math.max(0, at + step))]);
      // Curva que pasa por los cuatro puntos de alrededor.
      const [x, y, yaw, pitch, roll, far] = near[1].map((value, axis) => {
        const [a, c, d] = [near[0][axis], near[2][axis], near[3][axis]];
        return value + 0.5 * part * (c - a + part * (2 * a - 5 * value + 4 * c - d + part * (3 * (value - c) + d - a)));
      });
      // Pulso de mano: ondas que no encajan entre sí.
      return lensOf({
        x, y, far,
        yaw: yaw + Math.sin(t * 0.41) * 0.7 + Math.sin(t * 0.97 + 1.3) * 0.2,
        pitch: pitch + Math.sin(t * 0.33 + 1) * 0.6 + Math.sin(t * 0.83 + 2.1) * 0.2,
        roll: roll + Math.sin(t * 0.27 + 2) * 0.5,
      }, eye);
    },
  };
}
