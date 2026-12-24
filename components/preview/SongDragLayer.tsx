"use client";

// El gesto de arrastrar una canción hasta una cola (lib/songDrag.ts), de principio a fin.

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import SongArtwork from "@/components/SongArtwork";
import { showDownloadNotice } from "@/lib/downloads";
import { useRadioPitch } from "@/lib/radioPitch";
import { addSongToRadioQueue } from "@/lib/radioSongActions";
import { setSongDrag, setSongDragHost, useSongDrag, type DraggedSong, type SongPlace, type SongZone } from "@/lib/songDrag";
import { setPanel } from "@/lib/uiPanels";
import RadioQueuePeek from "./RadioQueuePeek";
import styles from "./SongDragLayer.module.scss";

/** El clic con el que termina el arrastre no reproduce la canción. */
function swallowClick() {
  const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", swallow, true), 60);
}

const THRESHOLD = 6;
/** La cola puede abrirse justo bajo el ratón: sin moverlo un poco no se elige nada. */
const ARM = 24;
/** Tras soltarla, la cola se queda un momento para que se vea dónde ha caído. */
const LINGER_MS = 900;

interface Gesture { id: number; song: DraggedSong; x0: number; y0: number; x: number; y: number; lifted: boolean }

function locate({ song, x, y, x0, y0 }: Gesture): SongPlace | null {
  if (Math.hypot(x - x0, y - y0) < ARM) return null;
  const under = document.elementFromPoint(x, y);
  const box = under?.closest<HTMLElement>("[data-song-drop]");
  const now = under?.closest<HTMLElement>("[data-song-now]");
  const zone = (now?.dataset.songNow || box?.dataset.songDrop) as SongZone | undefined;
  if (!zone || (zone === "list" && !song.reorder)) return null;
  if (now) return { zone, at: "now", before: null };
  const rows = [...box!.querySelectorAll<HTMLElement>("[data-song-slot]")];
  const at = rows.filter((row) => { const { top, height } = row.getBoundingClientRect(); return y > top + height / 2; }).length;
  return { zone, at, before: rows[at]?.dataset.songSlot ?? null };
}

/** Cerca del borde, la cola o la página se desplazan solas. Devuelve si algo se ha movido. */
function scrollNearEdge({ song, x, y }: Gesture): boolean {
  const inner = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-song-scroll]");
  if (!inner && !song.reorder && !window.location.pathname.startsWith("/radio")) return false;
  const box = inner?.getBoundingClientRect();
  // Abajo, el reproductor tapa el final de la página.
  const [top, bottom, edge] = box ? [box.top, box.bottom, 36] : [0, window.innerHeight - 90, 70];
  const near = Math.max(0, edge - (y - top)) * -1 || Math.max(0, edge - (bottom - y));
  if (!near) return false;
  const by = Math.sign(near) * Math.min(16, 2 + Math.abs(near) * 0.2);
  const from = inner ? inner.scrollTop : window.scrollY;
  (inner ?? window).scrollBy({ top: by, behavior: "instant" });
  return (inner ? inner.scrollTop : window.scrollY) !== from;
}

function hint(place: SongPlace | null, radio: boolean) {
  if (!place) return radio ? "Llévala a la cola de la radio" : "Llévala a la cola";
  if (place.zone === "list") return "Ponerla aquí";
  if (place.at === "now") return place.zone === "radio" ? "Suelta y suena para todos" : "Suelta y suena ya";
  return place.at === 0 ? "Será la siguiente" : `Puesto ${place.at + 1} de la cola`;
}

