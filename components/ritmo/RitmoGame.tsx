"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PauseIcon, XIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { getMediaUrl } from "@/lib/radioApi";
import { loadRitmoChart, type RitmoChartState, type RitmoDifficulty } from "@/lib/ritmoCharts";
import { prefetchAudio } from "@/lib/ritmo/audioFetch";
import { KEY_TO_LANE, RhythmEngine, gradeFor, type RitmoResult, type RitmoState } from "@/lib/ritmo/engine";
import { holdRitmoFocus, setRitmoKeyboardOwner, type RitmoRoom, type RitmoSong } from "@/lib/ritmo/launch";
import RitmoBoard from "./RitmoBoard";
import RitmoScoreReveal, { completeSteps } from "./RitmoScoreReveal";
import RitmoDisc from "./RitmoDisc";
import PixelHeart from "./PixelHeart";
import online from "./RitmoOnline.module.scss";
import styles from "./RitmoGame.module.scss";

const SETTINGS_KEY = "farreo-ritmo-settings-v1";
const DIFFICULTIES: { value: RitmoDifficulty; label: string }[] = [
  { value: "easy", label: "Fácil" },
  { value: "normal", label: "Normal" },
  { value: "hard", label: "Difícil" },
];
const DIFF_LABEL: Record<RitmoDifficulty, string> = { easy: "Fácil", normal: "Normal", hard: "Difícil" };
// Si la siguiente cancion esta lista en este tiempo, empieza sola.
const AUTOSTART_WINDOW_MS = 6000;

type Screen = "loading" | "error" | "menu" | "playing" | "paused" | "results" | "summary";

interface Settings {
  difficulty: RitmoDifficulty;
  noFail: boolean;
}

interface SongOutcome {
  song: RitmoSong;
  result: RitmoResult | null;
  /** Motivo si no se pudo jugar. */
  skipped?: string;
}

function readSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return {
      difficulty: DIFF_LABEL[saved.difficulty as RitmoDifficulty] ? saved.difficulty : "normal",
      noFail: saved.noFail === true,
    };
  } catch {
    return { difficulty: "normal", noFail: false };
  }
}

