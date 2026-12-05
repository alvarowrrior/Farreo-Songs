// Ajustes de sincronia del jugador. Cada equipo tarda distinto en mostrar la
// imagen y en hacer sonar el audio (un altavoz Bluetooth puede sumar 100-200 ms
// que el navegador no conoce), asi que se calibran dos cosas por separado:
// - visual: cuando se dibujan las flechas (y el pulso). Positivo = antes.
// - input: cuando cuenta cada pulsacion. Positivo = cuenta como mas tarde.
// Van separados para que corregir uno no arrastre al otro.

const KEY = "farreo-ritmo-sync";
export const RITMO_OFFSET_LIMIT = 300;
export const RITMO_OFFSET_STEP = 5;

export interface RitmoSync {
  visual: number;
  input: number;
}

export function clampRitmoOffset(value: number) {
  const stepped = Math.round(value / RITMO_OFFSET_STEP) * RITMO_OFFSET_STEP;
  return Math.max(-RITMO_OFFSET_LIMIT, Math.min(RITMO_OFFSET_LIMIT, stepped));
}

export function readRitmoSync(): RitmoSync {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<RitmoSync>;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? clampRitmoOffset(v) : 0);
    return { visual: num(saved.visual), input: num(saved.input) };
  } catch {
    return { visual: 0, input: 0 };
  }
}

export function saveRitmoSync(sync: RitmoSync) {
  try {
    localStorage.setItem(KEY, JSON.stringify(sync));
  } catch {
    /* sin almacenamiento */
  }
}
