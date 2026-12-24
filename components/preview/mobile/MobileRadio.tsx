"use client";

// La radio en el móvil: el estudio de PC puesto de pie. Mesa con el plato, las
// teclas al alcance del pulgar y una caja de discos: al plato suenan ya y a la papelera se quitan.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { PauseIcon, PlayIcon, PlusIcon, SkipForwardIcon, XIcon } from "lucide-react";
import type { InsertChoice, PlaylistChoice } from "@/components/RadioPage";
import SongArtwork from "@/components/SongArtwork";
import { addListToRadio } from "@/lib/radioLists";
import { getLiveRadioPosition, radioPatch, radioPost, type ApiSong, type RadioQueueItem, type RadioState } from "@/lib/radioApi";
import { useRadioPitch } from "@/lib/radioPitch";
import { titleFit } from "@/lib/titleFit";
import { formatTime } from "@/lib/useRadioProgress";
import MobileRadioQueue, { useMobileRadioQueue, type MobileRadioProps } from "../MobileRadioQueue";
import PitchReset from "../PitchReset";
import RadioBin, { type Binned } from "../RadioBin";
import { Picker } from "../RadioStudio";
import CoverGlow from "../CoverGlow";
import styles from "./MobileRadio.module.scss";

const LEDS = 30;
const CRATE = 24;
const HOLD_MS = 260;
/** Lo que tapa abajo la barra con lo que suena y las pestañas. */
const DOCK = 146;

interface Props extends MobileRadioProps {
  /** Este móvil la está oyendo; si no, la tecla grande entra en directo. */
  listening: boolean;
  onJoin: () => void;
  onToggle: () => void;
  onOpenPlayer: () => void;
  songs: ApiSong[];
  lists: PlaylistChoice[];
}

/** Segundero propio: en la APK el audio no pasa por el reproductor web. */
function useRadioClock(state: RadioState | null) {
  const [, tick] = useState(0);
  const playing = state?.status === "playing";
  useEffect(() => {
    if (!playing) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") tick((value) => value + 1); }, 500);
    return () => window.clearInterval(timer);
  }, [playing]);
  const total = state?.currentItem?.song.duration || 0;
  const position = getLiveRadioPosition(state);
  return { position, total, progress: total > 0 ? Math.min(1, position / total) : 0 };
}

function Tonearm({ state }: { state: RadioState | null }) {
  const { progress } = useRadioClock(state);
  return <span className={styles.arm} style={{ "--angle": `${state?.status === "playing" ? 25 + progress * 20 : 2}deg` } as CSSProperties}><i /><b /></span>;
}

function Leds({ state }: { state: RadioState | null }) {
  const { position, total, progress } = useRadioClock(state);
  return (
    <div className={styles.leds} role="img" aria-label={`${formatTime(position)} de ${formatTime(total)}`}>
      <span>{formatTime(position)}</span>
      <div>{Array.from({ length: LEDS }, (_, index) => <i key={index} data-on={progress > index / LEDS || undefined} />)}</div>
      <span>{formatTime(total)}</span>
    </div>
  );
}

