import SongArtwork from "@/components/SongArtwork";
import styles from "./RadioBin.module.scss";

/** Canción que acaba de caer dentro; `key` la distingue de la anterior. */
export interface Binned { key: string; src?: string | null }

/** Papelera del estudio: abre la tapa al coger un disco y se lo traga al soltarlo. `id`, único en la página, nombra sus degradados. */
export default function RadioBin({ id, state, binned }: { id: string; state?: "ready" | "over"; binned?: Binned | null }) {
  return (
    <span key={binned?.key ?? "idle"} className={styles.bin} data-state={state} data-gulp={binned ? true : undefined} aria-hidden="true">
      <svg viewBox="0 0 120 140">
        <ellipse cx="60" cy="36" rx="47" ry="12" fill="#050506" />
        <path d="M13 36a47 12 0 0 1 94 0" fill="none" stroke="#8d8d96" strokeWidth="3" />
      </svg>
      {binned && <span className={styles.cover}><SongArtwork src={binned.src} alt="" sizes="96px" eager /></span>}
      <svg viewBox="0 0 120 140">
        <defs>
          <linearGradient id={`${id}-metal`}>
            <stop offset="0" stopColor="#1d1d21" /><stop offset=".2" stopColor="#6d6d76" /><stop offset=".34" stopColor="#a9a9b2" />
            <stop offset=".5" stopColor="#56565e" /><stop offset=".82" stopColor="#34343b" /><stop offset="1" stopColor="#141417" />
          </linearGradient>
          {/* Chapa perforada, como la rejilla de un micrófono. */}
          <pattern id={`${id}-holes`} width="7" height="7" patternUnits="userSpaceOnUse">
            <circle cx="1.75" cy="1.75" r="1.35" /><circle cx="5.25" cy="5.25" r="1.35" />
          </pattern>
        </defs>
        <path d="M13 36a47 12 0 0 0 94 0l-9 90a38 9 0 0 1-76 0z" fill={`url(#${id}-metal)`} />
        <path d="M17 58a45 11 0 0 0 88 0l-6 58a39 9 0 0 1-76 0z" fill={`url(#${id}-holes)`} fillOpacity=".55" />
        <path d="M13 36a47 12 0 0 0 94 0" fill="none" stroke="#dcdce1" strokeWidth="3.4" />
        <path d="M22 126a38 9 0 0 0 76 0" fill="none" stroke="#0a0a0c" strokeWidth="4" />
        {/* Cinta de carrocero rotulada a mano, como en las mesas de mezclas. */}
        <g transform="rotate(-4 60 88)">
          <path d="M25 77l2 3-2 3 2 3-2 3 2 3-2 3 1 3h68l2-3-2-3 2-3-2-3 2-3-2-3 2-3z" fill="#efe3c2" />
          <text x="60" y="94" textAnchor="middle" fontSize="17" fontWeight="900" letterSpacing="-.6" fill="#2a1d10">Fuera</text>
        </g>
      </svg>
      <svg viewBox="0 0 120 140" className={styles.lid}>
        <path d="M11 30v5a49 12 0 0 0 98 0v-5z" fill={`url(#${id}-metal)`} />
        <ellipse cx="60" cy="30" rx="49" ry="12" fill="#7d7d87" />
        <ellipse cx="60" cy="28.5" rx="40" ry="8.6" fill="#9b9ba5" />
        <path d="M50 27v-7h20v7a10 3 0 0 1-20 0z" fill="#8f1c22" /><ellipse cx="60" cy="20" rx="10" ry="3.4" fill="#e5252f" />
      </svg>
    </span>
  );
}
