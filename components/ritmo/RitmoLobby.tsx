"use client";

// /ritmo?sala=CODIGO: invitacion, lobby y clasificacion final de una sala
// online. Mientras se juega, RitmoOnlineGame ocupa la pantalla y se encarga
// de hablar con el servidor; aqui se sondea el resto del tiempo.
//
// En el lobby cualquiera de la sala monta la lista: anade canciones (con «+»
// o arrastrando), las reordena y cambia su velocidad. Los cambios se agrupan
// y se envian con la version de la lista para no pisar los de otro.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckIcon, CopyIcon, CrownIcon, GlobeIcon, LogOutIcon, SkullIcon, UserIcon } from "lucide-react";
import PixelHeart from "./PixelHeart";
import RitmoBoard from "./RitmoBoard";
import RitmoPlanner from "./RitmoPlanner";
import type { RevealEntry } from "./RitmoScoreReveal";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import { holdRitmoFocus, type RitmoSong } from "@/lib/ritmo/launch";
import { prefetchAudio } from "@/lib/ritmo/audioFetch";
import { computeAwards, mergeStats } from "@/lib/ritmo/stats";
import RitmoFinale, { type AwardCard, type FinalePlayer } from "./RitmoFinale";
import type { StatsRow } from "./RitmoStatsTable";
import { getMediaUrl } from "@/lib/radioApi";
import {
  advanceRitmoRoom,
  getRitmoRoom,
  joinRitmoRoom,
  leaveRitmoRoom,
  historyStats,
  ritmoRoomHref,
  updateRitmoRoomSongs,
  type RitmoOnlinePlayer,
  type RitmoOnlineRoom,
} from "@/lib/ritmo/online";
import { useFitHeight } from "@/lib/ritmo/useFitHeight";
import { useRitmoLibrary } from "@/lib/ritmo/useRitmoLibrary";
import { useRitmoUser } from "@/lib/ritmo/useRitmoUser";
import dynamic from "next/dynamic";
import styles from "./RitmoPage.module.scss";

// El motor y el canvas solo se descargan al jugar.
const RitmoOnlineGame = dynamic(() => import("./RitmoOnlineGame"), { ssr: false });

const DIFF_LABEL: Record<RitmoDifficulty, string> = { easy: "Fácil", normal: "Normal", hard: "Difícil" };
const NAME_KEY = "farreo-ritmo-nickname";
const LOBBY_POLL_MS = 1500;
const SAVE_DELAY_MS = 350;

type PublicPlayer = Pick<RitmoOnlinePlayer, "id" | "name" | "host"> & Partial<RitmoOnlinePlayer>;

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

/** Clasificacion final: los totales suben cancion a cancion. */
function finalEntries(room: RitmoOnlineRoom): RevealEntry[] {
  return room.players.map((p) => {
    let sum = 0;
    const steps = room.songs.map((_, i) => (sum += p.history?.[i]?.score ?? 0));
    const grades = (p.history ?? []).filter(Boolean).map((h) => h!.grade);
    const best = ["S", "A", "B", "C", "D", "F"].find((g) => grades.includes(g)) ?? null;
    return { id: p.id, name: p.name, me: p.id === room.me, steps: steps.length ? steps : [p.total ?? 0], badge: best };
  });
}

/** Pantalla final: podio, premios y estadisticas de toda la sala. */
function finaleData(room: RitmoOnlineRoom) {
  const merged = new Map(
    room.players.map((p) => [p.id, mergeStats((p.history ?? []).map(historyStats).filter((s) => s !== null))]),
  );
  const players: FinalePlayer[] = room.players.map((p) => {
    const grades = (p.history ?? []).filter(Boolean).map((h) => h!.grade);
    return {
      id: p.id,
      name: p.name,
      me: p.id === room.me,
      avatarUrl: p.avatar ?? null,
      total: p.total ?? 0,
      badge: ["S", "A", "B", "C", "D", "F"].find((g) => grades.includes(g)) ?? null,
      out: !(p.history ?? []).some(Boolean),
    };
  });
  const byId = new Map(players.map((p) => [p.id, p]));
  const awards: AwardCard[] = computeAwards(room.players.map((p) => ({ id: p.id, stats: merged.get(p.id) ?? null }))).map((a) => ({
    key: a.key,
    title: a.title,
    value: a.value,
    who: byId.get(a.winner)?.name ?? "—",
    avatarUrl: byId.get(a.winner)?.avatarUrl,
    me: a.winner === room.me,
    playful: a.playful,
  }));
  const statsRows: StatsRow[] = [...players]
    .sort((a, b) => b.total - a.total)
    .map((p, i) => ({
      id: p.id,
      name: p.name,
      sub: `${i + 1}º · ${p.total.toLocaleString("es-ES")} pts`,
      me: p.me,
      out: p.out,
      avatarUrl: p.avatarUrl,
      stats: merged.get(p.id) ?? null,
    }));
  return { players, awards, statsRows };
}

