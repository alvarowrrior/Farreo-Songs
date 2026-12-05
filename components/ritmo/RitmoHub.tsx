"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRightIcon,
  CrownIcon,
  DicesIcon,
  ListMusicIcon,
  LogInIcon,
  Music2Icon,
  TriangleAlertIcon,
  SkullIcon,
  UsersIcon,
} from "lucide-react";
import { getMediaUrl } from "@/lib/radioApi";
import { holdRitmoFocus, startRitmoRoom, type RitmoSong } from "@/lib/ritmo/launch";
import { createRitmoOnlineRoom, listRitmoRooms, ritmoRoomHref, type RitmoOpenRoom } from "@/lib/ritmo/online";
import { useFitHeight } from "@/lib/ritmo/useFitHeight";
import { useRitmoLibrary } from "@/lib/ritmo/useRitmoLibrary";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
import PixelHeart from "./PixelHeart";
import { difficultyLabel, prefsSummary, RitmoRules } from "./RitmoRules";
import { readQueue, RitmoCalibration, SyncButton, useRitmoPrefs } from "./RitmoShared";
import styles from "./RitmoPage.module.scss";
import hub from "./RitmoHub.module.scss";

const MOSAIC_ROWS = 3;
const MOSAIC_PER_ROW = 9;
const WEEK = ["L", "M", "X", "J", "V", "S", "D"];
const ROOMS_POLL_MS = 5000;

/** Salas abiertas, refrescadas cada pocos segundos mientras se ve la pagina.
 *  undefined: cargando; null: el servidor aun no tiene la ruta. */
function useOpenRooms() {
  const [rooms, setRooms] = useState<RitmoOpenRoom[] | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    let controller: AbortController | null = null;
    const load = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      controller?.abort();
      controller = new AbortController();
      listRitmoRooms(controller.signal)
        .then((next) => {
          if (!alive) return;
          setRooms(next);
          if (next !== null) timer = window.setTimeout(load, ROOMS_POLL_MS);
        })
        .catch((reason: unknown) => {
          if (!alive || (reason instanceof DOMException && reason.name === "AbortError")) return;
          setRooms((current) => current ?? []);
          timer = window.setTimeout(load, ROOMS_POLL_MS * 2);
        });
    };
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", load);
    };
  }, []);
  return rooms;
}

/** Portadas reales del catalogo, repartidas en filas para el mosaico. */
function mosaicRows(songs: RitmoSong[] | undefined) {
  const covers = (songs ?? []).filter((song) => song.iconUrl).map((song) => song.iconUrl as string);
  const total = MOSAIC_ROWS * MOSAIC_PER_ROW;
  if (!covers.length) return Array.from({ length: MOSAIC_ROWS }, () => Array<string | null>(MOSAIC_PER_ROW).fill(null));
  // Salto fijo para mezclar sin aleatoriedad (mismo mosaico en cada visita).
  const step = Math.max(1, Math.floor(covers.length / total));
  const picked = Array.from({ length: total }, (_, i) => covers[(i * step * 7 + i) % covers.length]);
  return Array.from({ length: MOSAIC_ROWS }, (_, row) => picked.slice(row * MOSAIC_PER_ROW, (row + 1) * MOSAIC_PER_ROW));
}

function createErrorMessage(message: string, noFail: boolean) {
  // Servidor sin actualizar: exige canciones al crear y al menos una vida.
  if (/al menos una canci/i.test(message)) {
    return "El servidor todavía no admite crear la sala vacía: hay que subir la versión nueva del backend.";
  }
  if (noFail && /vidas/i.test(message)) {
    return "El servidor todavía no admite salas «Sin muerte»: hay que subir la versión nueva del backend. Mientras, elige vidas.";
  }
  return message || "No se pudo crear la sala.";
}

