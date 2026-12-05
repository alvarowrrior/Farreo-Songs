"use client";

// /ritmo?sala=CODIGO: invitacion, lobby y clasificacion final de una sala
// online. Mientras se juega, RitmoOnlineGame ocupa la pantalla y se encarga
// de hablar con el servidor; aqui se sondea el resto del tiempo.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckIcon, CopyIcon, CrownIcon, GlobeIcon, HeartIcon, LogOutIcon, Music2Icon, UserIcon } from "lucide-react";
import { getMediaUrl } from "@/lib/radioApi";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import { holdRitmoFocus } from "@/lib/ritmo/launch";
import {
  advanceRitmoRoom,
  getRitmoRoom,
  joinRitmoRoom,
  leaveRitmoRoom,
  ritmoRoomHref,
  type RitmoOnlineRoom,
} from "@/lib/ritmo/online";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
import dynamic from "next/dynamic";
import styles from "./RitmoPage.module.scss";

// El motor y el canvas solo se descargan al jugar.
const RitmoOnlineGame = dynamic(() => import("./RitmoOnlineGame"), { ssr: false });

const DIFF_LABEL: Record<RitmoDifficulty, string> = { easy: "Fácil", normal: "Normal", hard: "Difícil" };
const NAME_KEY = "farreo-ritmo-nickname";
const LOBBY_POLL_MS = 1500;

type PublicPlayer = { id: string; name: string; host: boolean; guest?: boolean; connected?: boolean };

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

