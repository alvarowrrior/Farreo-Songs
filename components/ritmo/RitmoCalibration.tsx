"use client";

// Calibracion de la sincronia del jugador (lib/ritmo/sync.ts), en dos pasos:
// 1) De oido (opcional): suena un metronomo SIN nada en pantalla y el jugador
//    pulsa de oido. Su desfase es el retraso real de su audio (un altavoz
//    Bluetooth suma 100-200 ms que el navegador no conoce) y es lo unico que
//    separa el ajuste de las flechas del de la pulsacion.
// 2) Con una cancion de Farreo que elige el jugador, en Normal. Se guarda cada
//    pulsacion cruda y al final (o al terminar antes) se recomienda la
//    configuracion con lib/ritmo/calibration.ts. Nada se guarda sin aceptarlo.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Music2Icon, PauseIcon, PlayIcon, RotateCcwIcon, SearchIcon, SkipForwardIcon, XIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { getMediaUrl } from "@/lib/radioApi";
import { chartStatusText, formatSongTime, loadRitmoChart, type RitmoChartState, type RitmoNote } from "@/lib/ritmoCharts";
import {
  MAX_RELIABLE_SPREAD,
  MIN_EAR_SAMPLES,
  MIN_SONG_SAMPLES,
  adviseSync,
  estimateOffset,
  isReliable,
  matchPresses,
  median,
  type CalibrationPress,
  type OffsetEstimate,
  type SyncAdvice,
} from "@/lib/ritmo/calibration";
import { KEY_TO_LANE, RhythmEngine, type RitmoState } from "@/lib/ritmo/engine";
import { holdRitmoFocus, setRitmoKeyboardOwner, type RitmoSong } from "@/lib/ritmo/launch";
import { loadRitmoCatalog, matchesSongName, type RitmoCatalog } from "@/lib/ritmo/sources";
import { clampRitmoOffset, readRitmoSync, saveRitmoSync, type RitmoSync } from "@/lib/ritmo/sync";
import { useRitmoLaneTouch, useRitmoTouch } from "@/lib/ritmo/touch";
import RitmoVolume from "./RitmoVolume";
import styles from "./RitmoCalibration.module.scss";

const BEAT_SEC = 0.6; // 100 BPM
const COUNT_IN = 4;
const TAP_BEATS = 16;
const TAP_WINDOW_MS = 300;
/** Se empieza este tiempo antes de la primera flecha (y al saltar un silencio). */
const LEAD_MS = 2000;
/** Un hueco sin flechas mas largo que esto se puede saltar. */
const SKIP_MIN_MS = 5000;
const LIST_LIMIT = 60;
const SONG_KEY = "farreo-ritmo-calibration-song";

type Phase = "intro" | "tap" | "result" | "pick" | "song" | "report";
type SongScreen = "loading" | "error" | "ready" | "playing" | "paused";

function latencySec(ctx: AudioContext) {
  return (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
}

function signedMs(ms: number) {
  return `${ms > 0 ? "+" : ""}${Math.round(ms)} ms`;
}

/** «80 ms tarde» / «20 ms pronto» / «a tiempo». */
function lateText(ms: number) {
  const abs = Math.abs(Math.round(ms));
  if (abs < 5) return "justo a tiempo";
  return `${abs} ms ${ms > 0 ? "tarde" : "pronto"}`;
}

function click(ctx: AudioContext, at: number, accent: boolean) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = accent ? 1760 : 1320;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.32, at + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + 0.08);
}

function readLastSong(): RitmoSong | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SONG_KEY) || "null");
    return saved && typeof saved.id === "string" && typeof saved.name === "string" ? saved : null;
  } catch {
    return null;
  }
}

function saveLastSong(song: RitmoSong) {
  try {
    localStorage.setItem(SONG_KEY, JSON.stringify({ id: song.id, name: song.name, url: song.url, iconUrl: song.iconUrl ?? null }));
  } catch {
    /* sin almacenamiento */
  }
}

/** Primera nota a partir de `ms` (lista ordenada por tiempo). */
function nextNoteAt(notes: RitmoNote[], ms: number) {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].t < ms) lo = mid + 1;
    else hi = mid;
  }
  return notes[lo]?.t ?? null;
}

