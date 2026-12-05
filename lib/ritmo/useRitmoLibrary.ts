"use client";

// Biblioteca para montar la lista de una sala de Ritmo: catalogo de canciones
// visibles y playlists/albumes. Se recarga al cambiar la sesion.

import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  listRitmoCollections,
  loadRitmoCatalog,
  resolveRitmoCollection,
  type RitmoCatalog,
  type RitmoCollection,
} from "@/lib/ritmo/sources";
import type { RitmoSong } from "@/lib/ritmo/launch";

export interface RitmoLibrary {
  catalog: RitmoCatalog | null;
  collections: RitmoCollection[] | null;
  error: string;
  /** Canciones jugables de una playlist o album. */
  resolve: (collection: RitmoCollection) => Promise<RitmoSong[]>;
}

export function useRitmoLibrary(): RitmoLibrary {
  const [catalog, setCatalog] = useState<RitmoCatalog | null>(null);
  const [collections, setCollections] = useState<RitmoCollection[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    let request = 0;
    const load = (uid: string | null) => {
      const current = ++request;
      Promise.all([loadRitmoCatalog(), listRitmoCollections(uid)])
        .then(([nextCatalog, nextCollections]) => {
          if (!alive || current !== request) return;
          setCatalog(nextCatalog);
          setCollections(nextCollections);
          setError("");
        })
        .catch(() => {
          if (alive && current === request) setError("No se pudo cargar el catálogo de canciones.");
        });
    };
    const unsubscribe = auth ? onAuthStateChanged(auth, (user) => load(user?.uid ?? null)) : (load(null), undefined);
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  const resolve = async (collection: RitmoCollection) => {
    if (!catalog) return [];
    return resolveRitmoCollection(collection, catalog);
  };

  return { catalog, collections, error, resolve };
}
