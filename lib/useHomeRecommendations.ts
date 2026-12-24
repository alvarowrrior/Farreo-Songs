"use client";

import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getHomeRecommendations, millisecondsUntilNextRecommendationDay, type HomeRecommendations } from "@/lib/recommendations";

/** Recomendaciones de la portada para quien esté conectado; se renuevan solas a medianoche. */
export function useHomeRecommendations(userId?: string | null) {
  const [data, setData] = useState<HomeRecommendations | null>(null);
  const [authReady, setAuthReady] = useState(!auth);
  const [viewerUid, setViewerUid] = useState<string | null>(auth?.currentUser?.uid || null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // The Home component mounts before Firebase has necessarily restored the
  // previous session. Never request/show guest recommendations during that
  // window: wait for the definitive auth state first.
  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (user) => {
      setData(null);
      setLoading(true);
      setLoadError("");
      setViewerUid(user?.uid || null);
      setAuthReady(true);
    });
  }, []);

  const viewer = auth ? viewerUid : userId || null;
  const dayKey = data?.dayKey;

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const load = (force: boolean, fallback: string) => getHomeRecommendations(force)
      .then((value) => {
        if (!active) return;
        setData(value);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setData(null);
        setLoadError(error instanceof Error ? error.message : fallback);
        setLoading(false);
      });

    if (!dayKey) {
      void load(false, "No se pudieron cargar las recomendaciones.");
      return () => { active = false; };
    }
    const timer = window.setTimeout(() => {
      // Hide yesterday's cards while the new day's account snapshot is fetched.
      setLoading(true);
      setLoadError("");
      void load(true, "No se pudieron actualizar las recomendaciones.");
    }, millisecondsUntilNextRecommendationDay());
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [authReady, dayKey, viewer]);

  return { data, setData, loading: !authReady || loading, loadError, viewer, authReady };
}
