import type { CSSProperties } from "react";

/** Para que el CSS ajuste el título: --word, letras de la palabra más larga (no partirla); --chars, todas (que quepa). */
export const titleFit = (title: string) => ({ "--word": Math.max(1, ...title.split(/\s+/).map((word) => word.length)), "--chars": title.length }) as CSSProperties;
