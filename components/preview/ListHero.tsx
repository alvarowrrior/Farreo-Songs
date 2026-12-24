"use client";

import { useRef } from "react";
import { LibraryIcon } from "lucide-react";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import RecommendationArtwork from "@/components/RecommendationArtwork";
import { usePreview } from "@/lib/preview";
import { getMediaUrl } from "@/lib/radioApi";
import CoverGlow from "./CoverGlow";
import KineticLyrics from "./KineticLyrics";
import { useStageLyrics } from "./useStageLyrics";

interface ListArt {
  iconUrl?: string | null;
  tracks: { id: string; iconUrl?: string | null }[];
}

/**
 * Fondo de la lista: su portada desenfocada y, si lo que suena sale de ella, la letra gigante
 * junto al título. Su presencia activa la cabecera del rediseño (styles/pages/_preview-lists.scss).
 */
export function ListGlow({ iconUrl, tracks, sounding = false }: ListArt & { sounding?: boolean }) {
  const preview = usePreview();
  const { hasCurrentLyrics, lyricsEnabled } = useMusicPlayer();
  const lyricsRef = useRef<HTMLDivElement>(null);
  const singing = preview && sounding && lyricsEnabled && hasCurrentLyrics;
  useStageLyrics(lyricsRef, singing);
  if (!preview) return null;
  const src = iconUrl || tracks.find((track) => track.iconUrl)?.iconUrl;
  return (
    <>
      <CoverGlow src={src} className="list-glow" />
      {singing && <div ref={lyricsRef} className="list-lyrics"><KineticLyrics /></div>}
    </>
  );
}

/** Portada de una playlist; sin icono propio, el rediseño la compone con sus canciones. */
export function ListCover({ iconUrl, tracks }: ListArt) {
  const preview = usePreview();
  const className = "playlist-admin__playlist-icon playlist-admin__playlist-icon--hero";
  // eslint-disable-next-line @next/next/no-img-element
  if (iconUrl) return <img src={getMediaUrl(iconUrl)} alt="" className={className} />;
  const covers = tracks.filter((track) => track.iconUrl).slice(-4).reverse();
  if (preview && covers.length > 0) return <RecommendationArtwork songs={covers} className={className} sizes="128px" />;
  return <span className={`${className} playlist-admin__playlist-icon--fallback`}><LibraryIcon size={28} /></span>;
}
