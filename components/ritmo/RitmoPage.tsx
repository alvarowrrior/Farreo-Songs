"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import { CheckIcon, Disc3Icon, GlobeIcon, ListMusicIcon, Music2Icon, SearchIcon, UserIcon } from "lucide-react";
import { auth } from "@/lib/firebase";
import { getMediaUrl } from "@/lib/radioApi";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import { startRitmoRoom, type RitmoSong } from "@/lib/ritmo/launch";
import { createRitmoOnlineRoom, ritmoRoomHref } from "@/lib/ritmo/online";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
import {
  listRitmoCollections,
  loadRitmoCatalog,
  resolveRitmoCollection,
  toVisibleSongs,
  type RitmoCatalog,
  type RitmoCollection,
} from "@/lib/ritmo/sources";
import RitmoBoard from "./RitmoBoard";
import RitmoLobby from "./RitmoLobby";
import styles from "./RitmoPage.module.scss";

const LIST_LIMIT = 80;
const ROOM_KEY = "farreo-ritmo-room-v1";

type SourceTab = "song" | "playlist" | "album";
type Selection = { kind: "song"; song: RitmoSong } | { kind: "collection"; collection: RitmoCollection };

const TABS: { value: SourceTab; label: string; icon: typeof Music2Icon }[] = [
  { value: "song", label: "Canción", icon: Music2Icon },
  { value: "playlist", label: "Playlist", icon: ListMusicIcon },
  { value: "album", label: "Álbum", icon: Disc3Icon },
];
const DIFFICULTIES: { value: RitmoDifficulty; label: string }[] = [
  { value: "easy", label: "Fácil" },
  { value: "normal", label: "Normal" },
  { value: "hard", label: "Difícil" },
];

const LIVES = [1, 2, 3, 5];

interface RoomPrefs {
  difficulty: RitmoDifficulty;
  noFail: boolean;
  shuffle: boolean;
  online: boolean;
  lives: number;
}

const DEFAULT_PREFS: RoomPrefs = { difficulty: "normal", noFail: false, shuffle: false, online: false, lives: 3 };

