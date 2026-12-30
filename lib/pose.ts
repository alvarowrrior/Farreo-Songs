// Posturas en el espacio de las letras 3D: dónde está algo y hacia dónde mira.
//
// Medidas: 1 es el ancho de una pared. Ejes de CSS: x a la derecha, y hacia abajo, z hacia quien mira.

export type Vec = [x: number, y: number, z: number];
export type Quat = [x: number, y: number, z: number, w: number];
export interface Pose { at: Vec; turn: Quat }

export const RAD = Math.PI / 180;
export const quat = (axis: 0 | 1 | 2, degrees: number): Quat => {
  const half = (degrees * RAD) / 2;
  const turn: Quat = [0, 0, 0, Math.cos(half)];
  turn[axis] = Math.sin(half);
  return turn;
};
export const multiply = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];
export const undo = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
export const rotate = (turn: Quat, [x, y, z]: Vec): Vec => {
  const [rx, ry, rz] = multiply(multiply(turn, [x, y, z, 0]), undo(turn));
  return [rx, ry, rz];
};
/** Una postura contada desde otra. */
export const inside = (base: Pose, { at, turn }: Pose): Pose => {
  const [x, y, z] = rotate(base.turn, at);
  return { at: [base.at[0] + x, base.at[1] + y, base.at[2] + z], turn: multiply(base.turn, turn) };
};
export const mix = (a: Pose, b: Pose, part: number): Pose => {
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
export const viewFrom = ({ at, turn }: Pose): Pose => {
  const back = undo(turn);
  return { at: rotate(back, [-at[0], -at[1], -at[2]]), turn: back };
};

export const clamp = (value: number) => Math.min(1, Math.max(0, value));
/** Arranca y frena sin que se note cuándo. */
export const glide = (value: number) => { const x = clamp(value); return x * x * x * (x * (x * 6 - 15) + 10); };
/** Como algo con peso: sale de parado, coge velocidad y se posa sin que se note cuándo (0-1). */
export const settled = (time: number, pace: number) => { const x = Math.max(0, time) * pace; return 1 - (1 + x + (x * x) / 2) * Math.exp(-x); };

/** Distancia a la que una pared se ve a su tamaño, en anchos. */
export const EYE = 0.92;
