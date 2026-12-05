"use client";

import { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";

/** Usuario de Firebase; undefined mientras se comprueba la sesion. */
export function useRitmoUser() {
  const [user, setUser] = useState<User | null | undefined>(() => (auth ? undefined : null));
  useEffect(() => (auth ? onAuthStateChanged(auth, (next) => setUser(next)) : undefined), []);
  return user;
}