export default function RitmoLobby({ code }: { code: string }) {
  const router = useRouter();
  const user = useRitmoUser();
  const [room, setRoom] = useState<RitmoOnlineRoom | null>(null);
  const [gone, setGone] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // El audio necesita un gesto: tras recargar en mitad de una sala se pide un clic.
  const [activated, setActivated] = useState(true);

  useEffect(() => {
    try {
      setName(localStorage.getItem(NAME_KEY) || "");
    } catch {
      /* sin almacenamiento */
    }
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    if (activation && !activation.hasBeenActive) setActivated(false);
  }, []);

  const joined = Boolean(room?.me);
  const gameActive = joined && room !== null && ["loading", "playing", "results"].includes(room.phase);

  // Dentro de la sala se quitan las barras de la derecha (el reproductor se queda).
  useEffect(() => {
    if (!joined) return;
    return holdRitmoFocus("room");
  }, [joined]);

  // Sondeo del lobby (durante la partida lo hace RitmoOnlineGame).
  useEffect(() => {
    if (gameActive) return;
    let alive = true;
    const load = async () => {
      try {
        const next = await getRitmoRoom(code);
        if (!alive) return;
        setRoom(next);
        setGone("");
        setError("");
      } catch (reason) {
        if (!alive) return;
        const status = (reason as { status?: number }).status;
        if (status === 404 || status === 410) setGone(errorMessage(reason, "La sala ya no existe."));
        else setError(errorMessage(reason, "No se pudo conectar con la sala."));
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), LOBBY_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [code, gameActive]);

  const join = async () => {
    setBusy(true);
    setError("");
    setActivated(true);
    try {
      if (!user) localStorage.setItem(NAME_KEY, name.trim());
      setRoom(await joinRitmoRoom(code, user ? undefined : name.trim()));
    } catch (reason) {
      setError(errorMessage(reason, "No se pudo entrar en la sala."));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    setActivated(true);
    try {
      setRoom(await advanceRitmoRoom(code));
    } catch (reason) {
      setError(errorMessage(reason, "No se pudo empezar."));
    } finally {
      setBusy(false);
    }
  };

  const leave = useCallback(async () => {
    await leaveRitmoRoom(code);
    router.push("/ritmo");
  }, [code, router]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${ritmoRoomHref(code)}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* sin portapapeles */
    }
  };

  if (gone) {
    return (
      <div className={styles.page}>
        <section className={`${styles.room} ${styles.lobbyNarrow}`}>
          <h2 className={styles.roomTitle}>Sala {code}</h2>
          <p className={styles.lead}>{gone}</p>
          <Link href="/ritmo" className={styles.linkBtn}>Crear otra sala</Link>
        </section>
      </div>
    );
  }

  if (!room) {
    return (
      <div className={styles.page}>
        <p className={styles.muted}>{error || "Buscando la sala…"}</p>
      </div>
    );
  }

  const players: PublicPlayer[] = room.players;
  const isHost = joined && room.me === room.hostId;
  const ended = room.phase === "ended";
  const standings = ended ? [...room.players].sort((a, b) => (b.total ?? 0) - (a.total ?? 0)) : [];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.wordmark}>FARREO</span>
          <span className={styles.tag}>RITMO ONLINE</span>
        </div>
      </header>

      <div className={styles.layout}>
        <section className={styles.room} aria-label="Sala online">
          <div className={styles.lobbyHead}>
            <span className={styles.paramLabel}>Sala</span>
            <strong className={styles.lobbyCode}>{room.code}</strong>
          </div>
          <h2 className={styles.roomTitle}>{room.title}</h2>
          <div className={styles.lobbyChips}>
            <span>{DIFF_LABEL[room.settings.difficulty]}</span>
            <span>
              <HeartIcon size={13} aria-hidden="true" /> {room.settings.lives} {room.settings.lives === 1 ? "vida" : "vidas"}
            </span>
            <span>{room.songs.length} {room.songs.length === 1 ? "canción" : "canciones"}</span>
          </div>

          {!joined ? (
            <div className={styles.param}>
              {user ? (
                <p className={styles.hint}>Entrarás como {user.displayName || user.email}.</p>
              ) : (
                <>
                  <span className={styles.paramLabel}>Tu apodo</span>
                  <input
                    className={styles.input}
                    value={name}
                    maxLength={24}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Cómo te verán los demás"
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && name.trim().length >= 2) void join();
                    }}
                  />
                  <small className={styles.hint}>Como invitado juegas igual, pero tus puntos no entran en la clasificación.</small>
                </>
              )}
              <button
                type="button"
                className={styles.play}
                onClick={() => void join()}
                disabled={busy || user === undefined || (!user && name.trim().length < 2) || ended}
              >
                <span>{ended ? "TERMINADA" : "UNIRME"}</span>
              </button>
            </div>
          ) : ended ? null : room.phase === "lobby" ? (
            <>
              <button type="button" className={styles.shareBtn} onClick={() => void copyLink()}>
                {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
                {copied ? "Enlace copiado" : "Copiar enlace de invitación"}
              </button>
              {isHost ? (
                <button type="button" className={styles.play} onClick={() => void start()} disabled={busy}>
                  <span>EMPEZAR</span>
                </button>
              ) : (
                <p className={styles.hint}>Esperando a que el anfitrión empiece la partida…</p>
              )}
            </>
          ) : !activated ? (
            <button type="button" className={styles.play} onClick={() => setActivated(true)}>
              <span>VOLVER A LA PARTIDA</span>
            </button>
          ) : null}

          {error ? <p className={styles.error}>{error}</p> : null}

          {joined ? (
            <button type="button" className={styles.leaveBtn} onClick={() => void leave()}>
              <LogOutIcon size={15} /> Salir de la sala
            </button>
          ) : null}
        </section>

        <section className={styles.picker} aria-label="Jugadores y canciones">
          {ended ? (
            <>
              <h3 className={styles.sectionTitle}>Clasificación final</h3>
              <ol className={styles.standings}>
                {standings.map((p, i) => (
                  <li key={p.id} data-me={p.id === room.me || undefined}>
                    <span className={styles.standingPos}>{i + 1}</span>
                    <span className={styles.rowName}>{p.name}</span>
                    <span className={styles.standingGrades}>
                      {(p.history ?? []).map((h, k) => (
                        <b key={k} data-grade={h?.grade ?? "—"}>{h?.grade ?? "—"}</b>
                      ))}
                    </span>
                    <strong>{(p.total ?? 0).toLocaleString("es-ES")}</strong>
                  </li>
                ))}
              </ol>
              <Link href="/ritmo" className={styles.linkBtn}>Crear otra sala</Link>
            </>
          ) : (
            <>
              <h3 className={styles.sectionTitle}>Jugadores ({players.length})</h3>
              <ul className={styles.list}>
                {players.map((p) => (
                  <li key={p.id} className={styles.playerRow} data-off={p.connected === false || undefined}>
                    <span className={styles.cover} aria-hidden="true">
                      {p.guest ? <UserIcon size={18} /> : <GlobeIcon size={18} />}
                    </span>
                    <span className={styles.rowName}>
                      {p.name}
                      {p.id === room.me ? " (tú)" : ""}
                    </span>
                    {p.host ? (
                      <span className={styles.badge}><CrownIcon size={13} /> Anfitrión</span>
                    ) : p.guest ? (
                      <span className={styles.badge}>Invitado</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3 className={styles.sectionTitle}>Canciones</h3>
          <ol className={styles.list}>
            {room.songs.map((song, i) => (
              <li key={`${song.id}:${i}`} className={styles.playerRow}>
                <span className={styles.cover} aria-hidden="true">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {song.iconUrl ? <img src={getMediaUrl(song.iconUrl)} alt="" loading="lazy" /> : <Music2Icon size={18} />}
                </span>
                <span className={styles.rowName}>{i + 1}. {song.name}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {gameActive && activated && room ? (
        <RitmoOnlineGame room={room} onRoom={setRoom} onLeave={() => void leave()} onGone={setGone} />
      ) : null}
    </div>
  );
}
