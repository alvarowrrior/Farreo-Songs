"use client";

// «Tus gustos»: lo que Farreo ha aprendido de lo que escuchas y de tus
// playlists, y las canciones que pediste no recomendar (para deshacerlo).

import { useEffect, useMemo, useState } from "react";
import { HeartPulseIcon, LoaderCircleIcon, RotateCcwIcon, ThumbsDownIcon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import { styleLabel } from "@/lib/songAnalysis";
import { getMyTaste, setPersonalizedRecommendations, type TasteProfile, type TasteTag } from "@/lib/tasteProfile";
import { loadNoRecommend, setNoRecommend, useNoRecommendEntries } from "@/lib/noRecommend";
import { lookupYoutubeTracks } from "@/lib/youtubeTracks";
import styles from "./TasteSummary.module.scss";

const tagLabel = (tag: TasteTag) => (tag.kind === "estilo" ? styleLabel(tag.name).style : tag.name);

export default function TasteSummary({ userId }: { userId: string }) {
  const [taste, setTaste] = useState<TasteProfile | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [youtubeNames, setYoutubeNames] = useState<Map<string, { name: string; iconUrl: string | null }>>(new Map());
  const excluded = useNoRecommendEntries();

  useEffect(() => {
    let cancelled = false;
    void getMyTaste()
      .then((value) => {
        if (!cancelled) setTaste(value);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "No se pudieron cargar tus gustos.");
      });
    void loadNoRecommend().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Las de YouTube no estan en el catalogo del servidor: se buscan aparte.
  const missingYoutube = useMemo(
    () => excluded.filter((entry) => !entry.song && entry.songId.startsWith("youtube:")).map((entry) => entry.songId).join(","),
    [excluded],
  );
  useEffect(() => {
    if (!missingYoutube) return;
    let cancelled = false;
    void lookupYoutubeTracks(missingYoutube.split(","))
      .then((songs) => {
        if (!cancelled) setYoutubeNames(new Map(songs.map((song) => [song.id, { name: song.name, iconUrl: song.iconUrl ?? null }])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [missingYoutube]);

  const personalized = taste ? taste.personalized !== false : null;
  const togglePersonalized = async (next: boolean) => {
    if (!next && !window.confirm("¿Quitar las recomendaciones personalizadas? Farreo dejará de usar lo que escuchas: sin sugerencias en tus playlists y con semanales de temas al azar. Puedes volver a activarlas cuando quieras.")) return;
    setBusy("personalized");
    setError("");
    try {
      await setPersonalizedRecommendations(next);
      setTaste(await getMyTaste());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar la opción.");
    } finally {
      setBusy(null);
    }
  };

  const restore = async (songId: string) => {
    setBusy(songId);
    try {
      await setNoRecommend(songId, false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar.");
    } finally {
      setBusy(null);
    }
  };

  const themes = (taste?.tags ?? []).filter((tag) => tag.kind === "tema").slice(0, 6);
  const genres = (taste?.tags ?? []).filter((tag) => tag.kind === "estilo").slice(0, 6);
  const listened = taste?.stats ? taste.stats.songsListened : 0;
  const learning = taste?.stats && taste.stats.positiveSongs < 5;

  const bars = (tags: TasteTag[]) => (
    <ul className={styles.bars}>
      {tags.map((tag) => (
        <li key={tag.tag} title={`${tag.affinity} % de tu gusto (en el catálogo: ${tag.base} %)`}>
          <span>{tagLabel(tag)}</span>
          <i style={{ width: `${Math.min(100, tag.affinity)}%` }} data-strong={tag.lift >= 1.5 || undefined} />
          <b>{Math.round(tag.affinity)} %</b>
        </li>
      ))}
    </ul>
  );

  return (
    <section className={styles.card} aria-label="Tus gustos">
      <h2>
        <HeartPulseIcon size={18} /> Tus gustos
      </h2>
      {personalized !== null ? (
        <label className={styles.toggle}>
          <span>
            <strong>Recomendaciones personalizadas</strong>
            <small>
              {personalized
                ? "Farreo aprende de lo que escuchas para tus semanales y las sugerencias de tus playlists."
                : "Desactivadas: tus semanales son por temas, al azar, y no se guarda lo que escuchas."}
            </small>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={personalized}
            disabled={busy === "personalized"}
            onChange={(event) => void togglePersonalized(event.target.checked)}
          />
        </label>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
      {!taste && !error ? (
        <p className={styles.muted}>
          <LoaderCircleIcon size={15} className={styles.spin} /> Calculando…
        </p>
      ) : null}
      {taste?.stats ? (
        <>
          <p className={styles.muted}>
            {listened} {listened === 1 ? "canción escuchada" : "canciones escuchadas"} · {taste.stats.playlistSongs} en tus playlists
            {learning ? " · aún aprendiendo: escucha un poco más" : ""}
          </p>
          {themes.length || genres.length ? (
            <div className={styles.columns}>
              {themes.length ? (
                <div>
                  <h3>Temas</h3>
                  {bars(themes)}
                </div>
              ) : null}
              {genres.length ? (
                <div>
                  <h3>Estilos</h3>
                  {bars(genres)}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      <h3 className={styles.subtitle}>
        <ThumbsDownIcon size={15} /> No recomendar
      </h3>
      {excluded.length ? (
        <ul className={styles.songs}>
          {excluded.map((entry) => {
            const song = entry.song ?? (youtubeNames.has(entry.songId) ? { id: entry.songId, ...youtubeNames.get(entry.songId)! } : null);
            return (
              <li key={entry.songId}>
                <SongArtwork src={song?.iconUrl ?? null} alt="" className={styles.art} />
                <span className={styles.songName}>{song?.name ?? "Canción no disponible"}</span>
                <button type="button" onClick={() => void restore(entry.songId)} disabled={busy === entry.songId}>
                  <RotateCcwIcon size={14} /> Volver a recomendar
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.muted}>Ninguna. Usa «No recomendar» en el menú de una canción para que no te salga.</p>
      )}
    </section>
  );
}
