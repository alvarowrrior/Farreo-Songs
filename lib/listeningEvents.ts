"use client";

// Escuchas para las recomendaciones: cuanto tiempo suena de verdad cada
// cancion (no solo que se abrio). Se mide en tiempo real de reproduccion,
// se guarda en una cola local por usuario y se envia al servidor por lotes.
// Sin sesion no se envia nada.

import { auth } from "@/lib/firebase";
import { MUSIC_API_URL } from "@/lib/radioApi";

type ListenReason = "change" | "ended" | "close";

interface ListenEvent {
  id: string;
  songId: string;
  ms: number;
  durationMs: number;
  source: string;
  reason: ListenReason;
  at: number;
}

interface Session {
  uid: string;
  songId: string;
  source: string;
  durationMs: number;
  /** Tiempo de cancion ya contado (con la velocidad aplicada). */
  playedMs: number;
  playingSince: number | null;
  /** Velocidad (pitch): a 1,5× una cancion entera dura dos tercios. */
  rate: number;
  startedAt: number;
}

const QUEUE_PREFIX = "farreo-listen-queue-v1";
const OPEN_PREFIX = "farreo-listen-open-v1";
const MAX_QUEUE = 300;
const SEND_DELAY_MS = 4000;

let session: Session | null = null;
let sendTimer: number | null = null;
let sending = false;
let lastToken: { uid: string; token: string; at: number } | null = null;
let installed = false;

const queueKey = (uid: string) => `${QUEUE_PREFIX}:${uid}`;
const openKey = (uid: string) => `${OPEN_PREFIX}:${uid}`;
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function readQueue(uid: string): ListenEvent[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(queueKey(uid)) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeQueue(uid: string, events: ListenEvent[]) {
  try {
    if (events.length) window.localStorage.setItem(queueKey(uid), JSON.stringify(events.slice(-MAX_QUEUE)));
    else window.localStorage.removeItem(queueKey(uid));
  } catch {
    // Sin almacenamiento local: se pierde la escucha, nunca la reproduccion.
  }
}

const playedMs = (value: Session, now = Date.now()) => value.playedMs + (value.playingSince ? (now - value.playingSince) * value.rate : 0);

function toEvent(value: Session, reason: ListenReason, now = Date.now()): ListenEvent | null {
  // En segundo plano (movil) pueden sonar otras sin que la web se entere: el
  // tiempo de una cancion nunca pasa de lo que dura.
  const raw = playedMs(value, now);
  const ms = Math.round(value.durationMs > 0 ? Math.min(raw, value.durationMs) : raw);
  if (ms < 1000) return null;
  const ended = value.durationMs > 0 && ms >= value.durationMs * 0.9;
  return {
    id: newId(),
    songId: value.songId,
    ms,
    durationMs: Math.round(value.durationMs),
    source: value.source,
    reason: ended ? "ended" : reason,
    at: value.startedAt,
  };
}

function enqueue(uid: string, event: ListenEvent | null) {
  if (!event) return;
  writeQueue(uid, [...readQueue(uid), event]);
  scheduleSend();
}

function scheduleSend(delay = SEND_DELAY_MS) {
  if (typeof window === "undefined" || sendTimer !== null) return;
  sendTimer = window.setTimeout(() => {
    sendTimer = null;
    void send();
  }, delay);
}

async function send() {
  const user = auth?.currentUser;
  if (!user || sending) return;
  const events = readQueue(user.uid);
  if (!events.length) return;
  sending = true;
  try {
    const token = await user.getIdToken();
    lastToken = { uid: user.uid, token, at: Date.now() };
    const batch = events.slice(0, 50);
    const response = await fetch(`${MUSIC_API_URL}/me/listening`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ events: batch }),
    });
    if (response.ok || response.status === 400) {
      // Enviadas (o invalidas: no tiene sentido reintentarlas).
      const sent = new Set(batch.map((event) => event.id));
      writeQueue(user.uid, readQueue(user.uid).filter((event) => !sent.has(event.id)));
      if (events.length > batch.length) scheduleSend(500);
    } else {
      scheduleSend(60_000);
    }
  } catch {
    scheduleSend(60_000); // sin conexion: se reintenta mas tarde
  } finally {
    sending = false;
  }
}

