"use client";

// Partida de una sala online. El servidor marca el ritmo de la sala: cuando
// todos han cargado la cancion fija `startAt` y cada cliente arranca su motor
// a esa hora. Durante la cancion se envia el progreso cada medio segundo y se
// reciben los aciertos de los rivales para sus mini-carriles.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "lucide-react";
import PixelHeart from "./PixelHeart";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { getMediaUrl } from "@/lib/radioApi";
import { loadRitmoChart, type RitmoChart, type RitmoChartState, type RitmoDifficulty } from "@/lib/ritmoCharts";
import { prefetchAudio } from "@/lib/ritmo/audioFetch";
import { computeAwards, extraStatsPayload } from "@/lib/ritmo/stats";
import { AwardsGrid } from "./RitmoFinale";
import RitmoStatsTable from "./RitmoStatsTable";
import { KEY_TO_LANE, RhythmEngine, computeAccuracy, type RitmoResult, type RitmoState } from "@/lib/ritmo/engine";
import { holdRitmoFocus, setRitmoKeyboardOwner } from "@/lib/ritmo/launch";
import { useRitmoLaneTouch, useRitmoTouch } from "@/lib/ritmo/touch";
import {
  advanceRitmoRoom,
  getRitmoRoom,
  readyRitmoRoom,
  savedRoomToken,
  sendRitmoProgress,
  serverTime,
  type RitmoMark,
  type RitmoOnlinePlayer,
  type RitmoOnlineRoom,
} from "@/lib/ritmo/online";
import RitmoBoard from "./RitmoBoard";
import RitmoScoreReveal, { completeSteps, type RevealEntry } from "./RitmoScoreReveal";
import RitmoDisc from "./RitmoDisc";
import RitmoMiniLane, { type RitmoMarks } from "./RitmoMiniLane";
import game from "./RitmoGame.module.scss";
import RitmoTouchOption from "./RitmoTouchOption";
import RitmoVolume from "./RitmoVolume";
import styles from "./RitmoOnline.module.scss";

const DIFF_LABEL: Record<RitmoDifficulty, string> = { easy: "Fácil", normal: "Normal", hard: "Difícil" };
// Progreso propio y de los rivales: cada 300 ms durante la cancion.
const PLAY_POLL_MS = 300;
const IDLE_POLL_MS = 1200;

