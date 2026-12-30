// El grano del papel de las letras a tinta, calculado una sola vez: en el sombreador se lee en vez de
// volver a calcularse en cada píxel y cada fotograma. Cuatro datos por punto: ruido suave, ruido con
// detalle y la corriente (que gira sin abrirse ni juntarse, como el agua). Se repite sin costuras.

/** Casillas de lado antes de repetirse, y puntos por casilla. */
export const CELLS = 32;
const FINE = 16;
export const PAPER_SIDE = CELLS * FINE;

let paper: Float32Array | null = null;
export function paperGrain() {
  if (paper) return paper;
  let state = 7;
  const table = Float32Array.from({ length: CELLS * CELLS }, () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; });
  const wrap = CELLS - 1;
  const ease = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
  const noise = (x: number, y: number) => {
    const [cx, cy] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [ease(x - cx), ease(y - cy)];
    const [x0, x1, y0, y1] = [cx & wrap, (cx + 1) & wrap, (cy & wrap) * CELLS, ((cy + 1) & wrap) * CELLS];
    const top = table[y0 + x0] + (table[y0 + x1] - table[y0 + x0]) * fx;
    const low = table[y1 + x0] + (table[y1 + x1] - table[y1 + x0]) * fx;
    return top + (low - top) * fy;
  };
  const near = 0.06;
  paper = new Float32Array(PAPER_SIDE * PAPER_SIDE * 4);
  for (let row = 0; row < PAPER_SIDE; row += 1) {
    for (let column = 0; column < PAPER_SIDE; column += 1) {
      const [x, y] = [column / FINE, row / FINE];
      const at = (row * PAPER_SIDE + column) * 4;
      const plain = noise(x, y);
      paper[at] = plain;
      paper[at + 1] = plain * 0.52 + noise(x * 2 + 7.1, y * 2 + 3.3) * 0.27 + noise(x * 4 + 3.7, y * 4 + 11.9) * 0.14 + noise(x * 8 + 1.3, y * 8 + 5.6) * 0.07;
      const [u, v] = [x + 13.4, y + 21.7];
      paper[at + 2] = (noise(u, v + near) - noise(u, v - near)) / (2 * near);
      paper[at + 3] = (noise(u - near, v) - noise(u + near, v)) / (2 * near);
    }
  }
  return paper;
}
