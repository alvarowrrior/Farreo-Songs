"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDownIcon } from "lucide-react";
import { holdRitmoFocus, startRitmoRoom, type RitmoSong } from "@/lib/ritmo/launch";
import { useFitHeight } from "@/lib/ritmo/useFitHeight";
import { useRitmoLibrary } from "@/lib/ritmo/useRitmoLibrary";
import RitmoBoard from "./RitmoBoard";
import RitmoHub from "./RitmoHub";
import RitmoLobby from "./RitmoLobby";
import RitmoPlanner, { formatRate } from "./RitmoPlanner";
import RitmoQuickPlay from "./RitmoQuickPlay";
import { difficultyLabel, prefsSummary, RitmoRules } from "./RitmoRules";
import { BackToMenu, readQueue, RitmoCalibration, saveQueue, SyncButton, useRitmoPrefs } from "./RitmoShared";
import styles from "./RitmoPage.module.scss";

function roomTitle(songs: RitmoSong[]) {
  if (songs.length === 0) return "";
  return songs.length === 1 ? songs[0].name : `${songs[0].name} y ${songs.length - 1} más`;
}

/**
 * /ritmo enruta por parametros para que «Atras» funcione:
 * - ?sala=CODIGO: lobby de una sala online.
 * - ?song=ID o ?modo=cancion: cancion rapida (con esa cancion elegida).
 * - ?modo=lista: maraton (lista individual).
 * - sin nada: menu principal.
 */
export default function RitmoPage() {
  const params = useSearchParams();
  const roomCode = (params.get("sala") || "").trim().toUpperCase();
  const songParam = params.get("song") || "";
  const mode = params.get("modo");
  if (roomCode) return <RitmoLobby key={roomCode} code={roomCode} />;
  if (songParam || mode === "cancion") return <RitmoQuickPlay key={songParam} songParam={songParam} />;
  if (mode === "lista") return <Marathon />;
  return <RitmoHub />;
}

/** Maraton: biblioteca + lista individual + clasificacion. */
function Marathon() {
  const library = useRitmoLibrary();
  const pageRef = useRef<HTMLDivElement>(null);
  useFitHeight(pageRef);
  // La cola y la info de la derecha taparian la biblioteca.
  useEffect(() => holdRitmoFocus("room"), []);

  const { prefs, update, sync, setSync } = useRitmoPrefs();
  const [calibrating, setCalibrating] = useState(false);
  const [queue, setQueue] = useState<RitmoSong[]>([]);
  const [focus, setFocus] = useState<RitmoSong | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setQueue(readQueue()));
    return () => cancelAnimationFrame(frame);
  }, []);

  const changeQueue = (next: RitmoSong[]) => {
    setQueue(next);
    saveQueue(next);
  };

  const start = () => {
    if (!queue.length) return;
    startRitmoRoom({
      title: roomTitle(queue),
      songs: queue,
      difficulty: prefs.difficulty,
      noFail: prefs.noFail,
      lives: prefs.lives,
    });
  };

  const focusSong = focus ?? queue[0] ?? null;

  return (
    <div ref={pageRef} className={`${styles.page} ${styles.fit}`}>
      <header className={`${styles.topbar} ${styles.pills}`}>
        <BackToMenu />
        <div className={styles.brand}>
          <span className={styles.wordmark}>MARATÓN</span>
        </div>

        <button
          type="button"
          className={styles.settingsToggle}
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <span>{prefsSummary(prefs)}</span>
          <ChevronDownIcon size={16} aria-hidden="true" />
        </button>

        <div className={styles.settings} data-open={settingsOpen || undefined}>
          <RitmoRules prefs={prefs} onChange={update} />
        </div>

        <div className={styles.playRow}>
          <SyncButton sync={sync} onClick={() => setCalibrating(true)} />
          <button type="button" className={styles.play} onClick={start} disabled={!queue.length}>
            <span>EMPEZAR</span>
          </button>
        </div>
      </header>

      <div className={styles.body}>
        <RitmoPlanner
          library={library}
          songs={queue}
          onChange={changeQueue}
          queueTitle="Tu lista"
          focusId={focusSong?.id ?? null}
          onFocusSong={setFocus}
          aside={{
            label: "Clasificación",
            content: focusSong ? (
              <div className={styles.boardPane}>
                <p className={styles.boardSong}>
                  <strong>{focusSong.name}</strong>
                  <span>{difficultyLabel(prefs.difficulty)}</span>
                  {focusSong.rate && focusSong.rate !== 1 ? (
                    <small>Con {formatRate(focusSong.rate)} no puntúa: la clasificación es a velocidad original.</small>
                  ) : null}
                </p>
                <RitmoBoard
                  key={`${focusSong.id}:${prefs.difficulty}`}
                  songId={focusSong.id}
                  difficulty={prefs.difficulty}
                  className={styles.flatBoard}
                />
              </div>
            ) : (
              <p className={styles.muted}>Elige una canción para ver su clasificación.</p>
            ),
          }}
        />
      </div>

      {calibrating ? (
        <RitmoCalibration
          onClose={(next) => {
            setSync(next);
            setCalibrating(false);
          }}
        />
      ) : null}
    </div>
  );
}
