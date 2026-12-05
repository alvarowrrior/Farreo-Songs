"use client";

import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import PixelHeart from "./PixelHeart";
import styles from "./RitmoPage.module.scss";

// Ajustes de partida compartidos por el menu, la cancion rapida, el maraton
// y la sala online: solo dificultad y vidas / «Sin muerte».

const PREFS_KEY = "farreo-ritmo-room-v1";

export const DIFFICULTIES: { value: RitmoDifficulty; label: string }[] = [
  { value: "easy", label: "Fácil" },
  { value: "normal", label: "Normal" },
  { value: "hard", label: "Difícil" },
];

export const LIVES = [1, 2, 3, 5];

export interface RitmoPrefs {
  difficulty: RitmoDifficulty;
  noFail: boolean;
  lives: number;
}

export const DEFAULT_PREFS: RitmoPrefs = {
  difficulty: "normal",
  noFail: false,
  lives: 3,
};

export function readPrefs(): RitmoPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      difficulty: ["easy", "normal", "hard"].includes(saved.difficulty) ? saved.difficulty : "normal",
      noFail: saved.noFail === true,
      lives: LIVES.includes(saved.lives) ? saved.lives : 3,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: RitmoPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* sin almacenamiento */
  }
}

export function difficultyLabel(difficulty: RitmoDifficulty) {
  return DIFFICULTIES.find((d) => d.value === difficulty)?.label ?? difficulty;
}

export function prefsSummary(prefs: RitmoPrefs) {
  return [
    difficultyLabel(prefs.difficulty),
    prefs.noFail ? "Sin muerte" : `${prefs.lives} ${prefs.lives === 1 ? "vida" : "vidas"}`,
  ].join(" · ");
}

/** Grupos «Dificultad» y «Vidas / Sin muerte» (cada uno con su etiqueta). */
export function RitmoRules({
  prefs,
  onChange,
  online = false,
}: {
  prefs: RitmoPrefs;
  onChange: (patch: Partial<RitmoPrefs>) => void;
  online?: boolean;
}) {
  return (
    <>
      <div className={styles.group}>
        <span className={styles.groupLabel}>Dificultad</span>
        <div className={styles.seg} role="radiogroup" aria-label="Dificultad">
          {DIFFICULTIES.map((d) => (
            <button
              key={d.value}
              type="button"
              role="radio"
              aria-checked={prefs.difficulty === d.value}
              className={prefs.difficulty === d.value ? styles.segActive : undefined}
              onClick={() => onChange({ difficulty: d.value })}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.group}>
        <span className={styles.groupLabel}>{prefs.noFail ? "Sin muerte" : "Vidas"}</span>
        <div className={styles.death} data-on={!prefs.noFail || undefined}>
          <button
            type="button"
            role="switch"
            aria-checked={!prefs.noFail}
            className={styles.deathSwitch}
            onClick={() => onChange({ noFail: !prefs.noFail })}
            data-tip={
              prefs.noFail
                ? "Se juega todo aunque te quedes sin vida. No puntúa."
                : online
                  ? "Al vaciarse la barra pierdes una vida. Sin vidas quedas eliminado."
                  : "Al vaciarse la barra pierdes una vida. Sin vidas, la partida termina."
            }
          >
            <SkullMark className={styles.skull} />
            {prefs.noFail ? (
              <span className={styles.deathText}>
                <strong>Activar muerte</strong>
              </span>
            ) : null}
          </button>
          {!prefs.noFail ? (
            <div className={styles.lives} role="radiogroup" aria-label="Vidas">
              {LIVES.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={prefs.lives === value}
                  aria-label={`${value} ${value === 1 ? "vida" : "vidas"}`}
                  className={prefs.lives === value ? styles.livesActive : undefined}
                  onClick={() => onChange({ lives: value })}
                >
                  <PixelHeart size={12} on={prefs.lives === value} />
                  {value}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

/** Calavera; con muerte activa se agrieta (la grieta se dibuja con CSS). */
export function SkullMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      {/* La sacudida va en el grupo y la inclinacion del hover en el svg: no se pisan. */}
      <g className="skull-body">
        <path
          className="skull-bone"
          d="M12 2.5c-4.7 0-8.5 3.5-8.5 8 0 2.6 1.3 4.6 3 5.8V19a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-2.7c1.7-1.2 3-3.2 3-5.8 0-4.5-3.8-8-8.5-8z"
        />
        <circle className="skull-hole" cx="8.7" cy="11.4" r="2.1" />
        <circle className="skull-hole" cx="15.3" cy="11.4" r="2.1" />
        <path className="skull-hole" d="M12 14.1l-1.2 2.2h2.4z" />
        <path className="skull-teeth" d="M10.4 18.2v2.3M13.6 18.2v2.3" />
        <path className="skull-crack" d="M12.8 2.6l-1.7 3 2.2 1.9-1.9 2.4M13.3 7.5l1.9.8" />
      </g>
    </svg>
  );
}
