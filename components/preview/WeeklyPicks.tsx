import type { HTMLAttributes } from "react";
import ActArtwork from "./ActArtwork";
import OpenTarget from "./OpenTarget";
import PlayGlyph from "./PlayGlyph";
import type { Act, ActTarget, useStageActs } from "./useStageActs";
import styles from "./ContinueListening.module.scss";

/** Lo de esta semana, quieto: mismos huecos y mismo orden hasta el lunes. */
export default function WeeklyPicks({ stage, onOpen, menuProps }: {
  stage: ReturnType<typeof useStageActs>;
  onOpen?: (target: ActTarget) => void;
  menuProps: (act: Act) => HTMLAttributes<HTMLElement>;
}) {
  if (stage.weekly.length === 0) return null;
  return (
    <section className={styles.weekly} aria-labelledby="farreo-weekly">
      <h2 id="farreo-weekly">Esta semana</h2>
      <p>Se renueva cada lunes</p>
      <ol>
        {stage.weekly.map((act) => {
          const playing = stage.isSounding(act);
          return (
            <li key={act.key} data-active={playing || undefined} {...menuProps(act)}>
              <OpenTarget target={act.open!} onOpen={onOpen}>
                <span className={styles.cover}><ActArtwork act={act} sizes="72px" /></span>
                <span><strong>{act.title}</strong><small>{act.detail}</small></span>
              </OpenTarget>
              <button type="button" onClick={act.play} aria-label={playing ? `Pausar ${act.title}` : `Reproducir ${act.title}`}>
                <PlayGlyph loading={stage.isLoading(act)} playing={playing} size={18} />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
