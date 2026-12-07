"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, DicesIcon, Music2Icon, SearchIcon } from "lucide-react";
import { getMediaUrl } from "@/lib/radioApi";
import { holdRitmoFocus, startRitmoRoom, type RitmoSong } from "@/lib/ritmo/launch";
import { toRitmoSong, toVisibleSongs } from "@/lib/ritmo/sources";
import { youtubeVideoId } from "@/lib/youtubeTracks";
import YouTubeSongImport from "@/components/YouTubeSongImport";
import { useFitHeight } from "@/lib/ritmo/useFitHeight";
import { useRitmoLibrary } from "@/lib/ritmo/useRitmoLibrary";
import RitmoBoard from "./RitmoBoard";
import { RitmoRules } from "./RitmoRules";
import { BackToMenu, RitmoCalibration, SyncButton, useRitmoPrefs } from "./RitmoShared";
import styles from "./RitmoPage.module.scss";
import quick from "./RitmoQuickPlay.module.scss";

const LIST_LIMIT = 120;

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function matches(name: string, query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const target = normalize(name);
  return words.every((word) => target.includes(word));
}

/** Cancion rapida: eliges una cancion, ajustas y a jugar (el menu de siempre). */
export default function RitmoQuickPlay({ songParam }: { songParam: string }) {
  const { catalog, error: loadError } = useRitmoLibrary();
  const pageRef = useRef<HTMLDivElement>(null);
  useFitHeight(pageRef);
  useEffect(() => holdRitmoFocus("room"), []);

  const { prefs, update, sync, setSync } = useRitmoPrefs();
  const [calibrating, setCalibrating] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<RitmoSong | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // ?song=… (menu contextual «Modo avanzado») llega con la cancion elegida.
  const appliedRef = useRef("");
  useEffect(() => {
    if (!songParam || !catalog || appliedRef.current === songParam) return;
    appliedRef.current = songParam;
    let alive = true;
    toVisibleSongs([songParam], catalog)
      .then(([song]) => {
        if (alive && song) setPicked(song);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [songParam, catalog]);

  const options = useMemo(() => {
    if (!catalog) return [];
    return (query ? catalog.songs.filter((song) => matches(song.name, query)) : catalog.songs).slice(0, LIST_LIMIT);
  }, [catalog, query]);

  const pickRandom = () => {
    const pool = catalog?.songs ?? [];
    if (!pool.length) return;
    const song = pool[Math.floor(Math.random() * pool.length)];
    setPicked(song);
    setQuery("");
  };

  const start = () => {
    if (!picked) return;
    startRitmoRoom({
      title: picked.name,
      songs: [{ ...picked, rate: 1 }],
      difficulty: prefs.difficulty,
      noFail: prefs.noFail,
      lives: prefs.lives,
    });
  };

  const loading = !catalog && !loadError;

  return (
    <div ref={pageRef} className={`${styles.page} ${styles.fit}`}>
      <div className={quick.layout}>
        <section className={`${quick.panel} ${styles.pills}`} aria-label="Partida">
          <header className={quick.head}>
            <BackToMenu />
            <h1 className={quick.title}>Canción rápida</h1>
            <SyncButton sync={sync} onClick={() => setCalibrating(true)} />
          </header>

          <div className={quick.picked} data-empty={!picked || undefined}>
            <span className={quick.pickedCover} aria-hidden="true">
              {picked?.iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={getMediaUrl(picked.iconUrl)} alt="" />
              ) : (
                <Music2Icon size={26} />
              )}
            </span>
            <span className={quick.pickedText}>
              <small>{picked ? "Vas a jugar" : "Sin elegir"}</small>
              <strong>{picked ? picked.name : "Elige una canción de la lista"}</strong>
            </span>
          </div>

          <div className={styles.rulesStack}>
            <RitmoRules prefs={prefs} onChange={update} />
          </div>

          <button type="button" className={`${styles.play} ${quick.play}`} onClick={start} disabled={!picked}>
            <span>EMPEZAR</span>
          </button>

          {picked ? (
            <div className={quick.board}>
              <RitmoBoard
                key={`${picked.id}:${prefs.difficulty}`}
                songId={picked.id}
                difficulty={prefs.difficulty}
                className={styles.flatBoard}
              />
            </div>
          ) : null}
        </section>

        <section className={quick.picker} aria-label="Elegir canción">
          <div className={quick.pickerHead}>
            <label className={styles.search}>
              <SearchIcon size={18} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  listRef.current?.scrollTo({ top: 0 });
                }}
                placeholder="Busca o pega un enlace de YouTube"
                aria-label="Buscar canción"
              />
            </label>
            <button type="button" className={quick.random} onClick={pickRandom} disabled={!catalog?.songs.length}>
              <DicesIcon size={17} aria-hidden="true" /> Al azar
            </button>
          </div>
          {/* Un enlace de YouTube pegado en el buscador se importa y se elige. */}
          <YouTubeSongImport
            value={query}
            label="Jugar esta canción de YouTube"
            onImported={(song) => {
              setPicked(toRitmoSong(song));
              setQuery("");
            }}
          />

          {loadError ? <p className={styles.error}>{loadError}</p> : null}
          {loading ? <p className={styles.muted}>Cargando canciones…</p> : null}

          <ul ref={listRef} className={`${styles.list} ${quick.list}`}>
            {options.map((song) => {
              const active = picked?.id === song.id;
              return (
                <li key={song.id}>
                  <button
                    type="button"
                    className={`${styles.row} ${active ? styles.rowActive : ""}`}
                    aria-pressed={active}
                    onClick={() => setPicked(song)}
                    onDoubleClick={() => {
                      setPicked(song);
                      startRitmoRoom({
                        title: song.name,
                        songs: [{ ...song, rate: 1 }],
                        difficulty: prefs.difficulty,
                        noFail: prefs.noFail,
                        lives: prefs.lives,
                      });
                    }}
                  >
                    <span className={styles.cover} aria-hidden="true">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {song.iconUrl ? <img src={getMediaUrl(song.iconUrl)} alt="" loading="lazy" /> : null}
                    </span>
                    <span className={styles.rowName}>{song.name}</span>
                    {active ? <CheckIcon size={18} className={styles.rowCheck} aria-hidden="true" /> : null}
                  </button>
                </li>
              );
            })}
            {catalog && options.length === 0 && !youtubeVideoId(query) ? <li className={styles.muted}>Ninguna canción coincide.</li> : null}
            {catalog && !query && catalog.songs.length > LIST_LIMIT ? (
              <li className={styles.muted}>
                Mostrando {LIST_LIMIT} de {catalog.songs.length}. Busca para encontrar el resto.
              </li>
            ) : null}
          </ul>
          <p className={quick.hint}>Doble clic en una canción para empezar directamente.</p>
        </section>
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
