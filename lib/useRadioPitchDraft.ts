"use client";

import { useEffect, useState } from "react";
import type { RadioQueueItem } from "@/lib/radioApi";

const SAME = 0.005;
/** Si la radio no confirma en este tiempo, vuelve a mandar lo que diga el servidor. */
const GIVE_UP_MS = 5000;

/**
 * Fader del pitch de la radio: se manda al soltar (cada cambio lo oyen todos) y se queda
 * donde se ha dejado hasta que el servidor lo confirma, sin volver un instante al anterior.
 */
export function useRadioPitchDraft(item: RadioQueueItem | null, onPitch: (item: RadioQueueItem, value: number) => Promise<boolean>) {
  const [draft, setDraft] = useState<number | null>(null);
  const [sent, setSent] = useState<{ itemId: string; value: number } | null>(null);
  const live = item?.pitch ?? 1;
  // Si mientras tanto ha entrado otra canción, lo enviado ya no va con ella.
  const waiting = sent && sent.itemId === item?.itemId ? sent.value : null;
  const confirmed = waiting === null || Math.abs(waiting - live) < SAME;

  useEffect(() => {
    if (sent === null) return undefined;
    const timer = window.setTimeout(() => setSent(null), confirmed ? 0 : GIVE_UP_MS);
    return () => window.clearTimeout(timer);
  }, [confirmed, sent]);

  const commit = (next = draft) => {
    setDraft(null);
    if (!item || next === null || Math.abs(next - (waiting ?? live)) < SAME) return;
    const mine = { itemId: item.itemId, value: next };
    setSent(mine);
    void onPitch(item, next).then((ok) => { if (!ok) setSent((latest) => (latest === mine ? null : latest)); });
  };

  return { value: draft ?? waiting ?? live, setDraft, commit, cancel: () => setDraft(null) };
}