/** Al cerrar: guarda la escucha a medias (sin esperar a nada) y prueba a enviarla. */
function persistOpenSession() {
  if (!session) return;
  try {
    window.localStorage.setItem(openKey(session.uid), JSON.stringify({ ...session, playedMs: playedMs(session), playingSince: null }));
  } catch {
    /* nada */
  }
  const uid = session.uid;
  const pending = readQueue(uid);
  if (!pending.length || !lastToken || lastToken.uid !== uid || Date.now() - lastToken.at > 45 * 60_000) return;
  try {
    void fetch(`${MUSIC_API_URL}/me/listening`, {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${lastToken.token}` },
      body: JSON.stringify({ events: pending.slice(0, 50) }),
    }).then((response) => {
      if (response.ok) {
        const sent = new Set(pending.slice(0, 50).map((event) => event.id));
        writeQueue(uid, readQueue(uid).filter((event) => !sent.has(event.id)));
      }
    }).catch(() => undefined);
  } catch {
    /* se envia en la proxima visita */
  }
}

/** Una escucha que quedo abierta al cerrar la app cuenta como «cerrada». */
function recoverOpenSession(uid: string) {
  try {
    const raw = window.localStorage.getItem(openKey(uid));
    if (!raw) return;
    window.localStorage.removeItem(openKey(uid));
    const value = JSON.parse(raw) as Session;
    if (value && value.uid === uid && typeof value.songId === "string") enqueue(uid, toEvent(value, "close"));
  } catch {
    /* nada */
  }
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("pagehide", persistOpenSession);
  window.addEventListener("pageshow", (event) => {
    // Volvio de la cache del navegador: la escucha sigue viva.
    if (event.persisted && session) {
      try {
        window.localStorage.removeItem(openKey(session.uid));
      } catch {
        /* nada */
      }
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      persistOpenSession();
      void send();
    } else if (session) {
      try {
        window.localStorage.removeItem(openKey(session.uid));
      } catch {
        /* nada */
      }
    }
  });
  const uid = auth?.currentUser?.uid;
  if (uid) {
    recoverOpenSession(uid);
    scheduleSend(2000);
  }
  auth?.onAuthStateChanged?.((user) => {
    if (!user) return;
    recoverOpenSession(user.uid);
    scheduleSend(2000);
  });
}

/**
 * Llamar cada vez que cambia lo que suena o si suena.
 * source: tipo de origen («private», «global», «album», «radio»…).
 */
export function trackPlayback(state: { songId: string | null | undefined; isPlaying: boolean; durationSeconds?: number | null; source?: string | null; rate?: number | null }) {
  if (typeof window === "undefined") return;
  install();
  const now = Date.now();
  const uid = auth?.currentUser?.uid || null;
  const songId = state.songId || null;

  // Otra cancion u otra cuenta: se cierra la escucha anterior.
  if (session && (session.songId !== songId || session.uid !== uid)) {
    enqueue(session.uid, toEvent(session, "change", now));
    try {
      window.localStorage.removeItem(openKey(session.uid));
    } catch {
      /* nada */
    }
    session = null;
  }
  if (!songId || !uid) return;

  const durationMs = Number(state.durationSeconds) > 0 ? Number(state.durationSeconds) * 1000 : 0;
  const rate = Number(state.rate) > 0 ? Math.min(4, Math.max(0.25, Number(state.rate))) : 1;
  if (!session) {
    session = {
      uid,
      songId,
      source: state.source || "other",
      durationMs,
      playedMs: 0,
      playingSince: state.isPlaying ? now : null,
      rate,
      startedAt: now,
    };
    return;
  }
  if (durationMs) session.durationMs = durationMs;
  // Lo sonado hasta ahora se cuenta con la velocidad que tenia.
  if (session.playingSince !== null && (!state.isPlaying || rate !== session.rate)) {
    session.playedMs += (now - session.playingSince) * session.rate;
    session.playingSince = state.isPlaying ? now : null;
  }
  session.rate = rate;
  if (state.isPlaying && session.playingSince === null) session.playingSince = now;
}
