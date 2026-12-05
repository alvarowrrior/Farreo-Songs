"use client";

// Mini-interfaz de un rival en una sala online: sus flechas (las mismas que
// las tuyas), sus receptores encendiendose al acertar, el juicio de cada nota
// y un vinilo iconico que gira al ritmo. Va MINI_DELAY_MS por detras de su
// partida real: sus aciertos llegan con su progreso (cada ~300 ms) y asi casi
// siempre se conocen antes de pintar la nota. Si uno llega tarde, la flecha
// sigue de largo y se ilumina en cuanto llega.

import { useEffect, useRef } from "react";
import PixelHeart from "./PixelHeart";
import { JUDGEMENTS, LANE_COLORS, makeLaneSprites, type Sprite } from "@/lib/ritmo/engine";
import type { RitmoNote } from "@/lib/ritmoCharts";
import { serverTime, type RitmoOnlinePlayer } from "@/lib/ritmo/online";
import styles from "./RitmoOnline.module.scss";

export const MINI_DELAY_MS = 500;
const LOOK_AHEAD_MS = 1500;
const FLASH_MS = 200;
const JUDGE_MS = 520;
const FONT = "Inter, system-ui, sans-serif";
const KIND_KEYS = ["perfect", "good", "ok", "miss"] as const;

/** Juicios de un jugador: indice de la nota -> juicio (0..3) y cuando llego. */
export type RitmoMarks = Map<number, { kind: number; at: number }>;

type Sprites = ReturnType<typeof makeLaneSprites>;

// Vinilo en perspectiva: elipse con canto, surcos, etiqueta y un brillo que
// gira para que se note la rotacion. Dibujo plano, sin WebGL.
function drawDisc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, angle: number, low: boolean) {
  const ry = r * 0.42;
  const thick = Math.max(3, r * 0.07);

  // Canto.
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.ellipse(cx, cy + thick, r, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1c1f1d";
  ctx.fillRect(cx - r, cy, r * 2, thick);
  ctx.beginPath();
  ctx.ellipse(cx, cy + thick, r, ry, 0, 0, Math.PI);
  ctx.fill();

  // Cara.
  const face = ctx.createRadialGradient(cx - r * 0.25, cy - ry * 0.5, r * 0.1, cx, cy, r);
  face.addColorStop(0, "#232624");
  face.addColorStop(1, "#090a09");
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r, ry, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 1;
  for (const k of [0.92, 0.8, 0.68, 0.56]) {
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * k, ry * k, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Brillo que gira con el disco.
  ctx.lineWidth = r * 0.16;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  for (const offset of [0, Math.PI]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 0.72, ry * 0.72, 0, angle + offset, angle + offset + 0.55);
    ctx.stroke();
  }
  ctx.lineCap = "butt";

  // Etiqueta.
  const tint = low ? "#ff4b4b" : "#1ed760";
  const label = ctx.createRadialGradient(cx - r * 0.06, cy - ry * 0.12, 0, cx, cy, r * 0.32);
  label.addColorStop(0, low ? "#ff8a8a" : "#5cf092");
  label.addColorStop(1, tint);
  ctx.fillStyle = label;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.32, ry * 0.32, 0, 0, Math.PI * 2);
  ctx.fill();
  // Marca de la etiqueta: gira con el disco.
  ctx.fillStyle = "rgba(4,19,10,0.55)";
  ctx.beginPath();
  ctx.ellipse(cx + Math.cos(angle) * r * 0.2, cy + Math.sin(angle) * ry * 0.2, r * 0.05, ry * 0.05, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#050505";
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.035, ry * 0.035, 0, 0, Math.PI * 2);
  ctx.fill();
}

