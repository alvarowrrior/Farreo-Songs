"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import {
  ChartNoAxesColumnIcon,
  ChevronRightIcon,
  GlobeIcon,
  HouseIcon,
  Gamepad2Icon,
  LockIcon,
  LogInIcon,
  LogOutIcon,
  PencilIcon,
  RadioIcon,
  SearchIcon,
  ShieldIcon,
  TrashIcon,
  WrenchIcon,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { PROFILE_CHANGED_EVENT } from "@/lib/profileSetup";
import { radioGet, type ApiPlaylistInfo } from "@/lib/radioApi";
import {
  createPrivatePlaylist,
  deletePrivatePlaylist,
  listOwnPrivatePlaylists,
  updatePrivatePlaylist,
  type PrivatePlaylist,
  type PrivatePlaylistVisibility,
} from "@/lib/privatePlaylists";
import { listFollowedGlobalPlaylistIds } from "@/lib/globalPlaylistFollows";
import { type FarreoContextMenuItem } from "@/components/FarreoContextMenu";
import SidebarLibrary, { type SidebarLibraryItem } from "@/components/preview/SidebarLibrary";
import { setPanel } from "@/lib/uiPanels";
import { listAlbums, type AlbumCard } from "@/lib/albums";

const ADMIN_EMAILS = (process.env.NEXT_PUBLIC_ADMIN_EMAILS || "")
  .split(",")
  .map((email) => email.trim())
  .filter(Boolean);

const NAV = [
  { href: "/", label: "Inicio", icon: HouseIcon },
  { href: "/radio", label: "Radio", icon: RadioIcon },
  { href: "/ritmo", label: "Ritmo", icon: Gamepad2Icon },
];
const TOOLS = [
  { href: "/estadisticas", label: "Estadísticas", icon: ChartNoAxesColumnIcon },
  { href: "/tools", label: "Herramientas", icon: WrenchIcon },
];

interface SidebarEditorState {
  open: boolean;
  playlist: PrivatePlaylist | null;
  name: string;
  iconUrl: string;
  visibility: PrivatePlaylistVisibility;
}

function Avatar({ user }: { user: User }) {
  const photo = user.photoURL;
  const name = user.displayName ?? user.email ?? "Usuario";
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  if (photo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={photo} alt={name} className="avatar__img" referrerPolicy="no-referrer" />
    );
  }

  return <div className="avatar__fallback">{initials || "U"}</div>;
}

const SIDEBAR_KEY = "farreo-sidebar";

