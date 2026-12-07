"use client";

// Pantalla final de una sala (online o en solitario) y bloques que se
// reutilizan entre canciones: podio con confeti, recuento animado, premios
// y la tabla de estadisticas.

import { useMemo, type CSSProperties, type ReactNode } from "react";
import { CrosshairIcon, CrownIcon, DropletIcon, FlameIcon, HandIcon, ShieldIcon, SparklesIcon, TimerIcon } from "lucide-react";
import type { AwardKey } from "@/lib/ritmo/stats";
import RitmoScoreReveal, { type RevealEntry } from "./RitmoScoreReveal";
import RitmoStatsTable, { RitmoAvatar, type StatsRow } from "./RitmoStatsTable";
import styles from "./RitmoFinale.module.scss";

export interface FinalePlayer {
  id: string;
  name: string;
  me?: boolean;
  avatarUrl?: string | null;
  total: number;
  badge?: string | null;
  out?: boolean;
}

export interface AwardCard {
  key: AwardKey;
  title: string;
  value: string;
  /** Quien lo gana (nombre del jugador o de la cancion). */
  who: string;
  avatarUrl?: string | null;
  me?: boolean;
  playful?: boolean;
}

const AWARD_ICON: Record<AwardKey, typeof CrownIcon> = {
  sniper: CrosshairIcon,
  golden: SparklesIcon,
  unstoppable: FlameIcon,
  metronome: TimerIcon,
  survivor: ShieldIcon,
  holder: HandIcon,
  butter: DropletIcon,
};

const AWARD_COLOR: Record<AwardKey, string> = {
  sniper: "#ffd166",
  golden: "#ffe08a",
  unstoppable: "#ff8a3d",
  metronome: "#c792ff",
  survivor: "#1ed760",
  holder: "#ff9ad5",
  butter: "#7cc4ff",
};

const fmt = (n: number) => n.toLocaleString("es-ES");

/** Piezas de confeti con posiciones fijas (pseudoaleatorias) para que no salten. */
function confettiPieces(count: number) {
  const colors = ["#1ed760", "#ffd166", "#ff6b9a", "#7cc4ff", "#c792ff", "#ffffff"];
  let seed = 7;
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  return Array.from({ length: count }, (_, i) => ({
    left: rand() * 100,
    delay: rand() * 1.4,
    duration: 2.6 + rand() * 2.2,
    drift: (rand() - 0.5) * 160,
    spin: 360 + rand() * 720,
    size: 5 + rand() * 6,
    color: colors[i % colors.length],
    round: rand() < 0.3,
  }));
}

