import type { MusicPlaylistSource, MusicTrack } from "@/components/MusicPlayerProvider";
import type { LyricCue } from "@/lib/lyrics";

/** Lo que suena en el móvil, venga del reproductor web o del nativo de la APK. */
export interface MobilePlayback {
  native: boolean;
  track: MusicTrack | null;
  source: MusicPlaylistSource | null;
  playing: boolean;
  loading: boolean;
  position: number;
  duration: number;
  rate: number;
  cues: LyricCue[];
  canNext: boolean;
  canPrevious: boolean;
  /** Deslizar cambia de canción. En la radio no: sin querer, la cambiaría para todos. */
  swipe: boolean;
  onToggle: () => void;
  onNext: () => void;
  onPrevious: () => void;
}

export type ListKind = "private" | "global" | "album" | "recommendation";
export interface ListCard { kind: ListKind; id: string; name: string; iconUrl?: string | null; count: number; revelationEnabled?: boolean }
