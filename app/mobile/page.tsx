"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent as ReactChangeEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup, signOut, type User } from "firebase/auth";
import { MAX_PROFILE_NAME, googleProfile, prepareNewAccount, saveProfileWithPhoto } from "@/lib/profileSetup";
import AvatarPicker, { avatarValueOf } from "@/components/AvatarPicker";
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  ChevronDownIcon,
  CompassIcon,
  DicesIcon,
  DownloadIcon,
  Disc3Icon,
  Gamepad2Icon,
  SlidersHorizontalIcon,
  Globe2Icon,
  GripVerticalIcon,
  HeartIcon,
  HomeIcon,
  ImageIcon,
  ListMusicIcon,
  LoaderCircleIcon,
  LockIcon,
  LogInIcon,
  LogOutIcon,
  Mic2Icon,
  Music2Icon,
  MoreHorizontalIcon,
  MoreVerticalIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RadioIcon,
  RotateCcwIcon,
  SearchIcon,
  Share2Icon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  ThumbsDownIcon,
  TrashIcon,
  UserIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { playRitmoSong, ritmoAdvancedHref } from "@/lib/ritmo/launch";
import DownloadButton, { DownloadedMark } from "@/components/preview/DownloadButton";
import MobileDock from "@/components/preview/mobile/MobileDock";
import MobileHome from "@/components/preview/mobile/MobileHome";
import MobileRadio from "@/components/preview/mobile/MobileRadio";
import MobilePlayer from "@/components/preview/mobile/MobilePlayer";
import type { ListCard, MobilePlayback } from "@/components/preview/mobile/types";
import type { ActTarget, HomePlayer } from "@/components/preview/useStageActs";
import { notePick } from "@/lib/playPicks";
import { recordRecent } from "@/lib/recents";
import { titleFit } from "@/lib/titleFit";
import { useLivePosition } from "@/lib/useLivePosition";
import { downloadKey, useDownloads, type DownloadSource } from "@/lib/downloads";
import { usePreview } from "@/lib/preview";
import { toggleListDownload } from "@/lib/listActions";
import { addListToRadio } from "@/lib/radioLists";
import { loadSourceSongs, normalizeText } from "@/lib/sourceTracks";
import SongArtwork from "@/components/SongArtwork";
import YouTubeSongImport from "@/components/YouTubeSongImport";
import { lookupYoutubeTracks } from "@/lib/youtubeTracks";
import RecommendationArtwork from "@/components/RecommendationArtwork";
import AlbumDiscBackdrop from "@/components/AlbumDiscBackdrop";
import SongDiscoverySections from "@/components/SongDiscoverySections";
import {
  useMusicPlayer,
  useMusicPlayerTime,
  type MusicPlaylistSource,
  type MusicTrack,
} from "@/components/MusicPlayerProvider";
import { auth } from "@/lib/firebase";
import {
  addSongToPrivatePlaylist,
  createPrivatePlaylist,
  deletePrivatePlaylist,
  getPrivatePlaylist,
  listOwnPrivatePlaylists,
  removeSongFromPrivatePlaylist,
  reorderPrivatePlaylistSongs,
  touchPrivatePlaylist,
  updatePrivatePlaylist,
  type PrivatePlaylist,
} from "@/lib/privatePlaylists";
import {
  followGlobalPlaylist,
  listFollowedGlobalPlaylists,
  touchFollowedGlobalPlaylist,
  unfollowGlobalPlaylist,
} from "@/lib/globalPlaylistFollows";
import { useHiddenSongs } from "@/lib/useHiddenSongs";
import { computeCurrentLyric, parseLyrics, type CurrentLyric, type LyricCue } from "@/lib/lyrics";
import LyricWords from "@/components/LyricWords";
import {
  calibrateRadioClock,
  getLiveRadioPosition,
  getMediaUrl,
  MUSIC_API_URL,
  radioGet,
  radioPost,
  type ApiPlaylistInfo,
  type ApiSong,
  type RadioState,
} from "@/lib/radioApi";
import {
  addFarreoNativeListener,
  getFarreoNativeAudio,
  type FarreoNativeState,
} from "@/lib/nativeAudio";
import { getFarreoNativeGoogleAuth } from "@/lib/nativeGoogleAuth";
import { formatPlaylistDuration } from "@/lib/playlistDuration";
import { playlistActivityTime } from "@/lib/playlistLibraryOrder";
import {
  followAlbum,
  claimAlbumFirstPlay,
  getAlbum,
  listAlbums,
  revealAlbumTrack,
  touchAlbum,
  unfollowAlbum,
  type AlbumCard,
  type AlbumDetail,
  type AlbumTrackEntry,
} from "@/lib/albums";
import { getHomeRecommendations, getSharedRecommendation, isDailyRecommendationRevealed, markDailyRecommendationRevealed, millisecondsUntilNextRecommendationDay, recommendationHref, type HomeRecommendations, type WeeklyRecommendation } from "@/lib/recommendations";
import { recordSongListened } from "@/lib/listeningHistory";
import { trackPlayback } from "@/lib/listeningEvents";
import TasteSummary from "@/components/TasteSummary";
import MobilePlaylistSuggestions from "@/components/MobilePlaylistSuggestions";
import { isNoRecommended, loadNoRecommend, runNoRecommendAction, useNoRecommendIds } from "@/lib/noRecommend";
import { playRevealSound } from "@/lib/revealSound";

type MobileTab = "home" | "radio" | "playlist" | "search" | "account";
type MobilePlaylist =
  | { kind: "private"; id: string; name: string; iconUrl?: string | null; count: number; visibility?: "private" | "public"; activityAt?: string | null }
  | { kind: "global"; id: string; name: string; iconUrl?: string | null; count: number; followed?: boolean; activityAt?: string | null }
  | { kind: "album"; id: string; name: string; iconUrl?: string | null; count: number; followed?: boolean; activityAt?: string | null; revelationEnabled?: boolean }
  | { kind: "recommendation"; id: string; name: string; iconUrl?: string | null; count: number; songs: ApiSong[]; shareToken: string };

const mobilePlaylistSourceType = (playlist: MobilePlaylist): MusicPlaylistSource["type"] =>
  playlist.kind === "recommendation" ? "song" : playlist.kind;

const toMobileRecommendation = (weekly: WeeklyRecommendation): MobilePlaylist => ({
  kind: "recommendation",
  id: weekly.id,
  name: weekly.name,
  iconUrl: weekly.songs[0]?.iconUrl,
  count: weekly.songs.length,
  songs: weekly.songs,
  shareToken: weekly.shareToken,
});

interface ApiPlaylist {
  id?: string;
  nombre?: string;
  iconUrl?: string | null;
  canciones: ApiSong[];
}

interface MobileActionItem {
  label: string;
  detail?: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void | Promise<void>;
}

interface MobileActionSheet {
  title: string;
  subtitle?: string;
  items: MobileActionItem[];
}

type PlaylistEditorState = {
  mode: "create" | "edit";
  playlist?: MobilePlaylist;
  name: string;
  iconUrl: string;
  visibility: "private" | "public";
};

type MobileAppUpdate = {
  latestVersion: string;
  latestBuild: number;
  installedVersion: string;
  installedBuild: number;
  message?: string;
  downloadUrl?: string;
};

const toMobilePrivatePlaylist = (playlist: PrivatePlaylist): MobilePlaylist => ({
  kind: "private",
  id: playlist.id,
  name: playlist.nombre,
  iconUrl: playlist.iconUrl,
  count: playlist.songIds.length,
  visibility: playlist.visibility,
  activityAt: playlist.lastOpenedAt || playlist.createdAt,
});

const formatTime = (seconds?: number | null) => {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${rest < 10 ? "0" : ""}${rest}`;
};

const formatDate = (value: MusicTrack["createdAt"] | string | null | undefined) => {
  if (!value) return "Desconocida";
  const date = typeof value === "string"
    ? new Date(value)
    : value instanceof Date
      ? value
      : typeof value === "object" && "seconds" in value
        ? new Date(value.seconds * 1000)
        : null;
  if (!date || Number.isNaN(date.getTime())) return "Desconocida";
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "2-digit" });
};

const formatAlbumCountdown = (releaseAt: string | null | undefined, now: number) => {
  if (!releaseAt) return "";
  const seconds = Math.max(0, Math.ceil((new Date(releaseAt).getTime() - now) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds % 60}s`;
};

const playMobileRevealSound = (volume: number) => {
  if (volume <= 0 || typeof window === "undefined") return;
  const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return;
  const context = new AudioContextClass();
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.001, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(Math.min(0.18, Math.max(0.02, volume * 0.16)), context.currentTime + 0.05);
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.9);
  gain.connect(context.destination);
  [392, 523.25, 783.99].forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    oscillator.type = index === 2 ? "sine" : "triangle";
    oscillator.frequency.value = frequency;
    oscillator.connect(gain);
    oscillator.start(context.currentTime + index * 0.08);
    oscillator.stop(context.currentTime + 0.95);
  });
  window.setTimeout(() => void context.close(), 1200);
};

const normalizeSearch = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

const songMatchesQuery = (song: ApiSong, query: string) => {
  const q = normalizeSearch(query);
  if (!q) return false;
  return [song.name, ...(song.variantes || [])]
    .map(normalizeSearch)
    .some((value) => value.includes(q));
};

const SEARCH_PAGE_SIZE = 30;

const getCreatedAtTime = (value: ApiSong["createdAt"]) => {
  if (!value) return 0;
  if (typeof value === "string") {
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : 0;
  }
  if (typeof value === "object" && "seconds" in value) return value.seconds * 1000;
  return 0;
};

const mapSongToTrack = (song: ApiSong, addedAt?: string | null): MusicTrack => ({
  id: song.id,
  name: song.name,
  url: getMediaUrl(song.url),
  variantes: song.variantes,
  lyricsSrt: song.lyricsSrt,
  lyricsUrl: song.lyricsUrl,
  lyricsFileName: song.lyricsFileName,
  staticLyrics: song.staticLyrics,
  duration: song.duration,
  iconUrl: song.iconUrl,
  advancedCoverUrl: song.advancedCoverUrl,
  advancedCoverType: song.advancedCoverType,
  addedAt: addedAt ?? song.addedAt ?? null,
  createdAt: song.createdAt,
  albumId: song.albumId,
  albumEntryId: song.albumEntryId,
  firstListenPending: song.firstListenPending,
});

const getPlaybackOrder = (tracks: MusicTrack[]) => [...tracks].reverse();

interface MobileMiniPlayerProps {
  track: MusicTrack;
  source: MusicPlaylistSource | null;
  nativeAvailable: boolean;
  initialPosition: number;
  duration: number;
  webPosition: number;
  webLyric: CurrentLyric | null;
  lyricCues: LyricCue[];
  isPlaying: boolean;
  isBuffering: boolean;
  canPlayPrev: boolean;
  canPlayNext: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onPrevious: () => void;
  onNext: () => void;
}

function MobileMiniPlayer({
  track,
  source,
  nativeAvailable,
  initialPosition,
  duration,
  webPosition,
  webLyric,
  lyricCues,
  isPlaying,
  isBuffering,
  canPlayPrev,
  canPlayNext,
  onOpen,
  onToggle,
  onPrevious,
  onNext,
}: MobileMiniPlayerProps) {
  const live = useLivePosition(nativeAvailable, initialPosition, duration);
  const displayPosition = nativeAvailable ? live.position : webPosition;
  const displayDuration = live.duration || duration;
  const displayLyric = nativeAvailable
    ? computeCurrentLyric(lyricCues, displayPosition, displayDuration)
    : webLyric;
  const progressPercent = displayDuration > 0
    ? Math.min(100, Math.max(0, (displayPosition / displayDuration) * 100))
    : 0;

  return (
    <div className="mobile-farreo__mini-player">
      <button type="button" className="mobile-farreo__mini-skip" disabled={!canPlayPrev} onClick={onPrevious}>
        <SkipBackIcon size={18} />
      </button>
      <button type="button" className="mobile-farreo__mini-main" onClick={onOpen}>
        <SongArtwork src={track.iconUrl} alt={track.name} className="mobile-farreo__mini-art" />
        <span>
          <strong>{track.name}</strong>
          <small className={displayLyric && !isBuffering ? "mobile-farreo__mini-lyric" : undefined}>
            {isBuffering ? "Preparando audio..." : displayLyric?.text || source?.name || "Farreo"}
          </small>
        </span>
      </button>
      <button type="button" className="mobile-farreo__mini-play" onClick={onToggle}>
        {isBuffering ? (
          <LoaderCircleIcon size={21} className="mobile-farreo__spinner" />
        ) : isPlaying ? (
          <PauseIcon size={20} fill="currentColor" />
        ) : (
          <PlayIcon size={20} fill="currentColor" />
        )}
      </button>
      <button type="button" className="mobile-farreo__mini-skip" disabled={!canPlayNext} onClick={onNext}>
        <SkipForwardIcon size={18} />
      </button>
      <span className="mobile-farreo__mini-progress" aria-hidden="true">
        <span style={{ width: `${progressPercent}%` }} />
      </span>
    </div>
  );
}

