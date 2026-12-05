"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Gamepad2Icon, SearchIcon } from "lucide-react";
import { MUSIC_API_URL, getMediaUrl, radioGet, type ApiSong } from "@/lib/radioApi";
import { playRitmoSong, ritmoAdvancedHref, type RitmoSong } from "@/lib/ritmo/launch";
import styles from "./RitmoPage.module.scss";

const LIST_LIMIT = 80;

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function toRitmoSong(song: ApiSong): RitmoSong {
  return { id: song.id, name: song.name, url: song.url, iconUrl: song.iconUrl ?? null };
}

// Las canciones de YouTube no salen en /canciones: se piden por id.
async function lookupYoutubeSong(songId: string): Promise<RitmoSong | null> {
  const res = await fetch(`${MUSIC_API_URL}/youtube-tracks/lookup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ songIds: [songId] }),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { songs?: ApiSong[] };
  const song = data.songs?.find((item) => item.id === songId);
  return song ? toRitmoSong(song) : null;
}

export default function RitmoPage() {
  const router = useRouter();
  const params = useSearchParams();
  const selectedId = params.get("song") || "";

  const [songs, setSongs] = useState<RitmoSong[] | null>(null);
  const [listError, setListError] = useState("");
  // Resultado de buscar una cancion de YouTube por id (song null: no existe).
  const [lookup, setLookup] = useState<{ id: string; song: RitmoSong | null } | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    radioGet<ApiSong[]>("/canciones")
      .then((list) => {
        if (alive) setSongs(list.filter((song) => song.url).map(toRitmoSong));
      })
      .catch(() => {
        if (alive) setListError("No se pudo cargar el catálogo de canciones.");
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedId.startsWith("youtube:")) return;
    let alive = true;
    lookupYoutubeSong(selectedId)
      .then((song) => {
        if (alive) setLookup({ id: selectedId, song });
      })
      .catch(() => {
        if (alive) setLookup({ id: selectedId, song: null });
      });
    return () => {
      alive = false;
    };
  }, [selectedId]);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    if (lookup?.id === selectedId && lookup.song) return lookup.song;
    return songs?.find((song) => song.id === selectedId) ?? null;
  }, [selectedId, songs, lookup]);

  const filtered = useMemo(() => {
    if (!songs) return [];
    const words = normalize(query).split(/\s+/).filter(Boolean);
    const matches = words.length
      ? songs.filter((song) => {
          const name = normalize(song.name);
          return words.every((word) => name.includes(word));
        })
      : songs;
    return matches.slice(0, LIST_LIMIT);
  }, [songs, query]);

  const select = (song: RitmoSong) => {
    router.replace(ritmoAdvancedHref(song.id), { scroll: false });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.wordmark}>FARREO</span>
          <span className={styles.tag}>RITMO</span>
        </div>
        <p className={styles.lead}>
          Toca las notas al ritmo de cualquier canción de Farreo. La primera vez que alguien juega una canción, el
          servidor la analiza (unos minutos); después queda lista para todos.
        </p>
      </header>

      {selectedId ? (
        <section className={styles.selected} aria-label="Canción elegida">
          {selected ? (
            <>
              <div className={styles.disc} aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {selected.iconUrl ? <img src={getMediaUrl(selected.iconUrl)} alt="" /> : <span>F</span>}
              </div>
              <div className={styles.selectedText}>
                <span className={styles.kicker}>Canción elegida</span>
                <h2>{selected.name}</h2>
              </div>
              <button type="button" className={styles.play} onClick={() => playRitmoSong(selected)}>
                <span>JUGAR</span>
              </button>
            </>
          ) : (
            <p className={styles.muted}>
              {(selectedId.startsWith("youtube:") ? lookup?.id !== selectedId : !songs && !listError)
                ? "Buscando la canción…"
                : "No se encontró la canción."}
            </p>
          )}
        </section>
      ) : null}

      <section className={styles.catalog} aria-label="Elegir canción">
        <label className={styles.search}>
          <SearchIcon size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Busca una canción"
            aria-label="Buscar canción"
          />
        </label>

        {listError ? <p className={styles.error}>{listError}</p> : null}
        {!songs && !listError ? <p className={styles.muted}>Cargando canciones…</p> : null}
        {songs && filtered.length === 0 ? <p className={styles.muted}>Ninguna canción coincide.</p> : null}

        <ul className={styles.list}>
          {filtered.map((song) => (
            <li key={song.id} className={`${styles.row} ${song.id === selectedId ? styles.rowActive : ""}`}>
              <button
                type="button"
                className={styles.rowSelect}
                onClick={() => select(song)}
                onDoubleClick={() => playRitmoSong(song)}
              >
                <span className={styles.cover} aria-hidden="true">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {song.iconUrl ? <img src={getMediaUrl(song.iconUrl)} alt="" loading="lazy" /> : null}
                </span>
                <span className={styles.rowName}>{song.name}</span>
              </button>
              <button
                type="button"
                className={styles.rowPlay}
                aria-label={`Jugar ${song.name}`}
                title="Partida rápida"
                onClick={() => playRitmoSong(song)}
              >
                <Gamepad2Icon size={18} />
              </button>
            </li>
          ))}
        </ul>
        {songs && !query && songs.length > LIST_LIMIT ? (
          <p className={styles.muted}>Mostrando {LIST_LIMIT} de {songs.length}. Busca para encontrar el resto.</p>
        ) : null}
      </section>
    </div>
  );
}
