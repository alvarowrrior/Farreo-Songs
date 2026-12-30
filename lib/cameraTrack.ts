// Pistas de cámara de las letras 3D: el camino se traza entero de antemano, a tantos puntos por
// segundo, y se suaviza de una vez. Así nunca hay un tirón, y en cada escucha es el mismo.

import { clamp, type Pose, type Vec } from "@/lib/pose";

/** Puntos por segundo. */
export const RATE = 60;

/** Una lista de valores suavizada con una campana de `width` segundos. */
export function soften(values: Float32Array, width: number) {
  const reach = Math.ceil(width * RATE * 3);
  const bell = Float32Array.from({ length: reach * 2 + 1 }, (_, index) => Math.exp(-0.5 * ((index - reach) / (width * RATE)) ** 2));
  const total = bell.reduce((sum, value) => sum + value, 0);
  const last = values.length - 1;
  const made = new Float32Array(values.length);
  for (let at = 0; at <= last; at += 1) {
    let sum = 0;
    for (let index = 0; index < bell.length; index += 1) sum += bell[index] * values[Math.min(last, Math.max(0, at + index - reach))];
    made[at] = sum / total;
  }
  return made;
}

/** La postura en un punto de la pista, también entre dos. */
export function between(poses: Pose[], place: number): Pose {
  const index = Math.min(poses.length - 2, Math.max(0, Math.floor(place)));
  const part = clamp(place - index);
  const [a, b] = [poses[index], poses[index + 1]];
  return { at: a.at.map((value, axis) => value + (b.at[axis] - value) * part) as Vec, turn: a.turn.map((value, axis) => value + (b.turn[axis] - value) * part) as Pose["turn"] };
}

/** De una lista, el primero que no ha salido hace poco, empezando por donde diga el dado. */
export function fresh<Kind>(list: readonly Kind[], recent: Kind[], pick: number, fits: (kind: Kind) => boolean = () => true) {
  const turned = list.map((_, index) => list[(index + pick) % list.length]);
  return turned.find((kind) => !recent.includes(kind) && fits(kind)) ?? turned.find(fits) ?? list[0];
}
