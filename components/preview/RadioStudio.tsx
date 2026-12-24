"use client";

// Vista de /radio en el rediseño: un estudio en perspectiva cuyos aparatos son
// los controles de verdad. Los datos y las acciones llegan de RadioPage.

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, GripVerticalIcon, PauseIcon, PlayIcon, PlusIcon, RadioIcon, RotateCcwIcon, SearchIcon, SkipForwardIcon, Trash2Icon, XIcon } from "lucide-react";
import type { FarreoContextMenuItem } from "@/components/FarreoContextMenu";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import type { InsertChoice, PlaylistChoice, RadioQueueDrag } from "@/components/RadioPage";
import SongArtwork from "@/components/SongArtwork";
import YouTubeSongImport from "@/components/YouTubeSongImport";
import type { ApiSong, RadioInsertAt, RadioQueueItem } from "@/lib/radioApi";
import { setRadioPitch, useRadioPitch } from "@/lib/radioPitch";
import { dropLine, songDragProps, useSongDrag, useSongPlace } from "@/lib/songDrag";
import { songToTrack } from "@/lib/sourceTracks";
import { titleFit } from "@/lib/titleFit";
import { useRadioPitchDraft } from "@/lib/useRadioPitchDraft";
import { formatTime, useRadioProgress } from "@/lib/useRadioProgress";
import KineticLyrics from "./KineticLyrics";
import PitchReset from "./PitchReset";
import RadioBin, { type Binned } from "./RadioBin";
import { useItemMenu } from "./useItemMenu";
import { useStageLyrics } from "./useStageLyrics";
import CoverGlow from "./CoverGlow";
import styles from "./RadioStudio.module.scss";

interface Props {
  item: RadioQueueItem | null;
  pending: RadioQueueItem[];
  playing: boolean;
  awaiting: boolean;
  buffering: boolean;
  message: { type: "success" | "error"; text: string } | null;
  onPlayPause: () => void;
  onSkip: () => void;
  onPitch: (item: RadioQueueItem, value: number) => Promise<boolean>;
  onRemove: (item: RadioQueueItem) => void;
  onPlayNow: (item: RadioQueueItem) => void;
  onMove: (from: number, to: number) => void;
  onShuffle: () => void;
  onClear: () => void;
  drag: RadioQueueDrag | null;
  /** Canción que acaba de caer en la papelera. */
  binned: Binned | null;
  onDragStart: (event: ReactPointerEvent<HTMLElement>, itemId: string, crate?: boolean) => void;
  queueRef: RefObject<HTMLDivElement | null>;
  query: string;
  onQuery: (value: string) => void;
  songs: ApiSong[];
  lists: PlaylistChoice[];
  resolving: boolean;
  /** null si no es admin: ni ve ocultas ni el interruptor. */
  hiddenIds: Set<string> | null;
  showHidden: boolean;
  onShowHidden: (value: boolean) => void;
  insertAt: InsertChoice;
  onInsertAt: (value: InsertChoice) => void;
  shuffleLists: boolean;
  onShuffleLists: (value: boolean) => void;
  /** Sin sitio, entra donde diga `insertAt`. */
  onAddSong: (song: ApiSong, at?: RadioInsertAt) => Promise<boolean>;
  onAddList: (list: PlaylistChoice, at?: RadioInsertAt, shuffle?: boolean) => Promise<boolean>;
  onImported: (song: ApiSong) => Promise<void>;
}

const CRATE = 7;
const LEDS = 32;
const PLACES: [InsertChoice, string][] = [["last", "Al final"], ["next", "La siguiente"], ["now", "Ahora mismo"]];
type OpenMenu = (event: ReactMouseEvent, item: RadioQueueItem, index: number) => void;
type ItemMenu = ReturnType<typeof useItemMenu>;
const clampPitch = (value: number) => Math.min(1.5, Math.max(0.5, value));

const binState = (drag: RadioQueueDrag | null) => (drag?.active ? (drag.trash ? "over" : "ready") : undefined);

