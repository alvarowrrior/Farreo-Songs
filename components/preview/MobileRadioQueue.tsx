"use client";

import { useState, type ReactNode } from "react";
import { ArrowDownIcon, ArrowUpIcon, Disc3Icon, ListStartIcon, MoreVerticalIcon, ShuffleIcon, Trash2Icon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import { calibrateRadioClock, radioDelete, radioPatch, radioPost, type RadioQueueItem, type RadioState } from "@/lib/radioApi";
import styles from "./MobileRadioQueue.module.scss";

interface SheetItem { label: string; detail?: string; icon?: ReactNode; danger?: boolean; onSelect: () => void }

export interface MobileRadioProps {
  state: RadioState | null;
  isVisible: (songId: string) => boolean;
  onState: (state: RadioState) => void;
  onMessage: (text: string) => void;
  openSheet: (sheet: { title: string; subtitle?: string; items: SheetItem[] }) => void;
}

/** Lo que se puede hacer con la cola, para la lista y para la caja de discos. */
export function useMobileRadioQueue({ state, isVisible, onState, onMessage, openSheet }: MobileRadioProps) {
  const [busy, setBusy] = useState(false);
  const pending = (state?.queue || []).slice(1);
  // Las ocultas conservan su sitio en la cola compartida, pero no se enseñan.
  const visible = pending.filter((item) => isVisible(item.song.id));

  const run = async (action: () => Promise<RadioState>, done?: string) => {
    if (busy) return false;
    setBusy(true);
    try {
      const next = await action();
      calibrateRadioClock(next, Date.now());
      onState(next);
      if (done) onMessage(done);
      return true;
    } catch (error) {
      onMessage(error instanceof Error && error.message ? error.message : "No se pudo cambiar la radio.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Coloca una canción antes o después de otra, sobre el orden completo. */
  const place = (item: RadioQueueItem, target: RadioQueueItem, after: boolean, done: string) => {
    const ids = pending.map((entry) => entry.itemId).filter((id) => id !== item.itemId);
    ids.splice(ids.indexOf(target.itemId) + (after ? 1 : 0), 0, item.itemId);
    void run(() => radioPost<RadioState>("/radio/queue/reorder", { itemIds: ids }), done);
  };

  const playNow = (item: RadioQueueItem) => run(async () => {
    if (pending[0]?.itemId !== item.itemId) {
      const rest = pending.map((entry) => entry.itemId).filter((id) => id !== item.itemId);
      await radioPost<RadioState>("/radio/queue/reorder", { itemIds: [item.itemId, ...rest] });
    }
    return radioPost<RadioState>("/radio/skip");
  }, `Suena «${item.song.name}».`);

  const remove = (item: RadioQueueItem) => run(() => radioDelete<RadioState>(`/radio/queue/${encodeURIComponent(item.itemId)}`), "Canción quitada de la cola.");

  const openItem = (item: RadioQueueItem, index: number) => openSheet({
    title: item.song.name,
    subtitle: item.source.name,
    items: [
      { label: "Que suene ya", detail: "Corta lo que suena, para todos", icon: <Disc3Icon size={18} />, onSelect: () => void playNow(item) },
      ...(index > 0 ? [
        { label: "Que suene la siguiente", icon: <ListStartIcon size={18} />, onSelect: () => place(item, visible[0], false, "Sonará la siguiente.") },
        { label: "Subir", icon: <ArrowUpIcon size={18} />, onSelect: () => place(item, visible[index - 1], false, "Canción movida.") },
      ] : []),
      ...(index < visible.length - 1 ? [
        { label: "Bajar", icon: <ArrowDownIcon size={18} />, onSelect: () => place(item, visible[index + 1], true, "Canción movida.") },
      ] : []),
      {
        label: "Quitar de la cola", icon: <Trash2Icon size={18} />, danger: true,
        onSelect: () => void remove(item),
      },
    ],
  });

  const openQueue = () => openSheet({
    title: "Cola de la radio",
    subtitle: "Los cambios los oye todo el mundo",
    items: [
      { label: "Mezclar", icon: <ShuffleIcon size={18} />, onSelect: () => void run(() => radioPatch<RadioState>("/radio/settings", { shuffleNow: true }), "Cola mezclada.") },
      {
        label: "Vaciar la cola", detail: "También para lo que suena ahora", icon: <Trash2Icon size={18} />, danger: true,
        onSelect: () => openSheet({
          title: "¿Vaciar la cola?", subtitle: "La radio se parará para todos y no se puede deshacer.",
          items: [{ label: "Sí, vaciar", icon: <Trash2Icon size={18} />, danger: true, onSelect: () => void run(() => radioPost<RadioState>("/radio/queue/clear"), "Cola vaciada.") }],
        }),
      },
    ],
  });

  return { busy, pending, visible, run, playNow, remove, openItem, openQueue };
}

/** Cola de la radio en el móvil, con lo mismo que se puede hacer en PC. */
export default function MobileRadioQueue({ queue }: { queue: ReturnType<typeof useMobileRadioQueue> }) {
  const { busy, pending, visible, openItem, openQueue } = queue;
  const minutes = Math.round(visible.reduce((sum, item) => sum + (item.song.duration || 0) / item.pitch, 0) / 60);
  return (
    <div aria-busy={busy}>
      <header className={styles.header}>
        <h2>Lo que viene {visible.length > 0 && <small>{visible.length} {visible.length === 1 ? "canción" : "canciones"}, {minutes} min</small>}</h2>
        {pending.length > 0 && <button type="button" onClick={openQueue} aria-label="Opciones de la cola"><MoreVerticalIcon size={21} /></button>}
      </header>
      {visible.map((item, index) => (
        <article key={item.itemId} className={styles.row}>
          <SongArtwork src={item.song.iconUrl} alt="" className={styles.art} />
          <span><strong>{item.song.name}</strong><small>{item.source.name}{Math.abs(item.pitch - 1) > 0.005 ? ` · ${item.pitch.toFixed(2)}x` : ""}</small></span>
          <button type="button" onClick={() => openItem(item, index)} aria-label={`Opciones de ${item.song.name}`}><MoreVerticalIcon size={21} /></button>
        </article>
      ))}
      {visible.length === 0 && <p className={styles.empty}>No hay nada más en la cola.</p>}
    </div>
  );
}
