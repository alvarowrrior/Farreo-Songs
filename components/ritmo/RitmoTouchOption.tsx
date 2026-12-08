"use client";

// Opcion tactil de los menus de pausa: un dedo entre dos carriles pulsa los dos.
// Solo se muestra en pantallas tactiles (lib/ritmo/touch.ts).

import { setRitmoMultiLane, useRitmoMultiLane, useRitmoTouch } from "@/lib/ritmo/touch";
import styles from "./RitmoVolume.module.scss";

export default function RitmoTouchOption() {
  const touch = useRitmoTouch();
  const multiLane = useRitmoMultiLane();
  if (!touch) return null;
  return (
    <label className={`${styles.inline} ${styles.toggle}`}>
      <span className={styles.toggleText}>
        <strong>Un dedo, varios carriles</strong>
        <small>Tocando entre dos carriles se pulsan los dos.</small>
      </span>
      <input type="checkbox" checked={multiLane} onChange={(event) => setRitmoMultiLane(event.target.checked)} />
    </label>
  );
}