function readPrefs(): RoomPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(ROOM_KEY) || "{}");
    return {
      difficulty: ["easy", "normal", "hard"].includes(saved.difficulty) ? saved.difficulty : "normal",
      noFail: saved.noFail === true,
      shuffle: saved.shuffle === true,
      online: saved.online === true,
      lives: LIVES.includes(saved.lives) ? saved.lives : 3,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function matches(name: string, query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const target = normalize(name);
  return words.every((word) => target.includes(word));
}

function shuffled<T>(list: T[]) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function collectionLabel(collection: RitmoCollection) {
  if (collection.kind === "album") return "Álbum";
  return collection.kind === "private" ? "Tu playlist" : "Playlist global";
}

export default function RitmoPage() {
  const params = useSearchParams();
  const roomCode = (params.get("sala") || "").trim().toUpperCase();
  // ?sala=CODIGO: lobby de una sala online.
  if (roomCode) return <RitmoLobby key={roomCode} code={roomCode} />;
  return <RoomCreator songParam={params.get("song") || ""} />;
}

function RoomCreator({ songParam }: { songParam: string }) {
  const router = useRouter();
  const user = useRitmoUser();
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const [catalog, setCatalog] = useState<RitmoCatalog | null>(null);
  const [collections, setCollections] = useState<RitmoCollection[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<SourceTab>("song");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  // Canciones de la seleccion ya filtradas (null mientras se cargan).
  const [roomSongs, setRoomSongs] = useState<{ key: string; songs: RitmoSong[]; error?: string } | null>(null);
  const [prefs, setPrefs] = useState<RoomPrefs>(DEFAULT_PREFS);

  useEffect(() => {
    // localStorage solo existe en el cliente.
    setPrefs(readPrefs());
  }, []);

  // Catalogo y colecciones dependen de la sesion: se recargan al cambiar.
  useEffect(() => {
    let alive = true;
    let request = 0;
    const load = (uid: string | null) => {
      const current = ++request;
      Promise.all([loadRitmoCatalog(), listRitmoCollections(uid)])
        .then(([nextCatalog, nextCollections]) => {
          if (!alive || current !== request) return;
          setCatalog(nextCatalog);
          setCollections(nextCollections);
          setLoadError("");
        })
        .catch(() => {
          if (alive && current === request) setLoadError("No se pudo cargar el catálogo de canciones.");
        });
    };
    const unsubscribe = auth ? onAuthStateChanged(auth, (user) => load(user?.uid ?? null)) : (load(null), undefined);
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  // ?song=… (desde «Modo avanzado») preselecciona esa cancion.
  const appliedParamRef = useRef("");
  useEffect(() => {
    if (!songParam || !catalog || appliedParamRef.current === songParam) return;
    appliedParamRef.current = songParam;
    let alive = true;
    toVisibleSongs([songParam], catalog)
      .then(([song]) => {
        if (!alive || !song) return;
        setTab("song");
        setSelection({ kind: "song", song });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [songParam, catalog]);

  const selectionKey = selection
    ? selection.kind === "song"
      ? `song:${selection.song.id}`
      : `${selection.collection.kind}:${selection.collection.id}`
    : "";

  // Al elegir una playlist o album se cargan sus canciones visibles.
  useEffect(() => {
    if (!selection || selection.kind !== "collection" || !catalog) return;
    let alive = true;
    const key = selectionKey;
    resolveRitmoCollection(selection.collection, catalog)
      .then((songs) => {
        if (alive) setRoomSongs({ key, songs });
      })
      .catch((reason: unknown) => {
        if (alive) setRoomSongs({ key, songs: [], error: reason instanceof Error ? reason.message : "No se pudo cargar." });
      });
    return () => {
      alive = false;
    };
  }, [selection, selectionKey, catalog]);

  const songsForRoom: RitmoSong[] | null = !selection
    ? null
    : selection.kind === "song"
      ? [selection.song]
      : roomSongs?.key === selectionKey
        ? roomSongs.songs
        : null;
  const collectionError = selection?.kind === "collection" && roomSongs?.key === selectionKey ? roomSongs.error : undefined;

  const songOptions = useMemo(() => {
    if (!catalog) return [];
    return (query ? catalog.songs.filter((song) => matches(song.name, query)) : catalog.songs).slice(0, LIST_LIMIT);
  }, [catalog, query]);

  const collectionOptions = useMemo(() => {
    if (!collections) return [];
    const wanted = tab === "album" ? ["album"] : ["private", "global"];
    return collections
      .filter((item) => wanted.includes(item.kind) && item.count > 0)
      .filter((item) => !query || matches(item.name, query));
  }, [collections, query, tab]);

  const updatePrefs = (patch: Partial<RoomPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    try {
      localStorage.setItem(ROOM_KEY, JSON.stringify(next));
    } catch {
      /* sin almacenamiento */
    }
  };

  const start = async () => {
    if (!selection || !songsForRoom?.length || creating) return;
    const isCollection = selection.kind === "collection";
    const title = isCollection ? selection.collection.name : selection.song.name;
    const songs = isCollection && prefs.shuffle ? shuffled(songsForRoom) : songsForRoom;
    if (!prefs.online) {
      startRitmoRoom({ title, songs, difficulty: prefs.difficulty, noFail: prefs.noFail });
      return;
    }
    setCreating(true);
    setCreateError("");
    try {
      const room = await createRitmoOnlineRoom({
        title,
        songIds: songs.map((song) => song.id),
        difficulty: prefs.difficulty,
        lives: prefs.lives,
      });
      router.push(ritmoRoomHref(room.code));
    } catch (reason) {
      setCreateError(reason instanceof Error ? reason.message : "No se pudo crear la sala.");
      setCreating(false);
    }
  };

  const changeTab = (next: SourceTab) => {
    setTab(next);
    setQuery("");
  };

  const selectedCover = selection?.kind === "song" ? selection.song.iconUrl : selection?.collection.iconUrl;
  const loading = !catalog && !loadError;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.wordmark}>FARREO</span>
          <span className={styles.tag}>RITMO</span>
        </div>
        <p className={styles.lead}>
          Crea una sala, elige qué suena y juega. La primera vez que alguien juega una canción, el servidor la analiza
          (unos minutos); después queda lista para todos.
        </p>
      </header>

      <div className={styles.layout}>
        <section className={styles.room} aria-label="Nueva sala">
          <h2 className={styles.roomTitle}>Nueva sala</h2>

          <div className={styles.param}>
            <span className={styles.paramLabel}>Modo</span>
            <div className={styles.seg} role="radiogroup" aria-label="Modo">
              {([
                [false, "Solo", UserIcon],
                [true, "Online", GlobeIcon],
              ] as const).map(([value, label, Icon]) => (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={prefs.online === value}
                  className={prefs.online === value ? styles.segActive : undefined}
                  onClick={() => updatePrefs({ online: value })}
                >
                  <Icon size={15} aria-hidden="true" /> {label}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.param}>
            <span className={styles.paramLabel}>Música</span>
            <div className={styles.picked}>
              <span className={styles.pickedCover} aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {selectedCover ? <img src={getMediaUrl(selectedCover)} alt="" /> : <Music2Icon size={20} />}
              </span>
              {selection ? (
                <span className={styles.pickedText}>
                  <strong>{selection.kind === "song" ? selection.song.name : selection.collection.name}</strong>
                  <small>
                    {selection.kind === "song"
                      ? "Canción"
                      : `${collectionLabel(selection.collection)} · ${
                          songsForRoom ? `${songsForRoom.length} canciones` : "cargando…"
                        }`}
                  </small>
                </span>
              ) : (
                <span className={styles.pickedText}>
                  <strong className={styles.pickedEmpty}>Sin elegir</strong>
                  <small>Elige una canción, playlist o álbum en la lista.</small>
                </span>
              )}
            </div>
            {collectionError ? <p className={styles.error}>{collectionError}</p> : null}
            {selection?.kind === "collection" && songsForRoom && songsForRoom.length === 0 && !collectionError ? (
              <p className={styles.error}>No hay canciones que puedas jugar en esta lista.</p>
            ) : null}
          </div>

          {selection?.kind === "collection" ? (
            <div className={styles.param}>
              <span className={styles.paramLabel}>Orden</span>
              <div className={styles.seg} role="radiogroup" aria-label="Orden">
                {([
                  [false, "En orden"],
                  [true, "Aleatorio"],
                ] as const).map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={prefs.shuffle === value}
                    className={prefs.shuffle === value ? styles.segActive : undefined}
                    onClick={() => updatePrefs({ shuffle: value })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className={styles.param}>
            <span className={styles.paramLabel}>Dificultad</span>
            <div className={styles.seg} role="radiogroup" aria-label="Dificultad">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  role="radio"
                  aria-checked={prefs.difficulty === d.value}
                  className={prefs.difficulty === d.value ? styles.segActive : undefined}
                  onClick={() => updatePrefs({ difficulty: d.value })}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {prefs.online ? (
            <div className={styles.param}>
              <span className={styles.paramLabel}>Vidas</span>
              <div className={styles.seg} role="radiogroup" aria-label="Vidas">
                {LIVES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={prefs.lives === value}
                    className={prefs.lives === value ? styles.segActive : undefined}
                    onClick={() => updatePrefs({ lives: value })}
                  >
                    {value}
                  </button>
                ))}
              </div>
              <small className={styles.hint}>
                Al vaciarse la barra pierdes una vida y sigues. Sin vidas quedas eliminado y miras al resto.
              </small>
            </div>
          ) : (
          <label className={styles.toggle}>
            <input type="checkbox" checked={prefs.noFail} onChange={(e) => updatePrefs({ noFail: e.target.checked })} />
            <span className={styles.toggleSwitch} aria-hidden="true" />
            <span className={styles.toggleText}>
              <strong>Sin muerte</strong>
              <small>
                {prefs.noFail ? "Se juegan todas las canciones aunque te quedes sin vida." : "Si te quedas sin vida, la sala termina."}
              </small>
            </span>
          </label>
          )}

          <button
            type="button"
            className={styles.play}
            onClick={() => void start()}
            disabled={!songsForRoom?.length || creating || (prefs.online && !user)}
          >
            <span>{prefs.online ? (creating ? "CREANDO…" : "CREAR SALA") : "EMPEZAR"}</span>
          </button>
          {prefs.online && user === null ? (
            <p className={styles.muted}>Inicia sesión para crear una sala online. Para unirse basta con el enlace.</p>
          ) : null}
          {createError ? <p className={styles.error}>{createError}</p> : null}

          {selection?.kind === "song" ? (
            <RitmoBoard key={`${selection.song.id}:${prefs.difficulty}`} songId={selection.song.id} difficulty={prefs.difficulty} className={styles.roomBoard} />
          ) : null}
        </section>

        <section className={styles.picker} aria-label="Elegir música">
          <div className={styles.tabs} role="tablist">
            {TABS.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className={tab === value ? styles.tabActive : undefined}
                onClick={() => changeTab(value)}
              >
                <Icon size={16} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>

          <label className={styles.search}>
            <SearchIcon size={18} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tab === "song" ? "Busca una canción" : tab === "album" ? "Busca un álbum" : "Busca una playlist"}
              aria-label="Buscar"
            />
          </label>

          {loadError ? <p className={styles.error}>{loadError}</p> : null}
          {loading ? <p className={styles.muted}>Cargando…</p> : null}

          <ul className={styles.list}>
            {tab === "song"
              ? songOptions.map((song) => {
                  const active = selectionKey === `song:${song.id}`;
                  return (
                    <li key={song.id}>
                      <button
                        type="button"
                        className={`${styles.row} ${active ? styles.rowActive : ""}`}
                        aria-pressed={active}
                        onClick={() => setSelection({ kind: "song", song })}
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
                })
              : collectionOptions.map((item) => {
                  const key = `${item.kind}:${item.id}`;
                  const active = selectionKey === key;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        className={`${styles.row} ${active ? styles.rowActive : ""}`}
                        aria-pressed={active}
                        onClick={() => setSelection({ kind: "collection", collection: item })}
                      >
                        <span className={styles.cover} aria-hidden="true">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {item.iconUrl ? <img src={getMediaUrl(item.iconUrl)} alt="" loading="lazy" /> : null}
                        </span>
                        <span className={styles.rowText}>
                          <span className={styles.rowName}>{item.name}</span>
                          <small>{collectionLabel(item)} · {item.count} canciones</small>
                        </span>
                        {active ? <CheckIcon size={18} className={styles.rowCheck} aria-hidden="true" /> : null}
                      </button>
                    </li>
                  );
                })}
          </ul>

          {!loading && tab !== "song" && collections && collectionOptions.length === 0 ? (
            <p className={styles.muted}>{query ? "Nada coincide con la búsqueda." : "No hay nada aquí todavía."}</p>
          ) : null}
          {!loading && tab === "song" && catalog && songOptions.length === 0 ? (
            <p className={styles.muted}>Ninguna canción coincide.</p>
          ) : null}
          {tab === "song" && catalog && !query && catalog.songs.length > LIST_LIMIT ? (
            <p className={styles.muted}>Mostrando {LIST_LIMIT} de {catalog.songs.length}. Busca para encontrar el resto.</p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
