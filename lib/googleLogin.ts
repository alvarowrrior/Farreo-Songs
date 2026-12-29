// Entrar con Google en la web. Se intenta con ventana, como siempre. Si algo la
// bloquea (Adblock Plus impide abrir ventanas en todo vercel.app), se va a
// Google en la misma pagina y se vuelve con la sesion hecha.
//
// La vuelta pasa por /__/auth de este mismo dominio (rewrites de next.config.js),
// porque los navegadores ya no dejan leerla desde firebaseapp.com. Necesita que
// https://farreo.vercel.app/__/auth/handler este en las URI de redireccionamiento
// autorizadas del cliente web de Google (Google Cloud > Credenciales).

import { getApp, getApps, initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getRedirectResult,
  initializeAuth,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateCurrentUser,
  type Auth,
} from "firebase/auth";
import { prepareNewAccount } from "@/lib/profileSetup";

const REDIRECT_APP = "farreo-redirect";
const PENDING_KEY = "farreo-google-redirect";

let redirectAuth: Auth | null = null;
let pendingReturn: Promise<LoginResult | null> | null = null;

export type LoginResult = { isNew: boolean };

/** Segunda instancia, solo para la ida y vuelta: la normal sigue con su dominio. */
function getRedirectAuth(auth: Auth) {
  if (!redirectAuth) {
    const app = getApps().some((a) => a.name === REDIRECT_APP)
      ? getApp(REDIRECT_APP)
      : initializeApp({ ...auth.app.options, authDomain: window.location.host }, REDIRECT_APP);
    redirectAuth = initializeAuth(app, {
      persistence: browserSessionPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  }
  return redirectAuth;
}

// Segun la regla del dia, Adblock Plus hace que window.open falle o lo quita del todo.
const canOpenPopup = () => typeof window.open === "function";

const isPopupBlocked = (error: unknown) =>
  (error as { code?: string } | null)?.code === "auth/popup-blocked";

/** Entra con Google. Si la ventana esta bloqueada, la pagina se va a Google y esto no vuelve. */
export async function loginWithGoogleWeb(auth: Auth): Promise<LoginResult> {
  if (canOpenPopup()) {
    try {
      const credential = await signInWithPopup(auth, new GoogleAuthProvider());
      return { isNew: await prepareNewAccount(credential) };
    } catch (error) {
      if (!isPopupBlocked(error)) throw error;
    }
  }

  sessionStorage.setItem(PENDING_KEY, "1");
  try {
    return await signInWithRedirect(getRedirectAuth(auth), new GoogleAuthProvider());
  } catch (error) {
    sessionStorage.removeItem(PENDING_KEY);
    throw error;
  }
}

/** Si se vuelve de Google, termina de entrar. Devuelve null si no habia nada pendiente. */
export function finishGoogleRedirect(auth: Auth): Promise<LoginResult | null> {
  if (pendingReturn) return pendingReturn;
  if (!sessionStorage.getItem(PENDING_KEY)) return Promise.resolve(null);
  sessionStorage.removeItem(PENDING_KEY);

  pendingReturn = (async () => {
    const temporary = getRedirectAuth(auth);
    const credential = await getRedirectResult(temporary);
    if (!credential) return null;
    const isNew = await prepareNewAccount(credential);
    await updateCurrentUser(auth, credential.user);
    await signOut(temporary);
    return { isNew };
  })();
  return pendingReturn;
}