export default function RitmoMiniLane({
  player,
  rank,
  notes,
  startAt,
  marks,
  lives,
  bpm,
  rate = 1,
}: {
  player: RitmoOnlinePlayer;
  rank: number;
  notes: RitmoNote[];
  /** Hora del servidor en que empezo el audio de esta cancion. */
  startAt: number | null;
  marks: RitmoMarks;
  /** Vidas por jugador al empezar la sala (para pintar los corazones). */
  lives: number;
  bpm: number;
  /** Velocidad de la cancion: a 1,2x el chart avanza 1,2 ms por ms real. */
  rate?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ notes, startAt, bpm, player, rate });
  useEffect(() => {
    live.current = { notes, startAt, bpm, player, rate };
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    let sprites: Sprites | null = null;
    let spriteKey = "";
    let angle = 0;
    let last = performance.now();

    const blit = (sprite: Sprite, x: number, y: number, size: number, alpha = 1) => {
      const s = sprite.dim * (size / (sprite.dim / 1.5));
      ctx.globalAlpha = alpha;
      ctx.drawImage(sprite.canvas, x - s / 2, y - s / 2, s, s);
      ctx.globalAlpha = 1;
    };

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (!W || !H) return;
      if (canvas.width !== Math.round(W * dpr)) canvas.width = Math.round(W * dpr);
      if (canvas.height !== Math.round(H * dpr)) canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const { notes: list, startAt: start, bpm: tempo, player: p, rate: speed } = live.current;
      const lane = W / 4;
      const size = Math.min(lane * 0.84, 30);
      const key = `${Math.round(size)}:${dpr}`;
      if (key !== spriteKey) {
        sprites = makeLaneSprites(Math.round(size), dpr);
        spriteKey = key;
      }
      const sp = sprites!;
      const receptorY = size * 0.75;
      const pxPerMs = (H - receptorY) / LOOK_AHEAD_MS;
      const t = start ? (serverTime() - start - MINI_DELAY_MS) * speed : -Infinity;
      const playing = Number.isFinite(t) && t > -3000 && !p.song?.finished && !p.eliminated;

      // Vinilo: gira una vuelta cada 4 tiempos mientras juega.
      if (playing) angle += dt * ((Math.PI * 2 * (((tempo || 100) * speed) / 60)) / 4);
      const health = p.song ? p.song.health : 50;
      drawDisc(ctx, W / 2, H * 0.6, W * 0.47, angle, health < 25 && playing);

      // Carriles.
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = "rgba(255,255,255,0.035)";
        ctx.fillRect(lane * i + 1.5, 0, lane - 3, H);
      }

      const flash = [0, 0, 0, 0];
      let judge: { kind: number; age: number } | null = null;
      const nowPerf = performance.now();

      if (Number.isFinite(t)) {
        // Primero se repasan los juicios recientes (destellos y texto).
        for (let i = 0; i < list.length; i++) {
          const note = list[i];
          if (note.t - t > 0) break;
          if (t - note.t - note.sustain > 1200) continue;
          const mark = marks.get(i);
          if (!mark) continue;
          // Desde que se vio: lo mas tarde entre su momento y su llegada.
          const since = Math.min(t - note.t, nowPerf - mark.at);
          if (mark.kind < 3) {
            if (since < FLASH_MS) flash[note.lane] = Math.max(flash[note.lane], 1 - since / FLASH_MS);
            if (note.sustain > 0 && t < note.t + note.sustain) flash[note.lane] = Math.max(flash[note.lane], 0.55);
          }
          if (since < JUDGE_MS && (!judge || since < judge.age)) judge = { kind: mark.kind, age: since };
        }
      }

      for (let i = 0; i < 4; i++) {
        blit(sp.receptor[i], lane * i + lane / 2, receptorY, size);
        if (flash[i] > 0) blit(sp.receptorOn[i], lane * i + lane / 2, receptorY, size, flash[i]);
      }

      if (Number.isFinite(t)) {
        for (let i = 0; i < list.length; i++) {
          const note = list[i];
          const dt2 = note.t - t;
          if (dt2 > LOOK_AHEAD_MS) break;
          const end = note.t + note.sustain;
          if (end - t < -500) continue;
          const mark = marks.get(i);
          const x = lane * note.lane + lane / 2;
          const color = LANE_COLORS[note.lane];
          const hit = mark !== undefined && mark.kind < 3;

          if (hit && dt2 <= 0) {
            // Nota larga mantenida: la cola se consume en el receptor.
            if (note.sustain > 0 && t < end) {
              ctx.fillStyle = color;
              ctx.globalAlpha = 0.7;
              ctx.fillRect(x - size * 0.14, receptorY, size * 0.28, (end - t) * pxPerMs);
              ctx.globalAlpha = 1;
            }
            continue;
          }

          const y = receptorY + dt2 * pxPerMs;
          const missed = mark?.kind === 3;
          const fade = missed && dt2 < 0 ? Math.max(0, 1 + dt2 / 450) : 1;
          if (note.sustain > 0) {
            ctx.fillStyle = missed ? "#5a2020" : color;
            ctx.globalAlpha = 0.45 * fade;
            ctx.fillRect(x - size * 0.14, y, size * 0.28, note.sustain * pxPerMs);
            ctx.globalAlpha = 1;
          }
          blit(sp.note[note.lane], x, y, size, missed && dt2 < 0 ? fade * 0.5 : 1);
        }
      }

      // Juicio y combo, como en el juego pero en pequeno.
      if (judge) {
        const info = JUDGEMENTS[KIND_KEYS[judge.kind]];
        const life = 1 - judge.age / JUDGE_MS;
        const scale = 1 + Math.max(0, 1 - judge.age / 120) * 0.25;
        ctx.save();
        ctx.globalAlpha = Math.min(1, life * 1.6);
        ctx.translate(W / 2, H * 0.4);
        ctx.scale(scale, scale);
        ctx.transform(1, 0, -0.2, 1, 0, 0);
        ctx.font = `italic 900 ${Math.round(Math.min(16, W * 0.12))}px ${FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillText(info.label, 1.5, 1.5);
        ctx.fillStyle = info.color;
        ctx.fillText(info.label, 0, 0);
        const combo = p.song?.combo ?? 0;
        if (judge.kind < 3 && combo > 2) {
          ctx.font = `italic 800 ${Math.round(Math.min(11, W * 0.085))}px ${FONT}`;
          ctx.fillStyle = "#f2f2f2";
          ctx.fillText(`${combo} COMBO`, 0, 15);
        }
        ctx.restore();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [marks]);

  const song = player.song;
  const health = song ? song.health : 50;
  return (
    <figure
      className={styles.mini}
      data-out={player.eliminated || undefined}
      data-off={!player.connected || undefined}
      data-low={(health < 25 && !song?.finished) || undefined}
    >
      <figcaption className={styles.miniHead}>
        <span className={styles.miniRank}>#{rank}</span>
        <span className={styles.miniName}>{player.name}</span>
        {lives > 0 ? (
          <span className={styles.miniLives} aria-label={`${player.lives} vidas`}>
            {Array.from({ length: lives }, (_, i) => (
              <PixelHeart key={i} size={10} on={i < player.lives} />
            ))}
          </span>
        ) : null}
      </figcaption>
      <canvas ref={canvasRef} className={styles.miniCanvas} aria-hidden="true" />
      <div className={styles.miniFoot}>
        <strong>{(song?.score ?? 0).toLocaleString("es-ES")}</strong>
        <span>{song ? `${song.accuracy.toFixed(1)}%` : ""}</span>
      </div>
      <div className={styles.miniHealth} aria-hidden="true">
        <i style={{ transform: `scaleX(${health / 100})` }} />
      </div>
      {player.eliminated ? <span className={styles.miniBadge}>ELIMINADO</span> : null}
      {!player.connected ? <span className={styles.miniBadge}>DESCONECTADO</span> : null}
      {song?.finished && !player.eliminated ? <span className={styles.miniBadge}>{song.grade}</span> : null}
    </figure>
  );
}