export default function SongDragLayer() {
  const pathname = usePathname();
  const { addToPlaybackQueue, autoRandomPitch, playbackPitch, playerMode, radioState } = useMusicPlayer();
  const radioPitch = useRadioPitch();
  const { song, place } = useSongDrag();
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const dropRef = useRef<(song: DraggedSong, place: SongPlace) => Promise<void>>(async () => undefined);
  const onRadioPage = pathname.startsWith("/radio");
  const radio = onRadioPage || playerMode === "radio";

  useEffect(() => {
    dropRef.current = async (dragged, { zone, at, before }) => {
      if (zone === "list") { dragged.reorder?.(before); return; }
      const { name } = dragged.track;
      const where = at === "now" ? "suena ya" : at === 0 ? "será la siguiente" : "va a la cola";
      try {
        if (zone === "personal") {
          addToPlaybackQueue(dragged.resolve ? await dragged.resolve() : dragged.track, at, autoRandomPitch ? { kind: "random" } : { kind: "fixed", pitch: playbackPitch }, dragged.source);
          showDownloadNotice(`«${name}» ${where}.`);
          return;
        }
        // Los puestos del servidor cuentan la que suena (0) y las ocultas, que aquí no se ven.
        const slot = before ? radioState?.queue.findIndex((item) => item.itemId === before) ?? -1 : -1;
        await addSongToRadioQueue(dragged.track.id, {
          insertAt: at === "now" ? "now" : !before ? "last" : Math.max(1, slot),
          pitch: radioPitch.random ? { kind: "random" } : { kind: "fixed", pitch: radioPitch.pitch },
        });
        showDownloadNotice(`«${name}» ${where} en la radio.`);
      } catch (error) {
        showDownloadNotice(error instanceof Error && error.message ? error.message : "No se pudo añadir la canción.", { error: true });
      }
    };
  });

  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    let linger = 0;
    let last: SongPlace | null = null;

    const follow = () => {
      const now = gesture.current;
      if (!now) return;
      if (ghostRef.current) ghostRef.current.style.transform = `translate(${now.x}px, ${now.y}px)`;
      const next = locate(now);
      if (next?.zone === last?.zone && next?.at === last?.at && next?.before === last?.before) return;
      last = next;
      setSongDrag({ place: next });
    };
    const tick = () => {
      if (gesture.current && scrollNearEdge(gesture.current)) follow();
      frame = window.requestAnimationFrame(tick);
    };
    const lift = (now: Gesture) => {
      now.lifted = true;
      window.clearTimeout(linger);
      window.getSelection()?.removeAllRanges();
      root.setAttribute("data-song-dragging", "");
      last = null;
      setSongDrag({ song: now.song, place: null, peek: !window.location.pathname.startsWith("/radio") });
      frame = window.requestAnimationFrame(tick);
    };

    /** La copia del fantasma cae en su sitio o vuelve de donde salió. */
    const settle = (now: Gesture, dropped: boolean) => {
      const node = ghostRef.current;
      if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const copy = node.cloneNode(true) as HTMLElement;
      document.body.append(copy);
      const end = dropped ? `translate(${now.x}px, ${now.y}px) scale(0.5)` : `translate(${now.x0}px, ${now.y0}px) scale(0.8)`;
      const duration = dropped ? 180 : 260;
      copy.animate({ transform: [node.style.transform, end], opacity: [1, 0] }, { duration, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });
      // Con reloj y no al acabar la animación: con la pestaña oculta no corre, y la copia se quedaría pegada.
      window.setTimeout(() => copy.remove(), duration);
    };

    const finish = (dropped: boolean) => {
      const now = gesture.current;
      if (!now) return;
      gesture.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("dragstart", onNativeDrag, true);
      if (!now.lifted) return;
      window.cancelAnimationFrame(frame);
      const target = dropped ? locate(now) : null;
      settle(now, Boolean(target));
      root.removeAttribute("data-song-dragging");
      setSongDrag({ song: null, place: null });
      const hide = () => setSongDrag({ peek: false });
      if (target && target.zone !== "list") linger = window.setTimeout(hide, LINGER_MS);
      else hide();
      if (!target) return;
      if (target.zone !== "list") setPanel("search", false);
      void dropRef.current(now.song, target);
    };

    const onMove = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.id) return;
      // Se soltó fuera de la ventana y no llegó el aviso.
      if (event.buttons === 0) { finish(false); return; }
      now.x = event.clientX;
      now.y = event.clientY;
      if (!now.lifted && Math.hypot(now.x - now.x0, now.y - now.y0) >= THRESHOLD) lift(now);
      if (now.lifted) follow();
    };
    const onUp = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.id) return;
      if (now.lifted) {
        now.x = event.clientX;
        now.y = event.clientY;
        swallowClick();
      }
      finish(true);
    };
    const onCancel = () => finish(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !gesture.current?.lifted) return;
      event.preventDefault();
      event.stopPropagation();
      // El botón sigue pulsado: el clic llegará al soltarlo.
      window.addEventListener("pointerup", swallowClick, { capture: true, once: true });
      finish(false);
    };
    // Las portadas y los enlaces se arrastran solos en el navegador, y eso corta el gesto.
    const onNativeDrag = (event: DragEvent) => event.preventDefault();

    setSongDragHost((event, dragged) => {
      if (gesture.current) return;
      gesture.current = { id: event.pointerId, song: dragged, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, lifted: false };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("blur", onCancel);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("dragstart", onNativeDrag, true);
    });
    return () => {
      setSongDragHost(null);
      finish(false);
      window.clearTimeout(linger);
      setSongDrag({ peek: false });
    };
  }, []);

  return (
    <>
      {playerMode === "radio" && !onRadioPage && !pathname.startsWith("/admin") && <RadioQueuePeek />}
      {song && createPortal(
        <div
          ref={(node) => {
            ghostRef.current = node;
            const now = gesture.current;
            if (node && now) node.style.transform = `translate(${now.x}px, ${now.y}px)`;
          }}
          className={styles.ghost}
          data-over={place ? "" : undefined}
          aria-hidden="true"
        >
          <div>
            <SongArtwork src={song.track.iconUrl} alt="" sizes="56px" eager />
            <span><strong>{song.track.name}</strong><small>{hint(place, radio)}</small></span>
          </div>
        </div>, document.body,
      )}
    </>
  );
}
