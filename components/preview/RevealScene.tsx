"use client";

// Descubrimiento de la canción del día: velo, lienzo a todo el escenario y clases
// para la funda y el texto. La comparten el PC y el móvil.

import { useEffect, useRef, type RefObject } from "react";
import SongArtwork from "@/components/SongArtwork";
import { getSongIconUrl } from "@/lib/radioApi";
import { REVEAL_END, REVEAL_HIT } from "@/lib/revealScore";
import { createRevealPainter, readCover } from "./revealPainter";
import type { Reveal } from "./useStageActs";
import styles from "./RevealScene.module.scss";

/** Clases de la funda (`record`) y del texto (`copy`) en cada momento. */
export const revealClass = (part: "record" | "copy", reveal: Reveal | null) => (reveal ? styles[`${part}${reveal.phase === "rising" ? "Rising" : "Landed"}`] : "");

export default function RevealScene({ reveal, target, sizes }: { reveal: Reveal; target: RefObject<HTMLElement | null>; sizes: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { art, startedAt } = reveal;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const phone = canvas.clientWidth < 700;
    const side = phone ? 24 : 36;
    let colors = readCover(null, side);
    let paint: ReturnType<typeof createRevealPainter> | null = null;

    const cover = new Image();
    cover.crossOrigin = "anonymous";
    cover.onload = () => { colors = readCover(cover, side); };
    if (art) cover.src = getSongIconUrl(art, 64);

    // El centro de la funda no cambia con su giro; el lado se mide sin girar.
    const locate = () => {
      const box = target.current?.getBoundingClientRect();
      const stage = canvas.getBoundingClientRect();
      return box && { x: box.left + box.width / 2 - stage.left, y: box.top + box.height / 2 - stage.top };
    };
    let center = locate();
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      center = locate();
      if (!center || !width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      paint = createRevealPainter(context, width, height, { ...center, size: target.current!.offsetWidth, angle: (-4 * Math.PI) / 180 }, side);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);

    let frame = 0;
    let settledAt = 0;
    const draw = () => {
      const t = (performance.now() - startedAt) / 1000;
      // En el móvil el cartel puede estar aún deslizándose.
      const now = locate();
      if (now && center && Math.abs(now.x - center.x) > 1) measure();
      // Las casillas aguantan hasta que la portada de verdad está cargada debajo.
      if (!settledAt && t >= REVEAL_HIT && [...(target.current?.querySelectorAll("img") ?? [])].every((image) => image.complete)) settledAt = t;
      paint?.(t, colors, settledAt ? Math.max(0, 1 - (t - settledAt) / 0.45) : 1);
      if (t < REVEAL_END) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); cover.onload = null; };
  }, [art, startedAt, target]);

  return (
    <>
      <div className={styles.veil} data-phase={reveal.phase} aria-hidden="true" />
      <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      {/* Precarga la portada y el fondo, para que estén listos en el golpe. */}
      {art && <div className={styles.preload} aria-hidden="true"><SongArtwork src={art} sizes={sizes} eager /><SongArtwork src={art} sizes="256px" eager /></div>}
    </>
  );
}