/** Menu principal de Ritmo: elegir como jugar. */
export default function RitmoHub() {
  const router = useRouter();
  const user = useRitmoUser();
  const { catalog } = useRitmoLibrary();
  const pageRef = useRef<HTMLDivElement>(null);
  useFitHeight(pageRef);
  useEffect(() => holdRitmoFocus("room"), []);

  const { prefs, update, sync, setSync } = useRitmoPrefs();
  const [calibrating, setCalibrating] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [code, setCode] = useState("");
  const [queue, setQueue] = useState<RitmoSong[]>([]);
  const openRooms = useOpenRooms();

  useEffect(() => {
    const frame = requestAnimationFrame(() => setQueue(readQueue()));
    return () => cancelAnimationFrame(frame);
  }, []);

  const rows = useMemo(() => mosaicRows(catalog?.songs), [catalog]);

  const playRandom = () => {
    const pool = catalog?.songs ?? [];
    if (!pool.length) return;
    const song = pool[Math.floor(Math.random() * pool.length)];
    startRitmoRoom({
      title: song.name,
      songs: [{ ...song, rate: 1 }],
      difficulty: prefs.difficulty,
      noFail: prefs.noFail,
      lives: prefs.lives,
    });
  };

  // La sala nace vacia al pulsar (nunca al montar: Atras o el modo estricto
  // crearian salas de mas); las canciones se eligen juntos en el lobby.
  const createRoom = async () => {
    if (creating || !user) return;
    setCreating(true);
    setCreateError("");
    try {
      const room = await createRitmoOnlineRoom({
        songs: [],
        difficulty: prefs.difficulty,
        lives: prefs.noFail ? 0 : prefs.lives,
      });
      router.push(ritmoRoomHref(room.code));
    } catch (reason) {
      setCreateError(createErrorMessage(reason instanceof Error ? reason.message : "", prefs.noFail));
      setCreating(false);
    }
  };

  const joinRoom = (event: FormEvent) => {
    event.preventDefault();
    const clean = code.trim().toUpperCase();
    if (clean.length < 3) return;
    router.push(ritmoRoomHref(clean));
  };

  return (
    <div ref={pageRef} className={`${styles.page} ${styles.fit} ${hub.hub}`}>
      <header className={hub.head}>
        <div className={styles.brand}>
          <span className={styles.wordmark}>FARREO</span>
          <span className={styles.tag}>RITMO</span>
        </div>
        <p className={hub.ask}>¿A qué jugamos?</p>
        <SyncButton sync={sync} onClick={() => setCalibrating(true)} />
      </header>

      <div className={hub.grid}>
        {/* --- Cancion rapida --------------------------------------------- */}
        <section className={`${hub.card} ${hub.hero}`} aria-labelledby="ritmo-quick">
          <div className={hub.mosaic} aria-hidden="true">
            {rows.map((row, r) => (
              <div key={r} className={hub.mosaicRow} data-dir={r % 2 ? "right" : "left"}>
                {[...row, ...row].map((url, i) => (
                  <span key={i} className={hub.tile}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {url ? <img src={getMediaUrl(url)} alt="" loading="lazy" /> : <Music2Icon size={22} />}
                  </span>
                ))}
              </div>
            ))}
          </div>
          <div className={hub.heroBody}>
            <span className={hub.kicker}>Solo · una canción</span>
            <h2 id="ritmo-quick" className={hub.heroTitle}>
              Canción rápida
            </h2>
            <p className={hub.desc}>Eliges una canción, ajustas la dificultad y a jugar.</p>
            <div className={hub.heroActions}>
              <Link href="/ritmo?modo=cancion" className={`${styles.play} ${hub.cta}`}>
                <span>ELEGIR CANCIÓN</span>
              </Link>
              <button type="button" className={hub.ghost} onClick={playRandom} disabled={!catalog?.songs.length}>
                <DicesIcon size={17} aria-hidden="true" /> Una al azar
              </button>
            </div>
            <small className={hub.prefsLine}>{prefsSummary(prefs)}</small>
          </div>
        </section>

        {/* --- Maraton ------------------------------------------------------ */}
        <Link href="/ritmo?modo=lista" className={`${hub.card} ${hub.marathon}`}>
          <div className={hub.stack} aria-hidden="true">
            {[0, 1, 2].map((i) => {
              const song = queue[i];
              return (
                <span key={i} className={hub.stackRow} style={{ "--i": i } as CSSProperties}>
                  <span className={hub.stackCover}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {song?.iconUrl ? <img src={getMediaUrl(song.iconUrl)} alt="" /> : <ListMusicIcon size={14} />}
                  </span>
                  <span className={hub.stackName}>{song ? song.name : ""}</span>
                </span>
              );
            })}
          </div>
          <span className={hub.kicker}>Solo · varias canciones</span>
          <h2 className={hub.cardTitle}>Maratón</h2>
          <p className={hub.desc}>Encadena canciones, cambia su velocidad y guarda tu lista.</p>
          <span className={hub.foot}>
            {queue.length ? `Tu lista: ${queue.length} ${queue.length === 1 ? "canción" : "canciones"}` : "Empieza tu lista"}
            <ArrowRightIcon size={16} aria-hidden="true" />
          </span>
        </Link>

        {/* --- Sala con amigos ---------------------------------------------- */}
        <section className={`${hub.card} ${hub.party} ${styles.pills}`} aria-labelledby="ritmo-party">
          <span className={hub.partyIcon} aria-hidden="true">
            <UsersIcon size={22} />
          </span>
          <span className={hub.kicker}>Online</span>
          <h2 id="ritmo-party" className={hub.cardTitle}>
            Sala con amigos
          </h2>
          <p className={`${hub.desc} ${hub.partyDesc}`}>
            Se crea al momento. Comparte el enlace y elegid las canciones juntos en el lobby.
          </p>

          <div className={`${styles.rulesStack} ${hub.partyRules}`}>
            <RitmoRules prefs={prefs} onChange={update} online />
          </div>

          {user === null ? (
            <p className={styles.bannerNote}>
              <LogInIcon size={18} aria-hidden="true" />
              Inicia sesión para crear salas. Para unirte basta con el código.
            </p>
          ) : (
            <button
              type="button"
              className={`${styles.play} ${hub.cta} ${hub.partyCta}`}
              onClick={() => void createRoom()}
              disabled={!user || creating}
            >
              <span>{creating ? "CREANDO…" : "CREAR SALA"}</span>
            </button>
          )}
          {createError ? (
            <p className={styles.bannerError}>
              <TriangleAlertIcon size={18} aria-hidden="true" />
              {createError}
            </p>
          ) : null}

          {openRooms !== null ? (
            <div className={hub.rooms}>
              <span className={hub.joinLabel}>
                Salas abiertas
                {openRooms?.length ? <b>{openRooms.length}</b> : null}
              </span>
              {openRooms === undefined ? (
                <p className={hub.roomsEmpty}>Buscando salas…</p>
              ) : openRooms.length === 0 ? (
                <p className={hub.roomsEmpty}>Nadie está esperando ahora mismo. ¡Crea la primera!</p>
              ) : (
                <ul className={hub.roomList}>
                  {openRooms.map((room) => {
                    const full = room.players >= room.maxPlayers;
                    return (
                      <li key={room.code}>
                        <Link
                          href={ritmoRoomHref(room.code)}
                          className={hub.roomRow}
                          aria-disabled={full || undefined}
                          onClick={(event) => {
                            if (full) event.preventDefault();
                          }}
                        >
                          <span className={hub.roomCover} aria-hidden="true">
                            {room.cover ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={getMediaUrl(room.cover)} alt="" />
                            ) : (
                              <UsersIcon size={16} />
                            )}
                          </span>
                          <span className={hub.roomText}>
                            <strong>{room.title}</strong>
                            <small>
                              {difficultyLabel(room.settings.difficulty)} ·{" "}
                              {room.settings.lives > 0 ? (
                                <>
                                  <PixelHeart size={9} on /> {room.settings.lives}
                                </>
                              ) : (
                                <>
                                  <SkullIcon size={11} aria-hidden="true" /> Sin muerte
                                </>
                              )}{" "}
                              · {room.songs ? `${room.songs} ${room.songs === 1 ? "canción" : "canciones"}` : "sin canciones"}
                            </small>
                          </span>
                          <span className={hub.roomPlayers} data-full={full || undefined}>
                            <UsersIcon size={13} aria-hidden="true" />
                            {room.players}/{room.maxPlayers}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}

          <form className={hub.join} onSubmit={joinRoom}>
            {openRooms === null ? <span className={hub.joinLabel}>¿Tienes un código?</span> : null}
            <div className={hub.joinRow}>
              <input
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
                placeholder={openRooms === null ? "CÓDIGO" : "¿CÓDIGO?"}
                aria-label="Código de la sala"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" disabled={code.trim().length < 3}>
                Entrar
              </button>
            </div>
          </form>
        </section>

        {/* --- Proximamente --------------------------------------------------- */}
        <article className={`${hub.card} ${hub.soon} ${hub.daily}`}>
          <span className={hub.soonChip}>Próximamente</span>
          <div className={hub.visual} aria-hidden="true">
            <svg viewBox="0 0 64 64" className={hub.clock}>
              <circle cx="32" cy="32" r="27" className={hub.clockTrack} />
              <circle cx="32" cy="32" r="27" className={hub.clockArc} />
              <text x="32" y="37" textAnchor="middle">
                24h
              </text>
            </svg>
          </div>
          <h2 className={hub.cardTitle}>Reto diario</h2>
          <p className={hub.desc}>Una canción al día, igual para todos, con su propio ranking.</p>
        </article>

        <article className={`${hub.card} ${hub.soon} ${hub.weekly}`}>
          <span className={hub.soonChip}>Próximamente</span>
          <div className={`${hub.visual} ${hub.week}`} aria-hidden="true">
            {WEEK.map((day, i) => (
              <span key={day} style={{ "--d": i } as CSSProperties}>
                {day}
              </span>
            ))}
          </div>
          <h2 className={hub.cardTitle}>Reto semanal</h2>
          <p className={hub.desc}>Una tanda nueva cada semana. Vuelve, mejora y sube puestos.</p>
        </article>

        <article className={`${hub.card} ${hub.soon} ${hub.global}`}>
          <span className={hub.soonChip}>Próximamente</span>
          <div className={`${hub.visual} ${hub.podium}`} aria-hidden="true">
            <span data-place="2">2</span>
            <span data-place="1">
              <CrownIcon size={16} className={hub.crown} />1
            </span>
            <span data-place="3">3</span>
          </div>
          <h2 className={hub.cardTitle}>Ranking global</h2>
          <p className={hub.desc}>Los mejores de Farreo, con los puntos de todas sus partidas.</p>
        </article>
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
