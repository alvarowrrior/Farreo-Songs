"use client";

// Biblioteca + lista de la sala + panel lateral (clasificacion, jugadores...).
// Las canciones se anaden con «+» o arrastrandolas a la lista, y la lista se
// reordena arrastrando. Cada cancion puede llevar su propia velocidad (pitch),
// como en la radio. Cada columna tiene su propio scroll: la pagina no crece.
//
// El arrastre es con eventos de puntero (no HTML5 drag and drop) para que
// funcione igual con raton y en la app Android; en pantallas tactiles las
// filas de la lista se arrastran desde el asa y la biblioteca usa «+».

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Disc3Icon,
  GripVerticalIcon,
  ListMusicIcon,
  Music2Icon,
  PlusIcon,
  SearchIcon,
  ShuffleIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { getMediaUrl } from "@/lib/radioApi";
import type { RitmoSong } from "@/lib/ritmo/launch";
import { toRitmoSong, type RitmoCollection } from "@/lib/ritmo/sources";
import { youtubeVideoId } from "@/lib/youtubeTracks";
import YouTubeSongImport from "@/components/YouTubeSongImport";
import type { RitmoLibrary } from "@/lib/ritmo/useRitmoLibrary";
import styles from "./RitmoPlanner.module.scss";

export const RITMO_MAX_SONGS = 30;
const LIST_LIMIT = 80;
const DRAG_START_PX = 6;
const RANDOM_MIN = 0.8;
const RANDOM_MAX = 1.2;

type Tab = "song" | "playlist" | "album";
type Panel = "library" | "queue" | "aside";

const TABS: { value: Tab; label: string; icon: typeof Music2Icon }[] = [
  { value: "song", label: "Canciones", icon: Music2Icon },
  { value: "playlist", label: "Playlists", icon: ListMusicIcon },
  { value: "album", label: "Álbumes", icon: Disc3Icon },
];

interface DragState {
  source: "library" | "queue";
  /** Cancion o coleccion arrastrada. */
  song?: RitmoSong;
  collection?: RitmoCollection;
  label: string;
  iconUrl?: string | null;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  /** Posicion de la lista donde caeria (null: fuera de la lista). */
  over: number | null;
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function matches(name: string, query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const target = normalize(name);
  return words.every((word) => target.includes(word));
}

export function formatRate(rate = 1) {
  return `${Number(rate.toFixed(2))}×`;
}

const clampRate = (n: number) => Math.round(Math.max(0.5, Math.min(1.5, Number.isFinite(n) ? n : 1)) * 100) / 100;

function collectionLabel(collection: RitmoCollection) {
  if (collection.kind === "album") return "Álbum";
  return collection.kind === "private" ? "Tu playlist" : "Playlist global";
}

function shuffledTail(list: RitmoSong[], from: number) {
  const head = list.slice(0, from);
  const tail = list.slice(from);
  for (let i = tail.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [tail[i], tail[j]] = [tail[j], tail[i]];
  }
  return [...head, ...tail];
}

export default function RitmoPlanner({
  library,
  songs,
  onChange,
  locked = 0,
  current = -1,
  queueTitle = "Lista",
  aside,
  focusId,
  onFocusSong,
  saving = false,
  className,
}: {
  library: RitmoLibrary;
  songs: RitmoSong[];
  /** Sin onChange la lista es de solo lectura. */
  onChange?: (next: RitmoSong[]) => void;
  /** Las primeras canciones (ya jugadas o sonando) no se pueden mover. */
  locked?: number;
  /** Cancion que suena ahora en la sala. */
  current?: number;
  queueTitle?: string;
  /** Tercera columna: titulo (para la pestana en movil) y contenido. */
  aside?: { label: string; content: ReactNode };
  focusId?: string | null;
  onFocusSong?: (song: RitmoSong) => void;
  saving?: boolean;
  className?: string;
}) {
  const { catalog, collections, error: loadError } = library;
  const editable = Boolean(onChange);
  const [tab, setTab] = useState<Tab>("song");
  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState<Panel>("library");
  const [pitchFor, setPitchFor] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  const dragRef = useRef<DragState | null>(null);
  const queueScrollRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  // Los manejadores globales del arrastre leen siempre la lista actual.
  const stateRef = useRef({ songs, locked, onChange });
  useEffect(() => {
    stateRef.current = { songs, locked, onChange };
  });

  const inQueue = useMemo(() => new Set(songs.map((song) => song.id)), [songs]);

  const songOptions = useMemo(() => {
    if (!catalog) return [];
    return (query ? catalog.songs.filter((song) => matches(song.name, query)) : catalog.songs).slice(0, LIST_LIMIT);
  }, [catalog, query]);

  const collectionOptions = useMemo(() => {
    if (!collections) return [];
    const wanted = tab === "album" ? ["album"] : ["private", "global"];
    return collections
      .filter((item) => wanted.includes(item.kind) && item.count > 0)
      .filter((item) => !query || matches(item.name, query));
  }, [collections, query, tab]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), 900);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  // --- Cambios en la lista ----------------------------------------------------