/** Brazo del tocadiscos: recorre el disco a la vez que la canción. */
function Tonearm({ resting }: { resting: boolean }) {
  const { progress } = useRadioProgress();
  return <span className={styles.arm} style={{ "--angle": `${resting ? 3 : 27 + progress * 22}deg` } as CSSProperties}><i /><b /></span>;
}

function Progress() {
  const { position, total, progress } = useRadioProgress();
  return (
    <div className={styles.progress} role="img" aria-label={`${formatTime(position)} de ${formatTime(total)}`}>
      <span>{formatTime(position)}</span>
      <div>{Array.from({ length: LEDS }, (_, index) => <i key={index} data-on={progress > index / LEDS || undefined} />)}</div>
      <span>{formatTime(total)}</span>
    </div>
  );
}

/** Dos agujas que siguen lo que suena: graves a la izquierda, voces y agudos a la derecha. */
function Meters({ live }: { live: boolean }) {
  const { getAudioFrequencyData } = useMusicPlayer();
  const needles = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    let id = 0;
    const levels = [0, 0];
    const tick = () => {
      const data = live ? getAudioFrequencyData() : null;
      [[1, 6], [8, 40]].forEach(([from, to], side) => {
        let sum = 0;
        if (data) for (let bin = from; bin < to; bin += 1) sum += data[bin] ?? 0;
        const level = Math.min(1, (sum / (to - from) / 255) * 1.15);
        levels[side] += (level - levels[side]) * (level > levels[side] ? 0.35 : 0.1);
        needles.current[side]?.style.setProperty("transform", `rotate(${(-48 + levels[side] * 96).toFixed(1)}deg)`);
      });
      if (live || levels[0] > 0.004 || levels[1] > 0.004) id = window.requestAnimationFrame(tick);
    };
    tick();
    return () => window.cancelAnimationFrame(id);
  }, [getAudioFrequencyData, live]);
  return (
    <div className={styles.meters} aria-hidden="true">
      {[0, 1].map((side) => <span key={side}><i ref={(node) => { needles.current[side] = node; }} /></span>)}
    </div>
  );
}

function PitchFader({ item, onPitch }: { item: RadioQueueItem | null; onPitch: Props["onPitch"] }) {
  const { value, setDraft, commit } = useRadioPitchDraft(item, onPitch);
  return (
    <div className={styles.fader}>
      <label htmlFor="studio-pitch">Pitch</label>
      <input
        id="studio-pitch" type="range" min={0.5} max={1.5} step={0.01} value={value} disabled={!item}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={() => commit()} onKeyUp={() => commit()} onBlur={() => commit()}
      />
      <output htmlFor="studio-pitch">{value.toFixed(2)}×</output>
      <PitchReset pitch={value} disabled={!item} className={styles.reset} onReset={() => commit(1)} />
    </div>
  );
}

