// Corazon de vida en pixel art (rejilla de 9x9). Vacio: la misma silueta
// apagada, para que se vea cuantas vidas se han perdido.

import type { SVGProps } from "react";

// Cada fila: . vacio, k contorno, r rojo, d rojo oscuro (sombra), h brillo.
const ROWS = [
  "..kk.kk..",
  ".krrkrrk.",
  "krhrrrrrk",
  "krrrrrrrk",
  "kdrrrrrdk",
  ".kdrrrdk.",
  "..kdrdk..",
  "...kdk...",
  "....k....",
];

const FULL: Record<string, string> = { k: "#000", r: "#ff1f1f", d: "#b81414", h: "#ffc4c4" };
const EMPTY: Record<string, string> = { k: "#000", r: "#3a3a3a", d: "#2a2a2a", h: "#4a4a4a" };

const CELLS = ROWS.flatMap((row, y) => [...row].map((c, x) => ({ c, x, y })).filter(({ c }) => c !== "."));

export default function PixelHeart({
  size = 14,
  on = true,
  ...rest
}: { size?: number; on?: boolean } & Omit<SVGProps<SVGSVGElement>, "children">) {
  const palette = on ? FULL : EMPTY;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 9 9"
      shapeRendering="crispEdges"
      aria-hidden="true"
      data-on={on || undefined}
      {...rest}
    >
      {CELLS.map(({ c, x, y }) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={palette[c]} />
      ))}
    </svg>
  );
}
