"use client";

// Minijuego para calibrar la sincronia del jugador (lib/ritmo/sync.ts).
// 1) Medir: suena un metronomo SIN nada que se mueva en pantalla y el jugador
//    pulsa de oido. Su desfase medio es el retraso real de su audio (un
//    altavoz Bluetooth suma 100-200 ms que el navegador no conoce) y sirve de
//    punto de partida para los dos ajustes.
// 2) Comprobar: bajan flechas al compas. Los botones de flechas solo mueven la
//    imagen y «Corregir con mi media» solo el juicio de las pulsaciones; asi
//    corregir uno no arrastra al otro (antes se retroalimentaban).

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { HIT_WINDOWS, JUDGEMENTS, KEY_TO_LANE, makeLaneSprites } from "@/lib/ritmo/engine";
import { setRitmoKeyboardOwner } from "@/lib/ritmo/launch";
import { RITMO_OFFSET_STEP, clampRitmoOffset, readRitmoSync, saveRitmoSync, type RitmoSync } from "@/lib/ritmo/sync";
import styles from "./RitmoCalibration.module.scss";

const BEAT_SEC = 0.6; // 100 BPM
const COUNT_IN = 4;
const TAP_BEATS = 16;
const TAP_WINDOW_MS = 300;
const LOOKAHEAD_SEC = 0.4;
const PX_PER_MS = 0.36;

type Phase = "intro" | "tap" | "result" | "check";

