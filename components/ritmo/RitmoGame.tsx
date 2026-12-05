"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PauseIcon, XIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { getMediaUrl } from "@/lib/radioApi";
import { loadRitmoChart, type RitmoChartState, type RitmoDifficulty } from "@/lib/ritmoCharts";
import { KEY_TO_LANE, RhythmEngine, type RitmoResult, type RitmoState } from "@/lib/ritmo/engine";
import type { RitmoSong } from "@/lib/ritmo/launch";
import styles from "./RitmoGame.module.scss";

const SETTINGS_KEY = "farreo-ritmo-settings-v1";
const DIFFICULTIES: { value: RitmoDifficulty; label: string }[] = [
  { value: "easy", label: "Fácil" },
  { value: "normal", label: "Normal" },
  { value: "hard", label: "Difícil" },
];
const DIFF_LABEL: Record<RitmoDifficulty, string> = { easy: "Fácil", normal: "Normal", hard: "Difícil" };

type Screen = "loading" | "error" | "menu" | "playing" | "paused" | "results";

function readSettings(): { difficulty: RitmoDifficulty; noFail: boolean } {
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

function chartStatusText(state: RitmoChartState | null, elapsed: number) {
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

export default function RitmoGame({ song, onClose }: { song: RitmoSong; onClose: () => void }) {
  const { isPlaying, togglePlayPause } = useMusicPlayer();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const accRef = useRef<HTMLSpanElement>(null);
  const healthRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const [screen, setScreen] = useState<Screen>("loading");
  const [error, setError] = useState("");
  const [chartState, setChartState] = useState<RitmoChartState | null>(null);
  const [processingSince, setProcessingSince] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [settings, setSettings] = useState(readSettings);
  const [counts, setCounts] = useState<Partial<Record<RitmoDifficulty, number>>>({});
  const [durationMs, setDurationMs] = useState(0);
  const [bpm, setBpm] = useState(0);
  const [result, setResult] = useState<RitmoResult | null>(null);

  // El reproductor de Farreo se calla mientras se juega.
  const pausedPlayerRef = useRef(false);
  useEffect(() => {
    if (pausedPlayerRef.current) return;
    pausedPlayerRef.current = true;
    if (isPlaying) togglePlayPause();
  }, [isPlaying, togglePlayPause]);

  // Motor, chart y audio.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    let lastScore = -1;
    const engine = new RhythmEngine(canvas, {
      onHud(hud) {
        if (hud.score !== lastScore && scoreRef.current) {
          scoreRef.current.textContent = hud.score.toLocaleString("es-ES");
          lastScore = hud.score;
        }
        if (accRef.current) accRef.current.textContent = `${hud.accuracy.toFixed(1)}%`;
        if (healthRef.current) healthRef.current.style.transform = `scaleX(${hud.health / 100})`;
        rootRef.current?.classList.toggle(styles.isLow, hud.health < 25);
      },
      onFrame(ms, total) {
        if (progressRef.current) progressRef.current.style.transform = `scaleX(${total ? Math.min(1, ms / total) : 0})`;
        if (timeRef.current) timeRef.current.textContent = formatTime(ms);
      },
      onState(state: RitmoState) {
        if (state === "idle") setScreen("menu");
        else if (state === "countdown" || state === "playing" || state === "failing") setScreen("playing");
        else if (state === "paused") setScreen("paused");
      },
      onEnd(final) {
        setResult(final);
        setScreen("results");
      },
    });
    engine.setOptions(readSettings());
    engineRef.current = engine;

    const observer = new ResizeObserver(([entry]) => engine.resize(entry.contentRect.width, entry.contentRect.height));
    observer.observe(canvas);

    const audio = song.url ? engine.loadAudio(getMediaUrl(song.url), controller.signal) : Promise.reject(new Error("La canción no tiene audio."));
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
  }, [song.id, song.url]);

  // La pagina de fondo no se desplaza mientras se juega.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  // Reloj de la pantalla de espera.
  useEffect(() => {
    if (screen !== "loading") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  const updateSettings = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    engineRef.current?.setOptions(patch);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      /* sin almacenamiento */
    }
  };

  const play = useCallback(() => {
    setResult(null);
    void engineRef.current?.start();
  }, []);

  const togglePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.state === "playing") engine.pause();
    else if (engine.state === "paused") void engine.resume();
  }, []);

  // Teclado: se captura antes que los atajos globales de Farreo.
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const engine = engineRef.current;
      const state = engine?.state;
      if (event.code === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (state === "playing" || state === "paused") togglePause();
        else if (state === "ended") engine?.toMenu();
        else if (state !== "countdown" && state !== "failing") onClose();
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        event.stopPropagation();
        if (state === "playing" || state === "paused") togglePause();
        else if (state === "idle" || state === "ended") play();
        return;
      }
      const lane = KEY_TO_LANE[event.code];
      if (lane === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && (state === "playing" || state === "countdown")) engine?.press(lane);
    };
    const up = (event: KeyboardEvent) => {
      const lane = KEY_TO_LANE[event.code];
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
  }, [onClose, play, togglePause]);

  const elapsed = processingSince ? now - processingSince : 0;
  const total = result ? Math.max(1, result.perfect + result.good + result.ok + result.miss) : 1;

  const view = (
    <div ref={rootRef} className={styles.root} data-screen={screen} role="dialog" aria-modal="true" aria-label={`Ritmo: ${song.name}`}>
      <canvas ref={canvasRef} className={styles.stage} aria-hidden="true" />

      <div className={styles.progress} aria-hidden="true">
        <div ref={progressRef} className={styles.progressFill} />
      </div>

      <header className={styles.hud}>
        <div className={styles.hudSong}>
          <span className={styles.chip}>{DIFF_LABEL[settings.difficulty]}</span>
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
        <span className={styles.healthLabel}>VIDA</span>
        <div className={styles.healthBar}>
          <div ref={healthRef} className={styles.healthFill} />
        </div>
        {settings.noFail ? <span className={styles.healthNoFail}>SIN MUERTE</span> : null}
      </div>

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
              <p>{chartStatusText(chartState, elapsed)}</p>
            </div>
          ) : null}

          {screen === "error" ? (
            <div className={styles.errorBox} role="alert">
              <p>{error}</p>
              <button type="button" className={styles.btn} onClick={onClose}>Volver</button>
            </div>
          ) : null}

          {screen !== "loading" && screen !== "error" ? (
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
            <button type="button" className={styles.btn} onClick={play}>Reiniciar</button>
            <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={() => engineRef.current?.toMenu()}>Menú</button>
            <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onClose}>Salir de Ritmo</button>
          </div>
        </div>
      </section>

      <section className={styles.results}>
        {result ? (
          <div className={`${styles.card} ${styles.cardResults}`}>
            <div className={styles.grade}>
              <span className={styles.gradeTitle} data-failed={result.failed}>
                {result.failed ? "HAS CAÍDO" : result.noFail ? "SIN MUERTE" : "COMPLETADA"}
              </span>
              <span className={styles.gradeLetter} data-grade={result.grade}>{result.grade}</span>
              {!result.failed && result.miss === 0 ? <span className={styles.gradeFc}>FULL COMBO</span> : null}
            </div>
            <div className={styles.resultsBody}>
              <p className={styles.resultsSong}>{song.name} · {DIFF_LABEL[result.difficulty]}</p>
              <div className={styles.resultsMain}>
                <div><span className={styles.statLabel}>Puntos</span><strong>{result.score.toLocaleString("es-ES")}</strong></div>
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
                <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={play}>Reintentar</button>
                <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={() => engineRef.current?.toMenu()}>Menú</button>
                <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onClose}>Salir</button>
              </div>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(view, document.body);
}
