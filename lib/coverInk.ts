// El color de tinta de una canción: el más vivo de su portada, llevado a una luz con la que se lee encima.

import { getSongIconUrl } from "@/lib/radioApi";

/** Ámbar, para las portadas grises o que no se dejan leer. */
export const AMBER: Rgb = [0.89, 0.55, 0.28];
export type Rgb = [red: number, green: number, blue: number];
const SIDE = 96;

/** De tono (0-6), saturación y luz a color. */
const fromHsl = (hue: number, saturation: number, light: number) => [0, 4, 2].map((shift) => {
  const at = (hue + shift) % 6;
  return light + saturation * Math.min(light, 1 - light) * (2 * Math.min(1, Math.max(0, Math.abs(at - 3) - 1)) - 1);
}) as Rgb;

function vivid(data: Uint8ClampedArray): Rgb {
  const hues = Array.from({ length: 24 }, () => ({ weight: 0, saturation: 0 }));
  for (let index = 0; index < data.length; index += 4) {
    const [r, g, b] = [data[index] / 255, data[index + 1] / 255, data[index + 2] / 255];
    const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
    const spread = high - low;
    if (spread < 0.12) continue;
    const hue = (high === r ? (g - b) / spread + 6 : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4) % 6;
    const slot = hues[Math.floor(hue * 4) % 24];
    // Un detalle vivo cuenta más que un fondo apagado mucho mayor.
    const weight = spread ** 5;
    slot.weight += weight;
    slot.saturation += weight * (spread / high);
  }
  // Con sus vecinos: un mismo color suele caer entre dos.
  const around = (index: number) => hues[(index + 23) % 24].weight + hues[index].weight + hues[(index + 1) % 24].weight;
  const best = hues.reduce((top, _, index) => (around(index) + hues[index].weight > around(top) + hues[top].weight ? index : top), 0);
  const { weight, saturation } = hues[best];
  if (weight < SIDE * SIDE * 0.00008) return AMBER;
  return fromHsl((best + 0.5) / 4, Math.min(0.85, Math.max(0.65, saturation / weight)), 0.54);
}

export async function coverInk(cover?: string | null): Promise<Rgb> {
  if (!cover) return AMBER;
  try {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = getSongIconUrl(cover, 128);
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIDE;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(image, 0, 0, SIDE, SIDE);
    return vivid(context.getImageData(0, 0, SIDE, SIDE).data);
  } catch { return AMBER; }
}