function latencySec(ctx: AudioContext) {
  return (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function signedMs(ms: number) {
  return `${ms > 0 ? "+" : ""}${Math.round(ms)} ms`;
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

// Mismas ventanas que en el juego.
function judgeOf(ms: number) {
  const a = Math.abs(ms);
  if (a <= HIT_WINDOWS.perfect) return JUDGEMENTS.perfect;
  if (a <= HIT_WINDOWS.good) return JUDGEMENTS.good;
  if (a <= HIT_WINDOWS.ok) return JUDGEMENTS.ok;
  return JUDGEMENTS.miss;
}

export default function RitmoCalibration({ onClose }: { onClose: (sync: RitmoSync) => void }) {
  const { isPlaying, togglePlayPause } = useMusicPlayer();
  const [phase, setPhase] = useState<Phase>("intro");
  const [sync, setSync] = useState<RitmoSync>(readRitmoSync);
  const [taps, setTaps] = useState<number[]>([]);
  const [counting, setCounting] = useState(true);
  const [lastJudge, setLastJudge] = useState<{ ms: number; at: number } | null>(null);
  const [checkTaps, setCheckTaps] = useState<number[]>([]);
  const [reportedLatency, setReportedLatency] = useState<number | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const startRef = useRef(0);
  const nextBeatRef = useRef(0);
  const syncRef = useRef(sync);
  const tapsRef = useRef<number[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pressedRef = useRef<number[]>([0, 0, 0, 0]);

  useEffect(() => {
    syncRef.current = sync;
  }, [sync]);

  // La musica de Farreo se pausa y el teclado es del minijuego.
  const pausedPlayer = useRef(false);
  useEffect(() => {
    if (pausedPlayer.current) return;
    pausedPlayer.current = true;
    if (isPlaying) togglePlayPause();
  }, [isPlaying, togglePlayPause]);

  useEffect(() => {
    setRitmoKeyboardOwner(true);
    return () => {
      setRitmoKeyboardOwner(false);
      void ctxRef.current?.close().catch(() => undefined);
      ctxRef.current = null;
    };
  }, []);

  const ensureCtx = async () => {
    if (!ctxRef.current || ctxRef.current.state === "closed") ctxRef.current = new AudioContext({ latencyHint: "interactive" });
    await ctxRef.current.resume().catch(() => undefined);
    setReportedLatency(Math.round(latencySec(ctxRef.current) * 1000));
    return ctxRef.current;
  };

  const beginTap = async () => {
    const ctx = await ensureCtx();
    tapsRef.current = [];
    setTaps([]);
    setCounting(true);
    startRef.current = ctx.currentTime + 0.5;
    for (let i = 0; i < COUNT_IN + TAP_BEATS; i++) click(ctx, startRef.current + i * BEAT_SEC, i % 4 === 0);
    setPhase("tap");
  };

  const beginCheck = async () => {
    const ctx = await ensureCtx();
    startRef.current = ctx.currentTime + 0.6;
    nextBeatRef.current = 0;
    setLastJudge(null);
    setCheckTaps([]);
    setPhase("check");
  };

  // Momento que el navegador cree que se esta oyendo (s, reloj del audio).
  const heardNow = () => {
    const ctx = ctxRef.current;
    return ctx ? ctx.currentTime - latencySec(ctx) : 0;
  };

  const onTap = useCallback(
    (lane: number) => {
      if (!ctxRef.current) return;
      pressedRef.current[lane] = performance.now();
      const heard = heardNow();
      const index = Math.round((heard - startRef.current) / BEAT_SEC);
      const diffMs = (heard - (startRef.current + index * BEAT_SEC)) * 1000;
      if (phase === "tap") {
        if (index < COUNT_IN || index >= COUNT_IN + TAP_BEATS || Math.abs(diffMs) > TAP_WINDOW_MS) return;
        tapsRef.current = [...tapsRef.current, diffMs];
        setTaps(tapsRef.current);
      } else if (phase === "check") {
        // Como en el juego: el juicio usa solo el ajuste de pulsacion.
        const judged = diffMs + syncRef.current.input;
        setLastJudge({ ms: judged, at: performance.now() });
        if (Math.abs(judged) <= HIT_WINDOWS.miss) setCheckTaps((list) => [...list.slice(-9), judged]);
      }
    },
    [phase],
  );

  // Teclado: flechas, DFJK o Espacio.
  useEffect(() => {
    if (phase !== "tap" && phase !== "check") return;
    const down = (event: KeyboardEvent) => {
      if (event.repeat || event.code === "Escape") return;
      const lane = KEY_TO_LANE[event.code] ?? (event.code === "Space" ? 1 : undefined);
      if (lane === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      onTap(lane);
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, [phase, onTap]);

  // Esc cierra sin guardar.
  useEffect(() => {
    const esc = (event: KeyboardEvent) => {
      if (event.code !== "Escape") return;
      event.preventDefault();
      onClose(readRitmoSync());
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  // Medir: no se anima nada al ritmo (solo cuenta el oido); fin automatico.
  useEffect(() => {
    if (phase !== "tap") return;
    const timer = window.setInterval(() => {
      const index = Math.floor((heardNow() - startRef.current) / BEAT_SEC);
      setCounting(index < COUNT_IN);
      if (index >= COUNT_IN + TAP_BEATS + 1) setPhase("result");
    }, 100);
    return () => window.clearInterval(timer);
  }, [phase]);

  // Comprobar: metronomo continuo y flechas al compas (ajuste de imagen).
  useEffect(() => {
    if (phase !== "check") return;
    const ctx = ctxRef.current;
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    const g = canvas.getContext("2d")!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const size = Math.min(64, W / 5.2);
    const sprites = makeLaneSprites(size, dpr);
    const laneX = (lane: number) => W / 2 + (lane - 1.5) * size * 1.12;
    const receptorY = size * 0.9;
    let raf = 0;

    const frame = () => {
      while (startRef.current + nextBeatRef.current * BEAT_SEC < ctx.currentTime + LOOKAHEAD_SEC) {
        click(ctx, startRef.current + nextBeatRef.current * BEAT_SEC, nextBeatRef.current % 4 === 0);
        nextBeatRef.current++;
      }
      const nowMs = (ctx.currentTime - latencySec(ctx) - startRef.current) * 1000 + syncRef.current.visual;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      for (let lane = 0; lane < 4; lane++) {
        const lit = performance.now() - pressedRef.current[lane] < 110;
        const sp = lit ? sprites.receptorOn[lane] : sprites.receptor[lane];
        g.drawImage(sp.canvas, laneX(lane) - size / 2, receptorY - size / 2, size, size);
      }
      const first = Math.max(0, Math.floor(nowMs / (BEAT_SEC * 1000)) - 1);
      for (let i = first; i < first + 12; i++) {
        const dt = i * BEAT_SEC * 1000 - nowMs;
        const y = receptorY + dt * PX_PER_MS;
        if (y > H + size || dt < -120) continue;
        const lane = i % 4;
        g.globalAlpha = dt < 0 ? Math.max(0, 1 + dt / 120) : 1;
        g.drawImage(sprites.note[lane].canvas, laneX(lane) - size / 2, y - size / 2, size, size);
        g.globalAlpha = 1;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  const measured = taps.length >= 8 ? median(taps) : null;
  const spread = measured !== null ? median(taps.map((t) => Math.abs(t - measured))) : null;
  const suggested = measured !== null ? clampRitmoOffset(-measured) : null;
  const checkAvg = checkTaps.length >= 4 ? checkTaps.reduce((a, b) => a + b, 0) / checkTaps.length : null;

  const setVisual = (value: number) => setSync((s) => ({ ...s, visual: clampRitmoOffset(value) }));
  const setInput = (value: number) => {
    setSync((s) => ({ ...s, input: clampRitmoOffset(value) }));
    setCheckTaps([]);
  };

  const save = () => {
    saveRitmoSync(sync);
    onClose(sync);
  };

  const body = (
    <div className={styles.layer} role="dialog" aria-label="Ajustar sincronía">
      <div className={styles.card}>
        <button type="button" className={styles.close} onClick={() => onClose(readRitmoSync())} aria-label="Cerrar">
          <XIcon size={18} />
        </button>
        <h2 className={styles.title}>AJUSTAR SINCRONÍA</h2>

        {phase === "intro" ? (
          <>
            <p className={styles.text}>
              Cada pantalla y cada altavoz tarda distinto (los Bluetooth, bastante). Vas a oír un metrónomo: pulsa{" "}
              <kbd>Espacio</kbd> (o una flecha) en cada golpe, <strong>solo de oído</strong>. Primero suenan 4 golpes de cuenta atrás.
            </p>
            <p className={styles.muted}>
              Ahora: flechas {signedMs(sync.visual)} · pulsación {signedMs(sync.input)}
            </p>
            <button type="button" className={styles.primary} onClick={() => void beginTap()}>EMPEZAR</button>
            <button type="button" className={styles.ghost} onClick={() => void beginCheck()}>Ir directo a comprobar</button>
          </>
        ) : null}

        {phase === "tap" ? (
          <>
            <div className={styles.pad} onPointerDown={() => onTap(1)}>
              <span className={styles.count}>{counting ? "…" : `${taps.length}/${TAP_BEATS}`}</span>
            </div>
            <p className={styles.muted}>{counting ? "Escucha la cuenta atrás…" : "Pulsa con cada golpe, sin mirar."}</p>
          </>
        ) : null}

        {phase === "result" ? (
          <>
            {measured === null ? (
              <p className={styles.text}>Faltan pulsaciones para medir bien ({taps.length} de 8 como mínimo). Prueba otra vez.</p>
            ) : (
              <>
                <TapScale taps={taps} />
                <p className={styles.text}>
                  Tu sonido llega <strong>{Math.abs(Math.round(measured))} ms {measured > 0 ? "más tarde" : "antes"}</strong> de lo que cree
                  el navegador{spread !== null ? ` (variación ±${Math.round(spread)} ms)` : ""}.
                </p>
                <p className={styles.big}>Ajuste propuesto: {signedMs(suggested!)}</p>
              </>
            )}
            <div className={styles.row}>
              <button type="button" className={styles.ghost} onClick={() => void beginTap()}>Repetir</button>
              {suggested !== null ? (
                <button
                  type="button"
                  className={styles.primary}
                  onClick={() => {
                    setSync({ visual: suggested, input: suggested });
                    void beginCheck();
                  }}
                >
                  COMPROBAR
                </button>
              ) : null}
            </div>
          </>
        ) : null}

        {phase === "check" ? (
          <>
            <p className={styles.muted}>Las flechas deberían llegar arriba justo con cada golpe. Pulsa para ver tu precisión.</p>
            {reportedLatency !== null ? <p className={styles.muted}>Retraso de audio que indica tu navegador: {reportedLatency} ms</p> : null}
            <div className={styles.stage}>
              <canvas ref={canvasRef} className={styles.canvas} onPointerDown={() => onTap(1)} />
              {lastJudge ? (
                <span key={lastJudge.at} className={styles.judge} style={{ color: judgeOf(lastJudge.ms).color }}>
                  {judgeOf(lastJudge.ms).label}
                  <small>{lastJudge.ms < 0 ? "pronto" : "tarde"} {Math.abs(Math.round(lastJudge.ms))} ms</small>
                </span>
              ) : null}
            </div>

            <span className={styles.label}>Imagen: cuándo llegan las flechas</span>
            <div className={styles.row}>
              <button type="button" className={styles.ghost} onClick={() => setVisual(sync.visual - RITMO_OFFSET_STEP)}>
                Flechas después
              </button>
              <strong className={styles.value}>{signedMs(sync.visual)}</strong>
              <button type="button" className={styles.ghost} onClick={() => setVisual(sync.visual + RITMO_OFFSET_STEP)}>
                Flechas antes
              </button>
            </div>

            <span className={styles.label}>Pulsación: cuándo cuenta tu tecla ({signedMs(sync.input)})</span>
            {checkAvg !== null ? (
              <div className={styles.avg}>
                <span>
                  Tu media ({checkTaps.length}): <strong>{checkAvg < 0 ? "pronto" : "tarde"} {Math.abs(Math.round(checkAvg))} ms</strong>
                </span>
                {Math.abs(checkAvg) > 10 ? (
                  <button type="button" className={styles.ghost} onClick={() => setInput(sync.input - checkAvg)}>
                    Corregir con mi media
                  </button>
                ) : (
                  <span className={styles.ok}>¡Bien ajustado!</span>
                )}
              </div>
            ) : (
              <p className={styles.muted}>Pulsa con cada golpe; con 4 pulsaciones verás tu media.</p>
            )}

            <div className={styles.row}>
              <button type="button" className={styles.ghost} onClick={() => void beginTap()}>Medir otra vez</button>
              <button type="button" className={styles.primary} onClick={save}>GUARDAR</button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(body, document.body);
}

// Pulsaciones en una regla de -150 a +150 ms respecto al golpe.
function TapScale({ taps }: { taps: number[] }) {
  return (
    <div className={styles.scale} aria-hidden="true">
      <span className={styles.scaleCenter} />
      {taps.map((ms, i) => (
        <i key={i} style={{ left: `${50 + Math.max(-150, Math.min(150, ms)) / 3}%` }} />
      ))}
      <small className={styles.scaleLeft}>antes</small>
      <small className={styles.scaleRight}>después</small>
    </div>
  );
}
