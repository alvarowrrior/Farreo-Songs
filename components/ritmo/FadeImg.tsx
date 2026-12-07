"use client";

// Imagen que entra con un fundido «liquido»: aparece desenfocada, algo
// ampliada y se asienta. Sin estado de React: se marca en el propio <img>
// (tambien si ya estaba en cache y cargo antes de montarse).

import type { ImgHTMLAttributes } from "react";
import styles from "./FadeImg.module.scss";

export default function FadeImg({ className, onLoad, alt = "", ...props }: ImgHTMLAttributes<HTMLImageElement>) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...props}
      alt={alt}
      className={`${styles.img} ${className ?? ""}`}
      ref={(el) => {
        if (el && el.complete && el.naturalWidth > 0) el.dataset.loaded = "true";
      }}
      onLoad={(event) => {
        event.currentTarget.dataset.loaded = "true";
        onLoad?.(event);
      }}
      onError={(event) => {
        // Sin imagen: no se queda invisible para siempre.
        event.currentTarget.dataset.loaded = "true";
      }}
    />
  );
}
