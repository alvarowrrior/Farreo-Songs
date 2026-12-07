"use client";

// Dialogo de bienvenida de las cuentas nuevas: nombre e icono vacios, «Guardar»
// (solo con nombre) y «Usar los de Google». Sale en toda la web mientras la
// cuenta no tenga nombre, tambien tras recargar.

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, LoaderCircleIcon, UserIcon } from "lucide-react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  FARREO_AVATARS,
  MAX_PROFILE_NAME,
  PROFILE_CHANGED_EVENT,
  googleProfile,
  needsProfileSetup,
  saveProfile,
} from "@/lib/profileSetup";
import styles from "./ProfileSetupDialog.module.scss";

export default function ProfileSetupDialog() {
  const nameId = useId();
  const [user, setUser] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "google" | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!auth) return;
    const check = () => {
      const current = auth?.currentUser ?? null;
      setUser(current);
      setOpen(needsProfileSetup(current));
    };
    const unsub = onAuthStateChanged(auth, check);
    window.addEventListener(PROFILE_CHANGED_EVENT, check);
    return () => {
      unsub();
      window.removeEventListener(PROFILE_CHANGED_EVENT, check);
    };
  }, []);

  if (!open || !user || typeof document === "undefined") return null;

  const google = googleProfile(user);
  const trimmed = name.trim();

  const run = async (kind: "save" | "google") => {
    if (busy) return;
    const nextName = kind === "google" ? google.name || trimmed : trimmed;
    if (!nextName) {
      setError(kind === "google" ? "Tu cuenta de Google no tiene nombre: escribe uno." : "Escribe un nombre.");
      return;
    }
    setBusy(kind);
    setError("");
    try {
      await saveProfile(user, nextName, kind === "google" ? google.photoURL : avatar);
      setOpen(false);
    } catch {
      setError("No se pudo guardar el perfil. Inténtalo de nuevo.");
    } finally {
      setBusy(null);
    }
  };

  return createPortal(
    <div className={styles.overlay}>
      <form
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${nameId}-title`}
        onSubmit={(event) => {
          event.preventDefault();
          void run("save");
        }}
      >
        <header className={styles.head}>
          <span className={styles.preview} aria-hidden="true">
            {avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={FARREO_AVATARS.find((a) => a.url === avatar)?.src ?? avatar} alt="" />
            ) : trimmed ? (
              <span>{trimmed.slice(0, 1).toUpperCase()}</span>
            ) : (
              <UserIcon size={30} />
            )}
          </span>
          <div>
            <h2 id={`${nameId}-title`}>¡Bienvenido a Farreo!</h2>
            <p>Elige cómo te verán los demás. No usamos tu nombre ni tu foto de Google salvo que tú lo pidas.</p>
          </div>
        </header>

        <label className={styles.field} htmlFor={nameId}>
          <span>Nombre</span>
          <input
            id={nameId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={MAX_PROFILE_NAME}
            placeholder="Tu nombre en Farreo"
            autoComplete="nickname"
            autoFocus
          />
        </label>

        <div className={styles.field}>
          <span>Icono</span>
          <div className={styles.avatars} role="radiogroup" aria-label="Icono">
            <button
              type="button"
              role="radio"
              aria-checked={avatar === null}
              className={styles.none}
              onClick={() => setAvatar(null)}
              title="Sin icono"
            >
              <UserIcon size={18} />
            </button>
            {FARREO_AVATARS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={avatar === a.url}
                onClick={() => setAvatar(a.url)}
                title={a.id}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.src} alt={a.id} />
                {avatar === a.url ? <CheckIcon size={14} className={styles.check} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}

        <div className={styles.actions}>
          <button type="submit" className={styles.primary} disabled={!trimmed || busy !== null}>
            {busy === "save" ? <LoaderCircleIcon size={16} className={styles.spin} /> : null}
            Guardar
          </button>
          <button type="button" className={styles.secondary} onClick={() => void run("google")} disabled={busy !== null}>
            {busy === "google" ? <LoaderCircleIcon size={16} className={styles.spin} /> : null}
            Usar los de Google
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