export default function RitmoLobby({ code }: { code: string }) {
  const router = useRouter();
  const user = useRitmoUser();
  const library = useRitmoLibrary();
  const pageRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<RitmoOnlineRoom | null>(null);
  const [gone, setGone] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [focus, setFocus] = useState<RitmoSong | null>(null);
  // Lista editada que aun no ha confirmado el servidor.
  const [draft, setDraft] = useState<RitmoSong[] | null>(null);
  const [saving, setSaving] = useState(false);
  // El audio necesita un gesto: tras recargar en mitad de una sala se pide un clic.
  const [activated, setActivated] = useState(true);

  const roomRef = useRef<RitmoOnlineRoom | null>(null);
  useEffect(() => {
    roomRef.current = room;
  }, [room]);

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

  // En el lobby ya se va bajando el audio de la primera cancion.
  const firstUrl = joined && room?.phase === "lobby" ? room.songs[0]?.url : undefined;
  useEffect(() => {
    if (firstUrl) prefetchAudio(getMediaUrl(firstUrl));
  }, [firstUrl]);
  useFitHeight(pageRef, Boolean(room) && !gone);

  // En /ritmo se quitan las barras de la derecha (el reproductor se queda).
  useEffect(() => holdRitmoFocus("room"), []);

  // Sondeo del lobby (durante la partida lo hace RitmoOnlineGame).
  useEffect(() => {
    if (gameActive) return;
    let alive = true;
    const load = async () => {
      try {
        const next = await getRitmoRoom(code);
        if (!alive) return;
        // Un sondeo que salio antes de guardar la lista no debe deshacerla.
        setRoom((current) =>
          current && typeof current.rev === "number" && typeof next.rev === "number" && next.rev < current.rev ? current : next,
        );
        setGone("");
        setError((current) => (current.startsWith("No se pudo conectar") ? "" : current));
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

  // --- Lista compartida ------------------------------------------------------

  const pendingRef = useRef<RitmoSong[] | null>(null);
  const timerRef = useRef(0);
  const inFlightRef = useRef(false);

  const flush = useCallback(async () => {
    const next = pendingRef.current;
    const current = roomRef.current;
    if (!next || !current) return;
    if (inFlightRef.current) {
      timerRef.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
      return;
    }
    pendingRef.current = null;
    inFlightRef.current = true;
    setSaving(true);
    try {
      const updated = await updateRitmoRoomSongs(
        code,
        current.rev ?? 0,
        next.map((song) => ({ id: song.id, rate: song.rate ?? 1 })),
      );
      roomRef.current = updated;
      setRoom(updated);
      if (!pendingRef.current) setDraft(null);
      // El servidor descarta sin error las que no se pueden jugar en una sala
      // (ocultas o ya borradas): se dice en vez de hacerlas desaparecer.
      const kept = new Set(updated.songs.map((song) => song.id));
      const dropped = next.filter((song) => !kept.has(song.id));
      if (dropped.length) {
        setError(
          dropped.length === 1
            ? `«${dropped[0].name}» no se ha podido añadir: está oculta (solo un admin puede ponerla) o ya no existe.`
            : `${dropped.length} canciones no se han podido añadir: están ocultas (solo un admin puede ponerlas) o ya no existen.`,
        );
      }
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      setError(
        status === 404
          ? "Este servidor aún no permite cambiar la lista de una sala."
          : errorMessage(reason, "No se pudo guardar la lista."),
      );
      pendingRef.current = null;
      setDraft(null);
      getRitmoRoom(code).then(setRoom, () => undefined);
    } finally {
      inFlightRef.current = false;
      setSaving(false);
    }
  }, [code]);

  const changeSongs = (next: RitmoSong[]) => {
    setError("");
    setDraft(next);
    pendingRef.current = next;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  };

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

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

  const ended = room?.phase === "ended";
  const reveal = useMemo(() => (room && ended ? finalEntries(room) : []), [room, ended]);
  const finale = useMemo(() => (room && ended ? finaleData(room) : null), [room, ended]);

  if (gone) {
    return (
      <div className={styles.page}>
        <section className={`${styles.room} ${styles.lobbyNarrow}`}>
          <h2 className={styles.roomTitle}>Sala {code}</h2>
          <p className={styles.lead}>{gone}</p>
          <Link href="/ritmo" className={styles.linkBtn}>
            Volver al menú
          </Link>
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
  const songs: RitmoSong[] = draft ?? room.songs;
  const canEdit = joined && room.phase === "lobby";
  const focusSong = (focus && songs.find((s) => s.id === focus.id)) ?? songs[0] ?? null;

  const playersBlock = (
    <div className={styles.asideBlock}>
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
              <span className={styles.badge}>
                <CrownIcon size={13} /> Anfitrión
              </span>
            ) : p.guest ? (
              <span className={styles.badge}>Invitado</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div ref={pageRef} className={`${styles.page} ${styles.fit}`}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.wordmark}>FARREO</span>
          <span className={styles.tag}>ONLINE</span>
        </div>

        <div className={styles.lobbyInfo}>
          <span className={styles.lobbyCode} title="Código de la sala">
            {room.code}
          </span>
          <span className={styles.lobbyTitle}>{room.title}</span>
          <span className={styles.lobbyChips}>
            <span>{DIFF_LABEL[room.settings.difficulty]}</span>
            <span>
              {room.settings.lives > 0 ? (
                <>
                  <PixelHeart size={12} /> {room.settings.lives}
                </>
              ) : (
                <>
                  <SkullIcon size={12} aria-hidden="true" /> Sin muerte
                </>
              )}
            </span>
          </span>
        </div>

        <div className={styles.playRow}>
          {!joined ? (
            <>
              {user ? null : (
                <input
                  className={styles.input}
                  value={name}
                  maxLength={24}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Tu apodo"
                  aria-label="Tu apodo"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && name.trim().length >= 2) void join();
                  }}
                />
              )}
              <button
                type="button"
                className={styles.play}
                onClick={() => void join()}
                disabled={busy || user === undefined || (!user && name.trim().length < 2) || ended}
              >
                <span>{ended ? "TERMINADA" : "UNIRME"}</span>
              </button>
            </>
          ) : ended ? (
            <Link href="/ritmo" className={styles.linkBtn}>
              Volver al menú
            </Link>
          ) : room.phase === "lobby" ? (
            <>
              <button type="button" className={styles.shareBtn} onClick={() => void copyLink()}>
                {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
                {copied ? "Copiado" : "Invitar"}
              </button>
              {isHost ? (
                <button type="button" className={styles.play} onClick={() => void start()} disabled={busy || songs.length === 0 || saving}>
                  <span>EMPEZAR</span>
                </button>
              ) : (
                <span className={styles.hint}>Esperando al anfitrión…</span>
              )}
            </>
          ) : !activated ? (
            <button type="button" className={styles.play} onClick={() => setActivated(true)}>
              <span>VOLVER</span>
            </button>
          ) : null}
          {joined ? (
            <button type="button" className={styles.leaveIcon} onClick={() => void leave()} aria-label="Salir de la sala" data-tip="Salir de la sala" data-tip-end>
              <LogOutIcon size={16} />
            </button>
          ) : null}
        </div>
      </header>

      {!joined && !user ? (
        <p className={styles.bannerNote}>Como invitado juegas igual, pero tus puntos no entran en la clasificación.</p>
      ) : null}
      {error ? <p className={styles.bannerError}>{error}</p> : null}

      <div className={styles.body}>
        {ended ? (
          <div className={styles.endGrid}>
            {finale ? (
              <RitmoFinale
                kicker="SALA TERMINADA"
                title={room.title}
                players={finale.players}
                reveal={{
                  title: "Clasificación final",
                  entries: reveal,
                  stepLabels: room.songs.map((s, i) => `${i + 1}. ${s.name}`),
                  countMs: Math.max(3200, Math.min(9000, room.songs.length * 1400)),
                }}
                awards={finale.awards}
                statsRows={finale.statsRows}
                statsTitle={`Estadísticas · ${room.songs.length} ${room.songs.length === 1 ? "canción" : "canciones"}`}
                hideLives={room.settings.lives === 0}
                actions={
                  <Link href="/ritmo" className={styles.linkBtn}>
                    Volver al menú
                  </Link>
                }
              />
            ) : null}
          </div>
        ) : (
          <RitmoPlanner
            library={library}
            songs={songs}
            onChange={canEdit ? changeSongs : undefined}
            saving={saving}
            queueTitle="Canciones"
            focusId={focusSong?.id ?? null}
            onFocusSong={setFocus}
            aside={{
              label: "Sala",
              content: (
                <>
                  {playersBlock}
                  {focusSong ? (
                    <div className={styles.asideBlock}>
                      <h3 className={styles.sectionTitle}>Clasificación · {focusSong.name}</h3>
                      <RitmoBoard
                        key={`${focusSong.id}:${room.settings.difficulty}`}
                        songId={focusSong.id}
                        difficulty={room.settings.difficulty}
                        className={styles.flatBoard}
                      />
                    </div>
                  ) : null}
                </>
              ),
            }}
          />
        )}
      </div>

      {gameActive && activated && room ? (
        <RitmoOnlineGame room={room} onRoom={setRoom} onLeave={() => void leave()} onGone={setGone} />
      ) : null}
    </div>
  );
}
