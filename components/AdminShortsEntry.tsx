"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { AudioWaveformIcon, ClapperboardIcon, GaugeIcon, TrophyIcon, ZapIcon } from "lucide-react";
import styles from "@/components/AdminShorts.module.scss";

export default function AdminShortsEntry() {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let attempts = 0;
    let mount: HTMLSpanElement | null = null;

    const attach = () => {
      if (cancelled) return;
      const lyricsLink = document.querySelector<HTMLElement>(".playlist-admin__lyrics-editor-link");
      if (!lyricsLink?.parentElement) {
        attempts += 1;
        if (attempts < 75) timer = window.setTimeout(attach, 80);
        return;
      }

      mount = document.createElement("span");
      mount.className = styles.adminEntryMount;
      mount.style.gap = "0.45rem";
      lyricsLink.insertAdjacentElement("afterend", mount);
      setTarget(mount);
    };

    attach();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      mount?.remove();
    };
  }, []);

  if (!target) return null;

  return createPortal(
    <>
      <Link href="/admin/shorts" className={styles.adminEntryLink}>
        <ZapIcon size={17} fill="currentColor" /> Admin Shorts
      </Link>
      <Link href="/tools/youtube-bg" className={styles.adminEntryLink}>
        <ClapperboardIcon size={17} /> YouTube BG
      </Link>
      <Link href="/admin/analisis" className={styles.adminEntryLink}>
        <AudioWaveformIcon size={17} /> Análisis de audio
      </Link>
      <Link href="/admin/ritmo" className={styles.adminEntryLink}>
        <GaugeIcon size={17} /> Cola de Ritmo
      </Link>
      <Link href="/admin/ritmo/retos" className={styles.adminEntryLink}>
        <TrophyIcon size={17} /> Retos de Ritmo
      </Link>
    </>,
    target,
  );
}
