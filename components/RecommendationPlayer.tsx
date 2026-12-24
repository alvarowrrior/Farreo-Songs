"use client";

import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { CompassIcon } from "lucide-react";
import { ListGlow } from "@/components/preview/ListHero";
import { titleFit } from "@/lib/titleFit";
import PlaylistSongTable from "@/components/PlaylistSongTable";
import RecommendationArtwork from "@/components/RecommendationArtwork";
import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import { auth } from "@/lib/firebase";
import { addSongToPrivatePlaylist, listOwnPrivatePlaylists, type PrivatePlaylist } from "@/lib/privatePlaylists";
import { getMediaUrl } from "@/lib/radioApi";
import { getSharedRecommendation, type WeeklyRecommendation } from "@/lib/recommendations";
import { useNoRecommendIds } from "@/lib/noRecommend";
import { useHiddenSongs } from "@/lib/useHiddenSongs";

export default function RecommendationPlayer({ token }: { token: string }) {
  const { currentSource, currentTrack, isPlaying, toggleTrack } = useMusicPlayer();
  const [recommendation, setRecommendation] = useState<WeeklyRecommendation | null>(null);
  // El enlace es el mismo para todos; lo que el usuario no quiere se quita al mostrarlo.
  const noRecommendIds = useNoRecommendIds();
  const { isVisible } = useHiddenSongs();
  const [authReady, setAuthReady] = useState(!auth);
  const [playlists, setPlaylists] = useState<PrivatePlaylist[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }

    return onAuthStateChanged(auth, () => {
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (!authReady) return;

    let active = true;
    setRecommendation(null);
    setError("");

    getSharedRecommendation(token)
      .then(value => active && setRecommendation(value))
      .catch(reason => active && setError(reason instanceof Error ? reason.message : "No se pudo abrir."));

    const user = auth?.currentUser;
    if (user) {
      listOwnPrivatePlaylists(user.uid)
        .then(value => active && setPlaylists(value))
        .catch(() => undefined);
    } else {
      setPlaylists([]);
    }

    return () => {
      active = false;
    };
  }, [authReady, token]);

  const visibleSongs = (recommendation?.songs || []).filter(song => isVisible(song.id) && !noRecommendIds.has(song.id));
  const tracks = visibleSongs.map(song => ({
    ...song,
    url: getMediaUrl(song.url),
  }));

  // A weekly recommendation needs a unique playback identity so visual context
  // can distinguish "this song is playing FROM the weekly selection" from the
  // same song being played as a loose song or from another playlist.
  const source = recommendation ? {
    id: `recommendation:${token}`,
    name: recommendation.name,
    type: "song" as const,
  } : null;

  return (
    <main className="playlist-admin recommendation-player">
      <ListGlow tracks={visibleSongs} sounding={Boolean(source && currentSource?.id === source.id)} />
      <div className="playlist-admin__content">
        <header className="recommendation-player__header">
          {recommendation ? (
            <RecommendationArtwork
              songs={visibleSongs}
              className="recommendation-player__artwork"
              sizes="160px"
            />
          ) : (
            <CompassIcon size={30} />
          )}
          <div>
            <small>Selección semanal</small>
            <h1 style={titleFit(recommendation?.name || "recomendación")}>{recommendation?.name || (error ? "Recomendación no disponible" : "Preparando recomendación...")}</h1>
          </div>
        </header>

        {error ? (
          <p className="playlist-admin__empty">{error}</p>
        ) : (
          <PlaylistSongTable
            tracks={tracks}
            currentTrackId={currentTrack?.id}
            isPlaying={isPlaying}
            source={source}
            loading={!recommendation}
            onPlayTrack={(track, queue, activeSource) => toggleTrack(track, queue, activeSource)}
            personalPlaylists={playlists}
            onAddToPlaylist={(playlistId, track) => addSongToPrivatePlaylist(playlistId, track.id)}
            onShare={track => void navigator.clipboard.writeText(`${window.location.origin}/play?song=${encodeURIComponent(track.id)}`)}
          />
        )}

        <div
          aria-hidden="true"
          style={{
            height: "calc(84px + 46px + 3rem)",
            flex: "0 0 calc(84px + 46px + 3rem)",
          }}
        />
      </div>
    </main>
  );
}