function Studio({ item, pending, playing, awaiting, buffering, onPlayPause, onSkip, onPitch, onMove, drag, binned, onDragStart, binRef, onMenu }: Props & { binRef: RefObject<HTMLDivElement | null>; onMenu: OpenMenu }) {
  const { currentTrack, hasCurrentLyrics, lyricsEnabled, playerMode } = useMusicPlayer();
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const { song: incoming } = useSongDrag();
  const incomingPlace = useSongPlace("radio");
  const dropping = Boolean(drag?.active || incoming);
  const dropNow = drag?.active ? drag.playNow : incomingPlace?.at === "now";
  const singing = Boolean(playerMode === "radio" && item && currentTrack && lyricsEnabled && hasCurrentLyrics);
  useStageLyrics(sceneRef, singing);

  // La sala se ladea un poco con el ratón. Se para mientras se arrastra algo.
  const lean = (event: ReactPointerEvent) => {
    if (event.pointerType !== "mouse" || event.buttons || !roomRef.current || !sceneRef.current) return;
    const box = sceneRef.current.getBoundingClientRect();
    roomRef.current.style.setProperty("--lean-y", `${(((event.clientX - box.left) / box.width - 0.5) * 5).toFixed(2)}deg`);
    roomRef.current.style.setProperty("--lean-x", `${(((event.clientY - box.top) / box.height - 0.5) * -2).toFixed(2)}deg`);
  };

  const title = item?.song.name ?? "La radio está en silencio";
  const detail = !item ? "Pon algo y sonará para todos a la vez."
    : awaiting ? "Dale al botón grande y entras justo por donde va."
      : buffering ? "Buscando el punto exacto…"
        : item.source.name;
  const crate = pending.slice(0, CRATE);

  // Soltar un disco sobre la misma caja no cuenta como clic: solo una pulsación sin arrastre.
  const pressed = useRef({ x: 0, y: 0 });

  return (
    <section ref={sceneRef} className={styles.scene} data-singing={singing || undefined} aria-label="Estudio de la radio" onPointerMove={lean}>
      <CoverGlow src={item?.song.iconUrl} className={styles.glow} />
      <div className={styles.foam} aria-hidden="true" />
      {singing && <div className={styles.lyrics}><KineticLyrics /></div>}
      <div className={styles.now} onContextMenu={(event) => { if (item) onMenu(event, item, -1); }}>
        <h1 className={title.length > 26 ? styles.long : ""} style={titleFit(title)}>{title}</h1>
        <p>{detail}</p>
      </div>
      <p className={styles.sign} data-on={playing || undefined}>{playing ? "En el aire" : "Radio en pausa"}</p>

      <div ref={roomRef} className={styles.room}>
        <div className={styles.desk}>
          <div className={styles.deck} data-radio-queue-current="true" data-song-now="radio" onContextMenu={(event) => { if (item) onMenu(event, item, -1); }} data-drop={dropping ? (dropNow ? "over" : "ready") : undefined}>
            <span className={styles.front} />
            <div className={styles.platter} data-spinning={playing || undefined}>
              {item && <SongArtwork src={item.song.iconUrl} alt="" sizes="160px" eager />}
            </div>
            {dropping && <p>{dropNow ? "Suelta y suena" : "Aquí suena ya"}</p>}
            <Tonearm resting={!item || !playing} />
          </div>

          <div className={styles.console}>
            <span className={styles.front} />
            <div className={styles.bridge}><Meters live={playing} /></div>
            <Progress />
            <div className={styles.keys}>
              <button type="button" className={styles.play} data-call={awaiting || undefined} onClick={onPlayPause} disabled={!item} aria-label={playing ? "Pausar la radio para todos" : "Reproducir la radio"}>
                {playing ? <PauseIcon fill="currentColor" /> : <PlayIcon fill="currentColor" />}
              </button>
              <button type="button" className={styles.skip} onClick={onSkip} disabled={!item} aria-label="Siguiente canción"><SkipForwardIcon fill="currentColor" /></button>
              <PitchFader key={item?.itemId} item={item} onPitch={onPitch} />
            </div>
          </div>

          {/* La caja repite el principio de la cola: con teclado se maneja desde la lista. */}
          <div className={styles.crate} aria-hidden="true">
            {crate.map((entry, index) => (
              <span
                key={entry.itemId}
                className={styles.record}
                data-away={(drag?.active && drag.id === entry.itemId) || binned?.key === entry.itemId || undefined}
                style={{ "--i": index } as CSSProperties}
                title={`${entry.song.name}\n${index === 0 ? "Es la siguiente." : "Pulsa para que sea la siguiente."} Llévala al plato y suena ya, o a la papelera para quitarla.`}
                onPointerDown={(event) => { pressed.current = { x: event.clientX, y: event.clientY }; onDragStart(event, entry.itemId, true); }}
                onContextMenu={(event) => onMenu(event, entry, index)}
                onClick={(event) => { if (index > 0 && Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y) <= 5) onMove(index, 0); }}
              >
                <SongArtwork src={entry.song.iconUrl} alt="" sizes="160px" />
              </span>
            ))}
            <span className={styles.crateFront}>{pending.length === 0 ? "Caja vacía" : pending.length === 1 ? "Queda 1" : `Quedan ${pending.length}`}</span>
          </div>

          <div ref={binRef} className={styles.bin} data-radio-trash data-open={drag?.active || undefined} title="Arrastra aquí una canción para quitarla">
            <RadioBin id="bin-desk" state={binState(drag)} binned={binned} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Queue({ item, pending, onPitch, onRemove, onMove, onShuffle, onClear, drag, binned, onDragStart, queueRef, binInView, onMenu }: Props & { binInView: boolean; onMenu: OpenMenu }) {
  const [clearing, setClearing] = useState(false);
  const minutes = Math.round(pending.reduce((sum, entry) => sum + (entry.song.duration || 0) / entry.pitch, 0) / 60);
  const { song: incoming } = useSongDrag();
  const incomingPlace = useSongPlace("radio");
  const dropAt = drag?.active && !drag.playNow && !drag.trash && !drag.crate ? drag.targetIndex : -1;
  return (
    <section className={styles.queue} data-song-drop="radio" data-incoming={incoming ? (typeof incomingPlace?.at === "number" ? "over" : "ready") : undefined} aria-labelledby="studio-queue">
      <header>
        <h2 id="studio-queue">Lo que viene</h2>
        <p>{pending.length === 0 ? "Nada más en la cola" : `${pending.length} ${pending.length === 1 ? "canción" : "canciones"}, ${minutes} min`}</p>
        {clearing ? (
          <div className={styles.links}>
            <button type="button" onClick={() => { setClearing(false); onClear(); }}>Vaciar para todos</button>
            <button type="button" onClick={() => setClearing(false)}>Dejarla</button>
          </div>
        ) : (
          <div className={styles.links}>
            {pending.length > 1 && <button type="button" onClick={onShuffle}>Mezclar</button>}
            {(item || pending.length > 0) && <button type="button" onClick={() => setClearing(true)}>Vaciar</button>}
          </div>
        )}
      </header>
      <div ref={queueRef} className={styles.rows}>
        {pending.map((entry, index) => (
          <div
            key={entry.itemId}
            className={styles.row}
            data-radio-queue-row={entry.itemId}
            data-song-slot={entry.itemId}
            data-drop={dropLine(incomingPlace, index, pending.length) ?? (dropAt === index ? "before" : dropAt === pending.length && index === pending.length - 1 ? "after" : undefined)}
            data-away={(drag?.active && drag.id === entry.itemId) || binned?.key === entry.itemId || undefined}
            onPointerDown={(event) => onDragStart(event, entry.itemId)}
            // En el pitch se deja el menú del navegador: ahí se copia y se pega.
            onContextMenu={(event) => { if (!(event.target instanceof HTMLInputElement)) onMenu(event, entry, index); }}
          >
            <span className={styles.number}><b>{index + 1}</b><GripVerticalIcon size={15} /></span>
            <SongArtwork src={entry.song.iconUrl} alt="" sizes="44px" />
            <span className={styles.name}><strong title={entry.song.name}>{entry.song.name}</strong><small>{entry.source.name}</small></span>
            <span className={styles.tools}>
              <button type="button" onClick={() => onMove(index, index - 1)} disabled={index === 0} aria-label={`Subir ${entry.song.name}`}><ArrowUpIcon size={16} /></button>
              <button type="button" onClick={() => onMove(index, index + 1)} disabled={index === pending.length - 1} aria-label={`Bajar ${entry.song.name}`}><ArrowDownIcon size={16} /></button>
              <button type="button" onClick={() => onRemove(entry)} aria-label={`Quitar ${entry.song.name}`}><XIcon size={16} /></button>
            </span>
            <input
              key={entry.pitch} type="number" min={0.5} max={1.5} step={0.01} defaultValue={entry.pitch.toFixed(2)} aria-label={`Pitch de ${entry.song.name}`}
              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
              onBlur={(event) => {
                const value = clampPitch(Number(event.currentTarget.value) || entry.pitch);
                event.currentTarget.value = value.toFixed(2);
                if (Math.abs(value - entry.pitch) >= 0.005) onPitch(entry, value);
              }}
            />
          </div>
        ))}
      </div>
      {/* Con el estudio fuera de la vista, la papelera sube junto a la cola. */}
      <div className={styles.binDock} data-open={(!binInView && Boolean(drag?.active || binned)) || undefined}>
        <div data-radio-trash={(!binInView && drag?.active) || undefined}><RadioBin id="bin-corner" state={binState(drag)} binned={binned} /></div>
      </div>
    </section>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div className={styles.choice} role="group" aria-label={label}>
      <span>{label}</span>
      {options.map(([key, name]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{name}</button>)}
    </div>
  );
}

type PickerProps = Pick<Props, "query" | "onQuery" | "songs" | "lists" | "resolving" | "hiddenIds" | "showHidden" | "onShowHidden" | "insertAt" | "onInsertAt" | "shuffleLists" | "onShuffleLists" | "onAddSong" | "onAddList" | "onImported"> & {
  /** Solo en PC: el móvil tiene sus propias hojas de opciones. */
  itemMenu?: Pick<ItemMenu, "openSongMenu" | "openListMenu">;
};

/** También lo abre el estudio del móvil. */
export function Picker({ query, onQuery, songs, lists, resolving, hiddenIds, showHidden, onShowHidden, insertAt, onInsertAt, shuffleLists, onShuffleLists, onAddSong, onAddList, onImported, itemMenu }: PickerProps) {
  const { random, pitch } = useRadioPitch();
  const [added, setAdded] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const add = async (key: string, action: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(true);
    setArmed(null);
    const ok = await action();
    setBusy(false);
    if (!ok) return;
    setAdded(key);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAdded(null), 1800);
  };

  return (
    <section aria-labelledby="studio-picker">
      <h2 id="studio-picker">Pon algo</h2>
      <label className={styles.search}>
        <SearchIcon size={20} aria-hidden="true" />
        <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Una canción, una lista o un enlace" aria-label="Buscar qué poner en la radio" />
      </label>
      <YouTubeSongImport value={query} label="Importar y añadir a la radio" onImported={onImported} />
      <div className={styles.choices}>
        <Choice label="Entra" value={insertAt} options={PLACES} onChange={onInsertAt} />
        <div className={styles.choice} role="group" aria-label="Pitch">
          <span>Pitch</span>
          <button type="button" aria-pressed={random} onClick={() => setRadioPitch({ random: true })}>Aleatorio</button>
          <button type="button" aria-pressed={!random} onClick={() => setRadioPitch({ random: false })}>Fijo</button>
          {!random && (
            <input
              key={pitch} type="number" min={0.5} max={1.5} step={0.01} defaultValue={pitch.toFixed(2)} aria-label="Pitch fijo"
              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
              onBlur={(event) => {
                const value = clampPitch(Number(event.currentTarget.value) || 1);
                event.currentTarget.value = value.toFixed(2);
                setRadioPitch({ pitch: value });
              }}
            />
          )}
        </div>
        {hiddenIds && <Choice label="Ocultas" value={showHidden ? "yes" : "no"} options={[["no", "Fuera"], ["yes", "A la vista"]]} onChange={(value) => onShowHidden(value === "yes")} />}
      </div>

      {songs.length > 0 && (
        <div className={styles.songs}>
          {songs.map((song) => (
            <button key={song.id} type="button" disabled={busy} onClick={() => void add(song.id, () => onAddSong(song))}
              {...songDragProps(songToTrack(song))}
              onContextMenu={itemMenu && ((event) => itemMenu.openSongMenu(event, songToTrack(song), {
                queue: false,
                own: [{
                  label: "Añadir a la radio", icon: <RadioIcon size={15} />, onSelect: () => undefined,
                  children: PLACES.map(([at, label]) => ({ label, onSelect: () => void add(song.id, () => onAddSong(song, at)) })),
                }],
              }))}
              aria-label={`Añadir ${song.name} a la radio`}>
              <span className={styles.cover} data-added={added === song.id || undefined}><SongArtwork src={song.iconUrl} alt="" sizes="52px" />{added === song.id ? <CheckIcon size={22} /> : <PlusIcon size={22} />}</span>
              <span className={styles.name}><strong>{song.name}</strong><small>{song.duration ? formatTime(song.duration) : "Sin duración"}{hiddenIds?.has(song.id) ? ", oculta" : ""}</small></span>
            </button>
          ))}
        </div>
      )}

      {(lists.length > 0 || resolving) && (
        <div className={styles.listsHead}>
          <h3>Listas enteras</h3>
          <Choice label="Entran" value={shuffleLists ? "mix" : "order"} options={[["order", "En orden"], ["mix", "Mezcladas"]]} onChange={(value) => onShuffleLists(value === "mix")} />
        </div>
      )}
      {resolving && <p className={styles.empty}>Buscando esa playlist…</p>}
      <div className={styles.lists}>
        {lists.map((list) => {
          const key = `${list.kind}:${list.id}`;
          return (
            // Una lista puede meter decenas de canciones para todos: pide un segundo clic.
            <button
              key={key} type="button" disabled={busy} data-armed={armed === key || undefined} data-added={added === key || undefined}
              onClick={() => (armed === key ? void add(key, () => onAddList(list)) : setArmed(key))}
              onBlur={() => setArmed((value) => (value === key ? null : value))}
              onContextMenu={itemMenu && list.kind !== "external" ? (event) => itemMenu.openListMenu(event, { id: list.id, name: list.name, type: list.kind }, {
                addToRadio: (at, shuffle) => void add(key, () => onAddList(list, at, shuffle)),
              }) : undefined}
            >
              <span className={styles.sleeve}><SongArtwork src={list.iconUrl} alt="" sizes="150px" /><b>{added === key ? "Añadida" : `Añadir ${list.count}`}</b></span>
              <strong>{list.name}</strong>
              <small>{list.kind === "album" ? "Álbum" : "Playlist"}, {list.count} canciones</small>
            </button>
          );
        })}
      </div>
      {songs.length === 0 && lists.length === 0 && !resolving && query.trim() && <p className={styles.empty}>Nada coincide con «{query.trim()}».</p>}
    </section>
  );
}

export default function RadioStudio(props: Props) {
  const { message, onMove, onPitch, onPlayNow, onRemove, onSkip } = props;
  const { openSongMenu, openListMenu, menu } = useItemMenu();
  // `index` es el puesto en la cola; -1, la que suena.
  const openQueueMenu: OpenMenu = (event, item, index) => {
    const own: FarreoContextMenuItem[] = index < 0
      ? [{ label: "Pasar a la siguiente", icon: <SkipForwardIcon size={15} />, onSelect: onSkip }]
      : [{ label: "Que suene ya", icon: <PlayIcon size={15} />, onSelect: () => onPlayNow(item) }];
    if (index > 0) own.push({ label: "Que sea la siguiente", icon: <ArrowUpIcon size={15} />, onSelect: () => onMove(index, 0) });
    if (Math.abs(item.pitch - 1) >= 0.005) own.push({ label: "Volver al pitch ×1", icon: <RotateCcwIcon size={15} />, onSelect: () => onPitch(item, 1) });
    openSongMenu(event, songToTrack(item.song), {
      queue: false, own,
      extra: index < 0 ? [] : [{ label: "Quitar de la radio", icon: <Trash2Icon size={15} />, danger: true, onSelect: () => onRemove(item) }],
    });
  };
  const binRef = useRef<HTMLDivElement>(null);
  const [binInView, setBinInView] = useState(true);
  useEffect(() => {
    if (!binRef.current) return undefined;
    const observer = new IntersectionObserver(([entry]) => setBinInView(entry.isIntersecting), { threshold: 0.6 });
    observer.observe(binRef.current);
    return () => observer.disconnect();
  }, []);
  return (
    <main className={`playlist-admin ${styles.studio}`}>
      <Studio {...props} binRef={binRef} onMenu={openQueueMenu} />
      <div className={styles.body}>
        <Picker {...props} itemMenu={{ openSongMenu, openListMenu }} />
        <Queue {...props} binInView={binInView} onMenu={openQueueMenu} />
      </div>
      {menu}
      {message && <p className={styles.toast} data-type={message.type} role="status">{message.text}</p>}
    </main>
  );
}
