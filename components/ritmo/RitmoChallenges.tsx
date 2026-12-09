"use client";

// Retos del menu de Ritmo: el reto diario y los retos eventuales, cada uno en
// una franja con su contador, y la ventana propia de cada reto (niveles, nota
// de cada nivel y clasificaciones). Las puntuaciones las apunta el servidor:
// aqui solo se lanza la partida con la dificultad del reto y velocidad 1.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import {
  CalendarClockIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  LockIcon,
  Music2Icon,
  PlayIcon,
  SettingsIcon,
  SparklesIcon,
  TrophyIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { getMediaUrl } from "@/lib/radioApi";
import { startRitmoRoom } from "@/lib/ritmo/launch";
import { RITMO_SCORE_EVENT } from "@/lib/ritmo/online";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import {
  countdownParts,
  formatCountdown,
  formatWhen,
  getChallengeDetail,
  getChallenges,
  getDailyDetail,
  type ChallengeBoard,
  type ChallengeDetail,
  type ChallengeList,
  type ChallengeSong,
  type DailyChallenge,
  type DailyDetail,
  type RitmoChallenge,
} from "@/lib/ritmo/challenges";
import { ChallengeIcon } from "./ChallengeIcon";
import FadeImg from "./FadeImg";
import { difficultyLabel } from "./RitmoRules";
import { RitmoAvatar } from "./RitmoStatsTable";
import hub from "./RitmoHub.module.scss";
import styles from "./RitmoChallenges.module.scss";

const DAY_MS = 86_400_000;
const DAILY_ACCENT = "#1ed760";

type Prefs = { noFail: boolean; lives: number };
type Opened = { kind: "daily" } | { kind: "event"; id: string } | null;

const formatPoints = (n: number) => n.toLocaleString("es-ES");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Lista de retos con el reloj del servidor: avanza cada segundo y se recarga
 * sola cuando un contador llega a cero (nuevo diario, reto que empieza...).
 * data undefined: cargando; null: el servidor aun no tiene los retos.
 */
