"use client";

// Selector de foto de perfil: sin icono, los iconos de Farreo y (si la cuenta
// tiene) la foto de Google. El valor es la URL que se guarda en photoURL;
// null es «sin icono» (se guarda como DEFAULT_AVATAR_URL).

import { CheckIcon, UserIcon } from "lucide-react";
import { DEFAULT_AVATAR_URL, FARREO_AVATARS } from "@/lib/profileSetup";
import styles from "./AvatarPicker.module.scss";

/** Valor del selector para una foto guardada (la neutra cuenta como «sin icono»). */
export const avatarValueOf = (photoURL: string | null | undefined) =>
  !photoURL || photoURL === DEFAULT_AVATAR_URL || photoURL.endsWith("/avatars/pending.svg") ? null : photoURL;

/** Imagen que se ve para un valor (los iconos propios se cargan del mismo origen). */
export const avatarSrcOf = (value: string | null) =>
  value ? (FARREO_AVATARS.find((a) => a.url === value)?.src ?? value) : null;

export default function AvatarPicker({
  value,
  onChange,
  googlePhotoURL,
  disabled = false,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  /** Foto de la cuenta de Google enlazada: sale como una opcion mas. */
  googlePhotoURL?: string | null;
  disabled?: boolean;
}) {
  // Una foto que no es ni de Farreo ni la de Google (antigua): se ofrece para no perderla.
  const custom = value && value !== googlePhotoURL && !FARREO_AVATARS.some((a) => a.url === value) ? value : null;
  const extras = [googlePhotoURL ? { id: "google", url: googlePhotoURL, title: "Foto de Google" } : null, custom ? { id: "actual", url: custom, title: "Foto actual" } : null].filter(
    (x): x is { id: string; url: string; title: string } => x !== null,
  );

  return (
    <div className={styles.grid} role="radiogroup" aria-label="Icono">
      <button type="button" role="radio" aria-checked={value === null} className={styles.none} onClick={() => onChange(null)} title="Sin icono" disabled={disabled}>
        <UserIcon size={18} />
      </button>
      {extras.map((x) => (
        <button key={x.id} type="button" role="radio" aria-checked={value === x.url} onClick={() => onChange(x.url)} title={x.title} disabled={disabled}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={x.url} alt={x.title} referrerPolicy="no-referrer" />
          {x.id === "google" ? <span className={styles.tag}>G</span> : null}
          {value === x.url ? <CheckIcon size={14} className={styles.check} aria-hidden="true" /> : null}
        </button>
      ))}
      {FARREO_AVATARS.map((a) => (
        <button key={a.id} type="button" role="radio" aria-checked={value === a.url} onClick={() => onChange(a.url)} title={a.id} disabled={disabled}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={a.src} alt={a.id} />
          {value === a.url ? <CheckIcon size={14} className={styles.check} aria-hidden="true" /> : null}
        </button>
      ))}
    </div>
  );
}