export default function RitmoCalibration({ onClose }: { onClose: (sync: RitmoSync) => void }) {
  const { isPlaying, togglePlayPause } = useMusicPlayer();
  const [saved] = useState<RitmoSync>(readRitmoSync);
  const [phase, setPhase] = useState<Phase>("intro");
  // Ajustes con los que se juega la cancion (la prueba de oido los propone).
  const [working, setWorking] = useState<RitmoSync>(saved);
  const [ear, setEar] = useState<OffsetEstimate | null>(null);
  const [taps, setTaps] = useState<number[]>([]);
  const [counting, setCounting] = useState(true);
  const ctxRef = useRef<AudioContext | null>(null);
  const startRef = useRef(0);
  const tapsRef = useRef<number[]>([]);

  const closeUnchanged = useCallback(() => onClose(readRitmoSync()), [onClose]);

  // La musica de Farreo se pausa y el teclado es del minijuego.
  const pausedPlayer = useRef(false);
  useEffect(() => {
    if (pausedPlayer.current) return;
    pausedPlayer.current = true;
    if (isPlaying) togglePlayPause();
  }, [isPlaying, togglePlayPause]);

  const closeMetronome = () => {
    void ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
  };

  useEffect(() => {
    setRitmoKeyboardOwner(true);
    return () => {
      setRitmoKeyboardOwner(false);
      closeMetronome();
    };
  }, []);

  // --- Paso 1: de oido -------------------------------------------------

  const beginTap = async () => {
    if (!ctxRef.current || ctxRef.current.state === "closed") ctxRef.current = new AudioContext({ latencyHint: "interactive" });
    const ctx = ctxRef.current;
    await ctx.resume().catch(() => undefined);
    tapsRef.current = [];
    setTaps([]);
    setCounting(true);
    startRef.current = ctx.currentTime + 0.5;
    for (let i = 0; i < COUNT_IN + TAP_BEATS; i++) click(ctx, startRef.current + i * BEAT_SEC, i % 4 === 0);
    setPhase("tap");
  };

  // Momento que el navegador cree que se esta oyendo (s, reloj del audio).
  const heardNow = () => {
    const ctx = ctxRef.current;
    return ctx ? ctx.currentTime - latencySec(ctx) : 0;
  };

  const onTap = useCallback(() => {
    if (!ctxRef.current) return;
    const heard = heardNow();
    const index = Math.round((heard - startRef.current) / BEAT_SEC);
    const diffMs = (heard - (startRef.current + index * BEAT_SEC)) * 1000;
    if (index < COUNT_IN || index >= COUNT_IN + TAP_BEATS || Math.abs(diffMs) > TAP_WINDOW_MS) return;
    tapsRef.current = [...tapsRef.current, diffMs];
    setTaps(tapsRef.current);
  }, []);

  useEffect(() => {
    if (phase !== "tap") return;
    const down = (event: KeyboardEvent) => {
      if (event.repeat || event.code === "Escape") return;
      if (KEY_TO_LANE[event.code] === undefined && event.code !== "Space") return;
      event.preventDefault();
      event.stopPropagation();
      onTap();
    };
    // No se anima nada al ritmo (solo cuenta el oido); fin automatico.
    const timer = window.setInterval(() => {
      const index = Math.floor((heardNow() - startRef.current) / BEAT_SEC);
      setCounting(index < COUNT_IN);
      if (index >= COUNT_IN + TAP_BEATS + 1) setPhase("result");
    }, 100);
    window.addEventListener("keydown", down, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.clearInterval(timer);
    };
  }, [phase, onTap]);

  const measured = phase === "result" ? estimateOffset(taps, MIN_EAR_SAMPLES) : null;
  const earOk = isReliable(measured, MIN_EAR_SAMPLES);

  const toPick = (fromEar: OffsetEstimate | null) => {
    closeMetronome();
    setEar(fromEar);
    // Con la prueba de oido, la cancion se juega ya con lo que propone.
    if (fromEar) setWorking({ visual: clampRitmoOffset(-fromEar.median), input: clampRitmoOffset(-fromEar.median) });
    else setWorking(saved);
    setPhase("pick");
  };

  // --- Paso 2: cancion ---------------------------------------------------

  const [song, setSong] = useState<RitmoSong | null>(null);
  const [report, setReport] = useState<{ estimate: OffsetEstimate | null; advice: SyncAdvice | null; deltas: number[] } | null>(null);

  const finishSong = (presses: CalibrationPress[], notes: RitmoNote[]) => {
    const deltas = matchPresses(notes, presses);
    const estimate = estimateOffset(deltas, MIN_SONG_SAMPLES);
    // Con demasiada variacion no se recomienda nada: seria un numero al azar.
    const usable = estimate && estimate.spread <= MAX_RELIABLE_SPREAD;
    setReport({ estimate, deltas, advice: usable ? adviseSync(estimate, ear, saved) : null });
    setPhase("report");
  };

  // Esc: fuera de la cancion cierra sin guardar (en la cancion pausa).
  useEffect(() => {
    if (phase === "song") return;
    const esc = (event: KeyboardEvent) => {
      if (event.code !== "Escape") return;
      event.preventDefault();
      closeUnchanged();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [phase, closeUnchanged]);

  const apply = (sync: RitmoSync) => {
    saveRitmoSync(sync);
    onClose(sync);
  };

  if (typeof document === "undefined") return null;

  if (phase === "song" && song) {
    return createPortal(
      <SongStage
        song={song}
        sync={working}
        onBack={() => setPhase("pick")}
        onClose={closeUnchanged}
        onFinish={finishSong}
      />,
      document.body,
    );
  }

  const advice = report?.advice ?? null;
  const estimate = report?.estimate ?? null;

  const body = (
    <div className={styles.layer} role="dialog" aria-label="Ajustar sincronía">
      <div className={styles.card}>
        <button type="button" className={styles.close} onClick={closeUnchanged} aria-label="Cerrar">
          <XIcon size={18} />
        </button>
        <h2 className={styles.title}>AJUSTAR SINCRONÍA</h2>

        {phase === "intro" ? (
          <>
            <p className={styles.text}>
              Cada pantalla y cada altavoz tarda distinto (los Bluetooth, bastante). Vas a jugar una canción de Farreo en Normal y,
              al acabar, te diremos qué ajuste te va mejor.
            </p>
            <p className={styles.text}>
              <strong>Paso 1 (30 s, recomendado):</strong> un metrónomo sin nada en pantalla. Pulsa <kbd>Espacio</kbd> (o una flecha)
              en cada golpe, <strong>solo de oído</strong>. Así sabremos cuándo deben llegar las flechas.
            </p>
            <p className={styles.muted}>
              Ahora: flechas {signedMs(saved.visual)} · pulsación {signedMs(saved.input)}
            </p>
            <button type="button" className={styles.primary} onClick={() => void beginTap()}>EMPEZAR</button>
            <button type="button" className={styles.ghost} onClick={() => toPick(null)}>Ir directo a la canción</button>
          </>
        ) : null}

        {phase === "tap" ? (
          <>
            <div className={styles.pad} onPointerDown={onTap}>
              <span className={styles.count}>{counting ? "…" : `${taps.length}/${TAP_BEATS}`}</span>
            </div>
            <p className={styles.muted}>{counting ? "Escucha la cuenta atrás…" : "Pulsa con cada golpe, sin mirar."}</p>
          </>
        ) : null}

        {phase === "result" ? (
          <>
            {!measured ? (
              <p className={styles.text}>
                {taps.length < MIN_EAR_SAMPLES
                  ? `Faltan pulsaciones para medir bien (${taps.length} de ${MIN_EAR_SAMPLES} como mínimo). Prueba otra vez.`
                  : "Las pulsaciones están demasiado dispersas para medir bien. Prueba otra vez."}
              </p>
            ) : (
              <>
                <TapScale taps={taps} />
                <p className={styles.text}>
                  Tu sonido llega <strong>{Math.abs(Math.round(measured.median))} ms {measured.median > 0 ? "más tarde" : "antes"}</strong>{" "}
                  de lo que cree el navegador (variación ±{Math.round(measured.spread)} ms).
                </p>
                {!earOk ? (
                  <p className={styles.warn}>Has pulsado con mucha variación: repítelo o sigue sin esta medida.</p>
                ) : (
                  <p className={styles.muted}>Ahora juega una canción con este punto de partida.</p>
                )}
              </>
            )}
            <div className={styles.row}>
              <button type="button" className={styles.ghost} onClick={() => void beginTap()}>Repetir</button>
              <button type="button" className={styles.primary} onClick={() => toPick(earOk ? measured : null)}>
                ELEGIR CANCIÓN
              </button>
            </div>
          </>
        ) : null}

        {phase === "pick" ? (
          <SongPicker
            onPick={(picked) => {
              saveLastSong(picked);
              setSong(picked);
              setPhase("song");
            }}
          />
        ) : null}

        {phase === "report" ? (
          <>
            {!estimate ? (
              <p className={styles.text}>
                No hay suficientes notas acertadas para recomendar nada ({MIN_SONG_SAMPLES} como mínimo). Juega un poco más o prueba con
                otra canción.
              </p>
            ) : !advice ? (
              <p className={styles.text}>
                Tus pulsaciones varían demasiado (±{Math.round(estimate.spread)} ms) para recomendar algo fiable. Prueba con una canción
                que conozcas bien y de ritmo marcado.
              </p>
            ) : (
              <>
                <TapScale taps={report!.deltas} />
                <p className={styles.text}>
                  Hemos medido <strong>{estimate.count} notas</strong>
                  {estimate.discarded ? ` (y descartado ${estimate.discarded} ${estimate.discarded === 1 ? "toque raro" : "toques raros"})` : ""}. Jugando, pulsas de media{" "}
                  <strong>{lateText(estimate.median)}</strong> respecto a lo que suena, con una variación de ±{Math.round(estimate.spread)} ms.
                </p>
                {advice.visualFromEar && ear ? (
                  <p className={styles.text}>
                    De oído, sin mirar, tu sonido llega {lateText(ear.median)}: con eso se colocan las flechas para que lleguen justo con la
                    música.
                    {advice.songVsEar !== null && Math.abs(advice.songVsEar) >= 25
                      ? ` En la canción pulsas ${Math.abs(Math.round(advice.songVsEar))} ms ${advice.songVsEar > 0 ? "más tarde" : "antes"} que con el metrónomo; eso lo corrige el ajuste de pulsación.`
                      : ""}
                  </p>
                ) : (
                  <p className={styles.muted}>
                    Las flechas se quedan como están: para ajustarlas por separado haz antes el paso 1 (metrónomo de oído).
                  </p>
                )}
                <div className={styles.compare}>
                  <SettingRow
                    label="Flechas"
                    hint="cuándo se dibujan"
                    from={saved.visual}
                    to={advice.next.visual}
                    explain={(d) => `llegan ${Math.abs(d)} ms ${d > 0 ? "antes" : "después"}`}
                  />
                  <SettingRow
                    label="Pulsación"
                    hint="cuándo cuenta tu tecla"
                    from={saved.input}
                    to={advice.next.input}
                    explain={(d) => `cuenta como ${Math.abs(d)} ms ${d > 0 ? "más tarde" : "antes"}`}
                  />
                </div>
              </>
            )}
            {advice && (advice.next.visual !== saved.visual || advice.next.input !== saved.input) ? (
              <div className={styles.row}>
                <button type="button" className={styles.ghost} onClick={closeUnchanged}>Dejar como estaba</button>
                <button type="button" className={styles.primary} onClick={() => apply(advice.next)}>APLICAR</button>
              </div>
            ) : (
              <>
                {advice ? <p className={styles.ok}>¡Ya lo tienes bien ajustado!</p> : null}
                <button type="button" className={styles.primary} onClick={closeUnchanged}>CERRAR</button>
              </>
            )}
            <div className={styles.row}>
              <button type="button" className={styles.ghost} onClick={() => setPhase("song")}>Jugar otra vez</button>
              <button type="button" className={styles.ghost} onClick={() => setPhase("pick")}>Otra canción</button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );

  return createPortal(body, document.body);
}

function SettingRow({
  label,
  hint,
  from,
  to,
  explain,
}: {
  label: string;
  hint: string;
  from: number;
  to: number;
  explain: (delta: number) => string;
}) {
  const delta = to - from;
  return (
    <div className={styles.setting}>
      <span>
        <strong>{label}</strong>
        <small>{hint}</small>
      </span>
      <span className={styles.settingValues}>
        <span>
          {delta === 0 ? null : <s>{signedMs(from)}</s>}
          {delta === 0 ? null : " → "}
          <strong>{signedMs(to)}</strong>
        </span>
        <small>{delta === 0 ? "sin cambios" : explain(delta)}</small>
      </span>
    </div>
  );
}

// --- Elegir cancion -----------------------------------------------------

function SongPicker({ onPick }: { onPick: (song: RitmoSong) => void }) {
  const [catalog, setCatalog] = useState<RitmoCatalog | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [last] = useState(readLastSong);

  useEffect(() => {
    let alive = true;
    loadRitmoCatalog()
      .then((loaded) => alive && setCatalog(loaded))
      .catch(() => alive && setError("No se pudo cargar el catálogo de canciones."));
    return () => {
      alive = false;
    };
  }, []);

  const options = useMemo(() => {
    if (!catalog) return [];
    return (query ? catalog.songs.filter((song) => matchesSongName(song.name, query)) : catalog.songs).slice(0, LIST_LIMIT);
  }, [catalog, query]);
  const lastVisible = last && catalog?.byId.get(last.id);

  return (
    <>
      <p className={styles.text}>
        <strong>Paso 2:</strong> elige una canción que conozcas bien y con ritmo marcado. Se juega en Normal y nada cuenta para tus
        récords.
      </p>
      {lastVisible && !query ? (
        <button type="button" className={styles.songItem} data-last onClick={() => onPick(lastVisible)}>
          <SongCover song={lastVisible} />
          <span>
            <small>La última vez</small>
            {lastVisible.name}
          </span>
        </button>
      ) : null}
      <label className={styles.search}>
        <SearchIcon size={16} aria-hidden="true" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar canción" aria-label="Buscar canción" />
      </label>
      {error ? <p className={styles.warn}>{error}</p> : null}
      {!catalog && !error ? <p className={styles.muted}>Cargando canciones…</p> : null}
      {catalog && !options.length ? <p className={styles.muted}>No hay canciones con ese nombre.</p> : null}
      <ul className={styles.songList}>
        {options.map((song) => (
          <li key={song.id}>
            <button type="button" className={styles.songItem} onClick={() => onPick(song)}>
              <SongCover song={song} />
              <span>{song.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function SongCover({ song }: { song: RitmoSong }) {
  return (
    <span className={styles.cover} aria-hidden="true">
      {song.iconUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={getMediaUrl(song.iconUrl)} alt="" loading="lazy" />
      ) : (
        <Music2Icon size={16} />
      )}
    </span>
  );
}

// --- Jugar la cancion -----------------------------------------------------

function SongStage({
  song,
  sync,
  onBack,
  onClose,
  onFinish,
}: {
  song: RitmoSong;
  sync: RitmoSync;
  onBack: () => void;
  onClose: () => void;
  onFinish: (presses: CalibrationPress[], notes: RitmoNote[]) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const notesRef = useRef<RitmoNote[]>([]);
  const pressesRef = useRef<CalibrationPress[]>([]);
  const finishRef = useRef(onFinish);
  const touch = useRitmoTouch();
  const [screen, setScreen] = useState<SongScreen>("loading");
  const [error, setError] = useState("");
  const [chartState, setChartState] = useState<RitmoChartState | null>(null);
  const [audioProgress, setAudioProgress] = useState<number | null>(null);
  const [processingSince, setProcessingSince] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  /** Notas medidas y si ya bastan para recomendar (mismo criterio que el informe). */
  const [measured, setMeasured] = useState({ count: 0, enough: false });
  /** Momento de la siguiente flecha si ahora hay un silencio largo que saltar. */
  const [skipTo, setSkipTo] = useState<number | null>(null);
  const skipRef = useRef<number | null>(null);

  useEffect(() => {
    finishRef.current = onFinish;
  }, [onFinish]);

  useEffect(() => holdRitmoFocus(), []);

  const begin = useCallback((fromMs: number, keepPresses: boolean) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (!keepPresses) {
      pressesRef.current = [];
      setMeasured({ count: 0, enough: false });
    }
    void engineRef.current?.start(undefined, Math.max(0, fromMs));
  }, []);

  /** Desde el principio, saltando la intro sin flechas. */
  const restart = useCallback(() => {
    const first = notesRef.current[0]?.t ?? 0;
    begin(first > LEAD_MS * 2 ? first - LEAD_MS : 0, false);
  }, [begin]);

  const finish = useCallback(() => {
    engineRef.current?.pause();
    finishRef.current(pressesRef.current, notesRef.current);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    const engine = new RhythmEngine(canvas, {
      onState(state: RitmoState) {
        if (state === "idle") setScreen("ready");
        else if (state === "countdown" || state === "playing") setScreen("playing");
        else if (state === "paused") setScreen("paused");
      },
      onFrame(ms) {
        if (timeRef.current) timeRef.current.textContent = formatSongTime(ms);
        const next = engine.state === "playing" ? nextNoteAt(notesRef.current, ms) : null;
        const target = next !== null && next - ms > SKIP_MIN_MS ? next - LEAD_MS : null;
        if ((target === null) !== (skipRef.current === null)) setSkipTo(target);
        skipRef.current = target;
      },
      onPress(lane, heardMs) {
        pressesRef.current.push({ lane, ms: heardMs });
      },
      onEnd() {
        finishRef.current(pressesRef.current, notesRef.current);
      },
    });
    engine.setOptions({ difficulty: "normal", noFail: true, lives: 0, rate: 1, offset: sync.input, visualOffset: sync.visual });
    engine.view = touch ? "track" : "flat";
    engineRef.current = engine;
    const observer = new ResizeObserver(([entry]) => engine.resize(entry.contentRect.width, entry.contentRect.height));
    observer.observe(canvas);

    let shown = -1;
    const audio = song.url
      ? engine.loadAudio(getMediaUrl(song.url), controller.signal, (fraction) => {
          const percent = fraction === null ? -1 : Math.floor(fraction * 100);
          if (percent === shown) return;
          shown = percent;
          setAudioProgress(fraction === null ? null : percent / 100);
        })
      : Promise.reject(new Error("La canción no tiene audio."));
    const chart = loadRitmoChart(song.id, {
      signal: controller.signal,
      onState(state) {
        setChartState(state);
        if (state.status === "processing") setProcessingSince((since) => since || Date.now());
      },
    }).then((loaded) => {
      notesRef.current = [...loaded.difficulties.normal.player].sort((a, b) => a.t - b.t);
      engine.setChart(loaded);
    });
    Promise.all([audio, chart]).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : "No se pudo cargar la canción.");
      setScreen("error");
    });

    return () => {
      controller.abort();
      observer.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
    // Los ajustes no cambian durante la cancion: se recrea solo con otra cancion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.id, song.url]);

  useEffect(() => {
    engineRef.current?.setView(touch ? "track" : "flat");
  }, [touch]);
  useRitmoLaneTouch(canvasRef, engineRef, touch);

  // Notas medidas hasta ahora (para poder terminar antes).
  useEffect(() => {
    if (screen !== "playing") return;
    const timer = window.setInterval(() => {
      const deltas = matchPresses(notesRef.current, pressesRef.current);
      setMeasured({ count: deltas.length, enough: estimateOffset(deltas, MIN_SONG_SAMPLES) !== null });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  // Reloj de la espera mientras se prepara la cancion.
  useEffect(() => {
    if (screen !== "loading") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  const togglePause = useCallback(() => {
    const engine = engineRef.current;
    if (engine?.state === "playing") engine.pause();
    else if (engine?.state === "paused") void engine.resume();
  }, []);

  // Teclado: flechas o DFJK; Espacio o Esc pausan.
  useEffect(() => {
    const own = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const down = (event: KeyboardEvent) => {
      const engine = engineRef.current;
      const state = engine?.state;
      if (event.code === "Escape" || event.code === "Space") {
        own(event);
        if (event.repeat) return;
        if (state === "playing" || state === "paused") togglePause();
        else if (event.code === "Space" && state === "idle") restart();
        else if (event.code === "Escape" && state !== "countdown") onBack();
        return;
      }
      const lane = KEY_TO_LANE[event.code];
      if (lane === undefined) return;
      own(event);
      if (!event.repeat && (state === "playing" || state === "countdown")) engine?.press(lane);
    };
    const up = (event: KeyboardEvent) => {
      const lane = KEY_TO_LANE[event.code];
      if (lane === undefined && event.code !== "Space") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (lane !== undefined) engineRef.current?.release(lane);
    };
    const hidden = () => {
      if (document.hidden && engineRef.current?.state === "playing") engineRef.current.pause();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [onBack, restart, togglePause]);

  const canFinish = measured.enough;
  const active = screen === "playing" || screen === "paused";

  return (
    <div className={styles.songLayer} role="dialog" aria-label="Ajustar sincronía con una canción">
      <header className={styles.songHead}>
        <span className={styles.songTitle}>
          <small>Sincronía · Normal</small>
          <strong>{song.name}</strong>
        </span>
        <span className={styles.songStats}>
          <span ref={timeRef}>0:00</span>
          <span>{measured.count} notas medidas</span>
        </span>
        <RitmoVolume />
        <button type="button" className={styles.close} onClick={onClose} aria-label="Cerrar sin guardar">
          <XIcon size={18} />
        </button>
      </header>

      <div className={styles.songStage}>
        <canvas ref={canvasRef} className={styles.songCanvas} />
        {screen === "loading" || screen === "error" ? (
          <div className={styles.songOverlay}>
            {screen === "error" ? (
              <>
                <p className={styles.warn}>{error}</p>
                <button type="button" className={styles.ghost} onClick={onBack}>Elegir otra canción</button>
              </>
            ) : (
              <p className={styles.text}>
                {chartStatusText(chartState, processingSince ? now - processingSince : 0, audioProgress)}
              </p>
            )}
          </div>
        ) : null}
        {screen === "ready" ? (
          <div className={styles.songOverlay}>
            <p className={styles.text}>
              {touch ? "Toca los carriles" : "Pulsa las flechas o D F J K"} cuando las flechas lleguen arriba, como en una partida normal. Al
              acabar la canción verás la recomendación; también puedes terminar antes cuando lleves {MIN_SONG_SAMPLES} notas.
            </p>
            <button type="button" className={styles.primary} onClick={restart}>JUGAR</button>
            <button type="button" className={styles.ghost} onClick={onBack}>Elegir otra canción</button>
          </div>
        ) : null}
        {screen === "paused" ? (
          <div className={styles.songOverlay}>
            <p className={styles.big}>PAUSA</p>
            <button type="button" className={styles.primary} onClick={togglePause}>SEGUIR</button>
            {canFinish ? (
              <button type="button" className={styles.ghost} onClick={finish}>Terminar y ver la recomendación</button>
            ) : (
              <p className={styles.muted}>Para recomendar algo hacen falta {MIN_SONG_SAMPLES} notas medidas.</p>
            )}
          </div>
        ) : null}
      </div>

      {active ? (
        <footer className={styles.songControls}>
          <button type="button" className={styles.ghost} onClick={restart}>
            <RotateCcwIcon size={16} aria-hidden="true" /> Reiniciar
          </button>
          {skipTo !== null ? (
            <button type="button" className={styles.ghost} onClick={() => begin(skipTo, true)}>
              <SkipForwardIcon size={16} aria-hidden="true" /> Saltar silencio
            </button>
          ) : null}
          <button type="button" className={styles.ghost} onClick={togglePause} aria-label={screen === "paused" ? "Seguir" : "Pausa"}>
            {screen === "paused" ? <PlayIcon size={16} aria-hidden="true" /> : <PauseIcon size={16} aria-hidden="true" />}
          </button>
          {canFinish ? (
            <button type="button" className={styles.primary} onClick={finish}>TERMINAR</button>
          ) : null}
        </footer>
      ) : null}
    </div>
  );
}

// Pulsaciones en una regla respecto al sonido: de -150 a +150 ms, o de -300 a
// +300 si el desfase es grande (si no, se amontonarian en el borde).
function TapScale({ taps }: { taps: number[] }) {
  const range = Math.abs(median(taps)) > 100 ? 300 : 150;
  return (
    <div className={styles.scale} aria-hidden="true">
      <span className={styles.scaleCenter} />
      {taps.map((ms, i) => (
        <i key={i} style={{ left: `${50 + (Math.max(-range, Math.min(range, ms)) / range) * 50}%`, opacity: taps.length > 40 ? 0.35 : 0.85 }} />
      ))}
      <small className={styles.scaleLeft}>antes</small>
      <small className={styles.scaleRight}>después</small>
    </div>
  );
}
