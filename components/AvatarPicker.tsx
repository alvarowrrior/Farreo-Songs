"use client";

// Selector de foto de perfil: sin foto, la foto de Google (si la cuenta tiene)
// o una propia que se sube al servidor de Farreo al guardar. El valor es la
// direccion que ira a photoURL (null: sin foto; «blob:»: foto nueva sin subir).

import { useId, useState } from "react";
import { CheckIcon, ImagePlusIcon, UserIcon } from "lucide-react";
import { DEFAULT_AVATAR_URL, profilePhotoError } from "@/lib/profileSetup";
import styles from "./AvatarPicker.module.scss";

/** Valor del selector para una foto guardada (la neutra cuenta como «sin foto»). */
export const avatarValueOf = (photoURL: string | null | undefined) =>
  !photoURL || photoURL === DEFAULT_AVATAR_URL || photoURL.endsWith("/avatars/pending.svg") ? null : photoURL;

export default function AvatarPicker({
  value,
  onChange,
  googlePhotoURL,
  savedPhotoURL,
  disabled = false,
}: {
  value: string | null;
  /** `file` llega cuando se elige una foto nueva (value es su vista previa). */
  onChange: (value: string | null, file: File | null) => void;
  /** Foto de la cuenta de Google enlazada. */
  googlePhotoURL?: string | null;
  /** Foto guardada ahora mismo: si no es la de Google, sale como «Tu foto». */
  savedPhotoURL?: string | null;
  disabled?: boolean;
}) {
  const inputId = useId();
  const [error, setError] = useState("");
  const saved = avatarValueOf(savedPhotoURL);
  const own = value?.startsWith("blob:") ? value : saved && saved !== googlePhotoURL ? saved : null;

  const options = [
    googlePhotoURL ? { id: "google", url: googlePhotoURL, title: "Foto de Google", tag: "G" } : null,
    own ? { id: "own", url: own, title: "Tu foto", tag: null } : null,
  ].filter((x): x is { id: string; url: string; title: string; tag: string | null } => x !== null);

  return (
    <div className={styles.wrap}>
      <div className={styles.grid} role="radiogroup" aria-label="Foto de perfil">
        <button type="button" role="radio" aria-checked={value === null} className={styles.none} onClick={() => onChange(null, null)} title="Sin foto" disabled={disabled}>
          <UserIcon size={18} />
          {value === null ? <CheckIcon size={14} className={styles.check} aria-hidden="true" /> : null}
        </button>
        {options.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={value === x.url} onClick={() => onChange(x.url, null)} title={x.title} disabled={disabled}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={x.url} alt={x.title} referrerPolicy="no-referrer" />
            {x.tag ? <span className={styles.tag}>{x.tag}</span> : null}
            {value === x.url ? <CheckIcon size={14} className={styles.check} aria-hidden="true" /> : null}
          </button>
        ))}
        <label htmlFor={inputId} className={styles.upload} data-disabled={disabled || undefined} title="Subir una foto">
          <ImagePlusIcon size={18} />
          <span>{own ? "Cambiar" : "Subir"}</span>
        </label>
        <input
          id={inputId}
          type="file"
          accept="image/*"
          className={styles.file}
          disabled={disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            const problem = profilePhotoError(file);
            setError(problem ?? "");
            if (problem) return;
            if (value?.startsWith("blob:")) URL.revokeObjectURL(value);
            onChange(URL.createObjectURL(file), file);
          }}
        />
      </div>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