function formatTime(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function chartText(state: RitmoChartState | null) {
  if (!state || state.status === "missing") return "Preparando la canción…";
  if (state.status === "queued") return `Preparando la canción (${state.position}ª en la cola)…`;
  if (state.status === "processing") return "Analizando la canción con IA. La primera vez tarda 2 o 3 minutos.";
  return "Cargando…";
}

/** Puesto por puntos de la cancion actual (los que no juegan, al final). */
function songRanking(players: RitmoOnlinePlayer[]) {
  return [...players].sort((a, b) => {
    const sa = a.song ? a.song.score : -1;
    const sb = b.song ? b.song.score : -1;
    return sb - sa || a.name.localeCompare(b.name);
  });
}

/** Filas del recuento: puntos por tramo de esta cancion y total previo de la sala. */
function revealEntries(players: RitmoOnlinePlayer[], me: string | null): RevealEntry[] {
  return players.map((p) => {
    const score = p.song?.score ?? 0;
    return {
      id: p.id,
      name: p.name,
      me: p.id === me,
      badge: p.song?.finished ? p.song.grade : null,
      steps: completeSteps(p.song?.timeline, score),
      base: Math.max(0, p.total - score),
      out: p.eliminated && !p.song,
    };
  });
}

export default function RitmoOnlineGame({
  room,
  onRoom,
  onLeave,
  onGone,
}: {
  room: RitmoOnlineRoom;
  onRoom: (room: RitmoOnlineRoom) => void;
  onLeave: () => void;
  /** La sala ya no existe o ya no estas en ella (reinicio del servidor...). */
  onGone: (message: string) => void;
}) {
  const { isPlaying, togglePlayPause } = useMusicPlayer();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  // Pantalla tactil: pista en perspectiva y toques por columnas (mismas reglas que con teclado).
  const touch = useRitmoTouch();
  const touchRef = useRef(touch);
  const rootRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const accRef = useRef<HTMLSpanElement>(null);
  const healthRef = useRef<HTMLDivElement>(null);
  const frameMsRef = useRef(0);

  const [engineState, setEngineState] = useState<RitmoState>("loading");
  const [chart, setChart] = useState<RitmoChart | null>(null);
  const [chartState, setChartState] = useState<RitmoChartState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [result, setResult] = useState<RitmoResult | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [lifeFlash, setLifeFlash] = useState(0);
  const [lives, setLives] = useState(0);
  const [busy, setBusy] = useState(false);
  // Descarga del audio (0-1; null si no se sabe el tamano).
  const [audioProgress, setAudioProgress] = useState<number | null>(null);
  // «Listo» pulsado en esta cancion (antes de que el servidor lo confirme).
  const [readyPressed, setReadyPressed] = useState(-1);

  const roomRef = useRef(room);
  const onRoomRef = useRef(onRoom);
  const onGoneRef = useRef(onGone);
  useEffect(() => {
    roomRef.current = room;
    onRoomRef.current = onRoom;
    onGoneRef.current = onGone;
  });
  // Una respuesta lenta no debe pisar a otra mas nueva.
  const lastServerNowRef = useRef(0);

  // Aciertos propios por enviar y los de los rivales ya recibidos.
  const pendingRef = useRef<RitmoMark[]>([]);
  const marksRef = useRef(new Map<string, RitmoMarks>());
  const cursorsRef = useRef<Record<string, number>>({});
  const finalRef = useRef<RitmoResult | null>(null);
  const finalSentRef = useRef(false);
  const readySentRef = useRef(-1);
  const startedRef = useRef(-1);

  const me = room.players.find((p) => p.id === room.me) ?? null;
  const song = room.songs[room.index];
  const difficulty = room.settings.difficulty;
  const isHost = room.me === room.hostId;
  const spectating = Boolean(me?.spectating);

  // El reproductor de Farreo se calla y el juego se queda con el teclado.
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

  // Respuestas del servidor: estado de la sala y aciertos nuevos de los rivales.
  const ingest = useCallback((next: RitmoOnlineRoom) => {
    if (next.serverNow < lastServerNowRef.current) return;
    lastServerNowRef.current = next.serverNow;
    if (next.index === roomRef.current.index) {
      for (const player of next.players) {
        const events = player.song?.events;
        if (!events?.length) continue;
        let marks = marksRef.current.get(player.id);
        if (!marks) marksRef.current.set(player.id, (marks = new Map()));
        const at = performance.now();
        for (const [note, kind] of events) if (!marks.has(note)) marks.set(note, { kind, at });
        cursorsRef.current[player.id] = player.song!.eventCount;
      }
    }
    onRoomRef.current(next);
  }, []);

  useEffect(() => {
    touchRef.current = touch;
    engineRef.current?.setView(touch ? "track" : "flat");
  }, [touch]);
  useRitmoLaneTouch(canvasRef, engineRef, touch);

  // --- Motor de la cancion actual -----------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !song) return;
    const controller = new AbortController();
    pendingRef.current = [];
    marksRef.current = new Map();
    cursorsRef.current = {};
    finalRef.current = null;
    finalSentRef.current = false;
    setChart(null);
    setChartState(null);
    setResult(null);
    setLoadError("");
    setAudioProgress(null);
    setEngineState("loading");
    const startLives = roomRef.current.players.find((p) => p.id === roomRef.current.me)?.lives ?? 1;
    setLives(startLives);

    let lastScore = -1;
    const engine = new RhythmEngine(canvas, {
      onHud(hud) {
        if (hud.score !== lastScore && scoreRef.current) {
          scoreRef.current.textContent = hud.score.toLocaleString("es-ES");
          lastScore = hud.score;
        }
        if (accRef.current) accRef.current.textContent = `${hud.accuracy.toFixed(1)}%`;
        if (healthRef.current) healthRef.current.style.transform = `scaleX(${hud.health / 100})`;
        rootRef.current?.classList.toggle(game.isLow, roomRef.current.settings.lives > 0 && hud.health < 25);
      },
      onFrame(ms, total) {
        frameMsRef.current = ms;
        if (progressRef.current) progressRef.current.style.transform = `scaleX(${total ? Math.min(1, ms / total) : 0})`;
        if (timeRef.current) timeRef.current.textContent = formatTime(ms);
      },
      onState: setEngineState,
      onEnd(final) {
        finalRef.current = final;
        setResult(final);
      },
      onJudge(note, kind) {
        pendingRef.current.push([note, kind]);
      },
      onLifeLost(left) {
        setLives(left);
        setLifeFlash(Date.now());
      },
    });
    // Vidas 0 en la sala = «Sin muerte»: nadie cae (y la partida puntua igual).
    engine.setOptions({ difficulty, noFail: roomRef.current.settings.lives === 0, lives: startLives, rate: song.rate ?? 1 });
    engine.externalDisc = true;
    engine.view = touchRef.current ? "track" : "flat";
    engineRef.current = engine;
    const observer = new ResizeObserver(([entry]) => engine.resize(entry.contentRect.width, entry.contentRect.height));
    observer.observe(canvas);

    let shown = -1;
    const onProgress = (fraction: number | null) => {
      const percent = fraction === null ? -1 : Math.floor(fraction * 100);
      if (percent === shown) return;
      shown = percent;
      setAudioProgress(fraction === null ? null : percent / 100);
    };
    Promise.all([
      engine.loadAudio(getMediaUrl(song.url), controller.signal, onProgress),
      // La sala ya pide el chart al servidor: aqui solo se espera.
      loadRitmoChart(song.id, {
        signal: controller.signal,
        request: false,
        onState: setChartState,
        room: { code: roomRef.current.code, token: savedRoomToken(roomRef.current.code) },
      }).then((loaded) => {
        engine.setChart(loaded);
        setChart(loaded);
      }),
    ])
      .then(() => {
        // Se va bajando el audio de la siguiente mientras se juega esta.
        const following = roomRef.current.songs[roomRef.current.index + 1];
        if (following?.url) prefetchAudio(getMediaUrl(following.url));
      })
      .catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setLoadError(reason instanceof Error ? reason.message : "No se pudo cargar la canción.");
    });

    return () => {
      controller.abort();
      observer.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
    // Un motor por cancion de la sala.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.index, song?.id]);

  // Cargada: se avisa al servidor (una vez por cancion). Para empezar hace
  // falta ademas que cada jugador pulse «Listo».
  useEffect(() => {
    if (engineState !== "idle" || room.phase !== "loading" || spectating) return;
    if (readySentRef.current === room.index) return;
    readySentRef.current = room.index;
    readyRitmoRoom(room.code, room.index, "loaded").then(ingest).catch(() => {
      readySentRef.current = -1;
    });
  }, [engineState, ingest, room.code, room.index, room.phase, spectating]);

  const canPressReady =
    engineState === "idle" && room.phase === "loading" && !spectating && !me?.ready && readyPressed !== room.index;
  const pressReady = useCallback(() => {
    const current = roomRef.current;
    // El clic desbloquea el audio: sin el, el navegador puede retrasar el arranque.
    engineRef.current?.unlockAudio();
    setReadyPressed(current.index);
    readyRitmoRoom(current.code, current.index).then(ingest).catch(() => setReadyPressed(-1));
  }, [ingest]);
  const readyKeyRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    readyKeyRef.current = canPressReady ? pressReady : null;
  });

  // Arranque comun: todos a la hora startAt del servidor.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || room.phase !== "playing" || !room.startAt || spectating) return;
    if (engineState !== "idle" || startedRef.current === room.index) return;
    startedRef.current = room.index;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    void engine.start(room.startAt - serverTime());
  }, [engineState, room.index, room.phase, room.startAt, spectating]);

  // --- Comunicacion con la sala ---------------------------------------------

  const inFlightRef = useRef(false);
  const tick = useCallback(async () => {
    if (inFlightRef.current) return;
    const current = roomRef.current;
    const engine = engineRef.current;
    const meNow = current.players.find((p) => p.id === current.me);
    const playing = engine && (engine.state === "countdown" || engine.state === "playing" || engine.state === "failing");
    const final = finalRef.current;
    const mustReport = current.phase === "playing" && !meNow?.spectating && (playing || (final && !finalSentRef.current));
    inFlightRef.current = true;
    try {
      if (mustReport && engine) {
        const events = pendingRef.current.splice(0);
        const stats = final ?? engine.stats;
        try {
          const next = await sendRitmoProgress(current.code, {
            index: current.index,
            score: stats.score,
            accuracy: final ? final.accuracy : computeAccuracy(engine.stats),
            combo: stats.combo,
            maxCombo: stats.maxCombo,
            health: stats.health,
            progress: final ? final.progress : Math.min(1, frameMsRef.current / Math.max(1, engine.durationMs())),
            perfect: stats.perfect,
            good: stats.good,
            ok: stats.ok,
            miss: stats.miss,
            lives: stats.lives,
            events,
            finished: Boolean(final),
            failed: Boolean(final?.failed),
            cursors: cursorsRef.current,
            // Para la tabla de resultados; deben ir tambien en el envio final.
            ...extraStatsPayload(stats),
          });
          if (final) finalSentRef.current = true;
          ingest(next);
        } catch (error) {
          pendingRef.current.unshift(...events);
          throw error;
        }
      } else {
        ingest(await getRitmoRoom(current.code, cursorsRef.current));
      }
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 404 || status === 410 || status === 401) {
        onGoneRef.current(error instanceof Error ? error.message : "La sala ha terminado.");
      }
      /* si no, se reintenta en el siguiente ciclo */
    } finally {
      inFlightRef.current = false;
    }
  }, [ingest]);

  const fast = room.phase === "playing";
  useEffect(() => {
    void tick();
    const timer = window.setInterval(() => void tick(), fast ? PLAY_POLL_MS : IDLE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [fast, tick]);

  // El final se envia en cuanto llega, sin esperar al siguiente ciclo.
  useEffect(() => {
    if (result) void tick();
  }, [result, tick]);

  const next = useCallback(async () => {
    setBusy(true);
    try {
      ingest(await advanceRitmoRoom(room.code));
    } catch {
      /* el siguiente sondeo lo refleja */
    } finally {
      setBusy(false);
    }
  }, [ingest, room.code]);

  // --- Teclado --------------------------------------------------------------

  useEffect(() => {
    const own = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const down = (event: KeyboardEvent) => {
      // Cualquier tecla cuenta como gesto para desbloquear el audio.
      engineRef.current?.unlockAudio();
      if (event.code === "Escape") {
        own(event);
        setMenuOpen((open) => !open);
        return;
      }
      // En una sala no hay pausa: Espacio e Intro no hacen nada en juego.
      if (event.code === "Space" || event.code === "Enter" || event.code === "NumpadEnter") {
        const target = event.target as HTMLElement | null;
        if (target?.tagName === "BUTTON") return;
        own(event);
        if (!event.repeat) readyKeyRef.current?.();
        return;
      }
      const lane = KEY_TO_LANE[event.code];
      if (lane === undefined) return;
      own(event);
      const state = engineRef.current?.state;
      if (!event.repeat && (state === "playing" || state === "countdown")) engineRef.current?.press(lane);
    };
    const up = (event: KeyboardEvent) => {
      const lane = KEY_TO_LANE[event.code];
      if (lane === undefined && event.code !== "Space") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (lane !== undefined) engineRef.current?.release(lane);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, []);

  // --- Vista ----------------------------------------------------------------

  const notes = useMemo(() => chart?.difficulties[difficulty]?.player ?? [], [chart, difficulty]);
  const ranking = songRanking(room.players);
  const rankOf = (id: string) => ranking.findIndex((p) => p.id === id) + 1;
  // Rivales repartidos a izquierda y derecha, siempre en el mismo sitio.
  const rivals = room.players.filter((p) => p.id !== room.me && !(p.spectating && !p.song));
  const left = rivals.filter((_, i) => i % 2 === 0);
  const right = rivals.filter((_, i) => i % 2 === 1);
  const inSong = engineState === "countdown" || engineState === "playing" || engineState === "failing";
  const showResults = room.phase === "results" || Boolean(result) || (spectating && room.phase !== "loading");
  // Mientras los demas siguen: mirando sus mini-carriles (eliminado, ya
  // terminado o esperando a la siguiente cancion).
  const watching = room.phase === "playing" && (spectating || Boolean(result));
  const screen = inSong
    ? "playing"
    : watching
      ? "watch"
      : loadError
        ? "error"
        : showResults
          ? "results"
          : "loading";
  const isLast = room.index >= room.songs.length - 1;
  const anyoneAlive = room.players.some((p) => p.connected && !p.eliminated);
  const waitingFor = room.players.filter((p) => p.connected && !p.spectating && !p.eliminated && !p.ready);
  const iAmReady = Boolean(me?.ready) || readyPressed === room.index;
  const deadlineSec = room.phase === "loading" && room.loadDeadline ? Math.max(0, Math.ceil((room.loadDeadline - serverTime()) / 1000)) : null;

  const lane = (player: RitmoOnlinePlayer) => {
    let marks = marksRef.current.get(player.id);
    if (!marks) marksRef.current.set(player.id, (marks = new Map()));
    return (
      <RitmoMiniLane
        key={player.id}
        player={player}
        rank={rankOf(player.id)}
        notes={notes}
        startAt={room.phase === "playing" || room.phase === "results" ? room.startAt : null}
        marks={marks}
        lives={room.settings.lives}
        bpm={chart ? chart.bpm : 0}
        rate={song?.rate ?? 1}
      />
    );
  };

  const view = (
    <div
      ref={rootRef}
      className={`${game.root} ${styles.online}`}
      data-screen={screen}
      data-view={touch ? "track" : "flat"}
      role="dialog"
      aria-modal="true"
      aria-label={`Sala ${room.code}: ${song?.name ?? ""}`}
    >
      {touch && song?.iconUrl ? (
        <div className={game.coverBg} style={{ backgroundImage: `url("${getMediaUrl(song.iconUrl)}")` }} aria-hidden="true" />
      ) : null}
      <RitmoDisc className={game.disc} flat={touch} artworkUrl={song?.iconUrl} bpm={chart ? Math.round(chart.bpm) : 0} motion={() => engineRef.current?.discMotion() ?? null} />
      <canvas ref={canvasRef} className={`${game.stage} ${styles.dimStage}`} aria-hidden="true" />

      <div className={game.progress} aria-hidden="true">
        <div ref={progressRef} className={game.progressFill} />
      </div>

      <header className={game.hud}>
        <div className={game.hudSong}>
          <span className={game.chip}>{DIFF_LABEL[difficulty]}</span>
          <span className={game.hudPos}>{room.index + 1}/{room.songs.length}</span>
          <span className={game.hudTitle}>{song?.name}</span>
          <span className={game.hudTime}>
            <span ref={timeRef}>0:00</span> / {formatTime(chart?.durationMs ?? 0)}
          </span>
        </div>
        <div className={game.hudStats}>
          <div className={game.stat}>
            <span className={game.statLabel}>Puesto</span>
            <span className={game.statValue}>{me ? `${rankOf(me.id)}º` : "—"}</span>
          </div>
          <div className={game.stat}>
            <span className={game.statLabel}>Precisión</span>
            <span ref={accRef} className={game.statValue}>100.0%</span>
          </div>
          <div className={`${game.stat} ${game.statBig}`}>
            <span className={game.statLabel}>Puntos</span>
            <span ref={scoreRef} className={game.statValue}>0</span>
          </div>
          <RitmoVolume />
        </div>
      </header>

      <div className={game.health} aria-label="Vida">
        {room.settings.lives > 0 ? (
          <>
            <span className={game.healthLabel}>VIDA</span>
            <div className={game.healthBar}>
              <div ref={healthRef} className={game.healthFill} />
            </div>
          </>
        ) : null}
        {room.settings.lives > 0 ? (
          <span className={styles.hearts} aria-label={`${lives} vidas`}>
            {Array.from({ length: room.settings.lives }, (_, i) => (
              <PixelHeart key={i} size={16} on={i < lives} />
            ))}
          </span>
        ) : null}
      </div>
      {lifeFlash ? <div key={lifeFlash} className={styles.lifeLost}>−1 VIDA</div> : null}

      {rivals.length && touch ? (
        // En movil los rivales van en fichas arriba: puesto, puntos y vidas en vivo.
        <ol className={styles.rivalChips} aria-label="Rivales">
          {rivals.map((p) => (
            <li key={p.id} data-out={p.eliminated || undefined}>
              <span className={styles.rivalRank}>{rankOf(p.id)}</span>
              <span className={styles.rivalName}>{p.name}</span>
              <span className={styles.rivalScore}>{(p.song?.score ?? 0).toLocaleString("es-ES")}</span>
            </li>
          ))}
        </ol>
      ) : rivals.length ? (
        <>
          <div className={`${styles.side} ${styles.sideLeft}`}>{left.map(lane)}</div>
          <div className={`${styles.side} ${styles.sideRight}`}>{right.map(lane)}</div>
        </>
      ) : null}

      <div className={styles.watch} role="status">
        {result
          ? `${result.failed ? "ELIMINADO" : "TERMINADA"} · ${result.score.toLocaleString("es-ES")} PUNTOS · ESPERANDO A LOS DEMÁS`
          : me?.eliminated
            ? "ELIMINADO · MIRANDO LA SALA"
            : "MIRANDO · ENTRAS EN LA SIGUIENTE CANCIÓN"}
      </div>

      <button type="button" className={styles.exit} onClick={() => setMenuOpen(true)} aria-label="Opciones de la sala">
        <XIcon size={18} />
      </button>

      {/* Espera: carga, preparacion del chart y jugadores pendientes. */}
      <section className={game.menu}>
        <div className={game.panel}>
          <div className={game.brand}>
            <span className={game.wordmark}>FARREO</span>
            <span className={game.tag}>RITMO</span>
          </div>
          <div className={game.roomBar}>
            <span className={game.fieldLabel}>Sala {room.code}</span>
            <strong>{room.title}</strong>
            <span className={game.roomPos}>Canción {room.index + 1}/{room.songs.length}</span>
          </div>
          <article className={game.song}>
            <div className={game.songDisc} aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {song?.iconUrl ? <img src={getMediaUrl(song.iconUrl)} alt="" /> : <span>F</span>}
            </div>
            <div>
              <h2 className={game.songTitle}>{song?.name}</h2>
              <p className={game.songMeta}>{DIFF_LABEL[difficulty]} · {room.settings.lives === 0 ? "Sin muerte" : `${room.settings.lives} ${room.settings.lives === 1 ? "vida" : "vidas"}`}</p>
            </div>
          </article>
          {isHost && room.phase === "loading" && (loadError || chartState?.status === "failed" || room.chart?.status === "failed" || room.chart?.status === "unknown") ? (
            <button type="button" className={`${game.btn} ${game.btnPrimary}`} onClick={() => void next()} disabled={busy}>
              {isLast ? "Saltar y terminar la sala" : "Saltar esta canción"}
            </button>
          ) : null}
          {loadError ? (
            <div className={game.errorBox} role="alert">
              <p>{loadError}</p>
              <p className={styles.small}>Mirarás esta canción y entrarás en la siguiente.</p>
            </div>
          ) : (
            <div className={game.wait} role="status">
              <span className={game.spinner} aria-hidden="true" />
              <p>
                {spectating
                  ? me?.eliminated
                    ? "Estás eliminado: mira cómo acaba la sala."
                    : "Entrarás en la siguiente canción."
                  : !chart
                    ? chartText(chartState)
                    : engineState !== "idle"
                      ? audioProgress === null
                        ? "Cargando el audio…"
                        : `Cargando el audio… ${Math.round(audioProgress * 100)}%`
                      : room.phase === "playing"
                        ? "¡Vamos!"
                        : !iAmReady
                          ? "Canción cargada. Pulsa «Listo» cuando quieras empezar."
                          : waitingFor.length
                            ? `Esperando a ${waitingFor.map((p) => p.name).join(", ")}…${deadlineSec !== null ? ` Empieza en ${deadlineSec} s aunque falte alguien.` : ""}`
                            : "Todos listos. Empezamos…"}
              </p>
            </div>
          )}
          {canPressReady && !loadError ? (
            <button type="button" className={`${game.btn} ${game.btnPrimary}`} onClick={pressReady} autoFocus>
              Listo
            </button>
          ) : null}
          <ul className={styles.readyList}>
            {room.players.map((p) => (
              <li key={p.id} data-ready={p.ready || undefined} data-off={!p.connected || undefined}>
                <span>{p.name}{p.id === room.me ? " (tú)" : ""}</span>
                <small>
                  {p.eliminated
                    ? "Eliminado"
                    : p.spectating
                      ? "Mirando"
                      : p.ready
                        ? "Listo"
                        : !p.connected
                          ? "Desconectado"
                          : p.loaded
                            ? "Cargado"
                            : "Cargando…"}
                </small>
              </li>
            ))}
          </ul>
          <p className={game.keys}>
            <kbd>←</kbd><kbd>↓</kbd><kbd>↑</kbd><kbd>→</kbd> o <kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd> · en sala no hay pausa · <kbd>Esc</kbd> opciones
          </p>
        </div>
      </section>

      {/* Resultados de la cancion: ranking en directo y avance del anfitrion. */}
      <section className={game.results}>
        <div className={game.resultsWrap}>
          <div className={`${game.card} ${styles.cardRanking}`} data-wide={room.phase === "results" || undefined}>
            <div className={styles.rankingHead}>
              <span className={game.gradeTitle} data-failed={Boolean(result?.failed)}>
                {result ? (result.failed ? "ELIMINADO" : `CANCIÓN ${room.index + 1}/${room.songs.length}`) : spectating ? "MIRANDO" : "RESULTADOS"}
              </span>
              <h2 className={game.heading}>{song?.name}</h2>
            </div>
            {room.phase === "results" ? (
              // Cancion cerrada: recuento animado por tramos y suma al total.
              <>
                <RitmoScoreReveal
                  key={`reveal-${room.index}`}
                  title="Recuento"
                  entries={revealEntries(room.players, room.me)}
                />
                <AwardsGrid
                  compact
                  title="Lo mejor de la canción"
                  awards={computeAwards(room.players.map((p) => ({ id: p.id, stats: p.stats ?? null })), 4).map((a) => {
                    const who = room.players.find((p) => p.id === a.winner);
                    return { key: a.key, title: a.title, value: a.value, who: who?.name ?? "—", avatarUrl: who?.avatar, me: a.winner === room.me, playful: a.playful };
                  })}
                />
                <RitmoStatsTable
                  title="Estadísticas de la canción"
                  hideLives={room.settings.lives === 0}
                  rows={ranking.map((p) => ({
                    id: p.id,
                    name: p.name,
                    sub: p.song ? `${p.song.score.toLocaleString("es-ES")} pts${p.song.grade ? ` · ${p.song.grade}` : ""}` : "No ha jugado",
                    me: p.id === room.me,
                    out: !p.song,
                    avatarUrl: p.avatar,
                    stats: p.stats ?? null,
                  }))}
                />
              </>
            ) : (
            <ol className={styles.ranking}>
              {ranking.map((p, i) => (
                <li key={p.id} data-me={p.id === room.me || undefined} data-out={p.eliminated || undefined}>
                  <span className={styles.rankPos}>{i + 1}</span>
                  <span className={styles.rankName}>
                    {p.name}
                    {p.host ? <small>anfitrión</small> : null}
                  </span>
                  <span className={styles.rankState}>
                    {!p.song
                      ? p.spectating ? "mirando" : "—"
                      : p.song.finished
                        ? <b data-grade={p.song.grade}>{p.song.grade}</b>
                        : `${Math.round(p.song.progress * 100)}%`}
                  </span>
                  <span className={styles.rankScore}>{(p.song?.score ?? 0).toLocaleString("es-ES")}</span>
                  <span className={styles.rankTotal} title="Total de la sala">{p.total.toLocaleString("es-ES")}</span>
                </li>
              ))}
            </ol>
            )}
            {room.phase !== "results" ? (
              <p className={styles.small}>Puntos de esta canción · total de la sala a la derecha.</p>
            ) : null}
            <div className={`${game.actions} ${game.actionsRow}`}>
              {isHost ? (
                <button
                  type="button"
                  className={`${game.btn} ${game.btnPrimary}`}
                  onClick={() => void next()}
                  disabled={room.phase !== "results" || busy}
                >
                  {room.phase !== "results"
                    ? "Esperando a que terminen…"
                    : isLast || !anyoneAlive
                      ? "Ver clasificación final"
                      : "Siguiente canción"}
                </button>
              ) : (
                <p className={styles.small}>
                  {room.phase !== "results" ? "Esperando a que terminen los demás…" : "El anfitrión pasará a la siguiente."}
                </p>
              )}
              <button type="button" className={`${game.btn} ${game.btnGhost}`} onClick={onLeave}>Abandonar sala</button>
            </div>
          </div>
          {result && chart && song ? (
            <RitmoBoard songId={song.id} difficulty={difficulty} chartId={chart.chartId} result={result} />
          ) : null}
        </div>
      </section>

      {menuOpen ? (
        <div className={styles.menuLayer} onClick={() => setMenuOpen(false)}>
          <div className={game.card} onClick={(event) => event.stopPropagation()}>
            <h2 className={game.heading}>SALA {room.code}</h2>
            <p className={styles.small}>La partida sigue mientras miras este menú.</p>
            <RitmoVolume inline />
            <RitmoTouchOption />
            <div className={game.actions}>
              <button type="button" className={`${game.btn} ${game.btnPrimary}`} onClick={() => setMenuOpen(false)}>Seguir</button>
              <button type="button" className={`${game.btn} ${game.btnGhost}`} onClick={onLeave}>Abandonar sala</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(view, document.body);
}