export default function MobilePage() {
  const {
    autoRandomPitch,
    canPlayNext,
    canPlayPrev,
    currentSource,
    currentTrack,
    duration,
    enableRadioMode,
    handlePitchChange,
    handleSeek,
    isPlaying,
    isPitchLocked,
    isShuffle,
    loadQueue,
    playbackPitch,
    playNext,
    playPrev,
    playQueue,
    playerMode,
    radioState,
    setAutoRandomPitch,
    setIsShuffle,
    toggleTrack,
    togglePlayPause,
    volume,
  } = useMusicPlayer();
  const { currentLyric, currentTime, lyricOffset } = useMusicPlayerTime();
  const { isVisible, loading: hiddenLoading } = useHiddenSongs();
  const [tab, setTab] = useState<MobileTab>("home");
  const [loadingListId, setLoadingListId] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const noRecommendIds = useNoRecommendIds();
  const router = useRouter();
  const [authReady, setAuthReady] = useState(false);
  const [authWaitVisible, setAuthWaitVisible] = useState(false);
  const [loadedSessionUserId, setLoadedSessionUserId] = useState<string | null>(null);
  const [songs, setSongs] = useState<ApiSong[]>([]);
  const [globalPlaylists, setGlobalPlaylists] = useState<ApiPlaylistInfo[]>([]);
  const [albums, setAlbums] = useState<AlbumCard[]>([]);
  const [recommendations, setRecommendations] = useState<HomeRecommendations | null>(null);
  const [dailyRecommendationRevealing, setDailyRecommendationRevealing] = useState(false);
  const [followedIds, setFollowedIds] = useState<Set<string>>(new Set());
  const [followedActivity, setFollowedActivity] = useState<Map<string, string | null>>(new Map());
  const [privatePlaylists, setPrivatePlaylists] = useState<PrivatePlaylist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<MobilePlaylist | null>(null);
  const [selectedTracks, setSelectedTracks] = useState<MusicTrack[]>([]);
  const [selectedAlbum, setSelectedAlbum] = useState<AlbumDetail | null>(null);
  const [revealingAlbumEntry, setRevealingAlbumEntry] = useState<{ entryId: string; variant: number } | null>(null);
  const [albumClock, setAlbumClock] = useState(Date.now());
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [query, setQuery] = useState("");
  const [searchPage, setSearchPage] = useState(1);
  const [message, setMessage] = useState<string | null>(null);
  const [nativeAvailable, setNativeAvailable] = useState(false);
  const [apkVersion, setApkVersion] = useState<string | null>(null);
  const [availableAppUpdate, setAvailableAppUpdate] = useState<MobileAppUpdate | null>(null);
  const [nativeState, setNativeState] = useState<FarreoNativeState | null>(null);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [playerClosing, setPlayerClosing] = useState(false);
  const [playbackStarting, setPlaybackStarting] = useState(false);
  const [pitchPreview, setPitchPreview] = useState<number | null>(null);
  const [followLyrics, setFollowLyrics] = useState(true);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [lyricsText, setLyricsText] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileAvatar, setProfileAvatar] = useState<string | null>(null);
  const [profileAvatarFile, setProfileAvatarFile] = useState<File | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [actionSheet, setActionSheet] = useState<MobileActionSheet | null>(null);
  const [playlistEditor, setPlaylistEditor] = useState<PlaylistEditorState | null>(null);
  const [playlistSaving, setPlaylistSaving] = useState(false);
  const [radioPreviewState, setRadioPreviewState] = useState<RadioState | null>(null);
  const [showPlaylistReturn, setShowPlaylistReturn] = useState(false);
  const [ownLibraryCanScrollDown, setOwnLibraryCanScrollDown] = useState(false);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);
  const playlistHeroRef = useRef<HTMLElement | null>(null);
  const ownLibraryScrollRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const selectedTracksRef = useRef<MusicTrack[]>([]);
  const playlistDragRef = useRef<{ pointerId: number; fromIndex: number; overIndex: number } | null>(null);
  const [draggedPlaylistIndex, setDraggedPlaylistIndex] = useState<number | null>(null);
  const [mobileDeepLink, setMobileDeepLink] = useState({
    tab: null as string | null,
    playlistId: null as string | null,
    playlistKind: null as string | null,
    songId: null as string | null,
  });
  const handledDeepLinkRef = useRef<string | null>(null);
  const requestedTab = mobileDeepLink.tab;
  const requestedPlaylistId = mobileDeepLink.playlistId;
  const requestedPlaylistKind = mobileDeepLink.playlistKind;
  const requestedSongId = mobileDeepLink.songId;
  const [playlistDropIndex, setPlaylistDropIndex] = useState<number | null>(null);
  const globalCarouselRef = useRef<HTMLDivElement | null>(null);
  const globalCarouselDragRef = useRef<{ pointerId: number; startX: number; startScrollLeft: number; moved: boolean; captured: boolean } | null>(null);
  const globalCarouselMovedRef = useRef(false);
  const globalCarouselRecenterFrameRef = useRef<number | null>(null);
  const sheetDismissDragRef = useRef<{ pointerId: number; startY: number; moved: boolean } | null>(null);
  const timelineGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    vertical: boolean;
    pendingPosition: number | null;
  } | null>(null);
  const timelineSuppressSeekUntilRef = useRef(0);
  const pitchGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    vertical: boolean;
    pendingPitch: number | null;
  } | null>(null);
  const playerGestureRef = useRef<{ pointerId: number; startX: number; startY: number; moved: boolean } | null>(null);
  const suppressPlayerClickUntilRef = useRef(0);
  const playerCloseTimerRef = useRef<number | null>(null);
  const playbackFeedbackTimerRef = useRef<number | null>(null);
  const activePlaybackSnapshotRef = useRef<{ trackId: string | null; position: number }>({ trackId: null, position: 0 });
  const playbackFeedbackOriginRef = useRef<{ trackId: string | null; position: number }>({ trackId: null, position: 0 });

  const applyNativeState = useCallback((incoming: FarreoNativeState) => {
    setNativeState((previous) => {
      const previousVersion = previous?.stateVersion ?? -1;
      const incomingVersion = incoming.stateVersion ?? previousVersion;
      if (previous && incomingVersion < previousVersion) return previous;
      return incoming;
    });
  }, []);

  const visibleSongs = useMemo(
    () => songs.filter((song) => isVisible(song.id)),
    [isVisible, songs],
  );

  const matchingSongs = useMemo(() => visibleSongs
    .map((song, index) => ({ song, index }))
    .filter(({ song }) => !query.trim() || songMatchesQuery(song, query))
    .sort((left, right) => getCreatedAtTime(right.song.createdAt) - getCreatedAtTime(left.song.createdAt) || left.index - right.index)
    .map(({ song }) => song), [query, visibleSongs]);

  const downloads = useDownloads();
  const preview = usePreview();

  const searchedSongs = useMemo(
    () => matchingSongs.slice(0, searchPage * SEARCH_PAGE_SIZE),
    [matchingSongs, searchPage],
  );

  useEffect(() => {
    setSearchPage(1);
  }, [query]);

  const libraryPlaylists = useMemo<MobilePlaylist[]>(() => [
    ...privatePlaylists.map((playlist) => ({
      kind: "private" as const,
      id: playlist.id,
      name: playlist.nombre,
      iconUrl: playlist.iconUrl,
      count: playlist.songIds.length,
      visibility: playlist.visibility,
      activityAt: playlist.lastOpenedAt || playlist.createdAt,
    })),
    ...globalPlaylists
      .filter((playlist) => followedIds.has(playlist.id))
      .map((playlist) => ({
        kind: "global" as const,
        id: playlist.id,
        name: playlist.nombre,
        iconUrl: playlist.iconUrl,
        count: playlist.numCanciones,
        followed: true,
        activityAt: followedActivity.get(playlist.id),
      })),
    ...albums
      .filter((album) => album.isFollowing)
      .map((album) => ({
        kind: "album" as const,
        id: album.id,
        name: album.nombre,
        iconUrl: album.iconUrl,
        count: album.numCanciones,
        followed: true,
        activityAt: album.lastOpenedAt || album.followedAt,
        revelationEnabled: album.revelationEnabled,
      })),
  ].sort((left, right) => playlistActivityTime(right.activityAt) - playlistActivityTime(left.activityAt)), [albums, followedActivity, followedIds, globalPlaylists, privatePlaylists]);

  const updateOwnLibraryScrollHint = useCallback(() => {
    const container = ownLibraryScrollRef.current;
    if (!container) {
      setOwnLibraryCanScrollDown(false);
      return;
    }

    const remainingScroll = container.scrollHeight - container.clientHeight - container.scrollTop;
    setOwnLibraryCanScrollDown(remainingScroll > 4);
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(updateOwnLibraryScrollHint);
    const container = ownLibraryScrollRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(frame);
    }

    const observer = new ResizeObserver(updateOwnLibraryScrollHint);
    observer.observe(container);
    if (container.firstElementChild instanceof HTMLElement) {
      observer.observe(container.firstElementChild);
    }

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [libraryPlaylists.length, tab, updateOwnLibraryScrollHint]);

  const allGlobalCards = useMemo<MobilePlaylist[]>(
    () => globalPlaylists.map((playlist) => ({
      kind: "global",
      id: playlist.id,
      name: playlist.nombre,
      iconUrl: playlist.iconUrl,
      count: playlist.numCanciones,
      followed: followedIds.has(playlist.id),
    })),
    [followedIds, globalPlaylists],
  );

  const allAlbumCards = useMemo<MobilePlaylist[]>(() => albums.map((album) => ({
    kind: "album",
    id: album.id,
    name: album.nombre,
    iconUrl: album.iconUrl,
    count: album.numCanciones,
    followed: album.isFollowing,
    activityAt: album.lastOpenedAt || album.followedAt,
    revelationEnabled: album.revelationEnabled,
  })), [albums]);

  const activeTrack = nativeAvailable ? nativeState?.currentTrack ?? null : currentTrack;
  const activeSource = nativeAvailable ? nativeState?.currentSource ?? null : currentSource;
  const activeIsPlaying = nativeAvailable ? Boolean(nativeState?.isPlaying) : isPlaying;
  const activeIsBuffering = nativeAvailable ? Boolean(nativeState?.isBuffering) : false;
  const showPlaybackLoading = playbackStarting || (activeIsBuffering && !activeIsPlaying);
  const activeCurrentTime = nativeAvailable ? nativeState?.position ?? 0 : currentTime;
  const heardTime = nativeAvailable ? activeCurrentTime : currentTime + lyricOffset;
  const activePitch = nativeAvailable ? nativeState?.pitch ?? playbackPitch : playbackPitch;
  const displayedPitch = pitchPreview ?? activePitch;
  const activeVolume = nativeAvailable ? nativeState?.volume ?? volume : volume;
  const activeShuffle = nativeAvailable ? nativeState?.shuffle ?? isShuffle : isShuffle;
  const activeAutoRandomPitch = nativeAvailable
    ? nativeState?.autoRandomPitch ?? autoRandomPitch
    : autoRandomPitch;
  const activePitchLocked = nativeAvailable ? Boolean(nativeState?.isPitchLocked) : isPitchLocked;
  const activeCanPlayNext = nativeAvailable ? Boolean(nativeState?.canPlayNext) : canPlayNext;
  const activeCanPlayPrev = nativeAvailable ? Boolean(nativeState?.canPlayPrev) : canPlayPrev;
  const displayedRadioState = radioState ?? radioPreviewState;
  const currentDuration = nativeAvailable
    ? nativeState?.duration || activeTrack?.duration || 0
    : playerMode === "radio"
      ? duration || displayedRadioState?.currentItem?.song.duration || 0
      : duration || currentTrack?.duration || 0;
  const liveRadioPosition = displayedRadioState ? getLiveRadioPosition(displayedRadioState) : 0;
  const listQuery = normalizeText(query);
  const matchingLists = preview && listQuery
    ? [...new Map([...libraryPlaylists, ...allGlobalCards, ...allAlbumCards].map((list) => [`${list.kind}:${list.id}`, list])).values()]
      .filter((list) => normalizeText(list.name).includes(listQuery)).slice(0, 12)
    : [];
  const loopGlobalCards = allGlobalCards.length > 1
    ? [...allGlobalCards, ...allGlobalCards, ...allGlobalCards]
    : allGlobalCards;
  const lyricCues = useMemo<LyricCue[]>(() => parseLyrics(lyricsText || activeTrack?.lyricsSrt || ""), [activeTrack?.lyricsSrt, lyricsText]);
  const activeLyric = useMemo(
    () => nativeAvailable
      ? computeCurrentLyric(lyricCues, activeCurrentTime, currentDuration)
      : currentLyric,
    [activeCurrentTime, currentDuration, currentLyric, lyricCues, nativeAvailable],
  );
  const selectedPlaylistIsActive = Boolean(
    selectedPlaylist &&
    activeSource?.id === selectedPlaylist.id &&
    activeSource.type === mobilePlaylistSourceType(selectedPlaylist) &&
    activeTrack,
  );
  const albumDiscActive = Boolean(
    tab === "playlist" &&
    selectedPlaylist?.kind === "album" &&
    activeSource?.type === "album" &&
    activeSource.id === selectedPlaylist.id &&
    activeTrack,
  );
  const albumPageVisible = tab === "playlist" && selectedPlaylist?.kind === "album";

  useEffect(() => {
    const timer = window.setTimeout(() => {
      getHomeRecommendations(true).then(setRecommendations).catch(() => undefined);
    }, millisecondsUntilNextRecommendationDay());
    return () => window.clearTimeout(timer);
  }, [recommendations?.dayKey]);

  // Al volver a Inicio se piden de nuevo (las semanales cambian mientras
  // escuchas), como mucho cada 2 minutos.
  const recommendationsFetchedAtRef = useRef(Date.now());
  useEffect(() => {
    if (tab !== "home" || !user) return;
    if (Date.now() - recommendationsFetchedAtRef.current < 2 * 60_000) return;
    recommendationsFetchedAtRef.current = Date.now();
    getHomeRecommendations().then(setRecommendations).catch(() => undefined);
  }, [tab, user]);

  useEffect(() => {
    if (activeSource?.type !== "album" || !activeTrack?.albumEntryId || activeTrack.firstListenPending !== false) return;
    setSelectedAlbum((current) => {
      if (!current || current.id !== activeSource.id) return current;
      return {
        ...current,
        tracks: current.tracks.map((entry) => entry.entryId === activeTrack.albumEntryId && entry.song
          ? { ...entry, song: { ...entry.song, firstListenPending: false } }
          : entry),
      };
    });
    setSelectedTracks((current) => current.map((track) => track.albumEntryId === activeTrack.albumEntryId
      ? { ...track, firstListenPending: false }
      : track));
  }, [activeSource?.id, activeSource?.type, activeTrack?.albumEntryId, activeTrack?.firstListenPending]);
  activePlaybackSnapshotRef.current = { trackId: activeTrack?.id ?? null, position: activeCurrentTime };

  const activeTrackId = activeTrack?.id;
  useEffect(() => {
    if (activeTrackId && activeIsPlaying) recordSongListened(activeTrackId);
  }, [activeIsPlaying, activeTrackId]);

  // Escuchas para las recomendaciones (cuanto suena cada cancion).
  const listenSource = playerMode === "radio" ? "radio" : activeSource?.type;
  useEffect(() => {
    trackPlayback({ songId: activeTrackId, isPlaying: activeIsPlaying, durationSeconds: currentDuration, source: listenSource, rate: activePitch });
  }, [activeTrackId, activeIsPlaying, currentDuration, listenSource, activePitch]);

  // «Sigue escuchando»: PreviewShell apunta lo del reproductor web y aquí, lo del nativo.
  useEffect(() => {
    if (preview && nativeAvailable && activeIsPlaying) recordRecent(activeSource, activeTrack);
  }, [activeIsPlaying, activeSource, activeTrack, nativeAvailable, preview]);

  // Cada pestaña se abre arriba, e Inicio, por donde se dejó.
  const homeScrollRef = useRef(0);
  const openedListId = selectedPlaylist?.id;
  useLayoutEffect(() => {
    if (!preview) return undefined;
    window.scrollTo(0, tab === "home" ? homeScrollRef.current : 0);
    if (tab !== "home") return undefined;
    const remember = () => { homeScrollRef.current = window.scrollY; };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [openedListId, preview, tab]);

  useEffect(() => {
    selectedTracksRef.current = selectedTracks;
  }, [selectedTracks]);

  useEffect(() => () => {
    if (playerCloseTimerRef.current !== null) window.clearTimeout(playerCloseTimerRef.current);
    if (playbackFeedbackTimerRef.current !== null) window.clearTimeout(playbackFeedbackTimerRef.current);
  }, []);

  useEffect(() => {
    if (!activeIsPlaying || activeIsBuffering) return;
    setPlaybackStarting(false);
    if (playbackFeedbackTimerRef.current !== null) {
      window.clearTimeout(playbackFeedbackTimerRef.current);
      playbackFeedbackTimerRef.current = null;
    }
  }, [activeIsBuffering, activeIsPlaying]);

  useEffect(() => {
    if (authReady) {
      setAuthWaitVisible(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setAuthWaitVisible(true), 160);
    return () => window.clearTimeout(timer);
  }, [authReady]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
      setMobileDeepLink({
        tab: params.get("tab"),
        playlistId: params.get("playlist"),
        playlistKind: params.get("kind"),
        songId: params.get("song"),
      });
  }, []);

  useEffect(() => {
    if (tab !== "playlist" || !selectedPlaylist) {
      setShowPlaylistReturn(false);
      return undefined;
    }

    const updateReturnButton = () => {
      const heroBottom = playlistHeroRef.current?.getBoundingClientRect().bottom ?? Infinity;
      const nextValue = heroBottom <= 4;
      setShowPlaylistReturn((current) => current === nextValue ? current : nextValue);
    };

    updateReturnButton();
    window.addEventListener("scroll", updateReturnButton, { passive: true });
    return () => window.removeEventListener("scroll", updateReturnButton);
  }, [selectedPlaylist, tab]);

  useEffect(() => {
    if (tab !== "radio") return undefined;

    let cancelled = false;
    const applyPreview = (state: RadioState) => {
      calibrateRadioClock(state, Date.now());
      if (!cancelled) setRadioPreviewState(state);
    };
    const refresh = () => {
      void radioGet<RadioState>("/radio").then(applyPreview).catch(() => undefined);
    };

    refresh();
    if (typeof EventSource === "undefined") return () => {
      cancelled = true;
    };

    const events = new EventSource(`${MUSIC_API_URL}/radio/events`);
    const handleRadioEvent = (event: Event) => {
      try {
        applyPreview(JSON.parse((event as MessageEvent).data) as RadioState);
      } catch {
        // The next event or a manual visit will provide a full snapshot.
      }
    };
    ["state", "play", "pause", "seek", "skip", "queue", "settings", "clear", "advance"].forEach((eventName) => {
      events.addEventListener(eventName, handleRadioEvent);
    });

    return () => {
      cancelled = true;
      events.close();
    };
  }, [tab]);

  useEffect(() => {
    if (allGlobalCards.length < 2) return undefined;
    const carousel = globalCarouselRef.current;
    if (!carousel) return undefined;

    const frame = window.requestAnimationFrame(() => {
      carousel.scrollLeft = carousel.scrollWidth / 3;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [allGlobalCards.length]);

  const privatePlaylistTracks = useCallback((playlist: PrivatePlaylist, youtubeSongs: ApiSong[] = []) => {
    const byId = new Map([...visibleSongs, ...youtubeSongs.filter((song) => isVisible(song.id))].map((song) => [song.id, song]));
    const entries = playlist.songEntries.length > 0
      ? playlist.songEntries
      : playlist.songIds.map((songId) => ({ songId, addedAt: null }));

    return entries
      .map((entry) => {
        const song = byId.get(entry.songId);
        return song ? mapSongToTrack(song, entry.addedAt) : null;
      })
      .filter((track): track is MusicTrack => Boolean(track));
  }, [isVisible, visibleSongs]);

  const showMessage = useCallback((text: string) => {
    setMessage(text);
    window.setTimeout(() => setMessage(null), 2300);
  }, []);

  const reloadUserLibrary = useCallback(async (targetUser = user) => {
    if (!targetUser) {
      setPrivatePlaylists([]);
      setFollowedIds(new Set());
      setFollowedActivity(new Map());
      return;
    }

    const [own, followed] = await Promise.all([
      listOwnPrivatePlaylists(targetUser.uid),
      listFollowedGlobalPlaylists(targetUser.uid),
    ]);
    setPrivatePlaylists(own);
    setFollowedIds(new Set(followed.map((item) => item.playlistId)));
    setFollowedActivity(new Map(followed.map((item) => [item.playlistId, item.lastOpenedAt || item.followedAt])));
  }, [user]);

  const closeActionSheet = () => setActionSheet(null);

  const runActionItem = (item: MobileActionItem) => {
    if (item.disabled) return;
    setActionSheet(null);
    void item.onSelect();
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const longPressProps = (open: () => void) => ({
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if ((event.target as Element).closest("[data-no-long-press]")) return;
      clearLongPress();
      longPressFiredRef.current = false;
      longPressTimerRef.current = window.setTimeout(() => {
        longPressFiredRef.current = true;
        open();
      }, 520);
    },
    onPointerUp: clearLongPress,
    onPointerCancel: clearLongPress,
    onPointerLeave: clearLongPress,
    onContextMenu: (event: ReactMouseEvent) => {
      event.preventDefault();
      if ((event.target as Element).closest("[data-no-long-press]")) return;
      clearLongPress();
      open();
    },
  });

  const consumeLongPressClick = () => {
    if (!longPressFiredRef.current) return false;
    longPressFiredRef.current = false;
    return true;
  };

  /** Pulsación larga que se traga el toque con el que termina. */
  const holdProps = (open: () => void) => ({
    ...longPressProps(open),
    onClickCapture: (event: ReactMouseEvent) => {
      if (!consumeLongPressClick()) return;
      event.preventDefault();
      event.stopPropagation();
    },
  });

  const beginGlobalCarouselDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Touch devices already provide inertial horizontal scrolling. Keep the
    // pointer implementation only for the desktop mobile preview.
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const carousel = globalCarouselRef.current;
    if (!carousel) return;

    globalCarouselDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: carousel.scrollLeft,
      moved: false,
      captured: false,
    };
    globalCarouselMovedRef.current = false;
  };

  const moveGlobalCarouselDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = globalCarouselDragRef.current;
    const carousel = globalCarouselRef.current;
    if (!drag || !carousel || drag.pointerId !== event.pointerId) return;

    const distance = event.clientX - drag.startX;
    if (Math.abs(distance) > 14) {
      drag.moved = true;
      if (!drag.captured) {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.captured = true;
      }
      clearLongPress();
      event.preventDefault();
      carousel.scrollLeft = drag.startScrollLeft - distance;
    }
  };

  const finishGlobalCarouselDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = globalCarouselDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    globalCarouselMovedRef.current = drag.moved;
    globalCarouselDragRef.current = null;
    if (drag.moved) {
      // Consume only the click created by this drag, never the user's next tap.
      window.setTimeout(() => {
        globalCarouselMovedRef.current = false;
      }, 0);
    }
    if (!drag.moved || allGlobalCards.length < 2) return;

    window.requestAnimationFrame(() => {
      const carousel = globalCarouselRef.current;
      if (!carousel) return;
      const segmentWidth = carousel.scrollWidth / 3;
      if (segmentWidth <= 0) return;
      if (carousel.scrollLeft < segmentWidth * 0.08) {
        carousel.scrollLeft += segmentWidth;
      } else if (carousel.scrollLeft > segmentWidth * 1.92) {
        carousel.scrollLeft -= segmentWidth;
      }
    });
  };

  const recenterGlobalCarousel = () => {
    if (allGlobalCards.length < 2 || globalCarouselRecenterFrameRef.current !== null) return;

    globalCarouselRecenterFrameRef.current = window.requestAnimationFrame(() => {
      globalCarouselRecenterFrameRef.current = null;
      const carousel = globalCarouselRef.current;
      if (!carousel) return;

      const segmentWidth = carousel.scrollWidth / 3;
      if (segmentWidth <= 0) return;

      // El contenido se triplica: cuando el desplazamiento entra en uno de los
      // extremos, saltamos una copia completa sin cambiar lo que se ve.
      if (carousel.scrollLeft < segmentWidth * 0.08) {
        carousel.scrollLeft += segmentWidth;
      } else if (carousel.scrollLeft > segmentWidth * 1.92) {
        carousel.scrollLeft -= segmentWidth;
      }
    });
  };

  const beginPlaybackFeedback = useCallback(() => {
    playbackFeedbackOriginRef.current = activePlaybackSnapshotRef.current;
    setPlaybackStarting(true);
    if (playbackFeedbackTimerRef.current !== null) {
      window.clearTimeout(playbackFeedbackTimerRef.current);
    }
    playbackFeedbackTimerRef.current = window.setTimeout(() => {
      setPlaybackStarting(false);
      playbackFeedbackTimerRef.current = null;
    }, 5000);
  }, []);

  const finishPlaybackFeedback = useCallback(() => {
    setPlaybackStarting(false);
    if (playbackFeedbackTimerRef.current !== null) {
      window.clearTimeout(playbackFeedbackTimerRef.current);
      playbackFeedbackTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (nativeAvailable || !playbackStarting || !activeIsPlaying) return;
    const origin = playbackFeedbackOriginRef.current;
    const trackChanged = Boolean(activeTrack?.id && activeTrack.id !== origin.trackId);
    const advancedSameTrack = activeTrack?.id === origin.trackId && activeCurrentTime > origin.position + 0.06;
    const restartedSameTrack = activeTrack?.id === origin.trackId &&
      origin.position > 0.3 && activeCurrentTime > 0.03 && activeCurrentTime < origin.position - 0.25;

    // En web `isPlaying` puede permanecer en true durante todo un salto. El
    // avance temporal de la pista nueva es la confirmacion fiable de arranque.
    if ((trackChanged && activeCurrentTime > 0.03) || advancedSameTrack || restartedSameTrack) {
      finishPlaybackFeedback();
    }
  }, [activeCurrentTime, activeIsPlaying, activeTrack?.id, finishPlaybackFeedback, nativeAvailable, playbackStarting]);

  const openAdvancedPlayer = useCallback(() => {
    if (playerCloseTimerRef.current !== null) {
      window.clearTimeout(playerCloseTimerRef.current);
      playerCloseTimerRef.current = null;
    }
    setPlayerClosing(false);
    setPlayerOpen(true);
  }, []);

  const closeAdvancedPlayer = useCallback(() => {
    setPlayerOpen(false);
    setPlayerClosing(true);
    if (playerCloseTimerRef.current !== null) window.clearTimeout(playerCloseTimerRef.current);
    playerCloseTimerRef.current = window.setTimeout(() => {
      setPlayerClosing(false);
      playerCloseTimerRef.current = null;
    }, 300);
  }, []);

  const beginSheetDismiss = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    sheetDismissDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      moved: false,
    };
  };

  const moveSheetDismiss = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = sheetDismissDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.clientY - drag.startY > 10) drag.moved = true;
  };

  const finishSheetDismiss = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = sheetDismissDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    sheetDismissDragRef.current = null;

    // El asa y toda la portada cierran con un toque. Arrastrar hacia abajo
    // desde arriba permite ocultar el panel sin tener que alcanzar el asa.
    if (!drag.moved || event.clientY - drag.startY > 64) closeAdvancedPlayer();
  };

  const beginPlayerGesture = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    playerGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  };

  const movePlayerGesture = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = playerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 9) {
      gesture.moved = true;
    }
  };

  const finishPlayerGesture = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = playerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.moved) suppressPlayerClickUntilRef.current = Date.now() + 400;
    playerGestureRef.current = null;
  };

  const guardPlayerClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (Date.now() >= suppressPlayerClickUntilRef.current) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const beginTimelineGesture = (event: ReactPointerEvent<HTMLInputElement>) => {
    timelineGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      vertical: false,
      pendingPosition: null,
    };
  };

  const moveTimelineGesture = (event: ReactPointerEvent<HTMLInputElement>) => {
    const gesture = timelineGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const horizontalDistance = Math.abs(event.clientX - gesture.startX);
    const verticalDistance = Math.abs(event.clientY - gesture.startY);
    if (verticalDistance > horizontalDistance + 6) gesture.vertical = true;
  };

  const finishTimelineGesture = (event: ReactPointerEvent<HTMLInputElement>) => {
    const gesture = timelineGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    timelineGestureRef.current = null;
    if (gesture.vertical) {
      timelineSuppressSeekUntilRef.current = Date.now() + 300;
      return;
    }
    if (!gesture.vertical && gesture.pendingPosition !== null) {
      void seekMobileTrack(gesture.pendingPosition);
    }
  };

  const activateNativeAudio = useCallback(async () => {
    const native = getFarreoNativeAudio();
    if (!native) return null;

    try {
      const state = await native.getState();
      applyNativeState(state);
      setNativeAvailable(true);
      return native;
    } catch {
      setNativeState(null);
      setNativeAvailable(false);
      return null;
    }
  }, [applyNativeState]);

  const openAppUpdate = useCallback(async (url: string) => {
    const native = getFarreoNativeAudio();
    try {
      if (native?.openExternalUrl) {
        await native.openExternalUrl({ url });
        return;
      }
    } catch {
      // Older APKs fall back to normal navigation.
    }
    window.location.assign(url);
  }, []);

  useEffect(() => {
    const native = getFarreoNativeAudio();
    if (!native) return;

    let disposed = false;
    const checkForUpdate = async () => {
      let info: Awaited<ReturnType<typeof native.getAppInfo>>;
      try {
        info = await native.getAppInfo();
        if (disposed) return;
        setApkVersion(info.version || null);
      } catch {
        if (!disposed) setApkVersion(null);
        return;
      }

      try {
        const response = await fetch(`/mobile-app-version.json?check=${Date.now()}`, {
          cache: "no-store",
        });
        if (!response.ok) return;

        const release = await response.json() as Partial<MobileAppUpdate>;
        const latestBuild = Number(release.latestBuild);
        if (disposed || !Number.isInteger(latestBuild)) return;

        if (latestBuild > info.build) {
          setAvailableAppUpdate({
            latestVersion: release.latestVersion || String(latestBuild),
            latestBuild,
            installedVersion: info.version,
            installedBuild: info.build,
            message: release.message,
            downloadUrl: release.downloadUrl,
          });
        } else {
          setAvailableAppUpdate(null);
        }
      } catch {
        // An unavailable manifest must never prevent the app from opening.
      }
    };

    void checkForUpdate();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void checkForUpdate();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!nativeAvailable) return undefined;

    let disposed = false;
    const syncPendingFirstPlays = async () => {
      const native = getFarreoNativeAudio();
      if (!native?.getPendingFirstPlays || !native.confirmFirstPlay) return;
      const pending = await native.getPendingFirstPlays().catch(() => ({ items: [] }));
      for (const item of pending.items || []) {
        try {
          const result = await claimAlbumFirstPlay(item.albumId, item.albumEntryId);
          applyNativeState(await native.confirmFirstPlay({ ...item, forcePitch: result.forcePitch }));
        } catch {
          // Se conserva en Android y se reintenta cuando la WebView vuelva a estar activa.
        }
      }
    };
    const syncState = (payload: unknown) => {
      if (disposed || !payload || typeof payload !== "object") return;
      const incoming = payload as FarreoNativeState;
      setNativeState((previous) => {
        const previousVersion = previous?.stateVersion ?? -1;
        const incomingVersion = incoming.stateVersion ?? previousVersion;
        if (previous && incomingVersion < previousVersion) return previous;
        return {
          ...((previous ?? { isAvailable: true }) as FarreoNativeState),
          ...incoming,
        };
      });
    };
    const handles = [
      addFarreoNativeListener("state", syncState),
      addFarreoNativeListener("trackChanged", syncState),
      addFarreoNativeListener("firstListenStarted", (payload) => {
        syncState(payload);
        void syncPendingFirstPlays();
      }),
      addFarreoNativeListener("ended", syncState),
      addFarreoNativeListener("progress", () => {
        // Un evento de progreso solo se emite cuando Media3 esta reproduciendo:
        // sirve de confirmacion incluso si el evento READY se perdio al montar.
        finishPlaybackFeedback();
        setNativeState((previous) => previous && (!previous.isPlaying || previous.isBuffering)
          ? { ...previous, isPlaying: true, isBuffering: false }
          : previous);
      }),
      addFarreoNativeListener("error", (payload) => {
        if (!payload || typeof payload !== "object") return;
        const text = (payload as { message?: string }).message;
        finishPlaybackFeedback();
        if (text) showMessage(text);
      }),
    ];
    void syncPendingFirstPlays();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void syncPendingFirstPlays();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      handles.forEach((promise) => {
        void promise.then((handle) => handle?.remove()).catch(() => undefined);
      });
    };
  }, [applyNativeState, finishPlaybackFeedback, nativeAvailable, showMessage]);

  useEffect(() => {
    if (!nativeAvailable || !playerOpen) return undefined;
    const native = getFarreoNativeAudio();
    if (!native) return undefined;
    let disposed = false;

    const syncProgress = (payload: unknown) => {
      if (disposed || document.visibilityState === "hidden" || !payload || typeof payload !== "object") return;
      const data = payload as { position?: number; duration?: number };
      setNativeState((prev) => prev ? {
        ...prev,
        position: typeof data.position === "number" ? data.position : prev.position,
        duration: typeof data.duration === "number" ? data.duration : prev.duration,
      } : prev);
    };

    void native.getState().then((state) => {
      if (!disposed) applyNativeState(state);
    }).catch(() => undefined);
    const handle = addFarreoNativeListener("progress", syncProgress);
    return () => {
      disposed = true;
      void handle.then((listener) => listener?.remove()).catch(() => undefined);
    };
  }, [applyNativeState, nativeAvailable, playerOpen]);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      void loadNoRecommend().catch(() => undefined);
      setProfileName(nextUser?.displayName || "");
      setProfileAvatar(avatarValueOf(nextUser?.photoURL));
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    setLyricsText(activeTrack?.lyricsSrt || "");
    setLyricsOpen(false);
    if (!activeTrack?.lyricsUrl) return;

    let cancelled = false;
    fetch(getMediaUrl(activeTrack.lyricsUrl))
      .then((res) => res.ok ? res.text() : "")
      .then((text) => {
        if (!cancelled && text) setLyricsText(text);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [activeTrack?.id, activeTrack?.lyricsSrt, activeTrack?.lyricsUrl]);

  useEffect(() => {
    if (!playerOpen || !followLyrics) return;
    activeLyricRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeLyric?.id, followLyrics, playerOpen]);

  useEffect(() => {
    if (!authReady) return;

    const load = async () => {
      try {
        const [songData, playlistData, albumData, recommendationData] = await Promise.all([
          radioGet<ApiSong[]>("/canciones"),
          radioGet<ApiPlaylistInfo[]>("/playlists"),
          listAlbums().catch(() => []),
          getHomeRecommendations().catch(() => null),
        ]);
        setSongs(songData);
        setGlobalPlaylists(playlistData);
        setAlbums(albumData);
        setRecommendations(recommendationData);

        if (user) {
          const [own, followed] = await Promise.all([
            listOwnPrivatePlaylists(user.uid),
            listFollowedGlobalPlaylists(user.uid),
          ]);
          setPrivatePlaylists(own);
          setFollowedIds(new Set(followed.map((item) => item.playlistId)));
          setFollowedActivity(new Map(followed.map((item) => [item.playlistId, item.lastOpenedAt || item.followedAt])));
          setLoadedSessionUserId(user.uid);
        } else {
          setPrivatePlaylists([]);
          setFollowedIds(new Set());
          setFollowedActivity(new Map());
          setLoadedSessionUserId(null);
        }
      } catch {
        if (user) setLoadedSessionUserId(user.uid);
        showMessage("No se pudo cargar Farreo.");
      }
    };

    void load();
  }, [authReady, showMessage, user]);

  const playTracks = useCallback(async (
    tracks: MusicTrack[],
    source: MusicPlaylistSource | null,
    index = 0,
    options?: { shuffle?: boolean },
  ) => {
    beginPlaybackFeedback();
    const shuffleForThisPlay = options?.shuffle ?? activeShuffle;
    try {
      const native = await activateNativeAudio();
      if (native) {
        const loaded = await native.loadQueue({
          tracks,
          startIndex: index,
          source,
          shuffle: options?.shuffle === false ? activeShuffle : shuffleForThisPlay,
          autoRandomPitch: activeAutoRandomPitch,
          pitch: activePitch,
          volume: activeVolume,
        });
        applyNativeState(loaded);
        applyNativeState(await native.play());
        return;
      }

      if (options?.shuffle === false && activeShuffle) {
        const requestedTrack = tracks[index];
        if (requestedTrack) toggleTrack(requestedTrack, tracks, source);
        return;
      }

      playQueue(tracks, index, source);
    } catch (error) {
      setPlaybackStarting(false);
      throw error;
    }
  }, [activateNativeAudio, activeAutoRandomPitch, activePitch, activeShuffle, activeVolume, applyNativeState, beginPlaybackFeedback, playQueue, toggleTrack]);

  const loadPlaylist = useCallback(async (
    playlist: MobilePlaylist,
    shouldPlay = false,
    openPlaylistTab = true,
  ) => {
    try {
      setLoadingPlaylist(true);
      if (openPlaylistTab) {
        setSelectedPlaylist(playlist);
        setSelectedTracks([]);
        setTab("playlist");
      }

      let tracks: MusicTrack[] = [];
      let source: MusicPlaylistSource;
      let resolvedPlaylist = playlist;
      if (playlist.kind === "global") {
        setSelectedAlbum(null);
        const data = await radioGet<ApiPlaylist>(`/playlist/${encodeURIComponent(playlist.id)}`);
        tracks = (data.canciones || [])
          .filter((song) => isVisible(song.id))
          .map((song) => mapSongToTrack(song));
        resolvedPlaylist = {
          ...playlist,
          name: data.nombre || playlist.name,
          iconUrl: data.iconUrl || playlist.iconUrl,
          count: tracks.length,
        };
        source = { id: playlist.id, name: resolvedPlaylist.name, type: "global" };
        if (openPlaylistTab && user && followedIds.has(playlist.id)) {
          const openedAt = new Date().toISOString();
          setFollowedActivity((current) => new Map(current).set(playlist.id, openedAt));
          void touchFollowedGlobalPlaylist(user.uid, playlist.id).catch(() => undefined);
        }
      } else if (playlist.kind === "private") {
        setSelectedAlbum(null);
        const fullPlaylist = await getPrivatePlaylist(playlist.id);
        if (!fullPlaylist) throw new Error("Playlist no encontrada.");
        const youtubeSongs = await lookupYoutubeTracks(fullPlaylist.songIds);
        tracks = privatePlaylistTracks(fullPlaylist, youtubeSongs);
        resolvedPlaylist = toMobilePrivatePlaylist(fullPlaylist);
        source = { id: playlist.id, name: resolvedPlaylist.name, type: "private" };
        if (openPlaylistTab && user?.uid === fullPlaylist.ownerId) {
          const openedAt = new Date().toISOString();
          setPrivatePlaylists((current) => current.map((item) =>
            item.id === playlist.id ? { ...item, lastOpenedAt: openedAt } : item
          ));
          void touchPrivatePlaylist(playlist.id).catch(() => undefined);
        }
      } else if (playlist.kind === "recommendation") {
        setSelectedAlbum(null);
        // Las semanales personales se renuevan mientras escuchas: se pide la actual.
        let weeklySongs = playlist.songs;
        try {
          weeklySongs = (await getSharedRecommendation(playlist.shareToken)).songs;
        } catch {
          /* sin conexion: la que ya teniamos */
        }
        tracks = weeklySongs.filter((song) => !isNoRecommended(song.id)).map((song) => mapSongToTrack(song));
        resolvedPlaylist = { ...playlist, count: tracks.length };
        source = { id: playlist.id, name: playlist.name, type: "song" };
      } else {
        const data = await getAlbum(playlist.id);
        setSelectedAlbum(data);
        setAlbumClock(data.serverTime);
        tracks = data.tracks
          .filter((entry) => entry.song && (entry.state === "revealed" || entry.state === "normal"))
          .map((entry) => mapSongToTrack(entry.song!, entry.addedAt));
        resolvedPlaylist = {
          ...playlist,
          name: data.nombre,
          iconUrl: data.iconUrl,
          count: data.numCanciones,
          followed: data.isFollowing,
          revelationEnabled: data.revelationEnabled,
          activityAt: data.lastOpenedAt || data.followedAt,
        };
        source = { id: playlist.id, name: data.nombre, type: "album" };
        if (openPlaylistTab && data.isFollowing && user) {
          const openedAt = new Date().toISOString();
          setAlbums((current) => current.map((item) => item.id === data.id ? { ...item, lastOpenedAt: openedAt } : item));
          void touchAlbum(data.id).catch(() => undefined);
        }
      }

      const playbackTracks = getPlaybackOrder(tracks);
      setSelectedPlaylist(resolvedPlaylist);
      setSelectedTracks(tracks);
      if (shouldPlay && playbackTracks.length > 0) {
        const startIndex = activeShuffle ? Math.floor(Math.random() * playbackTracks.length) : 0;
        await playTracks(playbackTracks, source, startIndex, { shuffle: activeShuffle });
      } else if (activeSource?.id === source.id && activeSource.type === source.type) {
        loadQueue(playbackTracks, source);
      }
    } catch {
      showMessage("No se pudo abrir la playlist.");
      setSelectedTracks([]);
    } finally {
      setLoadingPlaylist(false);
    }
  }, [activeShuffle, activeSource, followedIds, isVisible, loadQueue, playTracks, privatePlaylistTracks, showMessage, user]);

  useEffect(() => {
    if (!selectedAlbum?.tracks.some((entry) => entry.state === "scheduled")) return;
    const timer = window.setInterval(() => setAlbumClock((value) => value + 1000), 1000);
    return () => window.clearInterval(timer);
  }, [selectedAlbum]);

  useEffect(() => {
    if (!selectedPlaylist || selectedPlaylist.kind !== "album" || !selectedAlbum) return;
    const released = selectedAlbum.tracks.some((entry) => entry.state === "scheduled" && entry.releaseAt && new Date(entry.releaseAt).getTime() <= albumClock);
    if (released) void loadPlaylist(selectedPlaylist, false, false);
  }, [albumClock, loadPlaylist, selectedAlbum, selectedPlaylist]);

  useEffect(() => {
    if (
      selectedPlaylist ||
      !activeSource ||
      (activeSource.type !== "private" && activeSource.type !== "global" && activeSource.type !== "album")
    ) {
      return;
    }

    const match = [...libraryPlaylists, ...allGlobalCards, ...allAlbumCards].find((playlist) =>
      playlist.id === activeSource.id && playlist.kind === activeSource.type
    );
    if (match) void loadPlaylist(match, false, false);
  }, [activeSource, allAlbumCards, allGlobalCards, libraryPlaylists, loadPlaylist, selectedPlaylist]);

  useEffect(() => {
    if (requestedTab === "radio") setTab("radio");
    if (requestedTab === "account") setTab("account");
  }, [requestedTab]);

  useEffect(() => {
    if (!requestedPlaylistId || (requestedPlaylistKind !== "global" && requestedPlaylistKind !== "private" && requestedPlaylistKind !== "album")) return;
    const key = `${requestedPlaylistKind}:${requestedPlaylistId}`;
    if (handledDeepLinkRef.current === key) return;

    const candidates = requestedPlaylistKind === "global"
      ? allGlobalCards
      : requestedPlaylistKind === "album"
        ? allAlbumCards
        : libraryPlaylists;
    const playlist = candidates.find((item) => item.id === requestedPlaylistId && item.kind === requestedPlaylistKind);
    if (!playlist) return;

    handledDeepLinkRef.current = key;
    void loadPlaylist(playlist, false, true);
  }, [allAlbumCards, allGlobalCards, libraryPlaylists, loadPlaylist, requestedPlaylistId, requestedPlaylistKind]);

  const playSong = useCallback(async (song: ApiSong) => {
    const track = mapSongToTrack(song);
    await playTracks([track], { id: song.id, name: "Canción suelta", type: "song" }, 0, { shuffle: false });
  }, [playTracks]);

  const revealDailyRecommendation = useCallback(() => {
    const song = recommendations?.dailySong;
    if (!song || !recommendations || dailyRecommendationRevealing) return;
    setDailyRecommendationRevealing(true);
    markDailyRecommendationRevealed(recommendations.dayKey, song.id);
    playRevealSound(activeVolume);
    window.setTimeout(() => {
      setDailyRecommendationRevealing(false);
    }, 1350);
  }, [activeVolume, dailyRecommendationRevealing, recommendations]);

  useEffect(() => {
    if (!requestedSongId || songs.length === 0) return;
    const key = `song:${requestedSongId}`;
    if (handledDeepLinkRef.current === key) return;

    handledDeepLinkRef.current = key;
    const song = songs.find((entry) => entry.id === requestedSongId);
    if (!song) {
      showMessage("No se encontró la canción compartida.");
      return;
    }

    setTab("home");
    openAdvancedPlayer();
    void playSong(song);
  }, [openAdvancedPlayer, playSong, requestedSongId, showMessage, songs]);

  const shareUrl = async (url: string, title: string) => {
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
      } else {
        await navigator.clipboard.writeText(url);
        showMessage("Enlace copiado.");
      }
    } catch {
      await navigator.clipboard.writeText(url).catch(() => undefined);
      showMessage("Enlace copiado.");
    }
  };

  const sharePlaylist = (playlist: MobilePlaylist) => {
    const href = playlist.kind === "recommendation"
      ? recommendationHref(playlist.shareToken)
      : `/${playlist.kind === "global" ? "playlist" : playlist.kind === "album" ? "album" : "user-playlist"}/${encodeURIComponent(playlist.id)}`;
    void shareUrl(`${window.location.origin}${href}`, playlist.name);
  };

  const copyShareLink = async (value: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showMessage(successMessage);
    } catch {
      showMessage("No se pudo copiar el enlace.");
    }
  };

  const openSongShareSheet = (song: Pick<ApiSong, "id" | "name"> & { url?: string }) => {
    const farreoUrl = `${window.location.origin}/play?song=${encodeURIComponent(song.id)}`;
    const youtubeSource = song.id.startsWith("youtube:");
    const mediaUrl = youtubeSource
      ? `https://www.youtube.com/watch?v=${song.id.slice("youtube:".length)}`
      : getMediaUrl(song.url);
    setActionSheet({
      title: "Compartir canción",
      subtitle: song.name,
      items: [
        {
          label: "Copiar enlace de Farreo",
          detail: "Abre esta canción en Farreo",
          icon: <Share2Icon size={18} />,
          onSelect: () => copyShareLink(farreoUrl, "Enlace de Farreo copiado."),
        },
        {
          label: youtubeSource ? "Copiar enlace de YouTube" : "Copiar enlace del MP3",
          detail: youtubeSource ? "Vídeo original" : "Archivo de audio directo",
          icon: <Music2Icon size={18} />,
          disabled: !mediaUrl,
          onSelect: () => copyShareLink(mediaUrl, youtubeSource ? "Enlace de YouTube copiado." : "Enlace del MP3 copiado."),
        },
      ],
    });
  };

  const addSongToPlaylist = async (playlist: PrivatePlaylist, songId: string) => {
    try {
      await addSongToPrivatePlaylist(playlist.id, songId);
      await reloadUserLibrary();
      if (selectedPlaylist?.kind === "private" && selectedPlaylist.id === playlist.id) {
        const refreshedPlaylist = await getPrivatePlaylist(playlist.id);
        if (refreshedPlaylist) {
          setSelectedPlaylist(toMobilePrivatePlaylist(refreshedPlaylist));
          const youtubeSongs = await lookupYoutubeTracks(refreshedPlaylist.songIds);
          setSelectedTracks(privatePlaylistTracks(refreshedPlaylist, youtubeSongs));
        }
      }
      showMessage(`Añadida a ${playlist.nombre}.`);
    } catch {
      showMessage("No se pudo añadir la canción.");
    }
  };

  const openAddToPlaylistSheet = (song: Pick<ApiSong, "id" | "name">) => {
    setActionSheet({
      title: "Añadir a playlist",
      subtitle: song.name,
      items: privatePlaylists.length > 0
        ? privatePlaylists.map((playlist) => ({
          label: playlist.nombre,
          detail: `${playlist.songIds.length} canciones`,
          icon: <SongArtwork src={playlist.iconUrl} alt="" className="mobile-farreo__action-icon" />,
          onSelect: () => addSongToPlaylist(playlist, song.id),
        }))
        : [{
          label: "No tienes playlists propias",
          detail: "Crea una playlist desde Home.",
          icon: <ListMusicIcon size={18} />,
          disabled: true,
          onSelect: () => undefined,
        }],
    });
  };

  const openPlaylistEditor = (mode: "create" | "edit", playlist?: MobilePlaylist) => {
    if (!user) {
      setTab("account");
      showMessage("Inicia sesión para crear playlists.");
      return;
    }

    if (mode === "edit" && playlist?.kind !== "private") return;
    setPlaylistEditor({
      mode,
      playlist,
      name: mode === "edit" && playlist ? playlist.name : "",
      iconUrl: mode === "edit" && playlist?.iconUrl ? playlist.iconUrl : "",
      visibility: mode === "edit" && playlist?.kind === "private" ? playlist.visibility || "private" : "private",
    });
  };

  const handlePlaylistEditorIconChange = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showMessage("El icono debe ser una imagen.");
      return;
    }
    if (file.size > 750 * 1024) {
      showMessage("El icono debe pesar menos de 750 KB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const iconUrl = String(reader.result || "");
      setPlaylistEditor((current) => current ? { ...current, iconUrl } : current);
    };
    reader.readAsDataURL(file);
  };

  const savePlaylistEditor = async () => {
    if (!user || !playlistEditor) return;
    const name = playlistEditor.name.trim();
    if (!name) {
      showMessage("Ponle un nombre a la playlist.");
      return;
    }

    setPlaylistSaving(true);
    try {
      let nextId = playlistEditor.playlist?.id;
      if (playlistEditor.mode === "create") {
        nextId = await createPrivatePlaylist({
          ownerId: user.uid,
          ownerEmail: user.email,
          nombre: name,
          iconUrl: playlistEditor.iconUrl.trim() || null,
          visibility: playlistEditor.visibility,
        });
      } else if (playlistEditor.playlist?.kind === "private") {
        await updatePrivatePlaylist(playlistEditor.playlist.id, {
          nombre: name,
          iconUrl: playlistEditor.iconUrl.trim() || null,
          visibility: playlistEditor.visibility,
        });
      }

      await reloadUserLibrary();
      if (nextId) {
        const fullPlaylist = await getPrivatePlaylist(nextId);
        if (fullPlaylist) {
          setSelectedPlaylist({
            kind: "private",
            id: fullPlaylist.id,
            name: fullPlaylist.nombre,
            iconUrl: fullPlaylist.iconUrl,
            count: fullPlaylist.songIds.length,
            visibility: fullPlaylist.visibility,
          });
          await loadPlaylist({
            kind: "private",
            id: fullPlaylist.id,
            name: fullPlaylist.nombre,
            iconUrl: fullPlaylist.iconUrl,
            count: fullPlaylist.songIds.length,
            visibility: fullPlaylist.visibility,
          });
        }
      }
      setPlaylistEditor(null);
      showMessage(playlistEditor.mode === "create" ? "Playlist creada." : "Playlist actualizada.");
    } catch {
      showMessage("No se pudo guardar la playlist.");
    } finally {
      setPlaylistSaving(false);
    }
  };

  const deleteMobilePlaylist = async (playlist: MobilePlaylist) => {
    if (playlist.kind !== "private") return;
    try {
      await deletePrivatePlaylist(playlist.id);
      await reloadUserLibrary();
      if (selectedPlaylist?.id === playlist.id && selectedPlaylist.kind === "private") {
        setSelectedPlaylist(null);
        setSelectedTracks([]);
        setTab("home");
      }
      showMessage("Playlist eliminada.");
    } catch {
      showMessage("No se pudo borrar la playlist.");
    }
  };

  const toggleFollowPlaylist = async (playlist: MobilePlaylist) => {
    if (playlist.kind !== "global") return;
    if (!user) {
      setTab("account");
      showMessage("Inicia sesión para seguir playlists.");
      return;
    }

    try {
      if (followedIds.has(playlist.id)) {
        await unfollowGlobalPlaylist(user.uid, playlist.id);
      } else {
        await followGlobalPlaylist({ userId: user.uid, userEmail: user.email, playlistId: playlist.id });
      }
      await reloadUserLibrary();
    } catch {
      showMessage("No se pudo actualizar el seguimiento.");
    }
  };

  const toggleFollowMobileAlbum = async (playlist: MobilePlaylist) => {
    if (playlist.kind !== "album") return;
    if (!user) {
      setTab("account");
      showMessage("Inicia sesión para seguir álbumes.");
      return;
    }
    try {
      const following = Boolean(playlist.followed);
      if (following) await unfollowAlbum(playlist.id);
      else await followAlbum(playlist.id);
      const refreshed = await listAlbums();
      setAlbums(refreshed);
      setSelectedPlaylist((current) => current?.kind === "album" && current.id === playlist.id
        ? { ...current, followed: !following }
        : current);
      setSelectedAlbum((current) => current?.id === playlist.id
        ? { ...current, isFollowing: !following, followerCount: Math.max(0, current.followerCount + (following ? -1 : 1)) }
        : current);
    } catch {
      showMessage("No se pudo actualizar el seguimiento del álbum.");
    }
  };

  const removeTrackFromCurrentPlaylist = async (track: MusicTrack) => {
    if (!selectedPlaylist || selectedPlaylist.kind !== "private") return;
    try {
      await removeSongFromPrivatePlaylist(selectedPlaylist.id, track.id);
      setSelectedTracks((prev) => prev.filter((item) => item.id !== track.id));
      setSelectedPlaylist((current) => current && current.kind === "private"
        ? { ...current, count: Math.max(0, current.count - 1) }
        : current);
      await reloadUserLibrary();
      showMessage("Canción quitada.");
    } catch {
      showMessage("No se pudo quitar la canción.");
    }
  };

  const clearPlaylistDrag = () => {
    playlistDragRef.current = null;
    setDraggedPlaylistIndex(null);
    setPlaylistDropIndex(null);
  };

  const startPlaylistDrag = (event: ReactPointerEvent<HTMLButtonElement>, fromIndex: number) => {
    if (!selectedPlaylist || selectedPlaylist.kind !== "private") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    clearLongPress();
    longPressFiredRef.current = false;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    playlistDragRef.current = { pointerId: event.pointerId, fromIndex, overIndex: fromIndex };
    setDraggedPlaylistIndex(fromIndex);
    setPlaylistDropIndex(fromIndex);
  };

  const updatePlaylistDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = playlistDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    event.preventDefault();
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-mobile-playlist-index]");
    const targetIndex = Number(target?.dataset.mobilePlaylistIndex);
    if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex === drag.overIndex) return;

    drag.overIndex = targetIndex;
    setPlaylistDropIndex(targetIndex);
  };

  const finishPlaylistDrag = async (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = playlistDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const playlist = selectedPlaylist;
    clearPlaylistDrag();
    if (!playlist || playlist.kind !== "private" || drag.fromIndex === drag.overIndex) return;

    const previousTracks = selectedTracksRef.current;
    const displayTracks = [...previousTracks].reverse();
    const [moved] = displayTracks.splice(drag.fromIndex, 1);
    if (!moved) return;
    displayTracks.splice(drag.overIndex, 0, moved);
    const nextTracks = [...displayTracks].reverse();
    setSelectedTracks(nextTracks);

    try {
      await reorderPrivatePlaylistSongs(playlist.id, nextTracks.map((track) => track.id));
      await reloadUserLibrary();
    } catch {
      setSelectedTracks(previousTracks);
      showMessage("No se pudo guardar el nuevo orden.");
    }
  };

  const addSongToRadio = async (song: ApiSong) => {
    try {
      const nextState = await radioPost<RadioState>("/radio/queue/songs", {
        songIds: [song.id],
        insertAt: "last",
        randomPitch: activeAutoRandomPitch,
        pitch: activePitch,
      });
      calibrateRadioClock(nextState, Date.now());
      setRadioPreviewState(nextState);
      showMessage("Añadida a la radio.");
    } catch {
      showMessage("No se pudo añadir a la radio.");
    }
  };

  const enterRadio = async () => {
    const native = nativeAvailable ? getFarreoNativeAudio() : await activateNativeAudio();
    if (native) {
      applyNativeState(await native.enterRadio({ apiUrl: MUSIC_API_URL }));
      return;
    }
    await enableRadioMode();
  };

  const toggleRadioPlayback = async () => {
    if (!displayedRadioState?.currentItem) {
      await enterRadio();
      return;
    }

    try {
      const shouldPause = displayedRadioState.status === "playing";
      const nextState = await radioPost<RadioState>(shouldPause ? "/radio/pause" : "/radio/play");
      calibrateRadioClock(nextState, Date.now());
      setRadioPreviewState(nextState);
      if (!shouldPause) await enterRadio();
    } catch {
      showMessage("No se pudo controlar la radio.");
    }
  };

  const toggleMobilePlayback = async () => {
    const native = nativeAvailable ? getFarreoNativeAudio() : null;
    if (native) {
      if (!activeIsPlaying) beginPlaybackFeedback();
      applyNativeState(activeIsPlaying ? await native.pause() : await native.play());
      return;
    }
    if (!activeIsPlaying) beginPlaybackFeedback();
    togglePlayPause();
  };

  const inRadio = nativeAvailable ? activeSource?.type === "radio" : playerMode === "radio";
  // El rediseño recibe siempre lo que suena de verdad: en la APK el reproductor web está parado.
  const playback: MobilePlayback = {
    native: nativeAvailable,
    track: activeTrack,
    source: activeSource,
    playing: activeIsPlaying,
    loading: showPlaybackLoading,
    position: activeCurrentTime,
    duration: currentDuration,
    rate: activePitch,
    cues: lyricCues,
    canNext: activeCanPlayNext,
    canPrevious: activeCanPlayPrev,
    swipe: !inRadio,
    onToggle: () => void toggleMobilePlayback(),
    onNext: () => void nextMobileTrack(),
    onPrevious: () => void previousMobileTrack(),
  };

  const playFrom = (tracks: MusicTrack[], source: MusicPlaylistSource, index: number) => {
    notePick();
    // Una cola de cientos de canciones con su letra tarda en llegar al reproductor nativo.
    const queue = [...tracks.slice(index), ...tracks.slice(0, index)].slice(0, 120);
    return playTracks(queue, source, 0, { shuffle: false });
  };
  const homePlayer: HomePlayer = {
    track: activeTrack,
    source: activeSource,
    playing: activeIsPlaying,
    inRadio,
    volume: activeVolume,
    toggle: () => void toggleMobilePlayback(),
    playTrack: (track, tracks, source) => {
      const single = tracks.length === 1;
      if (activeTrack?.id === track.id && (single || activeSource?.id === source.id)) void toggleMobilePlayback();
      else void playFrom(tracks, source, Math.max(0, tracks.findIndex((item) => item.id === track.id)));
    },
    playList: async (source, fromTrackId) => {
      if (activeSource?.id === source.id && activeSource.type === source.type) return toggleMobilePlayback();
      setLoadingListId(source.id);
      try {
        const list = await loadSourceSongs(source);
        const tracks = (list || []).filter((song) => isVisible(song.id)).map((song) => mapSongToTrack(song)).reverse();
        if (tracks.length === 0) showMessage("Esta lista no tiene canciones disponibles.");
        else {
          const from = tracks.findIndex((track) => track.id === fromTrackId);
          await playFrom(tracks, source, from >= 0 ? from : activeShuffle ? Math.floor(Math.random() * tracks.length) : 0);
        }
      } catch {
        showMessage("No se pudo reproducir la lista.");
      } finally {
        setLoadingListId(null);
      }
    },
    loadingId: loadingListId,
  };
  const cardOf = (list: Pick<ListCard, "id" | "kind">) =>
    [...libraryPlaylists, ...allGlobalCards, ...allAlbumCards].find((item) => item.id === list.id && item.kind === list.kind);
  const openTarget = (target: ActTarget) => {
    if (target.type === "radio") setTab("radio");
    else if (target.type === "weekly") void loadPlaylist(toMobileRecommendation(target.item));
    else {
      const { id, name, type } = target.source;
      const kind = type as "private" | "global" | "album";
      void loadPlaylist(cardOf({ id, kind }) ?? { kind, id, name, count: 0 });
    }
  };

  const nextMobileTrack = async () => {
    beginPlaybackFeedback();
    const native = nativeAvailable ? getFarreoNativeAudio() : null;
    if (native) {
      applyNativeState(await native.next());
      return;
    }
    playNext();
  };

  const previousMobileTrack = async () => {
    beginPlaybackFeedback();
    const native = nativeAvailable ? getFarreoNativeAudio() : null;
    if (native) {
      applyNativeState(await native.previous());
      return;
    }
    playPrev();
  };

  const seekMobileTrack = async (position: number) => {
    const native = nativeAvailable ? getFarreoNativeAudio() : null;
    if (native) {
      applyNativeState(await native.seek({ position }));
      return;
    }
    handleSeek(position);
  };

  const setMobilePitch = async (pitch: number) => {
    if (activePitchLocked) return;
    const native = nativeAvailable ? getFarreoNativeAudio() : null;
    if (native) {
      applyNativeState(await native.setPitch({ pitch }));
      return;
    }
    handlePitchChange(pitch);
  };

  const beginPitchGesture = (event: ReactPointerEvent<HTMLInputElement>) => {
    pitchGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      vertical: false,
      pendingPitch: null,
    };
  };

  const movePitchGesture = (event: ReactPointerEvent<HTMLInputElement>) => {
    const gesture = pitchGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const horizontalDistance = Math.abs(event.clientX - gesture.startX);
    const verticalDistance = Math.abs(event.clientY - gesture.startY);
    if (verticalDistance > horizontalDistance + 6) gesture.vertical = true;
  };

  const finishPitchGesture = async (event: ReactPointerEvent<HTMLInputElement>) => {
    const gesture = pitchGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    pitchGestureRef.current = null;
    if (!gesture.vertical && gesture.pendingPitch !== null) {
      await setMobilePitch(gesture.pendingPitch);
    }
    setPitchPreview(null);
  };

  const toggleMobileRandomPitch = async () => {
    if (activePitchLocked) return;
    const enabled = !activeAutoRandomPitch;
    const shouldRandomizeCurrentTrack = enabled && Math.abs(activePitch - 1) < 0.005;
    setAutoRandomPitch(enabled);
    const native = nativeAvailable ? getFarreoNativeAudio() : null;
    if (native?.setAutoRandomPitch) applyNativeState(await native.setAutoRandomPitch({ enabled }));
    if (shouldRandomizeCurrentTrack) {
      await setMobilePitch(Math.random() * (1.2 - 0.8) + 0.8);
    }
  };

  const resetMobilePitch = async () => {
    if (activePitchLocked) return;
    await setMobilePitch(1);
  };

  const setMobileShuffle = async () => {
    const native = nativeAvailable ? getFarreoNativeAudio() : null;
    if (native) {
      applyNativeState(await native.setShuffle({ shuffle: !activeShuffle }));
      return;
    }
    setIsShuffle((prev) => !prev);
  };

  /** Descarga y radio de una lista entera, sin tener que abrirla. */
  const listActions = (source: DownloadSource): MobileActionItem[] => {
    const downloaded = downloads.lists.has(downloadKey(source));
    const addToRadio = async (insertAt: "next" | "last", shuffle = false) => {
      try {
        const next = await addListToRadio(source, { insertAt, shuffle, randomPitch: activeAutoRandomPitch, pitch: activeAutoRandomPitch ? undefined : activePitch });
        calibrateRadioClock(next, Date.now());
        setRadioPreviewState(next);
        showMessage(`«${source.name}» añadida a la radio.`);
      } catch (error) {
        showMessage(error instanceof Error && error.message ? error.message : "No se pudo añadir a la radio.");
      }
    };
    return [
      {
        label: downloaded ? "Quitar descarga" : "Descargar sin conexión",
        icon: downloaded ? <TrashIcon size={18} /> : <DownloadIcon size={18} />,
        onSelect: async () => {
          try {
            await toggleListDownload(source, downloaded, isVisible);
          } catch (error) {
            showMessage(error instanceof Error ? error.message : "No se pudo descargar la lista.");
          }
        },
      },
      {
        label: "Añadir a la radio",
        icon: <RadioIcon size={18} />,
        onSelect: () => setActionSheet({
          title: source.name,
          subtitle: "Añadir entera a la radio",
          items: [
            { label: "A continuación", icon: <RadioIcon size={18} />, onSelect: () => addToRadio("next") },
            { label: "Al final de la cola", icon: <ListMusicIcon size={18} />, onSelect: () => addToRadio("last") },
            { label: "Al final, mezclada", icon: <ShuffleIcon size={18} />, onSelect: () => addToRadio("last", true) },
          ],
        }),
      },
    ];
  };

  const openPlaylistActions = (playlist: MobilePlaylist) => {
    const commonItems: MobileActionItem[] = [
      ...(preview && playlist.kind !== "recommendation" ? listActions({ id: playlist.id, type: playlist.kind, name: playlist.name, iconUrl: playlist.iconUrl }) : []),
      { label: "Compartir", icon: <Share2Icon size={18} />, onSelect: () => sharePlaylist(playlist) },
    ];

    if (playlist.kind === "private") {
      setActionSheet({
        title: playlist.name,
        subtitle: "Playlist propia",
        items: [
          {
            label: "Añadir canciones",
            detail: "Buscar en tu biblioteca",
            icon: <PlusIcon size={18} />,
            onSelect: () => {
              setQuery("");
              setTab("search");
              showMessage("Busca una canción para añadirla.");
            },
          },
          ...commonItems,
          { label: "Editar", icon: <PencilIcon size={18} />, onSelect: () => openPlaylistEditor("edit", playlist) },
          { label: "Borrar", icon: <TrashIcon size={18} />, danger: true, onSelect: () => deleteMobilePlaylist(playlist) },
        ],
      });
      return;
    }

    if (playlist.kind === "album") {
      const albumItems: MobileActionItem[] = [
        ...commonItems,
        {
          label: playlist.followed ? "Dejar de seguir" : "Seguir",
          icon: <HeartIcon size={18} fill={playlist.followed ? "currentColor" : "none"} />,
          onSelect: () => toggleFollowMobileAlbum(playlist),
        },
      ];
      setActionSheet({
        title: playlist.name,
        subtitle: playlist.revelationEnabled ? "Álbum en Revelación" : "Álbum",
        items: albumItems,
      });
      return;
    }

    if (playlist.kind === "recommendation") {
      setActionSheet({
        title: playlist.name,
        subtitle: "Selección semanal",
        items: commonItems,
      });
      return;
    }

    setActionSheet({
      title: playlist.name,
      subtitle: "Playlist global",
      items: [
        ...commonItems,
        {
          label: followedIds.has(playlist.id) ? "Dejar de seguir" : "Seguir",
          icon: <HeartIcon size={18} fill={followedIds.has(playlist.id) ? "currentColor" : "none"} />,
          onSelect: () => toggleFollowPlaylist(playlist),
        },
      ],
    });
  };

  const openRitmoActions = (song: Pick<ApiSong, "id" | "name"> & { url?: string }, track?: MusicTrack) => {
    const known = songs.find((entry) => entry.id === song.id);
    const ritmoSong = {
      id: song.id,
      name: song.name,
      url: song.url || known?.url || track?.url || null,
      iconUrl: known?.iconUrl ?? track?.iconUrl ?? null,
    };
    setActionSheet({
      title: song.name,
      subtitle: "Jugar en Ritmo",
      items: [
        { label: "Partida rápida", detail: "Empieza ya con tus ajustes", icon: <Gamepad2Icon size={18} />, onSelect: () => playRitmoSong(ritmoSong) },
        { label: "Modo avanzado", detail: "Elige dificultad, velocidad y más", icon: <SlidersHorizontalIcon size={18} />, onSelect: () => router.push(ritmoAdvancedHref(song.id)) },
      ],
    });
  };

  const openSongActions = (song: Pick<ApiSong, "id" | "name"> & { url?: string }, options?: { fromPlaylist?: boolean; track?: MusicTrack }) => {
    const items: MobileActionItem[] = [
      { label: "Reproducir", icon: <PlayIcon size={18} />, onSelect: () => {
        if (options?.track && selectedPlaylist) {
          const playbackTracks = getPlaybackOrder(selectedTracks);
          const playbackIndex = playbackTracks.findIndex((item) => item.id === options.track?.id);
          void playTracks(playbackTracks, {
            id: selectedPlaylist.id,
            name: selectedPlaylist.name,
            type: mobilePlaylistSourceType(selectedPlaylist),
          }, Math.max(0, playbackIndex), { shuffle: false });
        } else {
          const apiSong = songs.find((entry) => entry.id === song.id) || (options?.track ? { ...options.track, id: song.id, url: options.track.url || "", createdAt: options.track.createdAt instanceof Date ? options.track.createdAt.toISOString() : options.track.createdAt } : null);
          if (apiSong) void playSong(apiSong);
        }
      } },
      { label: "Añadir a playlist", icon: <PlusIcon size={18} />, onSelect: () => openAddToPlaylistSheet(song) },
      { label: "Compartir", icon: <Share2Icon size={18} />, onSelect: () => openSongShareSheet({ ...song, url: song.url || options?.track?.url || "" }) },
    ];

    if (!options?.fromPlaylist) {
      items.splice(2, 0, { label: "Añadir a radio", icon: <RadioIcon size={18} />, onSelect: () => {
        const apiSong = songs.find((entry) => entry.id === song.id) || (options?.track ? { ...options.track, id: song.id, url: options.track.url || "", createdAt: options.track.createdAt instanceof Date ? options.track.createdAt.toISOString() : options.track.createdAt } : null);
        if (apiSong) void addSongToRadio(apiSong);
      } });
    }

    // Como «Jugar en Ritmo…» del PC: partida rapida o modo avanzado.
    items.push({
      label: "Jugar en Ritmo",
      detail: "Partida rápida o modo avanzado",
      icon: <Gamepad2Icon size={18} />,
      onSelect: () => openRitmoActions(song, options?.track),
    });

    if (user) {
      items.push({
        label: noRecommendIds.has(song.id) ? "Volver a recomendar" : "No recomendar",
        detail: noRecommendIds.has(song.id) ? "Puede volver a salir en tus recomendaciones" : "No saldrá en ninguna recomendación",
        icon: <ThumbsDownIcon size={18} />,
        onSelect: () => runNoRecommendAction(song, showMessage),
      });
    }

    if (options?.track && selectedPlaylist?.kind === "private") {
      items.push({ label: "Quitar de la playlist", icon: <TrashIcon size={18} />, danger: true, onSelect: () => options.track && removeTrackFromCurrentPlaylist(options.track) });
    }

    setActionSheet({
      title: song.name,
      subtitle: options?.fromPlaylist ? "Canción en playlist" : "Canción",
      items,
    });
  };

  const revealMobileAlbumEntry = async (entry: AlbumTrackEntry) => {
    if (!selectedAlbum || revealingAlbumEntry) return;
    try {
      const result = await revealAlbumTrack(selectedAlbum.id, entry.entryId);
      setRevealingAlbumEntry({ entryId: entry.entryId, variant: result.variant });
      setSelectedAlbum((current) => {
        if (!current) return current;
        const next = {
          ...current,
          tracks: current.tracks.map((item) => item.entryId === entry.entryId
            ? { ...item, state: "revealed" as const, song: result.song }
            : item),
        };
        setSelectedTracks(next.tracks
          .filter((item) => item.song && (item.state === "revealed" || item.state === "normal"))
          .map((item) => mapSongToTrack(item.song!, item.addedAt)));
        return next;
      });
      playMobileRevealSound(activeVolume);
      window.setTimeout(() => {
        setRevealingAlbumEntry(null);
      }, 1350);
    } catch (reason) {
      showMessage(reason instanceof Error ? reason.message : "No se pudo revelar la pista.");
    }
  };

  const renderPlaylistCard = (playlist: MobilePlaylist, compact = false) => (
    <button
      type="button"
      key={`${playlist.kind}-${playlist.id}`}
      className={`mobile-farreo__playlist-card ${compact ? "mobile-farreo__playlist-card--compact" : ""} ${playlist.kind === "album" ? "mobile-farreo__playlist-card--album" : ""}`}
      onClick={() => {
        if (globalCarouselMovedRef.current) {
          return;
        }
        if (consumeLongPressClick()) return;
        void loadPlaylist(playlist);
      }}
      {...longPressProps(() => openPlaylistActions(playlist))}
    >
      <SongArtwork src={playlist.iconUrl} alt={playlist.name} className="mobile-farreo__playlist-art" />
      <span className="mobile-farreo__playlist-title">{playlist.name}</span>
      <span className="mobile-farreo__playlist-meta">
        {playlist.count} canciones
        {playlist.kind === "private" && playlist.visibility === "private" ? " · Privada" : ""}
        {playlist.kind === "global" && playlist.followed ? " · Siguiendo" : ""}
        {playlist.kind === "album" && playlist.revelationEnabled ? " · Revelación" : ""}
        {playlist.kind === "album" && playlist.followed ? " · Siguiendo" : ""}
      </span>
    </button>
  );

  const renderPlaylistDetail = () => {
    if (!selectedPlaylist) {
      return (
        <section className="mobile-farreo__section">
          <div className="mobile-farreo__empty">
            <ListMusicIcon size={20} />
            <span>Elige una playlist desde Home para abrirla aqui.</span>
          </div>
        </section>
      );
    }

    const playbackTracks = getPlaybackOrder(selectedTracks);
    const displayTracks = [...selectedTracks].reverse();
    const source: MusicPlaylistSource = {
      id: selectedPlaylist.id,
      name: selectedPlaylist.name,
      type: mobilePlaylistSourceType(selectedPlaylist),
    };

    return (
      <section className="mobile-farreo__section">
        <article className="mobile-farreo__playlist-detail mobile-farreo__playlist-detail--standalone">
          <header ref={playlistHeroRef} className="mobile-farreo__playlist-hero">
            <div className="mobile-farreo__playlist-hero-backdrop" aria-hidden="true">
              <SongArtwork src={selectedPlaylist.iconUrl || (preview ? selectedTracks.at(-1)?.iconUrl : null)} alt="" />
            </div>
            <button type="button" className="mobile-farreo__playlist-back" onClick={() => setTab("home")} aria-label="Volver a Home">
              <ArrowLeftIcon size={24} />
            </button>
            <div className="mobile-farreo__playlist-hero-content">
              {preview && !selectedPlaylist.iconUrl && selectedPlaylist.kind !== "recommendation" && selectedTracks.some((track) => track.iconUrl) ? (
                <RecommendationArtwork songs={selectedTracks.filter((track) => track.iconUrl).slice(-4).reverse()} className="mobile-farreo__playlist-hero-art mobile-farreo__playlist-hero-art--recommendation" sizes="194px" />
              ) : selectedPlaylist.kind === "recommendation" ? (
                <RecommendationArtwork songs={selectedPlaylist.songs} className="mobile-farreo__playlist-hero-art mobile-farreo__playlist-hero-art--recommendation" sizes="194px" />
              ) : (
                <SongArtwork src={selectedPlaylist.iconUrl} alt={selectedPlaylist.name} className={`mobile-farreo__playlist-hero-art ${selectedPlaylist.kind === "album" ? "mobile-farreo__playlist-hero-art--album" : ""}`} />
              )}
              <div className="mobile-farreo__playlist-hero-copy">
                <span className="mobile-farreo__eyebrow">{selectedPlaylist.kind === "private"
                  ? "Playlist propia"
                  : selectedPlaylist.kind === "album"
                    ? selectedPlaylist.revelationEnabled ? "Álbum en Revelación" : "Álbum"
                    : selectedPlaylist.kind === "recommendation" ? "Selección semanal" : "Playlist global"}</span>
                <h1 style={titleFit(selectedPlaylist.name)}>{selectedPlaylist.name}</h1>
                <p>
                  {selectedPlaylist.count} canciones, {formatPlaylistDuration(selectedTracks)} · {selectedPlaylist.kind === "private"
                    ? selectedPlaylist.visibility === "public" ? "Pública" : "Privada"
                    : "Pública"}
                </p>
              </div>
            </div>
          </header>
          <div className={`mobile-farreo__detail-actions ${showPlaylistReturn ? "mobile-farreo__detail-actions--stuck" : ""}`}>
            {preview && showPlaylistReturn && (
              <button type="button" className="mobile-farreo__detail-name" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label={`${selectedPlaylist.name}. Volver arriba`}>{selectedPlaylist.name}</button>
            )}
            <div className="mobile-farreo__detail-utilities">
              {showPlaylistReturn && (
                <button
                  type="button"
                  className="mobile-farreo__detail-utility"
                  onClick={() => playlistHeroRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
                  title="Volver a la portada"
                  aria-label="Volver a la portada"
                >
                  <ArrowUpIcon size={21} />
                </button>
              )}
              {selectedPlaylist.kind === "private" && (
                <button
                  type="button"
                  className="mobile-farreo__detail-utility mobile-farreo__detail-utility--label"
                  onClick={() => {
                    setQuery("");
                    setTab("search");
                    showMessage("Busca una canción para añadirla.");
                  }}
                >
                  <PlusIcon size={20} />
                  <span>Añadir</span>
                </button>
              )}
              <button
                type="button"
                className={activeShuffle ? "mobile-farreo__detail-utility mobile-farreo__detail-utility--active" : "mobile-farreo__detail-utility"}
                onClick={() => void setMobileShuffle()}
                title="Alternar aleatorio"
              >
                <ShuffleIcon size={22} />
              </button>
              {selectedPlaylist.kind === "global" && (
                <button
                  type="button"
                  className={followedIds.has(selectedPlaylist.id) ? "mobile-farreo__detail-utility mobile-farreo__detail-utility--followed" : "mobile-farreo__detail-utility"}
                  onClick={() => void toggleFollowPlaylist(selectedPlaylist)}
                  title={followedIds.has(selectedPlaylist.id) ? "Dejar de seguir" : "Seguir"}
                >
                  <HeartIcon size={20} fill={followedIds.has(selectedPlaylist.id) ? "currentColor" : "none"} />
                </button>
              )}
              {selectedPlaylist.kind === "album" && (
                <button
                  type="button"
                  className={selectedPlaylist.followed ? "mobile-farreo__detail-utility mobile-farreo__detail-utility--followed" : "mobile-farreo__detail-utility"}
                  onClick={() => void toggleFollowMobileAlbum(selectedPlaylist)}
                  title={selectedPlaylist.followed ? "Dejar de seguir" : "Seguir"}
                >
                  <HeartIcon size={20} fill={selectedPlaylist.followed ? "currentColor" : "none"} />
                </button>
              )}
              {selectedPlaylist.kind !== "recommendation" && (
                <DownloadButton
                  compact
                  source={{ id: selectedPlaylist.id, type: selectedPlaylist.kind, name: selectedPlaylist.name, iconUrl: selectedPlaylist.iconUrl }}
                  tracks={selectedTracks}
                  loading={loadingPlaylist}
                />
              )}
              <button type="button" className="mobile-farreo__detail-utility" onClick={() => openPlaylistActions(selectedPlaylist)} aria-label="Opciones de playlist">
                <MoreVerticalIcon size={22} />
              </button>
            </div>
            <button
              type="button"
              className="mobile-farreo__round-button mobile-farreo__round-button--playlist-play"
              onClick={() => {
                if (selectedTracks.length === 0) {
                  showMessage(selectedPlaylist.kind === "album" ? "Descubre primero una pista del álbum." : "Esta playlist está vacía.");
                  return;
                }
                if (selectedPlaylistIsActive) {
                  void toggleMobilePlayback();
                  return;
                }
                const startIndex = activeShuffle && playbackTracks.length > 1
                  ? Math.floor(Math.random() * playbackTracks.length)
                  : 0;
                void playTracks(playbackTracks, source, startIndex, { shuffle: activeShuffle });
              }}
              aria-label={selectedPlaylistIsActive && activeIsPlaying ? "Pausar playlist" : "Reproducir playlist"}
            >
              {selectedPlaylistIsActive && activeIsPlaying ? (
                <PauseIcon size={26} fill="currentColor" />
              ) : (
                <PlayIcon size={26} fill="currentColor" />
              )}
            </button>
          </div>
          {loadingPlaylist ? (
            <div className="mobile-farreo__playlist-loader" role="status" aria-live="polite">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/farreo-f.png" alt="" />
              <div className="mobile-farreo__loader-bars" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
              <strong>Cargando canciones</strong>
              <small>Preparando tu playlist...</small>
            </div>
          ) : (
            <div className="mobile-farreo__song-list">
              {selectedPlaylist.kind === "album" && selectedAlbum
                ? [...selectedAlbum.tracks].reverse().map((entry) => {
                  const revealState = revealingAlbumEntry?.entryId === entry.entryId ? revealingAlbumEntry : null;
                  if (entry.state === "scheduled") {
                    return (
                      <article key={entry.entryId} className="mobile-farreo__album-track mobile-farreo__album-track--scheduled">
                        <span className="mobile-farreo__album-mystery-art"><LockIcon size={21} /></span>
                        <span><strong>Estreno bloqueado</strong><small>{entry.releaseAt ? `${new Date(entry.releaseAt).toLocaleString("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} · ${formatAlbumCountdown(entry.releaseAt, albumClock)}` : "Proximamente"}</small></span>
                        <span className="mobile-farreo__album-symbol"><LockIcon size={14} /></span>
                      </article>
                    );
                  }
                  if (entry.state === "mystery") {
                    return (
                      <button
                        type="button"
                        key={entry.entryId}
                        className={`mobile-farreo__album-track mobile-farreo__album-track--mystery ${revealState ? `mobile-farreo__album-track--revealing mobile-farreo__album-track--variant-${revealState.variant}` : ""}`}
                        onClick={() => void revealMobileAlbumEntry(entry)}
                        disabled={Boolean(revealingAlbumEntry)}
                      >
                        <span className="mobile-farreo__album-mystery-art"><Disc3Icon size={21} /></span>
                        <span><strong>{revealState ? "Revelando..." : "Pista misteriosa"}</strong><small>{revealState ? "" : "Toca para descubrirla"}</small></span>
                        <span className="mobile-farreo__album-symbol"><i /></span>
                      </button>
                    );
                  }
                  if (!entry.song) return null;
                  const track = mapSongToTrack(entry.song, entry.addedAt);
                  const playbackIndex = playbackTracks.findIndex((item) => item.albumEntryId === entry.entryId);
                  const isCurrentTrack = selectedPlaylistIsActive && activeTrack?.albumEntryId === entry.entryId;
                  return (
                    <article
                      key={entry.entryId}
                      className={`mobile-farreo__playlist-song ${revealState ? `mobile-farreo__album-track--revealing mobile-farreo__album-track--variant-${revealState.variant}` : ""}`}
                      {...longPressProps(() => openSongActions({ id: track.id, name: track.name, url: track.url }, { fromPlaylist: true, track }))}
                    >
                      <button
                        type="button"
                        className={`mobile-farreo__song-row mobile-farreo__song-row--playlist ${isCurrentTrack ? "mobile-farreo__song-row--current" : ""}`}
                        onClick={() => void playTracks(playbackTracks, source, Math.max(0, playbackIndex), { shuffle: false })}
                      >
                        <SongArtwork src={track.iconUrl} alt={track.name} className="mobile-farreo__song-art" />
                        <span><strong>{isCurrentTrack && <AudioLinesIcon size={18} />} {track.name}</strong><small><DownloadedMark songId={track.id} />{entry.song.firstListenPending ? "Primera escucha" : formatTime(track.duration)}</small></span>
                      </button>
                      <button type="button" className="mobile-farreo__row-menu" onClick={() => openSongActions({ id: track.id, name: track.name, url: track.url }, { fromPlaylist: true, track })} aria-label="Opciones de canción"><MoreVerticalIcon size={22} /></button>
                      {revealState && (
                        <span className="mobile-farreo__album-reveal-overlay" aria-hidden="true">
                          <span className="mobile-farreo__album-mystery-art"><Disc3Icon size={21} /></span>
                          <span><strong>Revelando...</strong></span>
                          <span className="mobile-farreo__album-reveal-particles"><i /><i /><i /><i /></span>
                        </span>
                      )}
                    </article>
                  );
                })
                : displayTracks.map((track, index) => {
                const playbackIndex = playbackTracks.findIndex((item) => item.id === track.id);
                const isDragging = draggedPlaylistIndex === index;
                const isDropTarget = playlistDropIndex === index && draggedPlaylistIndex !== index;
                const isCurrentTrack = selectedPlaylistIsActive && activeIsPlaying && activeTrack?.id === track.id;
                return (
                  <article
                    key={`${track.id}-${index}`}
                    data-mobile-playlist-index={index}
                    className={`mobile-farreo__playlist-song ${selectedPlaylist.kind === "private" ? "mobile-farreo__playlist-song--editable" : ""} ${isDragging ? "mobile-farreo__playlist-song--dragging" : ""} ${isDropTarget ? "mobile-farreo__playlist-song--drop-target" : ""}`}
                    {...longPressProps(() => openSongActions({ id: track.id, name: track.name, url: track.url }, { fromPlaylist: true, track }))}
                  >
                    {selectedPlaylist.kind === "private" && (
                      <button
                        type="button"
                        data-no-long-press
                        className="mobile-farreo__drag-handle"
                        onPointerDown={(event) => startPlaylistDrag(event, index)}
                        onPointerMove={updatePlaylistDrag}
                        onPointerUp={(event) => void finishPlaylistDrag(event)}
                        onPointerCancel={clearPlaylistDrag}
                        onClick={(event) => event.stopPropagation()}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        aria-label={`Mover ${track.name}`}
                      >
                        <GripVerticalIcon size={19} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`mobile-farreo__song-row mobile-farreo__song-row--playlist ${isCurrentTrack ? "mobile-farreo__song-row--current" : ""}`}
                      onClick={() => {
                        if (consumeLongPressClick()) return;
                        void playTracks(playbackTracks, source, Math.max(0, playbackIndex), { shuffle: false });
                      }}
                    >
                      <SongArtwork src={track.iconUrl} alt={track.name} className="mobile-farreo__song-art" />
                      <span>
                        <strong>{isCurrentTrack && <AudioLinesIcon size={18} />} {track.name}</strong>
                        <small><DownloadedMark songId={track.id} />{formatTime(track.duration)}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="mobile-farreo__row-menu"
                      onClick={() => openSongActions({ id: track.id, name: track.name, url: track.url }, { fromPlaylist: true, track })}
                      aria-label="Opciones de canción"
                    >
                      <MoreVerticalIcon size={22} />
                    </button>
                  </article>
                );
              })}
              {selectedPlaylist.kind !== "album" && selectedTracks.length === 0 && <div className="mobile-farreo__empty">Esta playlist está vacía.</div>}
              {selectedPlaylist.kind === "album" && selectedAlbum?.tracks.length === 0 && <div className="mobile-farreo__empty">Este album esta vacio.</div>}
              {(() => {
                // Solo en las playlists propias del usuario.
                const ownPlaylist = selectedPlaylist.kind === "private" ? privatePlaylists.find((item) => item.id === selectedPlaylist.id) : null;
                return ownPlaylist ? (
                  <MobilePlaylistSuggestions
                    playlistId={ownPlaylist.id}
                    songsKey={selectedTracks.map((track) => track.id).join(",")}
                    activeSongId={activeIsPlaying ? activeTrack?.id ?? null : null}
                    onPlay={(song) => void playSong(song)}
                    onAdd={(song) => addSongToPlaylist(ownPlaylist, song.id)}
                    longPress={(song) => longPressProps(() => openSongActions(song))}
                    consumeLongPressClick={consumeLongPressClick}
                  />
                ) : null;
              })()}
            </div>
          )}
        </article>
      </section>
    );
  };

  const saveProfileName = async () => {
    const current = auth?.currentUser;
    if (!current) return;
    const nextName = profileName.trim();
    if (!nextName) {
      showMessage("El nombre no puede estar vacio.");
      return;
    }

    setProfileSaving(true);
    try {
      const saved = await saveProfileWithPhoto(current, nextName, profileAvatar, profileAvatarFile);
      if (profileAvatar?.startsWith("blob:")) URL.revokeObjectURL(profileAvatar);
      setProfileAvatar(saved);
      setProfileAvatarFile(null);
      setProfileName(nextName);
      setUser(auth?.currentUser ?? current);
      showMessage("Perfil actualizado.");
    } catch (error) {
      showMessage(error instanceof Error && error.message.includes("foto") ? error.message : "No se pudo guardar el perfil.");
    } finally {
      setProfileSaving(false);
    }
  };

  const loginWithGoogle = async () => {
    if (!auth) {
      showMessage("Firebase no esta configurado.");
      return;
    }

    setLoginLoading(true);
    try {
      const nativeGoogle = getFarreoNativeGoogleAuth();
      if (nativeGoogle) {
        const webClientId = process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID || "";
        if (!webClientId) throw new Error("Falta configurar Google para la APK.");
        const { idToken } = await nativeGoogle.signIn({ webClientId });
        await prepareNewAccount(await signInWithCredential(auth, GoogleAuthProvider.credential(idToken)));
      } else {
        await prepareNewAccount(await signInWithPopup(auth, new GoogleAuthProvider()));
      }
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "No se pudo iniciar sesión con Google.");
    } finally {
      setLoginLoading(false);
    }
  };

  const timelineProps = {
    onPointerDown: beginTimelineGesture,
    onPointerMove: moveTimelineGesture,
    onPointerUp: finishTimelineGesture,
    onPointerCancel: () => {
      timelineGestureRef.current = null;
      timelineSuppressSeekUntilRef.current = Date.now() + 300;
    },
    onChange: (event: ReactChangeEvent<HTMLInputElement>) => {
      const position = Number(event.target.value);
      if (timelineGestureRef.current) {
        timelineGestureRef.current.pendingPosition = position;
        return;
      }
      if (Date.now() < timelineSuppressSeekUntilRef.current) return;
      void seekMobileTrack(position);
    },
  };
  const pitchProps = {
    onPointerDown: beginPitchGesture,
    onPointerMove: movePitchGesture,
    onPointerUp: (event: ReactPointerEvent<HTMLInputElement>) => void finishPitchGesture(event),
    onPointerCancel: () => {
      pitchGestureRef.current = null;
      setPitchPreview(null);
    },
    onChange: (event: ReactChangeEvent<HTMLInputElement>) => {
      const pitch = Number(event.target.value);
      if (pitchGestureRef.current) {
        pitchGestureRef.current.pendingPitch = pitch;
        setPitchPreview(pitch);
        return;
      }
      void setMobilePitch(pitch);
    },
  };

  const renderAdvancedArtwork = () => {
    if (!activeTrack) return null;
    const advancedUrl = getMediaUrl(activeTrack.advancedCoverUrl);
    const isAdvancedVideo = Boolean(advancedUrl) && (
      activeTrack.advancedCoverType?.startsWith("video") ||
      /\.(mp4|webm|mov)(\?|#|$)/i.test(advancedUrl)
    );

    if (advancedUrl) {
      return (
        <div className="mobile-farreo__sheet-advanced-cover">
          {isAdvancedVideo ? (
            <video src={advancedUrl} muted autoPlay loop playsInline />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={advancedUrl} alt="" />
          )}
          <div className="mobile-farreo__sheet-advanced-info">
            <SongArtwork src={activeTrack.iconUrl} alt={activeTrack.name} className="mobile-farreo__sheet-cover-thumb" sizes="150px" eager />
            <h2>{activeTrack.name}</h2>
          </div>
        </div>
      );
    }

    return (
      <SongArtwork src={activeTrack.iconUrl} alt={activeTrack.name} className="mobile-farreo__sheet-art" sizes="92vw" eager />
    );
  };

  const songDetails = activeTrack && (
    <>
      <div className="mobile-farreo__info-grid">
        <div>
          <span>Duración</span>
          <strong>{formatTime(currentDuration)}</strong>
        </div>
        <div>
          <span>Añadida a Farreo</span>
          <strong>{formatDate(activeTrack.createdAt || activeTrack.addedAt)}</strong>
        </div>
      </div>
      <SongDiscoverySections
        track={activeTrack}
        variant="mobile"
        onPlaySong={(song) => void playSong(song)}
        onMobileSongActions={(song) => openSongActions(song)}
        onMobileAlbumActions={(album) => {
          const card = allAlbumCards.find(item => item.id === album.id);
          if (card) openPlaylistActions(card);
        }}
        onOpenMobileAlbum={(album) => {
          const card = allAlbumCards.find(item => item.id === album.id);
          if (card) void loadPlaylist(card);
        }}
      />
    </>
  );

  const sessionLoading = Boolean(user && loadedSessionUserId !== user.uid);
  if (!authReady || sessionLoading) {
    return (
      <div className="mobile-farreo mobile-farreo__app-loading" aria-busy="true">
        {(authWaitVisible || sessionLoading) && (
          <div className="mobile-farreo__app-loading-content" role="status" aria-live="polite">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/farreo.png" alt="Farreo" />
            <div className="mobile-farreo__loader-bars" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
            <small>Preparando tu Farreo</small>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`mobile-farreo ${activeTrack ? "mobile-farreo--with-player" : ""} ${albumDiscActive ? "mobile-farreo--album-disc" : ""}`}
      onDragStart={(event) => event.preventDefault()}
    >
      {albumPageVisible && (
        <AlbumDiscBackdrop
          artworkUrl={albumDiscActive && activeTrack ? activeTrack.iconUrl : selectedPlaylist?.iconUrl}
          isPlaying={Boolean(albumDiscActive && activeIsPlaying)}
          visible={albumDiscActive}
          mobile
        />
      )}
      {message && <div className="mobile-farreo__toast">{message}</div>}

      {tab === "home" && preview && (
        <MobileHome
          data={recommendations}
          songs={songs}
          ready={!hiddenLoading}
          isVisible={isVisible}
          albums={albums}
          own={libraryPlaylists}
          globals={allGlobalCards}
          albumCards={allAlbumCards}
          player={homePlayer}
          playback={playback}
          signedIn={Boolean(user)}
          viewer={user?.uid ?? null}
          onOpen={openTarget}
          onOpenList={(list) => { const card = cardOf(list); if (card) void loadPlaylist(card); }}
          onCreate={() => openPlaylistEditor("create")}
          onSignIn={() => setTab("account")}
          songProps={(track) => holdProps(() => openSongActions({ id: track.id, name: track.name, url: track.url }, { track }))}
          listProps={(list) => holdProps(() => { const card = cardOf(list); if (card) openPlaylistActions(card); })}
        />
      )}

      {tab === "home" && !preview && (
        <section className="mobile-farreo__section">
          <div className="mobile-farreo__section-title mobile-farreo__section-title--library">
            <HomeIcon size={18} />
            <h2>Para ti</h2>
            <button
              type="button"
              className="mobile-farreo__section-create"
              onClick={() => openPlaylistEditor("create")}
              title="Nueva playlist"
              aria-label="Nueva playlist"
            >
              <PlusIcon size={17} />
              <span>Nueva playlist</span>
            </button>
          </div>
          {!user && (
            <div className="mobile-farreo__empty">
              <UserIcon size={20} />
              <span>Entra con tu cuenta para ver tus playlists propias.</span>
            </div>
          )}
          <div className="mobile-farreo__own-scroll-shell">
            <div
              ref={ownLibraryScrollRef}
              className="mobile-farreo__own-scroll"
              onScroll={updateOwnLibraryScrollHint}
            >
              <div className="mobile-farreo__own-grid">
                {libraryPlaylists.map((playlist) => renderPlaylistCard(playlist, true))}
              </div>
            </div>
            {ownLibraryCanScrollDown && (
              <button
                type="button"
                className="mobile-farreo__own-scroll-hint"
                onClick={() => ownLibraryScrollRef.current?.scrollBy({
                  top: Math.max(82, ownLibraryScrollRef.current.clientHeight * 0.55),
                  behavior: "smooth",
                })}
                aria-label="Ver mas playlists"
                title="Ver mas playlists"
              >
                <ChevronDownIcon size={17} />
              </button>
            )}
          </div>

          <Link href="/ritmo" className="mobile-farreo__ritmo">
            <span className="mobile-farreo__ritmo-icon" aria-hidden="true">
              <Gamepad2Icon size={22} />
            </span>
            <span className="mobile-farreo__ritmo-text">
              <strong>Ritmo</strong>
              <small>Toca al compás de tus canciones, solo o con amigos</small>
            </span>
            <ArrowUpIcon size={18} className="mobile-farreo__ritmo-arrow" aria-hidden="true" />
          </Link>

          {recommendations && (
            <div className="mobile-farreo__recommendation-block">
              <div className="mobile-farreo__section-title mobile-farreo__section-title--spaced">
                <CompassIcon size={18} />
                <h2>Recomendaciones</h2>
              </div>
              <div className="mobile-farreo__recommendations" aria-label="Recomendaciones de Farreo">
                {recommendations.dailySong && !noRecommendIds.has(recommendations.dailySong.id) && (() => {
                  const song = recommendations.dailySong;
                  const isCurrentDaily = activeTrack?.id === song.id;
                  const concealedDaily = recommendations.dailySongUnheard && (dailyRecommendationRevealing || !isDailyRecommendationRevealed(recommendations.dayKey, song.id));
                  return (
                    <button
                      type="button"
                      className={`mobile-farreo__recommendation mobile-farreo__recommendation--daily ${isCurrentDaily && activeIsPlaying ? "mobile-farreo__recommendation--playing" : ""} ${concealedDaily ? "mobile-farreo__recommendation--concealed" : ""} ${dailyRecommendationRevealing ? "mobile-farreo__recommendation--revealing" : ""}`}
                      onClick={() => void (concealedDaily ? revealDailyRecommendation() : isCurrentDaily ? toggleMobilePlayback() : playSong(song))}
                      {...(concealedDaily ? {} : longPressProps(() => openSongActions(song)))}
                    >
                      <span className="mobile-farreo__recommendation-artwork">
                        <SongArtwork src={song.iconUrl} alt={song.name} />
                        <span className="mobile-farreo__recommendation-play-state" aria-hidden="true">
                          {isCurrentDaily && activeIsPlaying ? <PauseIcon size={17} fill="currentColor" /> : <PlayIcon size={17} fill="currentColor" />}
                        </span>
                      </span>
                      <span className="mobile-farreo__recommendation-copy"><strong>Canción del día</strong><small>{song.name}</small></span>
                      {concealedDaily && (
                        <span className="mobile-farreo__recommendation-reveal" aria-hidden="true">
                          <Disc3Icon size={19} />
                          <span><strong>Canción del día</strong><small>{dailyRecommendationRevealing ? "Revelando..." : "Toca para descubrirla"}</small></span>
                          <span className="mobile-farreo__recommendation-reveal-particles"><i /><i /><i /><i /></span>
                        </span>
                      )}
                    </button>
                  );
                })()}
                {recommendations.weeklyPlaylists.slice(0, 2).map(weekly => (
                  <button
                    key={weekly.id}
                    type="button"
                    className="mobile-farreo__recommendation"
                    onClick={() => void loadPlaylist(toMobileRecommendation(weekly))}
                    {...longPressProps(() => setActionSheet({
                      title: weekly.name,
                      subtitle: "Selección semanal",
                      items: [{ label: "Compartir", icon: <Share2Icon size={18} />, onSelect: () => shareUrl(`${window.location.origin}${recommendationHref(weekly.shareToken)}`, weekly.name) }],
                    }))}
                  >
                    <RecommendationArtwork songs={weekly.songs} className="mobile-farreo__recommendation-collage" sizes="48px" />
                    <span><strong>{weekly.name}</strong><small>Semanal</small></span>
                  </button>
                ))}
                {recommendations.weeklyAlbum ? (() => {
                  const album = allAlbumCards.find(item => item.id === recommendations.weeklyAlbum!.id);
                  return album ? (
                    <button
                      type="button"
                      className="mobile-farreo__recommendation"
                      onClick={() => void loadPlaylist(album)}
                      {...longPressProps(() => openPlaylistActions(album))}
                    >
                      <SongArtwork src={album.iconUrl} alt={album.name} />
                      <span><strong>{album.name}</strong><small>Album semanal</small></span>
                    </button>
                  ) : null;
                })() : recommendations.weeklyPlaylists[2] ? (() => {
                  const weekly = recommendations.weeklyPlaylists[2];
                  return (
                    <button type="button" className="mobile-farreo__recommendation" onClick={() => void loadPlaylist(toMobileRecommendation(weekly))}>
                      <RecommendationArtwork songs={weekly.songs} className="mobile-farreo__recommendation-collage" sizes="48px" />
                      <span><strong>{weekly.name}</strong><small>Semanal</small></span>
                    </button>
                  );
                })() : null}
              </div>
            </div>
          )}

          {allAlbumCards.some((album) => album.kind === "album" && album.revelationEnabled) && (
            <>
              <div className="mobile-farreo__section-title mobile-farreo__section-title--spaced">
                <Disc3Icon size={18} />
                <h2>Novedades</h2>
              </div>
              <div className="mobile-farreo__global-carousel mobile-farreo__news-carousel" aria-label="Álbumes en revelación">
                {allAlbumCards.filter((album) => album.kind === "album" && album.revelationEnabled).map((album) => (
                  <div key={`home-news-${album.id}`} className="mobile-farreo__global-slide">
                    {renderPlaylistCard(album)}
                  </div>
                ))}
              </div>
            </>
          )}

          {allAlbumCards.length > 0 && (
            <>
              <div className="mobile-farreo__section-title mobile-farreo__section-title--spaced">
                <Disc3Icon size={18} />
                <h2>Álbumes</h2>
              </div>
              <div className="mobile-farreo__global-carousel mobile-farreo__album-carousel" aria-label="Albumes">
                {allAlbumCards.map((album) => (
                  <div key={`home-album-${album.id}`} className="mobile-farreo__global-slide">
                    {renderPlaylistCard(album)}
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="mobile-farreo__section-title mobile-farreo__section-title--spaced">
            <Globe2Icon size={18} />
            <h2>Playlists globales</h2>
          </div>
          <div
            ref={globalCarouselRef}
            className="mobile-farreo__global-carousel"
            aria-label="Playlists globales deslizables"
            onPointerDown={beginGlobalCarouselDrag}
            onPointerMove={moveGlobalCarouselDrag}
            onPointerUp={finishGlobalCarouselDrag}
            onPointerCancel={finishGlobalCarouselDrag}
            onScroll={recenterGlobalCarousel}
          >
            {loopGlobalCards.map((playlist, index) => (
              <div key={`${playlist.kind}-${playlist.id}-${index}`} className="mobile-farreo__global-slide">
                {renderPlaylistCard(playlist)}
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "playlist" && renderPlaylistDetail()}

      {tab === "search" && (
        <section className="mobile-farreo__section">
          {preview && <h1 className="mobile-farreo__page-title">Buscar</h1>}
          <label className="mobile-farreo__search">
            <SearchIcon size={19} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={preview ? "Canciones, playlists y álbumes" : "Buscar canciones..."}
            />
          </label>
          <YouTubeSongImport
            value={query}
            label="Importar canción desde YouTube"
            onImported={(song) => {
              setQuery("");
              setActionSheet({
                title: song.name,
                subtitle: "Canción importada de YouTube",
                items: [
                  { label: "Añadir a playlist", icon: <PlusIcon size={18} />, onSelect: () => openAddToPlaylistSheet(song) },
                  { label: "Añadir a radio", icon: <RadioIcon size={18} />, onSelect: () => void addSongToRadio(song) },
                  { label: "Reproducir", icon: <PlayIcon size={18} />, onSelect: () => void playSong(song) },
                ],
              });
            }}
          />
          {matchingLists.length > 0 && (
            <div className="mobile-farreo__global-carousel" aria-label="Playlists y álbumes encontrados">
              {matchingLists.map((playlist) => (
                <div key={`search-${playlist.kind}-${playlist.id}`} className="mobile-farreo__global-slide">{renderPlaylistCard(playlist)}</div>
              ))}
            </div>
          )}
          {hiddenLoading ? (
            <div className="mobile-farreo__empty">Preparando busqueda...</div>
          ) : (
            <div className="mobile-farreo__song-list">
              {searchedSongs.map((song) => {
                const isCurrentSong = activeIsPlaying && activeTrack?.id === song.id;
                return (
                  <article
                    key={song.id}
                    className="mobile-farreo__search-result"
                    {...longPressProps(() => openSongActions(song))}
                  >
                    <button
                      type="button"
                      className={`mobile-farreo__song-row mobile-farreo__song-row--catalog ${isCurrentSong ? "mobile-farreo__song-row--current" : ""}`}
                      onClick={() => {
                        if (consumeLongPressClick()) return;
                        void playSong(song);
                      }}
                    >
                      <span className="mobile-farreo__song-art-wrap">
                        <SongArtwork src={song.iconUrl} alt={song.name} className="mobile-farreo__song-art" />
                        {isCurrentSong ? <AudioLinesIcon size={17} /> : <PlayIcon size={17} fill="currentColor" />}
                      </span>
                      <span>
                        <strong>{isCurrentSong && <AudioLinesIcon size={18} />} {song.name}</strong>
                        <small>{song.variantes?.slice(0, 2).join(", ") || formatTime(song.duration)}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="mobile-farreo__row-menu"
                      onClick={() => openSongActions(song)}
                      aria-label="Opciones de canción"
                    >
                      <MoreHorizontalIcon size={20} />
                    </button>
                  </article>
                );
              })}
              {searchedSongs.length === 0 && <div className="mobile-farreo__empty">{matchingLists.length > 0 ? "No hay canciones con ese nombre." : "No hay resultados."}</div>}
              {searchedSongs.length < matchingSongs.length && (
                <button
                  type="button"
                  className="mobile-farreo__load-more"
                  onClick={() => setSearchPage((page) => page + 1)}
                >
                  Cargar más canciones
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {tab === "radio" && preview && (
        <MobileRadio
          state={displayedRadioState}
          isVisible={(id) => !hiddenLoading && isVisible(id)}
          onState={setRadioPreviewState}
          onMessage={showMessage}
          openSheet={setActionSheet}
          listening={inRadio}
          onJoin={() => void enterRadio()}
          onToggle={() => void toggleRadioPlayback()}
          onOpenPlayer={openAdvancedPlayer}
          songs={hiddenLoading ? [] : visibleSongs}
          lists={[...privatePlaylists.map(toMobilePrivatePlaylist), ...allGlobalCards, ...allAlbumCards].filter((list) => list.kind !== "recommendation")}
        />
      )}

      {tab === "radio" && !preview && (
        <section className="mobile-farreo__section">
          <article className="mobile-farreo__radio-card">
            <span className="mobile-farreo__eyebrow">Estación sincronizada</span>
            <h2>{displayedRadioState?.currentItem?.song.name || "Radio vacía"}</h2>
            <p>{displayedRadioState?.currentItem?.source.name || "Cualquiera puede añadir canciones a la cola."}</p>
            <div className="mobile-farreo__radio-progress">
              <span>{formatTime(liveRadioPosition)}</span>
              <div><span style={{ width: `${displayedRadioState?.currentItem?.song.duration ? (liveRadioPosition / displayedRadioState.currentItem.song.duration) * 100 : 0}%` }} /></div>
              <span>{formatTime(displayedRadioState?.currentItem?.song.duration)}</span>
            </div>
            <div className="mobile-farreo__controls">
              <button type="button" onClick={() => void enterRadio()}>
                Unirse al directo
              </button>
              <button type="button" onClick={() => void toggleRadioPlayback()}>
                {displayedRadioState?.status === "playing" ? <PauseIcon size={23} fill="currentColor" /> : <PlayIcon size={23} fill="currentColor" />}
              </button>
              <button type="button" onClick={() => void nextMobileTrack()} disabled={!activeCanPlayNext}>
                <SkipForwardIcon size={22} />
              </button>
            </div>
          </article>
          <button type="button" className="mobile-farreo__radio-search-link" onClick={() => setTab("search")}>
            <SearchIcon size={18} />
            Buscar canciones para añadir
          </button>
          <div className="mobile-farreo__section-title">
            <ListMusicIcon size={18} />
            <h2>Cola</h2>
          </div>
          <div className="mobile-farreo__song-list">
            {(displayedRadioState?.queue || []).map((item, index) => {
              const isCurrentSong = activeIsPlaying && activeTrack?.id === item.song.id;
              return (
                <div key={item.itemId} className={`mobile-farreo__song-row mobile-farreo__song-row--catalog mobile-farreo__song-row--static ${isCurrentSong ? "mobile-farreo__song-row--current" : ""}`}>
                  <SongArtwork src={item.song.iconUrl} alt={item.song.name} className="mobile-farreo__song-art" />
                  <span>
                    <strong>{isCurrentSong && <AudioLinesIcon size={18} />} {index === 0 ? "Ahora: " : ""}{item.song.name}</strong>
                    <small>{item.source.name} - Pitch {item.pitch.toFixed(2)}x</small>
                  </span>
                </div>
              );
            })}
            {(!displayedRadioState?.queue || displayedRadioState.queue.length === 0) && <div className="mobile-farreo__empty">La cola está vacía.</div>}
          </div>
        </section>
      )}

      {tab === "account" && (
        <section className="mobile-farreo__section mobile-farreo__section--account">
          {preview && <h1 className="mobile-farreo__page-title">Cuenta</h1>}
          <article className="mobile-farreo__account-card">
            {user && profileAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profileAvatar} alt="" referrerPolicy="no-referrer" />
            ) : (
              <span><UserIcon size={28} /></span>
            )}
            <div>
              <h2>{user?.displayName || user?.email || "Sin sesión"}</h2>
              <p>{user?.email || "Correo no disponible"}</p>
            </div>
          </article>
          {user ? <TasteSummary userId={user.uid} /> : null}
          {/* Recarga completa a proposito: /offline funciona sin red y fuera del shell. */}
          <a href="/offline" className="mobile-farreo__account-action">
            <WifiOffIcon size={18} />
            Música sin conexión
          </a>
          {user ? (
            <>
              <article className="mobile-farreo__profile-card">
                <label>
                  <span>Nombre visible</span>
                  <input
                    value={profileName}
                    onChange={(event) => setProfileName(event.target.value)}
                    placeholder="Tu nombre"
                    maxLength={MAX_PROFILE_NAME}
                  />
                </label>
                <div className="mobile-farreo__profile-avatars">
                  <span>Foto de perfil</span>
                  <AvatarPicker
                    value={profileAvatar}
                    onChange={(next, file) => {
                      setProfileAvatar(next);
                      setProfileAvatarFile(file);
                    }}
                    googlePhotoURL={googleProfile(user).photoURL}
                    savedPhotoURL={user.photoURL}
                    disabled={profileSaving}
                  />
                </div>
                <button type="button" onClick={() => void saveProfileName()} disabled={profileSaving}>
                  {profileSaving ? "Guardando..." : "Guardar cambios"}
                </button>
              </article>
              <button type="button" className="mobile-farreo__account-action" onClick={() => auth && void signOut(auth)}>
                <LogOutIcon size={18} />
                Cerrar sesión
              </button>
            </>
          ) : (
            <button type="button" className="mobile-farreo__account-action" onClick={() => void loginWithGoogle()} disabled={loginLoading}>
              <LogInIcon size={18} />
              {loginLoading ? "Abriendo Google..." : "Iniciar sesión con Google"}
            </button>
          )}
          {apkVersion && <small className="mobile-farreo__apk-version">Farreo v{apkVersion}</small>}
        </section>
      )}

      {preview && (
        <MobileDock
          tab={tab}
          onTab={(next) => {
            if (next === tab) window.scrollTo({ top: 0, behavior: "smooth" });
            else if (next === "playlist" && selectedPlaylist) void loadPlaylist(selectedPlaylist, false);
            else setTab(next);
          }}
          list={selectedPlaylist?.kind ?? null}
          playback={playback}
          onOpenPlayer={openAdvancedPlayer}
        />
      )}

      {activeTrack && !preview && (
        <MobileMiniPlayer
          key={`${nativeAvailable ? "native" : "web"}-${activeTrack.id}`}
          track={activeTrack}
          source={activeSource}
          nativeAvailable={nativeAvailable}
          initialPosition={activeCurrentTime}
          duration={currentDuration}
          webPosition={currentTime}
          webLyric={currentLyric}
          lyricCues={lyricCues}
          isPlaying={activeIsPlaying}
          isBuffering={showPlaybackLoading}
          canPlayPrev={activeCanPlayPrev}
          canPlayNext={activeCanPlayNext}
          onOpen={openAdvancedPlayer}
          onToggle={() => void toggleMobilePlayback()}
          onPrevious={() => void previousMobileTrack()}
          onNext={() => void nextMobileTrack()}
        />
      )}

      {activeTrack && (
        <div className={`mobile-farreo__sheet-layer ${playerOpen ? "mobile-farreo__sheet-layer--open" : ""} ${playerClosing ? "mobile-farreo__sheet-layer--closing" : ""}`} aria-hidden={!playerOpen}>
          <button type="button" className="mobile-farreo__sheet-backdrop" onClick={closeAdvancedPlayer} />
          <section
            className="mobile-farreo__player-sheet"
            aria-label="Reproductor"
            onPointerDownCapture={beginPlayerGesture}
            onPointerMoveCapture={movePlayerGesture}
            onPointerUpCapture={finishPlayerGesture}
            onPointerCancelCapture={finishPlayerGesture}
            onClickCapture={guardPlayerClick}
          >
            {preview ? (
              <MobilePlayer
                playback={playback}
                open={playerOpen}
                onClose={closeAdvancedPlayer}
                onMenu={() => openSongActions({ id: activeTrack.id, name: activeTrack.name, url: activeTrack.url }, { track: activeTrack })}
                onSeek={(position) => void seekMobileTrack(position)}
                seekProps={timelineProps}
                pitch={displayedPitch}
                pitchLocked={activePitchLocked}
                randomPitch={activeAutoRandomPitch}
                onRandomPitch={() => void toggleMobileRandomPitch()}
                onResetPitch={() => void resetMobilePitch()}
                pitchProps={pitchProps}
                shuffle={activeShuffle}
                onShuffle={() => void setMobileShuffle()}
              >
                {songDetails}
              </MobilePlayer>
            ) : <>
            <div
              className="mobile-farreo__sheet-dismiss-zone"
              onPointerDown={beginSheetDismiss}
              onPointerMove={moveSheetDismiss}
              onPointerUp={finishSheetDismiss}
              onPointerCancel={(event) => {
                event.preventDefault();
                event.stopPropagation();
                sheetDismissDragRef.current = null;
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <button type="button" className="mobile-farreo__sheet-handle" aria-label="Cerrar reproductor" />
              {renderAdvancedArtwork()}
            </div>
            <div className="mobile-farreo__sheet-title-row">
              <div>
                <h2>{activeTrack.name}</h2>
                <p>{activeSource?.name || "Canción suelta"}</p>
              </div>
              <button type="button" onClick={() => openSongShareSheet({ id: activeTrack.id, name: activeTrack.name, url: activeTrack.url })} title="Compartir">
                <Share2Icon size={20} />
              </button>
            </div>
            <div className="mobile-farreo__timeline">
              <span>{formatTime(activeCurrentTime)}</span>
              <input
                type="range"
                min={0}
                max={currentDuration || 0}
                value={Math.min(activeCurrentTime, currentDuration || activeCurrentTime)}
                {...timelineProps}
              />
              <span>{formatTime(currentDuration)}</span>
            </div>
            <div className="mobile-farreo__controls mobile-farreo__controls--wide">
              <button type="button" onClick={() => void setMobileShuffle()} className={activeShuffle ? "mobile-farreo__control-active" : ""}>
                <ShuffleIcon size={20} />
              </button>
              <button type="button" onClick={() => void previousMobileTrack()} disabled={!activeCanPlayPrev}><SkipBackIcon size={21} /></button>
              <button type="button" className="mobile-farreo__play-main" onClick={() => void toggleMobilePlayback()}>
                {showPlaybackLoading ? (
                  <LoaderCircleIcon size={26} className="mobile-farreo__spinner" />
                ) : activeIsPlaying ? (
                  <PauseIcon size={25} fill="currentColor" />
                ) : (
                  <PlayIcon size={25} fill="currentColor" />
                )}
              </button>
              <button type="button" onClick={() => void nextMobileTrack()} disabled={!activeCanPlayNext}><SkipForwardIcon size={21} /></button>
              <button type="button" onClick={() => setFollowLyrics((value) => !value)} className={followLyrics ? "mobile-farreo__control-active" : ""}>
                <Mic2Icon size={20} />
              </button>
            </div>
            <div className="mobile-farreo__sliders">
              <div className="mobile-farreo__pitch-panel">
                <div className="mobile-farreo__pitch-head">
                  <span>Pitch {displayedPitch.toFixed(2)}x</span>
                  <div>
                    <button
                      type="button"
                      className={activeAutoRandomPitch ? "mobile-farreo__pitch-chip mobile-farreo__pitch-chip--active" : "mobile-farreo__pitch-chip"}
                      onClick={() => void toggleMobileRandomPitch()}
                      title={activeAutoRandomPitch ? "Desactivar pitch aleatorio" : "Activar pitch aleatorio"}
                      disabled={activePitchLocked}
                    >
                      <DicesIcon size={17} />
                    </button>
                    <button type="button" className="mobile-farreo__pitch-chip" onClick={() => void resetMobilePitch()} title="Volver a x1" disabled={activePitchLocked}>
                      <RotateCcwIcon size={16} />
                      x1
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.5}
                  step={0.01}
                  value={displayedPitch}
                  disabled={activePitchLocked}
                  {...pitchProps}
                />
              </div>
            </div>
            <article className="mobile-farreo__lyrics-card">
              <div className="mobile-farreo__section-title">
                <Mic2Icon size={18} />
                <h2>Lyrics</h2>
                <button type="button" className="mobile-farreo__lyrics-toggle" onClick={() => setLyricsOpen((value) => !value)}>
                  {lyricsOpen ? "Ocultar" : "Ver"}
                </button>
              </div>
              {lyricsOpen && lyricCues.length > 0 ? (
                <div className="mobile-farreo__lyrics-list">
                  {lyricCues.map((cue) => {
                    const active = activeLyric?.id === cue.id;
                    return (
                      <button
                        key={cue.id}
                        ref={active ? activeLyricRef : undefined}
                        type="button"
                        className={active ? "mobile-farreo__lyric-line mobile-farreo__lyric-line--active" : "mobile-farreo__lyric-line"}
                        onClick={() => void seekMobileTrack(cue.start)}
                      >
                        <span>{formatTime(cue.start)}</span>
                        <strong>
                          {active && cue.words?.length ? (
                            <LyricWords text={cue.text} words={cue.words} time={heardTime} playing={activeIsPlaying} rate={activePitch} />
                          ) : (
                            cue.text
                          )}
                        </strong>
                      </button>
                    );
                  })}
                </div>
              ) : lyricsOpen && activeTrack.staticLyrics ? (
                <pre>{activeTrack.staticLyrics}</pre>
              ) : lyricsOpen ? (
                <div className="mobile-farreo__empty">
                  <LockIcon size={18} />
                  <span>Esta canción no tiene lyrics disponibles.</span>
                </div>
              ) : (
                <p className="mobile-farreo__lyrics-preview">
                  {activeLyric?.state === "active" && activeLyric.words?.length ? (
                    <LyricWords key={activeLyric.id} text={activeLyric.text} words={activeLyric.words} time={heardTime} playing={activeIsPlaying} rate={activePitch} />
                  ) : (
                    activeLyric?.text || (lyricCues.length > 0 || activeTrack.staticLyrics ? "Lyrics disponibles" : "Sin lyrics disponibles")
                  )}
                </p>
              )}
            </article>
            {songDetails}
            </>}
          </section>
        </div>
      )}

      {playlistEditor && (
        <div className="mobile-farreo__modal-layer">
          <button type="button" className="mobile-farreo__modal-backdrop" onClick={() => setPlaylistEditor(null)} />
          <form
            className="mobile-farreo__modal-card"
            onSubmit={(event) => {
              event.preventDefault();
              void savePlaylistEditor();
            }}
          >
            <div className="mobile-farreo__modal-header">
              <h2>{playlistEditor.mode === "create" ? "Nueva playlist" : "Editar playlist"}</h2>
              <button type="button" onClick={() => setPlaylistEditor(null)} aria-label="Cerrar">x</button>
            </div>
            <label className="mobile-farreo__field">
              <span>Nombre</span>
              <input
                value={playlistEditor.name}
                onChange={(event) => setPlaylistEditor((current) => current ? { ...current, name: event.target.value } : current)}
                placeholder="Nombre de la playlist"
                autoFocus
              />
            </label>
            <label className="mobile-farreo__file-field">
              <input
                type="file"
                accept="image/*"
                onChange={(event) => handlePlaylistEditorIconChange(event.target.files?.[0] ?? null)}
              />
              <span>
                <ImageIcon size={18} />
                {playlistEditor.iconUrl ? "Cambiar icono" : "Subir icono"}
              </span>
              <small>Imagen JPG, PNG o WebP. Maximo 750 KB.</small>
            </label>
            {playlistEditor.iconUrl && (
              <div className="mobile-farreo__file-preview">
                <SongArtwork src={playlistEditor.iconUrl} alt="Vista previa del icono" />
                <button
                  type="button"
                  onClick={() => setPlaylistEditor((current) => current ? { ...current, iconUrl: "" } : current)}
                >
                  <XIcon size={16} /> Quitar
                </button>
              </div>
            )}
            <div className="mobile-farreo__segmented">
              <button
                type="button"
                className={playlistEditor.visibility === "private" ? "mobile-farreo__segment mobile-farreo__segment--active" : "mobile-farreo__segment"}
                onClick={() => setPlaylistEditor((current) => current ? { ...current, visibility: "private" } : current)}
              >
                Privada
              </button>
              <button
                type="button"
                className={playlistEditor.visibility === "public" ? "mobile-farreo__segment mobile-farreo__segment--active" : "mobile-farreo__segment"}
                onClick={() => setPlaylistEditor((current) => current ? { ...current, visibility: "public" } : current)}
              >
                Publica
              </button>
            </div>
            <button type="submit" className="mobile-farreo__submit" disabled={playlistSaving}>
              {playlistSaving ? "Guardando..." : playlistEditor.mode === "create" ? "Crear playlist" : "Guardar cambios"}
            </button>
          </form>
        </div>
      )}

      {availableAppUpdate && (
        <div className="mobile-farreo__modal-layer mobile-farreo__update-layer">
          <button
            type="button"
            className="mobile-farreo__modal-backdrop"
            onClick={() => setAvailableAppUpdate(null)}
            aria-label="Cerrar aviso de actualizacion"
          />
          <section
            className="mobile-farreo__update-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="farreo-update-title"
          >
            <SongArtwork
              src="/brand/farreo-app-icon-192.png"
              alt=""
              className="mobile-farreo__update-icon"
            />
            <div className="mobile-farreo__update-copy">
              <span>Nueva version</span>
              <h2 id="farreo-update-title">Actualiza Farreo</h2>
              <p>
                Tienes la version {availableAppUpdate.installedVersion}. Ya esta disponible
                Farreo {availableAppUpdate.latestVersion}.
              </p>
              {availableAppUpdate.message && <small>{availableAppUpdate.message}</small>}
            </div>
            <div className="mobile-farreo__update-actions">
              <button type="button" onClick={() => setAvailableAppUpdate(null)}>
                Ahora no
              </button>
              {availableAppUpdate.downloadUrl && (
                <button
                  type="button"
                  className="mobile-farreo__update-primary"
                  onClick={() => void openAppUpdate(availableAppUpdate.downloadUrl || "")}
                >
                  Actualizar
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {actionSheet && (
        <div className="mobile-farreo__modal-layer">
          <button type="button" className="mobile-farreo__modal-backdrop" onClick={closeActionSheet} />
          <section className="mobile-farreo__action-sheet" aria-label="Acciones">
            <div className="mobile-farreo__sheet-handle" />
            <div className="mobile-farreo__action-head">
              <h2>{actionSheet.title}</h2>
              {actionSheet.subtitle && <p>{actionSheet.subtitle}</p>}
            </div>
            <div className="mobile-farreo__action-list">
              {actionSheet.items.map((item) => (
                <button
                  key={`${actionSheet.title}-${item.label}`}
                  type="button"
                  className={`mobile-farreo__action-item ${item.danger ? "mobile-farreo__action-item--danger" : ""}`}
                  disabled={item.disabled}
                  onClick={() => runActionItem(item)}
                >
                  <span>{item.icon}</span>
                  <strong>{item.label}</strong>
                  {item.detail && <small>{item.detail}</small>}
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {!preview && <nav className={`mobile-farreo__tabs ${selectedPlaylist ? "" : "mobile-farreo__tabs--no-playlist"}`} aria-label="Navegación móvil">
        <button type="button" className={tab === "radio" ? "mobile-farreo__tab mobile-farreo__tab--radio mobile-farreo__tab--active" : "mobile-farreo__tab mobile-farreo__tab--radio"} onClick={() => setTab("radio")}>
          <RadioIcon size={20} />
          <span>Radio</span>
        </button>
        {selectedPlaylist && (
          <button type="button" className={tab === "playlist" ? "mobile-farreo__tab mobile-farreo__tab--playlist mobile-farreo__tab--active" : "mobile-farreo__tab mobile-farreo__tab--playlist"} onClick={() => void loadPlaylist(selectedPlaylist, false)}>
            {selectedPlaylist.kind === "album" ? <Disc3Icon size={20} /> : <ListMusicIcon size={20} />}
            <span>{selectedPlaylist.kind === "album" ? "Álbum" : "Playlist"}</span>
          </button>
        )}
        <button type="button" className={tab === "home" ? "mobile-farreo__home-tab mobile-farreo__home-tab--active" : "mobile-farreo__home-tab"} onClick={() => setTab("home")}>
          <HomeIcon size={25} />
          <span>Home</span>
        </button>
        <button type="button" className={tab === "search" ? "mobile-farreo__tab mobile-farreo__tab--search mobile-farreo__tab--active" : "mobile-farreo__tab mobile-farreo__tab--search"} onClick={() => setTab("search")}>
          <SearchIcon size={20} />
          <span>Buscar</span>
        </button>
        <button type="button" className={tab === "account" ? "mobile-farreo__tab mobile-farreo__tab--account mobile-farreo__tab--active" : "mobile-farreo__tab mobile-farreo__tab--account"} onClick={() => setTab("account")}>
          <UserIcon size={20} />
          <span>Cuenta</span>
        </button>
      </nav>}
    </div>
  );
}