/** Solo se manda al soltar: cada cambio lo oyen todos. */
function Fader({ item, onPitch }: { item: RadioQueueItem | null; onPitch: (item: RadioQueueItem, value: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? item?.pitch ?? 1;
  // Rozar la ranura al pasar la página no cuenta: hay que arrastrar.
  const start = useRef<number | null>(null);
  const commit = (next = draft) => {
    if (item && next !== null && Math.abs(next - item.pitch) >= 0.005) onPitch(item, next);
    setDraft(null);
  };
  return (
    <div className={styles.fader}>
      <label htmlFor="mobile-radio-pitch">Pitch</label>
      <output htmlFor="mobile-radio-pitch">{value.toFixed(2)}×</output>
      <PitchReset pitch={value} disabled={!item} onReset={() => commit(1)} />
      <input
        id="mobile-radio-pitch" type="range" min={0.5} max={1.5} step={0.01} value={value} disabled={!item}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerDown={(event) => { start.current = event.pointerType === "mouse" ? null : event.clientX; }}
        onPointerUp={(event) => { if (start.current === null || Math.abs(event.clientX - start.current) > 6) commit(); else setDraft(null); }}
        onPointerCancel={() => setDraft(null)} onKeyUp={() => commit()} onBlur={() => commit()}
      />
    </div>
  );
}

function PickerSheet({ songs, lists, queue, onClose }: Pick<Props, "songs" | "lists"> & { queue: ReturnType<typeof useMobileRadioQueue>; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [insertAt, setInsertAt] = useState<InsertChoice>("last");
  const [shuffleLists, setShuffleLists] = useState(false);
  const { random, pitch } = useRadioPitch();
  // Se barajan una vez al abrir; buscar filtra ese mismo orden.
  const [seed] = useState(() => Math.random());
  const shuffled = useMemo(() => songs
    .map((song, index) => ({ song, at: Math.abs(Math.sin(seed * 9999 + index * 12.9898) * 43758.5453) % 1 }))
    .sort((a, b) => a.at - b.at)
    .map((entry) => entry.song), [seed, songs]);
  const wanted = query.trim().toLowerCase();
  const matches = (name: string) => !wanted || name.toLowerCase().includes(wanted);
  const options = { insertAt, randomPitch: random, pitch: random ? undefined : pitch, addedBy: "movil" };
  const addSongs = (song: ApiSong) => queue.run(() => radioPost<RadioState>("/radio/queue/songs", { songIds: [song.id], ...options }));

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", close);
    return () => { document.body.style.overflow = overflow; window.removeEventListener("keydown", close); };
  }, [onClose]);

  return (
    <div className={styles.picker} role="dialog" aria-modal="true" aria-labelledby="studio-picker">
      <button type="button" className={styles.close} onClick={onClose} aria-label="Cerrar"><XIcon size={24} /></button>
      <Picker
        query={query} onQuery={setQuery} resolving={false}
        songs={shuffled.filter((song) => matches(song.name) || song.variantes?.some(matches)).slice(0, wanted ? 30 : 8)}
        lists={lists.filter((list) => matches(list.name))}
        hiddenIds={null} showHidden={false} onShowHidden={() => undefined}
        insertAt={insertAt} onInsertAt={setInsertAt} shuffleLists={shuffleLists} onShuffleLists={setShuffleLists}
        onAddSong={addSongs}
        onAddList={(list) => queue.run(() => addListToRadio(list.kind === "external" ? { type: "external", url: list.url } : { type: list.kind, id: list.id }, { shuffle: shuffleLists, ...options }))}
        onImported={async (song) => { if (await addSongs(song)) setQuery(""); }}
      />
    </div>
  );
}

export default function MobileRadio(props: Props) {
  const { state, listening, onJoin, onToggle, onOpenPlayer, songs, lists } = props;
  const queue = useMobileRadioQueue(props);
  const [picking, setPicking] = useState(false);
  const item = state?.currentItem ?? null;
  const playing = state?.status === "playing";
  const joining = Boolean(item) && playing && !listening;
  const title = item?.song.name ?? "La radio está en silencio";

  // Deslizar mueve la página o la caja, como en cualquier sitio. Para coger un
  // disco se mantiene pulsado; con ratón basta con arrastrarlo.
  const deckRef = useRef<HTMLDivElement>(null);
  const binRef = useRef<HTMLDivElement>(null);
  const crateRef = useRef<HTMLElement>(null);
  const recordsRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLSpanElement>(null);
  const press = useRef<{ id: number; x: number; y: number; item: RadioQueueItem; touch: boolean; lifted: boolean } | null>(null);
  const holdTimer = useRef(0);
  const swallowClick = useRef(false);
  const [held, setHeld] = useState<{ item: RadioQueueItem; over: "deck" | "bin" | null } | null>(null);
  const [binned, setBinned] = useState<Binned | null>(null);

  useEffect(() => {
    // React escucha el dedo en modo pasivo y así no se puede parar el scroll.
    const records = recordsRef.current;
    const block = (event: TouchEvent) => { if (press.current?.lifted && event.cancelable) event.preventDefault(); };
    records?.addEventListener("touchmove", block, { passive: false });
    return () => { records?.removeEventListener("touchmove", block); window.clearTimeout(holdTimer.current); };
  }, []);
  useEffect(() => {
    if (!binned) return undefined;
    const timer = window.setTimeout(() => setBinned(null), 900);
    return () => window.clearTimeout(timer);
  }, [binned]);

  const lift = () => {
    const now = press.current;
    if (!now) return;
    now.lifted = true;
    swallowClick.current = true;
    setHeld({ item: now.item, over: null });
    navigator.vibrate?.(14);
    // Plato y papelera, a la vista: se sube si el plato quedó arriba o se baja si la caja quedó tapada.
    const top = (deckRef.current?.getBoundingClientRect().top ?? 0) - 10;
    const hidden = (crateRef.current?.getBoundingClientRect().bottom ?? 0) - (window.innerHeight - DOCK);
    const by = top < 0 ? top : Math.min(top, Math.max(0, hidden));
    if (Math.abs(by) > 4) window.scrollBy({ top: by, behavior: "smooth" });
  };
  const targetAt = (event: PointerEvent) => {
    // Al colocarse la página, algo puede quedar bajo el dedo: sin moverlo no se elige nada.
    const from = press.current;
    if (!from || Math.hypot(event.clientX - from.x, event.clientY - from.y) < 44) return null;
    const inside = (node: HTMLElement | null, slack: number) => {
      const box = node?.getBoundingClientRect();
      return Boolean(box && event.clientX >= box.left - slack && event.clientX <= box.right + slack && event.clientY >= box.top - slack && event.clientY <= box.bottom + slack);
    };
    return inside(deckRef.current, 0) ? "deck" : inside(binRef.current, 10) ? "bin" : null;
  };
  const grab = (event: PointerEvent<HTMLElement>, entry: RadioQueueItem) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const touch = event.pointerType !== "mouse";
    swallowClick.current = false;
    window.clearTimeout(holdTimer.current);
    setHeld(null);
    press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, item: entry, touch, lifted: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (touch) holdTimer.current = window.setTimeout(lift, HOLD_MS);
  };
  const move = (event: PointerEvent) => {
    const now = press.current;
    if (now?.id !== event.pointerId) return;
    if (!now.lifted) {
      if (Math.hypot(event.clientX - now.x, event.clientY - now.y) < 10) return;
      if (now.touch) { window.clearTimeout(holdTimer.current); press.current = null; swallowClick.current = true; }
      else lift();
      return;
    }
    if (ghostRef.current) ghostRef.current.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
    const over = targetAt(event);
    if (held && over !== held.over) { setHeld({ ...held, over }); if (over) navigator.vibrate?.(18); }
  };
  const drop = (event: PointerEvent, cancelled = false) => {
    const now = press.current;
    if (now?.id !== event.pointerId) return;
    window.clearTimeout(holdTimer.current);
    const over = now.lifted && !cancelled ? targetAt(event) : null;
    press.current = null;
    setHeld(null);
    if (over === "deck") void queue.playNow(now.item);
    if (over === "bin") { setBinned({ key: now.item.itemId, src: now.item.song.iconUrl }); void queue.remove(now.item); }
  };

  return (
    <div className={styles.radio}>
      <section className={styles.scene} data-bay={held || binned ? true : undefined} aria-label="Estudio de la radio">
        <CoverGlow src={item?.song.iconUrl} className={styles.glow} />
        <div className={styles.foam} aria-hidden="true" />
        <p className={styles.sign} data-on={playing || undefined}>{playing ? "En el aire" : item ? "Radio en pausa" : "Radio vacía"}</p>
        <div className={styles.now}>
          <h1 data-long={title.length > 24 || undefined} style={titleFit(title)}>{title}</h1>
          <p>{!item ? "Pon algo y sonará para todos a la vez." : joining ? "Sonando ahora. Entra por donde va." : item.source.name}</p>
        </div>

        <div ref={deckRef} className={styles.deck} data-drop={held ? (held.over === "deck" ? "over" : "ready") : undefined}>
          <button type="button" className={styles.platter} data-spinning={playing || undefined} onClick={listening ? onOpenPlayer : onJoin} disabled={!item} aria-label={listening ? "Abrir el reproductor" : "Entrar en la radio"}>
            {item && <SongArtwork src={item.song.iconUrl} alt="" sizes="160px" eager />}
          </button>
          <Tonearm state={state} />
          {held && <p>{held.over === "deck" ? "Suelta y suena para todos" : "Aquí suena ya"}</p>}
        </div>

        <Leds state={state} />
        <div className={styles.keys}>
          <button type="button" className={styles.play} data-call={joining || undefined} onClick={joining ? onJoin : onToggle} disabled={!item} aria-label={joining ? "Entrar en la radio" : playing ? "Pausar la radio para todos" : "Reproducir la radio"}>
            {joining ? <><PlayIcon fill="currentColor" />Entrar</> : playing ? <PauseIcon fill="currentColor" /> : <PlayIcon fill="currentColor" />}
          </button>
          <button type="button" className={styles.skip} onClick={() => void queue.run(() => radioPost<RadioState>("/radio/skip"))} disabled={!item || queue.busy} aria-label="Siguiente canción"><SkipForwardIcon fill="currentColor" /></button>
          <Fader key={item?.itemId} item={item} onPitch={(entry, value) => void queue.run(() => radioPatch<RadioState>(`/radio/queue/${encodeURIComponent(entry.itemId)}`, { pitch: value }))} />
        </div>
      </section>

      <section ref={crateRef} className={styles.crate} aria-label="Caja de discos">
        <div ref={recordsRef} className={styles.records} onContextMenu={(event) => event.preventDefault()}>
          <button type="button" className={styles.add} onClick={() => setPicking(true)}><PlusIcon size={30} />Pon algo</button>
          {queue.visible.slice(0, CRATE).map((entry, index) => (
            <button
              key={entry.itemId} type="button" className={styles.record} data-away={held?.item.itemId === entry.itemId || binned?.key === entry.itemId || undefined} aria-label={`Opciones de ${entry.song.name}`}
              onPointerDown={(event) => grab(event, entry)}
              onPointerMove={move} onPointerUp={drop} onPointerCancel={(event) => drop(event, true)}
              onClick={() => { if (!swallowClick.current) queue.openItem(entry, index); }}
            >
              <SongArtwork src={entry.song.iconUrl} alt="" sizes="120px" />
            </button>
          ))}
        </div>
        <p className={styles.front}>{queue.visible.length > 0 ? "Mantén pulsado un disco" : "La caja está vacía"}</p>
        <div ref={binRef} className={styles.bin} data-up={held || binned ? true : undefined}><RadioBin state={held ? (held.over === "bin" ? "over" : "ready") : undefined} binned={binned} /></div>
      </section>

      <div className={styles.queue}><MobileRadioQueue queue={queue} /></div>

      {held && (
        <span ref={(node) => { ghostRef.current = node; if (node && press.current && !node.style.transform) node.style.transform = `translate(${press.current.x}px, ${press.current.y}px)`; }} className={styles.ghost} data-over={held.over ?? undefined} aria-hidden="true">
          <i><SongArtwork src={held.item.song.iconUrl} alt="" sizes="160px" eager /></i>
        </span>
      )}
      {picking && <PickerSheet songs={songs} lists={lists} queue={queue} onClose={() => setPicking(false)} />}
    </div>
  );
}