  const commit = (next: RitmoSong[]) => stateRef.current.onChange?.(next);

  /** Inserta canciones (sin repetir) en una posicion; por defecto, al final. */
  const insert = (incoming: RitmoSong[], at?: number) => {
    const { songs: list, locked: fixed } = stateRef.current;
    const fresh = incoming.filter((song, i, all) => !list.some((s) => s.id === song.id) && all.findIndex((s) => s.id === song.id) === i);
    if (fresh.length === 0) {
      const existing = incoming[0] && list.find((s) => s.id === incoming[0].id);
      if (existing) setFlashId(existing.id);
      setNotice(incoming.length > 1 ? "Esas canciones ya están en la lista." : "Esa canción ya está en la lista.");
      return;
    }
    const room = RITMO_MAX_SONGS - list.length;
    if (room <= 0) {
      setNotice(`Como mucho ${RITMO_MAX_SONGS} canciones por sala.`);
      return;
    }
    const accepted = fresh.slice(0, room).map((song) => ({ ...song, rate: song.rate ?? 1 }));
    if (accepted.length < fresh.length) setNotice(`Solo caben ${RITMO_MAX_SONGS} canciones: se han añadido ${accepted.length}.`);
    const index = Math.max(fixed, Math.min(list.length, at ?? list.length));
    commit([...list.slice(0, index), ...accepted, ...list.slice(index)]);
    setFlashId(accepted[0].id);
    onFocusSong?.(accepted[0]);
  };

