"use client";

import { useState } from "react";
import SongArtwork from "@/components/SongArtwork";
import styles from "./CoverGlow.module.scss";

interface Layer {
  id: number;
  src: string;
  ready: boolean;
}

/**
 * Portada desenfocada que tiñe un fondo. Al cambiar, la nueva espera a estar
 * cargada y se funde encima de la anterior, sin cortes ni pasar por el gris.
 * Desenfoque y color base llegan en --glow-filter, --glow-x, --glow-y y --glow-base.
 */
export default function CoverGlow({ src, className = "", sizes = "256px" }: { src?: string | null; className?: string; sizes?: string }) {
  const next = src || "";
  const [layers, setLayers] = useState<Layer[]>([{ id: 0, src: next, ready: false }]);
  const last = layers[layers.length - 1];
  if (last.src !== next) {
    // Saltando deprisa no se acumulan: quedan la de debajo, ya opaca, y las dos últimas a medio fundir.
    const seen = layers.filter((layer) => layer.ready);
    setLayers([...seen.slice(0, 1), ...seen.slice(1).slice(-2), { id: last.id + 1, src: next, ready: false }]);
  }
  const show = (id: number) => setLayers((list) => list.map((layer) => (layer.id === id ? { ...layer, ready: true } : layer)));
  const settle = (id: number) => setLayers((list) => list.slice(Math.max(0, list.findIndex((layer) => layer.id === id))));

  return (
    <div className={className} aria-hidden="true">
      {layers.map((layer) => (
        <div key={layer.id} className={styles.layer} data-ready={layer.ready || undefined} onAnimationEnd={(event) => { if (event.target === event.currentTarget) settle(layer.id); }}>
          <SongArtwork src={layer.src} sizes={sizes} eager onReady={() => show(layer.id)} />
        </div>
      ))}
    </div>
  );
}