export default function AppSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  // Recuerda si la dejaste abierta (por defecto, sí en pantallas anchas). Antes de pintar, para que no se vea abrirse.
  useLayoutEffect(() => {
    const saved = window.localStorage.getItem(SIDEBAR_KEY);
    setExpanded(saved ? saved === "open" : window.innerWidth >= 1400);
  }, []);
  const [user, setUser] = useState<User | null>(null);
  const [, bumpProfile] = useReducer((n: number) => n + 1, 0);
  const [privatePlaylists, setPrivatePlaylists] = useState<PrivatePlaylist[]>([]);
  const [followedPlaylists, setFollowedPlaylists] = useState<ApiPlaylistInfo[]>([]);
  const [followedAlbums, setFollowedAlbums] = useState<AlbumCard[]>([]);
  const [editor, setEditor] = useState<SidebarEditorState>({
    open: false,
    playlist: null,
    name: "",
    iconUrl: "",
    visibility: "private",
  });

  const isAdmin = Boolean(user?.email && ADMIN_EMAILS.includes(user.email));

  const reloadLibrary = useCallback(async (activeUser = user) => {
    if (!activeUser) {
      setPrivatePlaylists([]);
      setFollowedPlaylists([]);
      setFollowedAlbums([]);
      return;
    }

    try {
      const [own, followedIds, globals, albums] = await Promise.all([
        listOwnPrivatePlaylists(activeUser.uid),
        listFollowedGlobalPlaylistIds(activeUser.uid),
        radioGet<ApiPlaylistInfo[]>("/playlists"),
        listAlbums().catch(() => []),
      ]);
      const followedSet = new Set(followedIds);
      setPrivatePlaylists(own);
      setFollowedPlaylists(globals.filter((playlist) => followedSet.has(playlist.id)));
      setFollowedAlbums(albums.filter((album) => album.isFollowing));
    } catch {
      setPrivatePlaylists([]);
      setFollowedPlaylists([]);
      setFollowedAlbums([]);
    }
  }, [user]);

  useEffect(() => {
    if (!auth) return;
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      void reloadLibrary(nextUser);
    });
    // Al cambiar nombre o foto, Firebase actualiza el mismo objeto: se fuerza el repintado.
    const refresh = () => bumpProfile();
    window.addEventListener(PROFILE_CHANGED_EVENT, refresh);
    return () => {
      unsub();
      window.removeEventListener(PROFILE_CHANGED_EVENT, refresh);
    };
  }, [reloadLibrary]);

  useEffect(() => {
    const reload = () => void reloadLibrary();
    window.addEventListener("farreo:library-updated", reload);
    return () => window.removeEventListener("farreo:library-updated", reload);
  }, [reloadLibrary]);

  const openCreate = () => {
    if (!user) {
      router.push("/login");
      return;
    }

    setExpanded(true);
    setEditor({ open: true, playlist: null, name: "", iconUrl: "", visibility: "private" });
  };

  const openEdit = (playlist: PrivatePlaylist) => {
    setEditor({
      open: true,
      playlist,
      name: playlist.nombre,
      iconUrl: playlist.iconUrl || "",
      visibility: playlist.visibility,
    });
  };

  const saveEditor = async () => {
    const name = editor.name.trim();
    if (!user || !name) return;

    if (editor.playlist) {
      await updatePrivatePlaylist(editor.playlist.id, {
        nombre: name,
        iconUrl: editor.iconUrl || null,
        visibility: editor.visibility,
      });
    } else {
      await createPrivatePlaylist({
        ownerId: user.uid,
        ownerEmail: user.email,
        nombre: name,
        iconUrl: editor.iconUrl || null,
        visibility: editor.visibility,
      });
    }

    setEditor((current) => ({ ...current, open: false }));
    await reloadLibrary();
    window.dispatchEvent(new Event("farreo:library-updated"));
  };

  const deleteOwnPlaylist = async (playlist: PrivatePlaylist) => {
    if (!window.confirm(`Eliminar la playlist "${playlist.nombre}"?`)) return;
    await deletePrivatePlaylist(playlist.id);
    await reloadLibrary();
    window.dispatchEvent(new Event("farreo:library-updated"));
    if (pathname === `/user-playlist/${playlist.id}`) router.push("/");
  };

  const ownContextItems = (playlist: PrivatePlaylist): FarreoContextMenuItem[] => [
    { label: "Editar", icon: <PencilIcon size={15} />, onSelect: () => openEdit(playlist) },
    { label: "Borrar", icon: <TrashIcon size={15} />, danger: true, onSelect: () => void deleteOwnPlaylist(playlist) },
  ];

  const libraryItems = useMemo<SidebarLibraryItem[]>(() => [
    ...privatePlaylists.map((playlist) => ({
      id: playlist.id, type: "private" as const, name: playlist.nombre, iconUrl: playlist.iconUrl,
      detail: `${playlist.songIds.length} canciones · Tuya`,
      extra: ownContextItems(playlist),
    })),
    ...followedPlaylists.map((playlist) => ({
      id: playlist.id, type: "global" as const, name: playlist.nombre, iconUrl: playlist.iconUrl,
      detail: `${playlist.numCanciones} canciones`,
    })),
    ...followedAlbums.map((album) => ({
      id: album.id, type: "album" as const, name: album.nombre, iconUrl: album.iconUrl,
      detail: `Álbum · ${album.numCanciones} canciones`,
    })),
    // Editar y borrar solo dependen de la playlist.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [privatePlaylists, followedPlaylists, followedAlbums]);

  const userLabel = user?.displayName || user?.email || "Login";

  return (
    <>
      <aside className={`app-sidebar ${expanded ? "app-sidebar--expanded" : ""}`}>
        <div className="app-sidebar__top">
          <Link href="/" className="app-sidebar__brand" aria-label="Farreo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/farreo-f.png" alt="Farreo" />
            {/* El logo entero lleva la F en el mismo sitio: encima, solo se ve aparecer el resto. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/farreo.png" alt="" className="app-sidebar__brand-full" />
          </Link>
          <button
            type="button"
            className="app-sidebar__collapse"
            onClick={() => {
              setExpanded(!expanded);
              window.localStorage.setItem(SIDEBAR_KEY, expanded ? "closed" : "open");
            }}
            title={expanded ? "Plegar barra" : "Desplegar barra"}
          >
            <ChevronRightIcon size={26} />
          </button>
        </div>

        <nav className="app-sidebar__nav app-sidebar__nav--preview" aria-label="Navegación principal">
            <button type="button" className="app-sidebar__nav-item" onClick={() => setPanel("search", true)} title="Buscar (Ctrl+K)">
              <SearchIcon size={20} />
              <span>Buscar</span>
              <kbd>Ctrl K</kbd>
            </button>
            {NAV.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className={`app-sidebar__nav-item ${(href === "/" ? pathname === "/" : pathname.startsWith(href)) ? "app-sidebar__nav-item--active" : ""}`}
                title={label}
              >
                <Icon size={20} />
                <span>{label}</span>
              </Link>
            ))}
            <div className="app-sidebar__nav-tools">
              {TOOLS.map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} title={label} aria-label={label} aria-current={pathname.startsWith(href) ? "page" : undefined}>
                  <Icon size={19} />
                </Link>
              ))}
            </div>
            <SidebarLibrary items={libraryItems} expanded={expanded} signedIn={Boolean(user)} onCreate={openCreate} />
          </nav>

        <div className="app-sidebar__bottom">
          {isAdmin && (
            <Link
              href="/admin"
              className={`app-sidebar__nav-item ${pathname.startsWith("/admin") ? "app-sidebar__nav-item--active" : ""}`}
              title="Admin"
            >
              <ShieldIcon size={20} />
              <span>Admin</span>
            </Link>
          )}
          {user ? (
            <div className="app-sidebar__account-row">
              <Link href="/perfil" className="app-sidebar__user" title={userLabel}>
                <Avatar user={user} />
                <span>{userLabel}</span>
              </Link>
              {auth && (
                <button type="button" className="app-sidebar__signout" inert={!expanded} onClick={() => { if (auth) void signOut(auth); }} title="Cerrar sesión">
                  <LogOutIcon size={16} />
                </button>
              )}
            </div>
          ) : (
            <Link href="/login" className="app-sidebar__nav-item" title="Login">
              <LogInIcon size={20} />
              <span>Login</span>
            </Link>
          )}
        </div>
      </aside>

      {editor.open && (
        <div className="playlist-admin__modal-overlay" onClick={() => setEditor((current) => ({ ...current, open: false }))}>
          <div className="playlist-admin__modal" onClick={(event) => event.stopPropagation()}>
            <div className="playlist-admin__modal-header">
              <h3>{editor.playlist ? "Editar Playlist" : "Crear Playlist"}</h3>
              <button type="button" onClick={() => setEditor((current) => ({ ...current, open: false }))} className="playlist-admin__btn-cancel-small">x</button>
            </div>

            <div className="playlist-admin__upload-form-group">
              <label className="playlist-admin__upload-form-label">Nombre</label>
              <input
                type="text"
                value={editor.name}
                onChange={(event) => setEditor((current) => ({ ...current, name: event.target.value }))}
                className="playlist-admin__upload-form-input"
                autoFocus
              />
            </div>

            <div className="playlist-admin__upload-form-group">
              <label className="playlist-admin__upload-form-label">Icono opcional</label>
              <input
                type="text"
                value={editor.iconUrl}
                onChange={(event) => setEditor((current) => ({ ...current, iconUrl: event.target.value }))}
                className="playlist-admin__upload-form-input"
                placeholder="URL o data URL"
              />
            </div>

            <div className="playlist-admin__upload-form-group">
              <label className="playlist-admin__upload-form-label">Visibilidad</label>
              <div className="playlist-admin__chips">
                <button
                  type="button"
                  className={`playlist-admin__chip ${editor.visibility === "private" ? "" : "playlist-admin__chip--muted"}`}
                  onClick={() => setEditor((current) => ({ ...current, visibility: "private" }))}
                >
                  <LockIcon size={14} /> Privada
                </button>
                <button
                  type="button"
                  className={`playlist-admin__chip ${editor.visibility === "public" ? "" : "playlist-admin__chip--muted"}`}
                  onClick={() => setEditor((current) => ({ ...current, visibility: "public" }))}
                >
                  <GlobeIcon size={14} /> Pública
                </button>
              </div>
            </div>

            <button type="button" onClick={() => void saveEditor()} className="playlist-admin__upload-btn">
              {editor.playlist ? "Guardar Cambios" : "Crear Playlist"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