  const addCollection = async (collection: RitmoCollection, at?: number) => {
    const key = `${collection.kind}:${collection.id}`;
    setAdding(key);
    try {
      const found = await library.resolve(collection);
      if (found.length === 0) setNotice("No hay canciones que puedas jugar en esa lista.");
      else insert(found, at);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "No se pudo cargar la lista.");
    } finally {
      setAdding(null);
    }
  };

  const move = (id: string, to: number) => {
    const { songs: list, locked: fixed } = stateRef.current;
    const from = list.findIndex((song) => song.id === id);
    if (from < fixed || from < 0) return;
    let target = Math.max(fixed, Math.min(list.length, to));
    if (target > from) target -= 1;
    if (target === from) return;
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(target, 0, item);
    commit(next);
  };

  const remove = (id: string) => {
    const { songs: list } = stateRef.current;
    commit(list.filter((song) => song.id !== id));
    if (pitchFor === id) setPitchFor(null);
  };

  const setRate = (id: string, rate: number) => {
    const { songs: list } = stateRef.current;
    commit(list.map((song) => (song.id === id ? { ...song, rate: clampRate(rate) } : song)));
  };

  // --- Arrastre -------------------------------------------------------------

  /** Posicion de la lista bajo el puntero (null si no esta encima de la lista). */
  const dropIndex = (x: number, y: number): number | null => {
    const scroller = queueScrollRef.current;
    if (!scroller) return null;
    const box = scroller.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top - 8 || y > box.bottom + 8) return null;
    const { songs: list, locked: fixed } = stateRef.current;
    const rows = Array.from(scroller.querySelectorAll<HTMLElement>("[data-qrow]"));
    for (const row of rows) {
      const index = Number(row.dataset.qrow);
      if (index < fixed) continue;
      const rect = row.getBoundingClientRect();
      if (y < rect.top + rect.height / 2) return index;
    }
    return list.length;
  };

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const moved = Math.hypot(event.clientX - current.startX, event.clientY - current.startY);
      if (!current.active && moved < DRAG_START_PX) return;
      event.preventDefault();
      const scroller = queueScrollRef.current;
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        if (event.clientX > rect.left && event.clientX < rect.right) {
          if (event.clientY < rect.top + 36) scroller.scrollTop -= 8;
          else if (event.clientY > rect.bottom - 36) scroller.scrollTop += 8;
        }
      }
      const next = { ...current, active: true, x: event.clientX, y: event.clientY, over: dropIndex(event.clientX, event.clientY) };
      dragRef.current = next;
      setDrag(next);
    };
    const onUp = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      dragRef.current = null;
      setDrag(null);
      if (!current.active) return;
      // El clic que sigue al soltar no debe anadir ni enfocar nada.
      suppressClickRef.current = true;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      if (current.over === null) return;
      if (current.source === "queue" && current.song) move(current.song.id, current.over);
      else if (current.song) insert([current.song], current.over);
      else if (current.collection) void addCollection(current.collection, current.over);
    };
    const onCancel = () => {
      dragRef.current = null;
      setDrag(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dragRef.current) onCancel();
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("keydown", onKey);
    };
    // Los manejadores leen la lista de stateRef: se instalan una sola vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const beginDrag = (
    event: ReactPointerEvent<HTMLElement>,
    payload: Pick<DragState, "source" | "song" | "collection" | "label" | "iconUrl">,
    fromGrip = false,
  ) => {
    if (!editable || event.button !== 0 || dragRef.current) return;
    // Con el dedo, la biblioteca se desplaza: solo se arrastra desde el asa.
    if (event.pointerType !== "mouse" && !fromGrip) return;
    if (fromGrip) event.preventDefault();
    dragRef.current = {
      ...payload,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      active: false,
      over: null,
    };
  };

  const guardClick = (action: () => void) => () => {
    if (suppressClickRef.current) return;
    action();
  };

  // --- Render ---------------------------------------------------------------

  const loading = !catalog && !loadError;
  const draggingId = drag?.active && drag.source === "queue" ? drag.song?.id : null;
  const dropAt = drag?.active ? drag.over : null;
  const total = songs.length;
  // Sin biblioteca (solo lectura) no hay pestana «Biblioteca».
  const activePanel: Panel = !editable && panel === "library" ? "queue" : panel;
  // Numeracion de los paneles para que el orden se lea de un vistazo:
  // biblioteca -> lista -> panel lateral (la biblioteca falta si no se edita).
  const stepBase = editable ? 1 : 0;
  const stepBadge = (n: number) => (
    <span className={styles.step} aria-hidden="true">
      {n}
    </span>
  );

  const library_ = (
    <section className={styles.library} data-panel="library" aria-label="Biblioteca">
      <header className={styles.panelHead}>
        <h3>
          {stepBadge(1)}
          Biblioteca
        </h3>
        <small>Arrastra o pulsa +</small>
      </header>
      <div className={styles.tabs} role="tablist">
        {TABS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className={tab === value ? styles.tabActive : undefined}
            onClick={() => {
              setTab(value);
              setQuery("");
            }}
          >
            <Icon size={15} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <label className={styles.search}>
        <SearchIcon size={16} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={tab === "song" ? (editable ? "Busca o pega un enlace de YouTube" : "Busca una canción") : tab === "album" ? "Busca un álbum" : "Busca una playlist"}
          aria-label="Buscar"
        />
      </label>
      {editable && tab === "song" ? (
        <YouTubeSongImport
          value={query}
          label="Añadir esta canción de YouTube"
          onImported={(song) => {
            insert([toRitmoSong(song)]);
            setQuery("");
          }}
        />
      ) : null}

      <div className={styles.scroll}>
        {loadError ? <p className={styles.error}>{loadError}</p> : null}
        {loading ? <p className={styles.muted}>Cargando…</p> : null}
        <ul className={styles.rows}>
          {tab === "song"
            ? songOptions.map((song) => {
                const added = inQueue.has(song.id);
                return (
                  <li key={song.id}>
                    <div
                      className={styles.row}
                      data-added={added || undefined}
                      data-focus={focusId === song.id || undefined}
                      onPointerDown={(event) => beginDrag(event, { source: "library", song, label: song.name, iconUrl: song.iconUrl })}
                    >
                      <button
                        type="button"
                        className={styles.rowMain}
                        onClick={guardClick(() => onFocusSong?.(song))}
                        title="Ver su clasificación"
                      >
                        <Cover url={song.iconUrl} />
                        <span className={styles.rowName}>{song.name}</span>
                      </button>
                      {editable ? (
                        <button
                          type="button"
                          className={styles.addBtn}
                          onClick={guardClick(() => insert([song]))}
                          aria-label={added ? `${song.name} ya está en la lista` : `Añadir ${song.name}`}
                          disabled={added}
                        >
                          {added ? <CheckIcon size={16} /> : <PlusIcon size={16} />}
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })
            : collectionOptions.map((item) => {
                const key = `${item.kind}:${item.id}`;
                return (
                  <li key={key}>
                    <div
                      className={styles.row}
                      onPointerDown={(event) =>
                        beginDrag(event, { source: "library", collection: item, label: `${item.name} · ${item.count}`, iconUrl: item.iconUrl })
                      }
                    >
                      <span className={styles.rowMain}>
                        <Cover url={item.iconUrl} />
                        <span className={styles.rowText}>
                          <span className={styles.rowName}>{item.name}</span>
                          <small>
                            {collectionLabel(item)} · {item.count} canciones
                          </small>
                        </span>
                      </span>
                      {editable ? (
                        <button
                          type="button"
                          className={styles.addBtn}
                          onClick={guardClick(() => void addCollection(item))}
                          aria-label={`Añadir todas las canciones de ${item.name}`}
                          disabled={adding === key}
                          data-wide
                        >
                          <PlusIcon size={15} /> {adding === key ? "…" : "Todas"}
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
        </ul>
        {!loading && tab !== "song" && collections && collectionOptions.length === 0 ? (
          <p className={styles.muted}>{query ? "Nada coincide con la búsqueda." : "No hay nada aquí todavía."}</p>
        ) : null}
        {!loading && tab === "song" && catalog && songOptions.length === 0 && !youtubeVideoId(query) ? (
          <p className={styles.muted}>Ninguna canción coincide.</p>
        ) : null}
        {tab === "song" && catalog && !query && catalog.songs.length > LIST_LIMIT ? (
          <p className={styles.muted}>
            Mostrando {LIST_LIMIT} de {catalog.songs.length}. Busca para encontrar el resto.
          </p>
        ) : null}
      </div>
    </section>
  );

  const queue = (
    <section className={styles.queue} data-panel="queue" data-dragging={drag?.active || undefined} aria-label={queueTitle}>
      <header className={styles.queueHead}>
        <h3>
          {stepBadge(stepBase + 1)}
          {queueTitle} <span className={styles.count}>{total}</span>
        </h3>
        {saving ? <span className={styles.saving}>Guardando…</span> : null}
        {editable && total - locked > 1 ? (
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => commit(shuffledTail(songs, locked))}
            data-tip="Mezclar"
            aria-label="Mezclar el orden"
          >
            <ShuffleIcon size={16} />
          </button>
        ) : null}
        {editable && total > locked ? (
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => commit(songs.slice(0, locked))}
            data-tip="Vaciar"
            aria-label="Quitar todas las canciones pendientes"
          >
            <Trash2Icon size={16} />
          </button>
        ) : null}
      </header>

      <div ref={queueScrollRef} className={styles.scroll} data-drop-end={dropAt === total || undefined}>
        {total === 0 ? (
          <div className={styles.empty} data-over={dropAt !== null || undefined}>
            <ListMusicIcon size={26} aria-hidden="true" />
            <strong>{editable ? "Arrastra canciones aquí" : "Aún no hay canciones"}</strong>
            <small>{editable ? "o pulsa + en la biblioteca. Se juegan en este orden." : "Cualquiera de la sala puede añadirlas."}</small>
          </div>
        ) : (
          <ol className={styles.rows}>
            {songs.map((song, index) => {
              const fixed = index < locked;
              const rate = song.rate ?? 1;
              return (
                <li key={song.id}>
                  <div
                    data-qrow={index}
                    className={styles.qrow}
                    data-fixed={fixed || undefined}
                    data-current={index === current || undefined}
                    data-dragging={draggingId === song.id || undefined}
                    data-drop-before={dropAt === index || undefined}
                    data-flash={flashId === song.id || undefined}
                    data-focus={focusId === song.id || undefined}
                    onPointerDown={
                      fixed ? undefined : (event) => beginDrag(event, { source: "queue", song, label: song.name, iconUrl: song.iconUrl })
                    }
                  >
                    {editable && !fixed ? (
                      <span
                        className={styles.grip}
                        aria-hidden="true"
                        onPointerDown={(event) => {
                          event.stopPropagation();
                          beginDrag(event, { source: "queue", song, label: song.name, iconUrl: song.iconUrl }, true);
                        }}
                      >
                        <GripVerticalIcon size={15} />
                      </span>
                    ) : (
                      <span className={styles.pos}>{index === current ? "▶" : index + 1}</span>
                    )}
                    <button type="button" className={styles.rowMain} onClick={guardClick(() => onFocusSong?.(song))}>
                      <Cover url={song.iconUrl} />
                      <span className={styles.rowText}>
                        <span className={styles.rowName}>{song.name}</span>
                        {index === current ? <small className={styles.nowTag}>Sonando</small> : fixed ? <small>Jugada</small> : null}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={styles.rateChip}
                      data-custom={rate !== 1 || undefined}
                      onClick={guardClick(() => setPitchFor(pitchFor === song.id ? null : song.id))}
                      disabled={!editable || fixed}
                      aria-expanded={pitchFor === song.id}
                      aria-label={`Velocidad ${formatRate(rate)}`}
                    >
                      {formatRate(rate)}
                    </button>
                    {editable && !fixed ? (
                      <span className={styles.rowTools}>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => move(song.id, index - 1)}
                          disabled={index - 1 < locked}
                          aria-label="Subir"
                        >
                          <ChevronUpIcon size={14} />
                        </button>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => move(song.id, index + 2)}
                          disabled={index === total - 1}
                          aria-label="Bajar"
                        >
                          <ChevronDownIcon size={14} />
                        </button>
                        <button type="button" className={styles.miniBtn} onClick={() => remove(song.id)} aria-label={`Quitar ${song.name}`}>
                          <XIcon size={14} />
                        </button>
                      </span>
                    ) : null}
                  </div>
                  {pitchFor === song.id && editable && !fixed ? (
                    <PitchEditor rate={rate} onRate={(value) => setRate(song.id, value)} onClose={() => setPitchFor(null)} />
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {notice ? (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );

  return (
    <div className={`${styles.planner} ${className ?? ""}`} data-active={activePanel} data-has-aside={aside ? true : undefined}>
      <div className={styles.panelTabs} role="tablist" aria-label="Paneles">
        {(
          [
            ...(editable ? [["library", "Biblioteca"] as const] : []),
            ["queue", `${queueTitle} (${total})`] as const,
            ...(aside ? [["aside", aside.label] as const] : []),
          ] as const
        ).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={activePanel === value} onClick={() => setPanel(value as Panel)}>
            {label}
          </button>
        ))}
      </div>
      {editable ? library_ : null}
      {queue}
      {aside ? (
        <section className={styles.aside} data-panel="aside" aria-label={aside.label}>
          <header className={styles.panelHead}>
            <h3>
              {stepBadge(stepBase + 2)}
              {aside.label}
            </h3>
          </header>
          {aside.content}
        </section>
      ) : null}

      {drag?.active ? (
        <div className={styles.ghost} style={{ transform: `translate(${drag.x + 12}px, ${drag.y - 18}px)` }} aria-hidden="true">
          <Cover url={drag.iconUrl} />
          <span>{drag.label}</span>
          {drag.over !== null ? <PlusIcon size={14} className={styles.ghostPlus} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function Cover({ url }: { url?: string | null }) {
  return (
    <span className={styles.cover} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={getMediaUrl(url)} alt="" loading="lazy" draggable={false} /> : <Music2Icon size={16} />}
    </span>
  );
}

/** Velocidad de una cancion: original, aleatoria (como la radio) o a mano. */
function PitchEditor({ rate, onRate, onClose }: { rate: number; onRate: (rate: number) => void; onClose: () => void }) {
  // Texto a medio escribir; sin el, se ensena la velocidad actual.
  const [text, setText] = useState<string | null>(null);
  const commitText = () => {
    if (text !== null) onRate(Number(text));
    setText(null);
  };
  const mode = rate === 1 ? "normal" : "custom";
  return (
    <div className={styles.pitch}>
      <div className={styles.pitchChoices}>
        <button type="button" data-on={mode === "normal" || undefined} onClick={() => onRate(1)}>
          1× Original
        </button>
        <button type="button" onClick={() => onRate(RANDOM_MIN + Math.random() * (RANDOM_MAX - RANDOM_MIN))}>
          🎲 Aleatorio
        </button>
        <button type="button" className={styles.pitchClose} onClick={onClose} aria-label="Cerrar">
          <XIcon size={14} />
        </button>
      </div>
      <div className={styles.pitchCustom}>
        <input
          type="range"
          min={0.5}
          max={1.5}
          step={0.01}
          value={rate}
          aria-label="Velocidad"
          onChange={(event) => onRate(Number(event.target.value))}
        />
        <input
          type="number"
          min={0.5}
          max={1.5}
          step={0.01}
          value={text ?? rate.toFixed(2)}
          aria-label="Velocidad exacta"
          onChange={(event) => setText(event.target.value)}
          onBlur={commitText}
          onKeyDown={(event) => {
            if (event.key === "Enter") commitText();
          }}
        />
        <span>×</span>
      </div>
      <small>Cambia velocidad y tono, como en la radio. Fuera de 1× no cuenta para la clasificación.</small>
    </div>
  );
}
