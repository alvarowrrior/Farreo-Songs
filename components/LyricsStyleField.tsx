"use client";

// En los formularios de crear y editar canción: con qué estilo salen sus letras en grande.

import { useMemo } from "react";
import { parseLyrics } from "@/lib/lyrics";
import { LYRIC_STYLES, pickStyle, type LyricStyle } from "@/lib/lyricStage";

const NAMES: Record<LyricStyle, string> = { cards: "Dinámicas", stage: "Paredes en 3D", ink: "Escritas a tinta", code: "Dentro de la máquina" };
const HINTS: Record<LyricStyle, string> = {
  cards: "Palabras grandes que entran al ritmo, con efectos.",
  stage: "La cámara pasea entre las frases, puestas como paredes. Para canciones tranquilas.",
  code: "Vuelo entre código, con frases que se descifran al llegar. Para canciones electrónicas o con aire digital.",
  ink: "Letra manuscrita con manchas de tinta. Para canciones muy relajadas o poéticas.",
};

export default function LyricsStyleField({ value, onChange, lyrics }: {
  /** `null` = automático. */
  value: LyricStyle | null;
  onChange: (style: LyricStyle | null) => void;
  /** La letra que tiene ahora, para decir qué elige el automático. */
  lyrics?: string | null;
}) {
  const automatic = useMemo(() => {
    const cues = parseLyrics(lyrics);
    return cues.length ? pickStyle(cues) : null;
  }, [lyrics]);
  const hint = value ? HINTS[value]
    : automatic ? `Con la letra de ahora elige «${NAMES[automatic]}».`
    : "Se elige solo, según el ritmo y el largo de las frases.";
  return (
    <div className="playlist-admin__upload-form-group">
      <label className="playlist-admin__upload-form-label">
        Estilo de las lyrics
        <select
          value={value ?? ""}
          onChange={(event) => onChange((event.target.value || null) as LyricStyle | null)}
          className="playlist-admin__upload-form-input playlist-admin__upload-form-input--select"
        >
          <option value="">Automático</option>
          {LYRIC_STYLES.map((style) => <option key={style} value={style}>{NAMES[style]}</option>)}
        </select>
      </label>
      <p className="playlist-admin__item-date" style={{ whiteSpace: "normal" }}>{hint}</p>
    </div>
  );
}