function useChallenges() {
  const user = useRitmoUser();
  const [data, setData] = useState<ChallengeList | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [clock, setClock] = useState(() => ({ local: Date.now(), offset: 0 }));
  const [reload, setReload] = useState(0);
  const targets = useRef({ list: [] as number[], at: 0, offset: 0 });

  useEffect(() => {
    const again = () => setReload((n) => n + 1);
    const onVisible = () => {
      if (document.visibilityState === "visible") again();
    };
    window.addEventListener(RITMO_SCORE_EVENT, again);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(RITMO_SCORE_EVENT, again);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    // Con la sesion cambian las notas propias: se espera a saber quien es.
    if (user === undefined) return;
    const controller = new AbortController();
    getChallenges(controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setData(next);
        setFailed(false);
        if (!next) return;
        const offset = next.serverNow - Date.now();
        targets.current = {
          list: [next.daily.nextAt, ...next.events.flatMap((event) => [event.startsAt ?? 0, event.endsAt ?? 0])].filter(Boolean),
          at: next.serverNow,
          offset,
        };
        setClock({ local: Date.now(), offset });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [user, reload]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const local = Date.now();
      const { list, at, offset } = targets.current;
      setClock({ local, offset });
      const serverNow = local + offset;
      if (list.some((time) => time > at && time <= serverNow)) {
        targets.current = { list: [], at: serverNow, offset };
        // Un segundo de margen: el servidor ya tiene el dia (o el reto) nuevo.
        window.setTimeout(() => setReload((n) => n + 1), 1000);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return { data, failed, now: clock.local + clock.offset };
}

export default function RitmoChallenges({ prefs, isAdmin }: { prefs: Prefs; isAdmin: boolean }) {
  const { data, failed, now } = useChallenges();
  const [opened, setOpened] = useState<Opened>(null);

  // Servidor sin la ruta: la seccion se queda como «Proximamente».
  if (data === null) {
    return (
      <article className={`${hub.card} ${hub.soon} ${styles.section}`}>
        <span className={hub.soonChip}>Próximamente</span>
        <div className={hub.visual} aria-hidden="true">
          <CalendarClockIcon size={46} className={styles.soonIcon} />
        </div>
        <h2 className={hub.cardTitle}>Retos</h2>
        <p className={hub.desc}>Un reto diario igual para todos y retos especiales con varios niveles, cada uno con su ranking.</p>
      </article>
    );
  }

  const play = (title: string, song: ChallengeSong, difficulty: RitmoDifficulty) => {
    setOpened(null);
    startRitmoRoom({
      title,
      songs: [{ id: song.id, name: song.name, url: song.url, iconUrl: song.iconUrl, rate: 1 }],
      difficulty,
      noFail: prefs.noFail,
      lives: prefs.lives,
    });
  };

  const events = data?.events ?? [];
  const openedEvent = opened?.kind === "event" ? events.find((event) => event.id === opened.id) : undefined;

  return (
    <section className={`${hub.card} ${styles.section}`} aria-labelledby="ritmo-challenges">
      <header className={styles.head}>
        <div>
          <span className={hub.kicker}>Solo · con ranking</span>
          <h2 id="ritmo-challenges" className={hub.cardTitle}>
            Retos
          </h2>
        </div>
        {isAdmin ? (
          <Link href="/admin/ritmo/retos" className={styles.manage}>
            <SettingsIcon size={14} aria-hidden="true" /> Gestionar
          </Link>
        ) : null}
      </header>

      <ul className={styles.list}>
        {data ? (
          <>
            <li>
              <DailyStrip
                daily={data.daily}
                now={now}
                onOpen={() => setOpened({ kind: "daily" })}
                onPlay={(song) => play(`Reto diario · ${song.name}`, song, data.daily.difficulty)}
              />
            </li>
            {events.map((event) => (
              <li key={event.id}>
                <EventStrip event={event} now={now} onOpen={() => setOpened({ kind: "event", id: event.id })} />
              </li>
            ))}
            {events.length === 0 ? (
              <li className={styles.quiet}>
                <SparklesIcon size={15} aria-hidden="true" /> Pronto habrá retos especiales. ¡Estate atento!
              </li>
            ) : null}
          </>
        ) : (
          <li className={styles.quiet}>
            {failed ? "No se pudieron cargar los retos." : <><LoaderCircleIcon size={15} className={styles.spin} aria-hidden="true" /> Cargando retos…</>}
          </li>
        )}
      </ul>

      {opened?.kind === "daily" && data ? (
        <DailyDialog
          summary={data.daily}
          now={now}
          onClose={() => setOpened(null)}
          onPlay={(song) => play(`Reto diario · ${song.name}`, song, data.daily.difficulty)}
        />
      ) : null}
      {openedEvent ? (
        <EventDialog
          summary={openedEvent}
          now={now}
          onClose={() => setOpened(null)}
          onPlay={(song, level, difficulty) => play(`${openedEvent.name} · Nivel ${level}`, song, difficulty)}
        />
      ) : null}
    </section>
  );
}

// --- Franjas -------------------------------------------------------------

function Cover({ url, className }: { url: string | null | undefined; className?: string }) {
  return <span className={className}>{url ? <FadeImg src={getMediaUrl(url)} loading="lazy" /> : <Music2Icon size={18} aria-hidden="true" />}</span>;
}

function GradeBadge({ grade, size = "sm" }: { grade?: string | null; size?: "sm" | "lg" }) {
  return (
    <span className={styles.grade} data-grade={grade || undefined} data-size={size} title={grade ? `Tu nota: ${grade}` : "Sin nota todavía"}>
      {grade || "–"}
    </span>
  );
}

function DailyStrip({
  daily,
  now,
  onOpen,
  onPlay,
}: {
  daily: DailyChallenge;
  now: number;
  onOpen: () => void;
  onPlay: (song: ChallengeSong) => void;
}) {
  const left = daily.nextAt - now;
  // El anillo se va cerrando segun pasa el dia.
  const elapsed = 1 - Math.min(1, Math.max(0, left / DAY_MS));
  const song = daily.song;
  return (
    <article className={`${styles.strip} ${styles.daily}`} style={{ "--accent": DAILY_ACCENT } as CSSProperties}>
      <button type="button" className={styles.hit} onClick={onOpen} aria-label="Abrir el reto diario" />
      <span className={styles.dailyArt}>
        <svg viewBox="0 0 52 52" className={styles.ring} aria-hidden="true">
          <circle cx="26" cy="26" r="24" className={styles.ringTrack} />
          <circle cx="26" cy="26" r="24" className={styles.ringArc} style={{ strokeDashoffset: 150.8 * elapsed }} />
        </svg>
        <Cover url={song?.iconUrl} className={styles.dailyCover} />
      </span>
      <span className={styles.body}>
        <span className={styles.label}>
          Reto diario · {difficultyLabel(daily.difficulty)}
        </span>
        <strong className={styles.name}>{song ? song.name : "Eligiendo la canción…"}</strong>
        <small className={styles.meta}>
          {daily.total ? (
            <>
              <UsersIcon size={11} aria-hidden="true" /> {daily.total} · lidera {daily.leader?.name}
            </>
          ) : (
            "Nadie lo ha jugado todavía"
          )}
        </small>
      </span>
      {daily.me ? <GradeBadge grade={daily.me.grade} /> : null}
      <span className={styles.timer}>
        <small>Nuevo en</small>
        <b>{formatCountdown(left)}</b>
      </span>
      <button
        type="button"
        className={styles.playBtn}
        onClick={() => song && onPlay(song)}
        disabled={!song}
        aria-label="Jugar el reto diario"
      >
        <PlayIcon size={16} fill="currentColor" aria-hidden="true" />
      </button>
    </article>
  );
}

function phaseTimer(event: RitmoChallenge, now: number) {
  if (event.phase === "upcoming" && event.startsAt) return { label: "Empieza en", value: formatCountdown(event.startsAt - now), target: event.startsAt };
  if (event.phase === "active") {
    return event.endsAt
      ? { label: "Termina en", value: formatCountdown(event.endsAt - now), target: event.endsAt }
      : { label: "Sin final", value: "∞", target: null };
  }
  return { label: "Terminó", value: event.endsAt ? formatWhen(event.endsAt) : "", target: null };
}

const PHASE_LABEL = { upcoming: "Muy pronto", active: "En marcha", ended: "Terminado" } as const;

function EventStrip({ event, now, onOpen }: { event: RitmoChallenge; now: number; onOpen: () => void }) {
  const timer = phaseTimer(event, now);
  const done = event.levels.filter((level) => level.me).length;
  return (
    <article className={styles.strip} data-phase={event.phase} style={{ "--accent": event.color } as CSSProperties}>
      <button type="button" className={styles.hit} onClick={onOpen} aria-label={`Abrir el reto ${event.name}`} />
      <span className={styles.badge}>
        <ChallengeIcon icon={event.icon} size={24} className={styles.badgeIcon} />
      </span>
      <span className={styles.body}>
        <span className={styles.label}>
          {PHASE_LABEL[event.phase]} · {plural(event.levels.length, "nivel", "niveles")}
        </span>
        <strong className={styles.name}>{event.name}</strong>
        <span className={styles.pips} aria-label={`${done} de ${event.levels.length} niveles con nota`}>
          {event.levels.map((level) => (
            <i key={level.id} data-grade={level.me?.grade || undefined} />
          ))}
        </span>
      </span>
      <span className={styles.timer} data-phase={event.phase}>
        <small>{timer.label}</small>
        <b>{timer.value}</b>
      </span>
      <ChevronRightIcon size={18} className={styles.chev} aria-hidden="true" />
    </article>
  );
}

// --- Ventanas --------------------------------------------------------------

function Dialog({
  accent,
  labelledBy,
  onClose,
  children,
}: {
  accent: string;
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className={styles.overlay} onClick={onClose}>
      <section
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        style={{ "--accent": accent } as CSSProperties}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className={styles.close} onClick={onClose} aria-label="Cerrar">
          <XIcon size={18} />
        </button>
        {children}
      </section>
    </div>,
    document.body,
  );
}

function BigCountdown({ label, ms }: { label: string; ms: number }) {
  const parts = countdownParts(ms);
  // Sin dias, se ensenan horas, minutos y segundos.
  const shown = parts[0].value > 0 ? parts : parts.slice(1);
  return (
    <div className={styles.countdown} role="timer" aria-label={`${label} ${formatCountdown(ms)}`}>
      <small>{label}</small>
      <div className={styles.digits}>
        {shown.map((part) => (
          <span key={part.label}>
            <b>{String(part.value).padStart(2, "0")}</b>
            <i>{part.label}</i>
          </span>
        ))}
      </div>
    </div>
  );
}

function BoardTable({ board, kind, empty }: { board: ChallengeBoard | null | undefined; kind: "grade" | "levels"; empty: string }) {
  if (board === undefined) {
    return (
      <p className={styles.boardEmpty}>
        <LoaderCircleIcon size={16} className={styles.spin} aria-hidden="true" /> Cargando…
      </p>
    );
  }
  if (!board || board.top.length === 0) return <p className={styles.boardEmpty}>{empty}</p>;
  const rows = board.me && !board.top.some((row) => row.me) ? [...board.top, { ...board.me, gap: true }] : board.top;
  return (
    <ol className={styles.board}>
      {rows.map((row) => (
        <li
          key={`${row.rank}-${row.name}`}
          data-me={row.me || undefined}
          data-place={row.rank <= 3 ? row.rank : undefined}
          data-gap={"gap" in row || undefined}
        >
          <span className={styles.rank}>{row.rank}</span>
          <RitmoAvatar name={row.name} url={row.avatar} size={26} />
          <span className={styles.who}>{row.name}</span>
          {kind === "levels" ? (
            <span className={styles.extra} title="Niveles con marca">
              {row.levels} niv.
            </span>
          ) : (
            <GradeBadge grade={row.grade} />
          )}
          <span className={styles.points}>{formatPoints(row.score)}</span>
        </li>
      ))}
    </ol>
  );
}

function DailyDialog({
  summary,
  now,
  onClose,
  onPlay,
}: {
  summary: DailyChallenge;
  now: number;
  onClose: () => void;
  onPlay: (song: ChallengeSong) => void;
}) {
  const [detail, setDetail] = useState<DailyDetail | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    getDailyDetail(controller.signal).then(
      (next) => !controller.signal.aborted && setDetail(next),
      () => !controller.signal.aborted && setDetail(null),
    );
    return () => controller.abort();
  }, []);

  const daily = detail?.daily ?? summary;
  const song = daily.song;
  return (
    <Dialog accent={DAILY_ACCENT} labelledBy="ritmo-daily-title" onClose={onClose}>
      <header className={`${styles.hero} ${styles.dailyHero}`}>
        {song?.iconUrl ? <FadeImg src={getMediaUrl(song.iconUrl)} className={styles.heroBlur} aria-hidden="true" /> : null}
        <div className={styles.heroGlow} aria-hidden="true" />
        <Cover url={song?.iconUrl} className={styles.heroCover} />
        <div className={styles.heroText}>
          <span className={styles.phaseChip} data-phase="active">
            Reto diario · día {daily.played + 1}
          </span>
          <h2 id="ritmo-daily-title">{song ? song.name : "Eligiendo la canción…"}</h2>
          <p>
            La misma canción para todos, en {difficultyLabel(daily.difficulty).toLowerCase()} y a velocidad normal. Cuenta tu mejor
            partida terminada de hoy.
          </p>
          <div className={styles.heroActions}>
            <button type="button" className={styles.bigPlay} disabled={!song} onClick={() => song && onPlay(song)}>
              <PlayIcon size={18} fill="currentColor" aria-hidden="true" /> {daily.me ? "Mejorar mi marca" : "Jugar"}
            </button>
            {daily.me ? (
              <span className={styles.mineLine}>
                <GradeBadge grade={daily.me.grade} /> {formatPoints(daily.me.score)} pts · vas {daily.me.rank}º
              </span>
            ) : null}
          </div>
        </div>
        <BigCountdown label="Nueva canción en" ms={daily.nextAt - now} />
      </header>
      <div className={styles.single}>
        <h3 className={styles.colTitle}>
          <TrophyIcon size={15} aria-hidden="true" /> Clasificación de hoy
          <small>{plural(daily.total, "jugador", "jugadores")}</small>
        </h3>
        <BoardTable
          board={detail === undefined ? undefined : (detail?.board ?? null)}
          kind="grade"
          empty={detail === null ? "No se pudo cargar la clasificación." : "Nadie lo ha jugado todavía. ¡Estrena la tabla!"}
        />
      </div>
    </Dialog>
  );
}

function EventDialog({
  summary,
  now,
  onClose,
  onPlay,
}: {
  summary: RitmoChallenge;
  now: number;
  onClose: () => void;
  onPlay: (song: ChallengeSong, level: number, difficulty: RitmoDifficulty) => void;
}) {
  const [detail, setDetail] = useState<ChallengeDetail | null | undefined>(undefined);
  const [selected, setSelected] = useState<string>("all");
  useEffect(() => {
    const controller = new AbortController();
    getChallengeDetail(summary.id, controller.signal).then(
      (next) => !controller.signal.aborted && setDetail(next),
      () => !controller.signal.aborted && setDetail(null),
    );
    return () => controller.abort();
  }, [summary.id]);

  const event = detail?.event ?? summary;
  const timer = phaseTimer(event, now);
  const done = event.levels.filter((level) => level.me).length;
  const selectedLevel = event.levels.find((level) => level.id === selected);
  const board =
    detail === undefined ? undefined : !detail ? null : selectedLevel ? (selectedLevel.board ?? null) : detail.board;
  const titleId = `ritmo-challenge-${event.id}`;

  return (
    <Dialog accent={event.color} labelledBy={titleId} onClose={onClose}>
      <header className={styles.hero}>
        <div className={styles.heroGlow} aria-hidden="true" />
        <span className={styles.heroIcon}>
          <span className={styles.heroHalo} aria-hidden="true" />
          <ChallengeIcon icon={event.icon} size={46} className={styles.heroIconImg} />
        </span>
        <div className={styles.heroText}>
          <span className={styles.phaseChip} data-phase={event.phase}>
            {PHASE_LABEL[event.phase]} · {plural(event.levels.length, "nivel", "niveles")}
          </span>
          <h2 id={titleId}>{event.name}</h2>
          {event.description ? <p>{event.description}</p> : null}
          {event.phase !== "upcoming" ? (
            <div className={styles.progress}>
              <span className={styles.progressBar}>
                <i style={{ width: `${(done / Math.max(1, event.levels.length)) * 100}%` }} />
              </span>
              <span>
                {done}/{event.levels.length} niveles
                {event.me ? ` · ${formatPoints(event.me.score)} pts · vas ${event.me.rank}º` : ""}
              </span>
            </div>
          ) : null}
        </div>
        {timer.target ? (
          <BigCountdown label={timer.label} ms={timer.target - now} />
        ) : (
          <div className={styles.countdown}>
            <small>{timer.label}</small>
            <div className={styles.whenText}>{event.phase === "active" ? "Sin fecha de fin" : timer.value}</div>
          </div>
        )}
      </header>

      <div className={styles.columns}>
        <div className={styles.levelsCol}>
          <h3 className={styles.colTitle}>Niveles</h3>
          <ol className={styles.path}>
            {event.levels.map((level) => {
              const locked = !level.song;
              const canPlay = event.phase === "active" && level.song;
              return (
                <li
                  key={level.id}
                  className={styles.level}
                  data-selected={selected === level.id || undefined}
                  data-done={level.me ? true : undefined}
                  data-grade={level.me?.grade || undefined}
                >
                  <span className={styles.node}>{level.number}</span>
                  <button
                    type="button"
                    className={styles.levelMain}
                    onClick={() => setSelected(selected === level.id ? "all" : level.id)}
                    aria-pressed={selected === level.id}
                    disabled={locked}
                  >
                    {locked ? (
                      <span className={`${styles.levelCover} ${styles.lockedCover}`}>
                        <LockIcon size={16} aria-hidden="true" />
                      </span>
                    ) : (
                      <Cover url={level.song?.iconUrl} className={styles.levelCover} />
                    )}
                    <span className={styles.levelText}>
                      <strong>{level.song ? level.song.name : "Canción sorpresa"}</strong>
                      <small>
                        {difficultyLabel(level.difficulty)}
                        {level.song ? ` · ${plural(level.total, "jugador", "jugadores")}` : ""}
                        {level.me ? ` · ${formatPoints(level.me.score)} pts · ${level.me.rank}º` : ""}
                        {canPlay && level.ready === false ? " · preparando flechas" : ""}
                      </small>
                    </span>
                    <GradeBadge grade={level.me?.grade} size="lg" />
                  </button>
                  <button
                    type="button"
                    className={styles.levelPlay}
                    disabled={!canPlay}
                    onClick={() => level.song && onPlay(level.song, level.number, level.difficulty)}
                    aria-label={`Jugar el nivel ${level.number}`}
                    title={event.phase === "upcoming" ? "Aún no ha empezado" : event.phase === "ended" ? "El reto ha terminado" : "Jugar"}
                  >
                    <PlayIcon size={15} fill="currentColor" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <aside className={styles.boardCol}>
          <h3 className={styles.colTitle}>
            <TrophyIcon size={15} aria-hidden="true" /> Clasificación
            <small>{plural(event.players, "jugador", "jugadores")}</small>
          </h3>
          {event.phase !== "upcoming" ? (
            <div className={styles.tabs} role="tablist">
              <button type="button" role="tab" aria-selected={selected === "all"} onClick={() => setSelected("all")}>
                General
              </button>
              {event.levels.map((level) => (
                <button
                  key={level.id}
                  type="button"
                  role="tab"
                  aria-selected={selected === level.id}
                  onClick={() => setSelected(level.id)}
                >
                  {level.number}
                </button>
              ))}
            </div>
          ) : null}
          {event.phase === "upcoming" ? (
            <p className={styles.boardEmpty}>
              Las canciones se desvelan cuando empiece el reto. ¡Vuelve el {event.startsAt ? formatWhen(event.startsAt) : "día del estreno"}!
            </p>
          ) : (
            <BoardTable
              board={board}
              kind={selectedLevel ? "grade" : "levels"}
              empty={detail === null ? "No se pudo cargar la clasificación." : "Nadie ha puntuado todavía."}
            />
          )}
          {!selectedLevel && event.phase !== "upcoming" ? (
            <p className={styles.hint}>Primero, quien tiene marca en más niveles; después, la suma de sus mejores puntos.</p>
          ) : null}
        </aside>
      </div>
    </Dialog>
  );
}
