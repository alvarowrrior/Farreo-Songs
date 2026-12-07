// Perfil de las cuentas nuevas: al crear una cuenta con Google no se usan su
// nombre ni su foto (pueden tener datos privados). Se vacian y la persona
// elige nombre y foto (la de Google o una propia) en ProfileSetupDialog.

import { getAdditionalUserInfo, updateProfile, type User, type UserCredential } from "firebase/auth";
import { MUSIC_API_URL } from "@/lib/radioApi";

/** Las fotos se guardan con la direccion publica para que valgan en todas partes. */
const PUBLIC_ORIGIN = "https://farreo.vercel.app";

/** Foto neutra para quien no elige icono (asi Google no vuelve a rellenarla). */
export const DEFAULT_AVATAR_URL = `${PUBLIC_ORIGIN}/avatars/default.svg`;

/**
 * Marca de cuenta nueva sin perfil elegido. Firebase no permite vaciar el
 * nombre y la foto con updateProfile (null no borra nada), asi que se ponen
 * un nombre neutro y esta foto, y el dialogo sale mientras siga puesta.
 */
const PENDING_AVATAR_URL = `${PUBLIC_ORIGIN}/avatars/pending.svg`;
const PENDING_NAME = "Jugador nuevo";

export const PROFILE_CHANGED_EVENT = "farreo-profile-changed";

export const MAX_PROFILE_NAME = 24;

/** Cuenta recien creada que aun no ha elegido nombre e icono (o sin nombre). */
export const needsProfileSetup = (user: User | null) =>
  Boolean(user && !user.isAnonymous && (user.photoURL === PENDING_AVATAR_URL || !user.displayName?.trim()));

/** Nombre y foto de la cuenta de Google enlazada (si hay). */
export function googleProfile(user: User) {
  const google = user.providerData.find((p) => p.providerId === "google.com");
  return { name: google?.displayName?.trim() || "", photoURL: google?.photoURL || null };
}

export function notifyProfileChanged() {
  window.dispatchEvent(new Event(PROFILE_CHANGED_EVENT));
}

/**
 * Tras iniciar sesion: si la cuenta se acaba de crear, se quitan el nombre y la
 * foto de Google y se pide el perfil. Devuelve si la cuenta es nueva.
 */
export async function prepareNewAccount(credential: UserCredential) {
  const isNew = Boolean(getAdditionalUserInfo(credential)?.isNewUser);
  if (!isNew) return false;
  try {
    await updateProfile(credential.user, { displayName: PENDING_NAME, photoURL: PENDING_AVATAR_URL });
    await credential.user.reload();
  } catch {
    /* si falla, el dialogo usara lo que haya */
  }
  notifyProfileChanged();
  return true;
}

/** Guarda el perfil elegido y renueva el token (el servidor lee el nombre de el). */
export async function saveProfile(user: User, name: string, photoURL: string | null) {
  await updateProfile(user, {
    displayName: name.trim().slice(0, MAX_PROFILE_NAME),
    photoURL: photoURL || DEFAULT_AVATAR_URL,
  });
  await user.reload();
  await user.getIdToken(true).catch(() => undefined);
  notifyProfileChanged();
}

export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;

/** Comprueba una foto elegida antes de subirla (devuelve el error o null). */
export function profilePhotoError(file: File) {
  if (!file.type.startsWith("image/")) return "La foto debe ser una imagen.";
  if (file.size > MAX_PROFILE_PHOTO_BYTES) return "La foto no puede pasar de 5 MB.";
  return null;
}

/** Sube una foto propia al servidor de Farreo y devuelve su direccion publica. */
export async function uploadProfilePhoto(user: User, file: File) {
  const body = new FormData();
  body.append("photo", file);
  const response = await fetch(`${MUSIC_API_URL}/profile/photo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
    body,
  });
  const data = (await response.json().catch(() => null)) as { path?: string; error?: string } | null;
  if (!response.ok || !data?.path) throw new Error(data?.error || "No se pudo subir la foto.");
  return `${MUSIC_API_URL}${data.path}`;
}

/**
 * Guarda nombre y foto. `photo` es la direccion elegida (null: sin foto); si es
 * una vista previa local (blob:) se sube antes `file`.
 */
export async function saveProfileWithPhoto(user: User, name: string, photo: string | null, file: File | null) {
  const url = photo?.startsWith("blob:") ? (file ? await uploadProfilePhoto(user, file) : null) : photo;
  await saveProfile(user, name, url);
  return url;
}
