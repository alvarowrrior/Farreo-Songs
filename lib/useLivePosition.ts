"use client";

// Por dónde va la canción en el móvil. En la APK el segundo exacto solo llega por
// los avisos del reproductor nativo; en la web, por el reproductor de siempre.

import { useEffect, useState } from "react";
import { useMusicPlayerTime } from "@/components/MusicPlayerProvider";
import { addFarreoNativeListener } from "@/lib/nativeAudio";

/** `position` y `duration` son lo último que dijo el estado; entre medias mandan los avisos. */
export function useLivePosition(native: boolean, position: number, duration: number) {
  const { currentTime, lyricOffset } = useMusicPlayerTime();
  const [live, setLive] = useState({ position, duration });
  const [told, setTold] = useState({ position, duration });
  if (told.position !== position || told.duration !== duration) {
    setTold({ position, duration });
    setLive({ position, duration });
  }

  useEffect(() => {
    if (!native) return undefined;
    let disposed = false;
    const handle = addFarreoNativeListener("progress", (payload) => {
      if (disposed || document.visibilityState === "hidden" || !payload || typeof payload !== "object") return;
      const next = payload as { position?: number; duration?: number };
      setLive((current) => ({ position: next.position ?? current.position, duration: next.duration || current.duration }));
    });
    return () => {
      disposed = true;
      void handle.then((listener) => listener?.remove()).catch(() => undefined);
    };
  }, [native]);

  // `heard`: lo que se está oyendo, para la letra.
  return native ? { ...live, heard: live.position } : { position: currentTime, duration, heard: currentTime + lyricOffset };
}