function formatTime(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function chartStatusText(state: RitmoChartState | null, elapsed: number, audio: number | null) {
  if (state?.status === "ready") return audio === null ? "Cargando el audio…" : `Cargando el audio… ${Math.round(audio * 100)}%`;
  if (!state) return "Buscando la canción…";
  if (state.status === "queued") {
    return state.position > 1
      ? `Preparando la canción: hay ${state.position - 1} delante en la cola.`
      : "Preparando la canción: es la siguiente.";
  }
  if (state.status === "processing") {
    return `Analizando la canción con IA (${formatTime(elapsed)}). Suele tardar 2 o 3 minutos, solo la primera vez.`;
  }
  return "Cargando…";
}

/** Totales de la sala: puntos y precision ponderada por notas juzgadas. */
function summarize(outcomes: SongOutcome[]) {
  const played = outcomes.filter((o): o is SongOutcome & { result: RitmoResult } => Boolean(o.result));
  const stats = { score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, ok: 0, miss: 0, health: 0, lives: 0, livesLost: 0 };
  for (const { result } of played) {
    stats.score += result.score;
    stats.maxCombo = Math.max(stats.maxCombo, result.maxCombo);
    stats.perfect += result.perfect;
    stats.good += result.good;
    stats.ok += result.ok;
    stats.miss += result.miss;
  }
  const judged = stats.perfect + stats.good + stats.ok + stats.miss;
  const accuracy = judged ? ((stats.perfect + stats.good * 0.75 + stats.ok * 0.45) / judged) * 100 : 0;
  const cleared = played.filter(({ result }) => !result.failed).length;
  const failed = played.some(({ result }) => result.failed);
  return { stats, accuracy, cleared, failed, grade: judged ? (failed ? "F" : gradeFor(stats)) : "—" };
}

export default function RitmoGame({
  songs,
  room,
  onClose,
}: {
  songs: RitmoSong[];
  /** Sin sala: partida rapida de una cancion con ajustes editables. */
  room: RitmoRoom | null;
  onClose: () => void;
}) {
  const { isPlaying, togglePlayPause } = useMusicPlayer();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const accRef = useRef<HTMLSpanElement>(null);
  const healthRef = useRef<HTMLDivElement>(null);
  const noFailRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const [index, setIndex] = useState(0);
  // Sube en cada intento para recrear el motor aunque no cambie la cancion.
  const [attempt, setAttempt] = useState(0);
  const [outcomes, setOutcomes] = useState<SongOutcome[]>([]);
  const [screen, setScreen] = useState<Screen>("loading");
  const [error, setError] = useState("");
  const [chartState, setChartState] = useState<RitmoChartState | null>(null);
  const [audioProgress, setAudioProgress] = useState<number | null>(null);
  const [processingSince, setProcessingSince] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [settings, setSettings] = useState<Settings>(() =>
    room ? { difficulty: room.difficulty, noFail: room.noFail } : readSettings(),
  );
  const [counts, setCounts] = useState<Partial<Record<RitmoDifficulty, number>>>({});
  const [durationMs, setDurationMs] = useState(0);
  const [bpm, setBpm] = useState(0);
  const [chartId, setChartId] = useState<string | null>(null);
  const [result, setResult] = useState<RitmoResult | null>(null);
  // Disco 3D detras del juego; sin WebGL se vuelve al disco 2D del motor.
  const disc3dRef = useRef(true);
  const discMotion = useCallback(() => engineRef.current?.discMotion() ?? null, []);
  const discUnavailable = useCallback(() => {
    disc3dRef.current = false;
    if (engineRef.current) engineRef.current.externalDisc = false;
  }, []);
  // Vidas de la sala: se conservan de una cancion a la siguiente.
  const roomLives = room && !room.noFail ? Math.max(0, room.lives ?? 0) : 0;
  const livesRef = useRef(roomLives);
  const [livesLeft, setLivesLeft] = useState(roomLives);
  const [lifeFlash, setLifeFlash] = useState(0);
  // Momento en que se pidio la cancion actual (para el arranque automatico).
  const requestedAtRef = useRef(0);

  const song = songs[index];
  const isRoom = room !== null;
  const hasNext = index < songs.length - 1;

  // Sin muerte no hay barra de vida ni aviso rojo de peligro.
  useEffect(() => {
    noFailRef.current = settings.noFail;
    if (settings.noFail) rootRef.current?.classList.remove(styles.isLow);
  }, [settings.noFail]);

  // El reproductor de Farreo se calla y suelta el teclado mientras se juega.
  const pausedPlayerRef = useRef(false);
  useEffect(() => {
    if (pausedPlayerRef.current) return;
    pausedPlayerRef.current = true;
    if (isPlaying) togglePlayPause();
  }, [isPlaying, togglePlayPause]);

  useEffect(() => {
    setRitmoKeyboardOwner(true);
    const releaseFocus = holdRitmoFocus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      setRitmoKeyboardOwner(false);
      releaseFocus();
      root.style.overflow = previous;
    };
  }, []);

  const play = useCallback(() => {
    // Un boton con el foco volveria a pulsarse con Espacio o Intro.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setResult(null);
    void engineRef.current?.start();
  }, []);

  // Motor, chart y audio de la cancion actual.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !song) return;
    const controller = new AbortController();
    let lastScore = -1;
    if (!requestedAtRef.current) requestedAtRef.current = Date.now();
    const engine = new RhythmEngine(canvas, {
      onHud(hud) {
        if (hud.score !== lastScore && scoreRef.current) {
          scoreRef.current.textContent = hud.score.toLocaleString("es-ES");
          lastScore = hud.score;
        }
        if (accRef.current) accRef.current.textContent = `${hud.accuracy.toFixed(1)}%`;
        if (healthRef.current) healthRef.current.style.transform = `scaleX(${hud.health / 100})`;
        rootRef.current?.classList.toggle(styles.isLow, !noFailRef.current && hud.health < 25);
      },
      onFrame(ms, total) {
        if (progressRef.current) progressRef.current.style.transform = `scaleX(${total ? Math.min(1, ms / total) : 0})`;
        if (timeRef.current) timeRef.current.textContent = formatTime(ms);
      },
      onState(state: RitmoState) {
        if (state === "idle") {
          setScreen("menu");
          // En una sala, la siguiente cancion arranca sola si ya estaba lista.
          if (isRoom && requestedAtRef.current && Date.now() - requestedAtRef.current < AUTOSTART_WINDOW_MS) {
            requestedAtRef.current = 0;
            void engine.start();
          }
        } else if (state === "countdown" || state === "playing" || state === "failing") setScreen("playing");
        else if (state === "paused") setScreen("paused");
      },
      onEnd(final) {
        setResult(final);
        setScreen("results");
      },
      onLifeLost(left) {
        livesRef.current = left;
        setLivesLeft(left);
        setLifeFlash(Date.now());
      },
    });
    engine.setOptions({ ...settings, lives: settings.noFail ? 0 : livesRef.current, rate: song.rate ?? 1 });
    engine.externalDisc = disc3dRef.current;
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
      engine.setChart(loaded);
      setCounts(engine.noteCounts());
      setDurationMs(loaded.durationMs);
      setBpm(Math.round(loaded.bpm));
      setChartId(loaded.chartId);
    });

    Promise.all([audio, chart])
      .then(() => {
        // Se va preparando el chart de la siguiente mientras se juega esta.
        const next = songs[index + 1];
        if (next) void loadRitmoChart(next.id, { signal: controller.signal }).catch(() => undefined);
        // Y su audio, para que no haya que esperar a descargarlo.
        if (next?.url) prefetchAudio(getMediaUrl(next.url));
      })
      .catch((reason: unknown) => {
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
    // Los ajustes se aplican con setOptions; recrear el motor solo al cambiar de cancion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song?.id, song?.url, index, attempt]);

  // Reloj de la pantalla de espera.
  useEffect(() => {
    if (screen !== "loading") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  const updateSettings = (patch: Partial<Settings>) => {
    if (isRoom) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    engineRef.current?.setOptions(patch);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      /* sin almacenamiento */
    }
  };

  const togglePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.state === "playing") engine.pause();
    else if (engine.state === "paused") void engine.resume();
  }, []);

  const goTo = useCallback((nextIndex: number) => {
    requestedAtRef.current = Date.now();
    setResult(null);
    setError("");
    setChartState(null);
    setAudioProgress(null);
    setProcessingSince(0);
    setCounts({});
    setScreen("loading");
    setIndex(nextIndex);
    setAttempt((n) => n + 1);
  }, []);

  // Guarda el resultado de la cancion actual y pasa a la siguiente o al resumen.
  const advance = useCallback(
    (outcome: SongOutcome) => {
      const all = [...outcomes, outcome];
      setOutcomes(all);
      const runOver = outcome.result?.failed && !settings.noFail;
      if (!runOver && index < songs.length - 1) goTo(index + 1);
      else setScreen("summary");
    },
    [goTo, index, outcomes, settings.noFail, songs.length],
  );

  const continueRoom = useCallback(() => {
    if (result) advance({ song, result });
  }, [advance, result, song]);

  const skipSong = useCallback(() => {
    advance({ song, result: null, skipped: error || "No se pudo preparar." });
  }, [advance, error, song]);

  const restartRoom = useCallback(() => {
    setOutcomes([]);
    livesRef.current = roomLives;
    setLivesLeft(roomLives);
    goTo(0);
  }, [goTo, roomLives]);

  // Teclado: el juego lo tiene en exclusiva (ver setRitmoKeyboardOwner).
  useEffect(() => {
    const own = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const down = (event: KeyboardEvent) => {
      const engine = engineRef.current;
      const state = engine?.state;
      if (event.code === "Escape") {
        own(event);
        if (screen === "summary") onClose();
        else if (state === "playing" || state === "paused") togglePause();
        else if (state === "ended" && !isRoom) engine?.toMenu();
        else if (state !== "countdown" && state !== "failing" && state !== "ended") onClose();
        return;
      }
      if (event.code === "Space" || event.code === "Enter" || event.code === "NumpadEnter") {
        own(event);
        if (event.repeat) return;
        if (state === "playing" || state === "paused") {
          if (event.code === "Space") togglePause();
        } else if (screen === "results" && isRoom) continueRoom();
        else if (state === "idle" || (state === "ended" && !isRoom)) play();
        return;
      }
      const lane = KEY_TO_LANE[event.code];
      if (lane === undefined) return;
      own(event);
      if (!event.repeat && (state === "playing" || state === "countdown")) engine?.press(lane);
    };
    const up = (event: KeyboardEvent) => {
      const isLane = KEY_TO_LANE[event.code] !== undefined;
      if (isLane || event.code === "Space") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      if (isLane) engineRef.current?.release(KEY_TO_LANE[event.code]);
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
  }, [continueRoom, isRoom, onClose, play, screen, togglePause]);

  if (!song) return null;

  const elapsed = processingSince ? now - processingSince : 0;
  const total = result ? Math.max(1, result.perfect + result.good + result.ok + result.miss) : 1;
  const runOver = Boolean(result?.failed && !settings.noFail);
  const summary = screen === "summary" ? summarize(outcomes) : null;
  const roomScoreBefore = outcomes.reduce((sum, o) => sum + (o.result?.score ?? 0), 0);
  const position = songs.length > 1 ? `${index + 1}/${songs.length}` : null;

  const view = (
    <div ref={rootRef} className={styles.root} data-screen={screen} role="dialog" aria-modal="true" aria-label={`Ritmo: ${song.name}`}>
      <RitmoDisc
        className={styles.disc}
        artworkUrl={song.iconUrl}
        bpm={bpm}
        motion={discMotion}
        onUnavailable={discUnavailable}
      />
      <canvas ref={canvasRef} className={styles.stage} aria-hidden="true" />

      <div className={styles.progress} aria-hidden="true">
        <div ref={progressRef} className={styles.progressFill} />
      </div>

      <header className={styles.hud}>
        <div className={styles.hudSong}>
          <span className={styles.chip}>{DIFF_LABEL[settings.difficulty]}</span>
          {position ? <span className={styles.hudPos}>{position}</span> : null}
          <span className={styles.hudTitle}>{song.name}</span>
          <span className={styles.hudTime}>
            <span ref={timeRef}>0:00</span> / {formatTime(durationMs)}
          </span>
        </div>
        <div className={styles.hudStats}>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Precisión</span>
            <span ref={accRef} className={styles.statValue}>100.0%</span>
          </div>
          <div className={`${styles.stat} ${styles.statBig}`}>
            <span className={styles.statLabel}>Puntos</span>
            <span ref={scoreRef} className={styles.statValue}>0</span>
          </div>
          <button type="button" className={styles.iconBtn} onClick={togglePause} aria-label="Pausar">
            <PauseIcon size={17} />
          </button>
        </div>
      </header>

      <div className={styles.health} aria-label="Vida">
        {settings.noFail ? null : (
          <>
            <span className={styles.healthLabel}>VIDA</span>
            <div className={styles.healthBar}>
              <div ref={healthRef} className={styles.healthFill} />
            </div>
          </>
        )}
        {roomLives > 0 ? (
          <span className={online.hearts} aria-label={`${livesLeft} vidas`}>
            {Array.from({ length: roomLives }, (_, i) => (
              <PixelHeart key={i} size={16} on={i < livesLeft} />
            ))}
          </span>
        ) : null}
      </div>
      {lifeFlash ? <div key={lifeFlash} className={online.lifeLost}>−1 VIDA</div> : null}

      <button type="button" className={styles.close} onClick={onClose} aria-label="Salir de Ritmo">
        <XIcon size={18} />
      </button>

      {/* Menu, espera y error comparten el panel lateral. */}
      <section className={styles.menu}>
        <div className={styles.panel}>
          <div className={styles.brand}>
            <span className={styles.wordmark}>FARREO</span>
            <span className={styles.tag}>RITMO</span>
          </div>

          {room ? (
            <div className={styles.roomBar}>
              <span className={styles.fieldLabel}>Sala</span>
              <strong>{room.title}</strong>
              {position ? <span className={styles.roomPos}>Canción {position}</span> : null}
            </div>
          ) : null}

          <article className={styles.song}>
            <div className={styles.songDisc} aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {song.iconUrl ? <img src={getMediaUrl(song.iconUrl)} alt="" /> : <span>F</span>}
            </div>
            <div>
              <h2 className={styles.songTitle}>{song.name}</h2>
              <p className={styles.songMeta}>
                {screen === "menu" ? `${bpm} BPM · ${formatTime(durationMs)}` : screen === "error" ? "No disponible" : "Cargando…"}
              </p>
            </div>
          </article>

          {screen === "loading" ? (
            <div className={styles.wait} role="status">
              <span className={styles.spinner} aria-hidden="true" />
              <p>{chartStatusText(chartState, elapsed, audioProgress)}</p>
            </div>
          ) : null}

          {screen === "error" ? (
            <div className={styles.errorBox} role="alert">
              <p>{error}</p>
              <div className={`${styles.actions} ${styles.actionsRow}`}>
                {isRoom ? (
                  <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={skipSong}>
                    {hasNext ? "Saltar canción" : "Ver resumen"}
                  </button>
                ) : null}
                <button type="button" className={styles.btn} onClick={onClose}>Salir</button>
              </div>
            </div>
          ) : null}

          {screen !== "loading" && screen !== "error" ? (
            <>
              {room ? (
                <div className={styles.roomChips}>
                  <span>{DIFF_LABEL[settings.difficulty]} · {counts[settings.difficulty] ?? "—"} notas</span>
                  {settings.noFail ? <span>Sin muerte</span> : roomLives > 0 ? <span>{livesLeft} {livesLeft === 1 ? "vida" : "vidas"}</span> : null}
                </div>
              ) : (
                <>
                  <div className={styles.field}>
                    <span className={styles.fieldLabel}>Dificultad</span>
                    <div className={styles.seg} role="radiogroup">
                      {DIFFICULTIES.map((d) => (
                        <button
                          key={d.value}
                          type="button"
                          role="radio"
                          aria-checked={settings.difficulty === d.value}
                          className={settings.difficulty === d.value ? styles.segActive : undefined}
                          onClick={() => updateSettings({ difficulty: d.value })}
                        >
                          {d.label}
                          <small>{counts[d.value] ?? "—"} notas</small>
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className={styles.toggle}>
                    <input type="checkbox" checked={settings.noFail} onChange={(e) => updateSettings({ noFail: e.target.checked })} />
                    <span className={styles.toggleSwitch} aria-hidden="true" />
                    <span className={styles.toggleText}>
                      <strong>Sin muerte</strong>
                      <small>La partida sigue aunque te quedes sin vida.</small>
                    </span>
                  </label>
                </>
              )}

              <button type="button" className={styles.play} onClick={play}>
                <span>JUGAR</span>
              </button>
            </>
          ) : null}

          <p className={styles.keys}>
            <kbd>←</kbd><kbd>↓</kbd><kbd>↑</kbd><kbd>→</kbd> o <kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd>
            {" · "}<kbd>Espacio</kbd> pausa · <kbd>Esc</kbd> salir
          </p>
        </div>
      </section>

      <section className={styles.pause}>
        <div className={styles.card}>
          <h2 className={styles.heading}>PAUSA</h2>
          <div className={styles.actions}>
            <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={togglePause}>Continuar</button>
            <button type="button" className={styles.btn} onClick={play}>{isRoom ? "Reiniciar canción" : "Reiniciar"}</button>
            {isRoom ? null : (
              <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={() => engineRef.current?.toMenu()}>Menú</button>
            )}
            <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onClose}>
              {isRoom ? "Abandonar sala" : "Salir de Ritmo"}
            </button>
          </div>
        </div>
      </section>

      <section className={styles.results}>
        {result ? (
          <div className={styles.resultsWrap}>
          <div className={`${styles.card} ${styles.cardResults}`}>
            <div className={styles.grade}>
              <span className={styles.gradeTitle} data-failed={result.failed}>
                {result.failed ? "HAS CAÍDO" : result.noFail ? "SIN MUERTE" : "COMPLETADA"}
              </span>
              <span className={styles.gradeLetter} data-grade={result.grade}>{result.grade}</span>
              {!result.failed && result.miss === 0 ? <span className={styles.gradeFc}>FULL COMBO</span> : null}
            </div>
            <div className={styles.resultsBody}>
              <p className={styles.resultsSong}>
                {position ? `${position} · ` : ""}{song.name} · {DIFF_LABEL[result.difficulty]}
              </p>
              {/* Los puntos suben por tramos de la cancion y, en sala, se suman al total. */}
              <RitmoScoreReveal
                key={`solo-${index}-${attempt}`}
                title="Puntos"
                totalLabel="Total sala"
                countMs={2600}
                className={styles.soloReveal}
                entries={[
                  {
                    id: "me",
                    name: song.name,
                    me: true,
                    badge: result.grade,
                    steps: completeSteps(result.timeline, result.score),
                    base: isRoom && songs.length > 1 ? roomScoreBefore : undefined,
                  },
                ]}
              />
              <div className={styles.resultsMain}>
                <div><span className={styles.statLabel}>Precisión</span><strong>{result.accuracy.toFixed(1)}%</strong></div>
                <div><span className={styles.statLabel}>Combo máx.</span><strong>{result.maxCombo}x</strong></div>
                {result.failed ? <div><span className={styles.statLabel}>Aguantaste</span><strong>{Math.round(result.progress * 100)}%</strong></div> : null}
              </div>
              <ul className={styles.breakdown}>
                {([
                  ["Perfecto", result.perfect, "perfect"],
                  ["Bien", result.good, "good"],
                  ["OK", result.ok, "ok"],
                  ["Fallo", result.miss, "miss"],
                ] as const).map(([label, count, key]) => (
                  <li key={key} className={styles.breakdownRow} data-kind={key}>
                    <span>{label}</span>
                    <div className={styles.breakdownBar}><i style={{ transform: `scaleX(${count / total})` }} /></div>
                    <b>{count}</b>
                  </li>
                ))}
              </ul>
              <div className={`${styles.actions} ${styles.actionsRow}`}>
                {isRoom ? (
                  <>
                    <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={continueRoom}>
                      {runOver || !hasNext ? "Ver resumen" : "Siguiente canción"}
                    </button>
                    <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onClose}>Abandonar sala</button>
                  </>
                ) : (
                  <>
                    <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={play}>Reintentar</button>
                    <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={() => engineRef.current?.toMenu()}>Menú</button>
                    <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onClose}>Salir</button>
                  </>
                )}
              </div>
            </div>
          </div>
          <RitmoBoard songId={song.id} difficulty={result.difficulty} chartId={chartId} result={result} />
          </div>
        ) : null}
      </section>

      <section className={styles.summary}>
        {summary && room ? (
          <div className={`${styles.card} ${styles.cardSummary}`}>
            <div className={styles.summaryHead}>
              <div>
                <span className={styles.gradeTitle} data-failed={summary.failed}>
                  {summary.failed && !settings.noFail ? "HAS CAÍDO" : "SALA TERMINADA"}
                </span>
                <h2 className={styles.heading}>{room.title}</h2>
              </div>
              <span className={styles.gradeLetter} data-grade={summary.grade}>{summary.grade}</span>
            </div>
            <RitmoScoreReveal
              title="Total de la sala"
              className={styles.soloReveal}
              countMs={Math.max(2400, Math.min(7000, outcomes.length * 900))}
              stepLabels={outcomes.map((o, i) => `${i + 1}. ${o.song.name}`)}
              entries={[
                {
                  id: "me",
                  name: room.title,
                  me: true,
                  badge: summary.grade,
                  steps: outcomes.reduce<number[]>((acc, o) => [...acc, (acc[acc.length - 1] ?? 0) + (o.result?.score ?? 0)], []),
                },
              ]}
            />
            <div className={styles.resultsMain}>
              <div><span className={styles.statLabel}>Superadas</span><strong>{summary.cleared}/{songs.length}</strong></div>
              <div><span className={styles.statLabel}>Precisión</span><strong>{summary.accuracy.toFixed(1)}%</strong></div>
              <div><span className={styles.statLabel}>Combo máx.</span><strong>{summary.stats.maxCombo}x</strong></div>
            </div>
            <ol className={styles.summaryList}>
              {outcomes.map((outcome, i) => (
                <li key={`${outcome.song.id}:${i}`}>
                  <span className={styles.summaryIndex}>{i + 1}</span>
                  <span className={styles.summaryName}>{outcome.song.name}</span>
                  {outcome.result ? (
                    <>
                      <b data-grade={outcome.result.grade}>{outcome.result.grade}</b>
                      <span className={styles.summaryScore}>{outcome.result.score.toLocaleString("es-ES")}</span>
                    </>
                  ) : (
                    <span className={styles.summarySkipped} title={outcome.skipped}>Saltada</span>
                  )}
                </li>
              ))}
            </ol>
            <div className={`${styles.actions} ${styles.actionsRow}`}>
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={restartRoom}>Repetir sala</button>
              <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onClose}>Salir</button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(view, document.body);
}