/** Confeti con CSS. */
export function Confetti({ count = 46, className }: { count?: number; className?: string }) {
  const pieces = useMemo(() => confettiPieces(count), [count]);
  return (
    <div className={`${styles.confetti} ${className ?? ""}`} aria-hidden="true">
      {pieces.map((p, i) => (
        <i
          key={i}
          data-round={p.round || undefined}
          style={
            {
              left: `${p.left}%`,
              "--delay": `${p.delay}s`,
              "--dur": `${p.duration}s`,
              "--drift": `${p.drift}px`,
              "--spin": `${p.spin}deg`,
              "--size": `${p.size}px`,
              background: p.color,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

export function AwardsGrid({ awards, title = "Premios", compact = false }: { awards: AwardCard[]; title?: string; compact?: boolean }) {
  if (awards.length === 0) return null;
  return (
    <section className={styles.awards} data-compact={compact || undefined} aria-label={title}>
      <h3 className={styles.blockTitle}>{title}</h3>
      <ul>
        {awards.map((award, i) => {
          const Icon = AWARD_ICON[award.key];
          return (
            <li
              key={`${award.key}:${award.who}`}
              data-me={award.me || undefined}
              data-playful={award.playful || undefined}
              style={{ "--accent": AWARD_COLOR[award.key], "--i": i } as CSSProperties}
            >
              <span className={styles.awardIcon}>
                <Icon size={compact ? 16 : 19} aria-hidden="true" />
              </span>
              <span className={styles.awardText}>
                <small>{award.title}</small>
                <strong>{award.who}</strong>
                <span>{award.value}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Podium({ players }: { players: FinalePlayer[] }) {
  const ranked = [...players].filter((p) => !p.out).sort((a, b) => b.total - a.total);
  const order: (FinalePlayer | undefined)[] = ranked.length >= 3 ? [ranked[1], ranked[0], ranked[2]] : ranked.length === 2 ? [ranked[1], ranked[0]] : [ranked[0]];
  return (
    <div className={styles.podium}>
      {order.map((player) => {
        if (!player) return null;
        const place = ranked.indexOf(player) + 1;
        return (
          <div key={player.id} className={styles.step} data-place={place} data-me={player.me || undefined}>
            <div className={styles.stepWho}>
              {place === 1 ? <CrownIcon className={styles.crown} size={26} aria-hidden="true" /> : null}
              <span className={styles.stepAvatar}>
                <RitmoAvatar name={player.name} url={player.avatarUrl} size={place === 1 ? 74 : 54} />
              </span>
              <strong className={styles.stepName}>{player.name}</strong>
              <span className={styles.stepPoints}>
                {fmt(player.total)} <small>pts</small>
              </span>
            </div>
            <div className={styles.stepBlock}>
              <span>{place}</span>
              {player.badge ? <b data-grade={player.badge}>{player.badge}</b> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function RitmoFinale({
  kicker,
  title,
  players,
  reveal,
  awards,
  awardsTitle,
  statsRows,
  statsTitle,
  hideLives,
  solo,
  actions,
  failed = false,
}: {
  kicker: string;
  title: string;
  players: FinalePlayer[];
  reveal: { title: string; entries: RevealEntry[]; stepLabels?: string[]; countMs?: number };
  awards: AwardCard[];
  awardsTitle?: string;
  statsRows: StatsRow[];
  statsTitle?: string;
  hideLives?: boolean;
  /** En solitario: nota y canciones superadas en vez de podio. */
  solo?: { grade: string; cleared: number; total: number; points: number };
  actions?: ReactNode;
  failed?: boolean;
}) {
  const winner = solo ? null : [...players].filter((p) => !p.out).sort((a, b) => b.total - a.total)[0];
  const iWon = Boolean(winner?.me);

  return (
    <div className={styles.finale} data-failed={failed || undefined}>
      {!failed ? <Confetti /> : null}
      <header className={styles.hero}>
        <div className={styles.glow} aria-hidden="true" />
        <span className={styles.kicker}>{kicker}</span>
        <h2 className={styles.title}>{title}</h2>
        {solo ? (
          <div className={styles.soloHero}>
            <span className={styles.bigGrade} data-grade={solo.grade}>
              {solo.grade}
            </span>
            <div className={styles.soloFacts}>
              <div>
                <small>Puntos</small>
                <strong>{fmt(solo.points)}</strong>
              </div>
              <div>
                <small>Superadas</small>
                <strong>
                  {solo.cleared}/{solo.total}
                </strong>
              </div>
            </div>
          </div>
        ) : (
          <>
            {winner ? (
              <p className={styles.winnerLine}>
                {iWon ? "¡Has ganado!" : <>Gana <b>{winner.name}</b></>}
              </p>
            ) : null}
            <Podium players={players} />
          </>
        )}
      </header>

      <div className={styles.grid}>
        <section className={`${styles.block} ${styles.revealBlock}`}>
          <RitmoScoreReveal title={reveal.title} entries={reveal.entries} stepLabels={reveal.stepLabels} countMs={reveal.countMs} />
        </section>
        {awards.length ? (
          <div className={styles.block}>
            <AwardsGrid awards={awards} title={awardsTitle} />
          </div>
        ) : null}
      </div>

      {statsRows.some((r) => r.stats) ? (
        <section className={styles.block}>
          <RitmoStatsTable rows={statsRows} title={statsTitle ?? "Estadísticas"} hideLives={hideLives} />
        </section>
      ) : null}

      {actions ? <footer className={styles.actions}>{actions}</footer> : null}
    </div>
  );
}
