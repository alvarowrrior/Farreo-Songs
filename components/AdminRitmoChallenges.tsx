"use client";

// Panel de admin de los retos de Ritmo (/admin/ritmo/retos): el reto diario
// (lo elige el servidor solo) y los retos eventuales, que se crean, programan
// y editan aqui. Las canciones pueden ser de Farreo o de YouTube.

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  CalendarClockIcon,
  ImageUpIcon,
  LoaderCircleIcon,
  Music2Icon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  TrophyIcon,
  XIcon,
} from "lucide-react";
import { listHiddenSongIds } from "@/lib/hiddenSongs";
import { getMediaUrl } from "@/lib/radioApi";
import { loadRitmoCatalog, type RitmoCatalog } from "@/lib/ritmo/sources";
import type { RitmoDifficulty } from "@/lib/ritmoCharts";
import { importYoutubeTrack, youtubeVideoId } from "@/lib/youtubeTracks";
import {
  challengeIconUrl,
  createChallenge,
  deleteChallenge,
  formatCountdown,
  formatWhen,
  getAdminChallenges,
  updateChallenge,
  uploadChallengeIcon,
  type AdminChallenge,
  type AdminChallenges,
  type AdminDailyDay,
  type ChallengeInput,
  type StoredChallengeIcon,
} from "@/lib/ritmo/challenges";
import { CHALLENGE_GLYPHS, ChallengeIcon } from "@/components/ritmo/ChallengeIcon";
import styles from "./AdminRitmoChallenges.module.scss";

const DIFFICULTIES: { value: RitmoDifficulty; label: string }[] = [
  { value: "easy", label: "Fácil" },
  { value: "normal", label: "Normal" },
  { value: "hard", label: "Difícil" },
];
const COLORS = ["#1ed760", "#ffd166", "#ff5c8a", "#ff7a1a", "#4cc9f0", "#8b5cf6", "#f72585", "#e5e5e5"];
const CHART_LABEL: Record<string, string> = {
  ready: "Flechas listas",
  queued: "En cola",
  processing: "Preparando flechas",
  failed: "Sin flechas posibles",
  missing: "Sin preparar",
  unknown: "No existe",
};
const PHASE_LABEL = { upcoming: "Programado", active: "En marcha", ended: "Terminado" } as const;
const ICON_SIZE = 256;

interface DraftLevel {
  key: string;
  id?: string;
  songId: string;
  name: string;
  iconUrl: string | null;
  difficulty: RitmoDifficulty;
}

interface Draft {
  id: string | null;
  name: string;
  description: string;
  icon: StoredChallengeIcon;
  color: string;
  startsAt: string;
  endsAt: string;
  levels: DraftLevel[];
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Instante -> valor de <input type="datetime-local"> en la hora del navegador. */
function toLocalInput(time: number | null) {
  if (!time) return "";
  const d = new Date(time);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (value: string) => (value ? new Date(value).getTime() : null);

const newKey = () => Math.random().toString(36).slice(2, 10);

function emptyDraft(): Draft {
  return { id: null, name: "", description: "", icon: { kind: "glyph", glyph: "trophy" }, color: COLORS[0], startsAt: "", endsAt: "", levels: [] };
}

function draftOf(event: AdminChallenge): Draft {
  return {
    id: event.id,
    name: event.name,
    description: event.description,
    icon: event.icon,
    color: event.color,
    startsAt: toLocalInput(event.startsAt),
    endsAt: toLocalInput(event.endsAt),
    levels: event.levels.map((level) => ({
      key: newKey(),
      id: level.id,
      songId: level.songId,
      name: level.name,
      iconUrl: level.iconUrl,
      difficulty: level.difficulty,
    })),
  };
}

/** Icono tal y como lo ensena el menu (las imagenes por su URL publica). */
const shownIcon = (icon: StoredChallengeIcon) =>
  icon.kind === "image" ? ({ kind: "image", url: challengeIconUrl(icon.file) } as const) : icon;

/** Recorta la imagen al centro y la reduce a 256x256 WebP antes de subirla. */
async function squareIcon(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("El navegador no puede procesar la imagen.");
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, ICON_SIZE, ICON_SIZE);
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.86);
}

export default function AdminRitmoChallenges() {
  const [data, setData] = useState<AdminChallenges | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [clock, setClock] = useState({ offset: 0, now: 0 });

  const apply = useCallback((next: AdminChallenges) => {
    setData(next);
    setClock({ offset: next.serverNow - Date.now(), now: Date.now() });
  }, []);

  useEffect(() => {
    let alive = true;
    getAdminChallenges().then(
      (next) => alive && apply(next),
      (reason: unknown) => alive && setError(reason instanceof Error ? reason.message : "No se pudieron cargar los retos."),
    );
    const tick = window.setInterval(() => setClock((c) => ({ ...c, now: Date.now() })), 1000);
    return () => {
      alive = false;
      window.clearInterval(tick);
    };
  }, [apply]);

  const remove = async (event: AdminChallenge) => {
    const plays = event.levels.reduce((sum, level) => sum + level.plays, 0);
    const warning = plays ? ` Se perderán ${plays} marcas de sus clasificaciones.` : "";
    if (!window.confirm(`¿Borrar el reto «${event.name}»?${warning}`)) return;
    try {
      apply(await deleteChallenge(event.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo borrar el reto.");
    }
  };

  const serverNow = clock.now + clock.offset;

  return (
    <section className={styles.page}>
      <header className={styles.head}>
        <Link href="/admin" className={styles.back}>
          <ArrowLeftIcon size={16} /> Admin
        </Link>
        <h1>
          <TrophyIcon size={24} /> Retos de Ritmo
        </h1>
        <p>
          El reto diario lo elige el servidor solo: una canción de Farreo que no haya salido antes (nunca una oculta ni una sin flechas
          posibles). La de mañana se elige hoy y se le preparan las flechas. Los retos eventuales los programas tú aquí.
        </p>
      </header>

      {error ? (
        <p className={styles.error}>
          {error}
          <button type="button" onClick={() => setError("")} aria-label="Cerrar">
            <XIcon size={14} />
          </button>
        </p>
      ) : null}

      {data ? (
        <div className={styles.dailyGrid}>
          <DailyCard title="Hoy" day={data.daily.today} />
          <DailyCard title="Mañana" day={data.daily.tomorrow} />
          <div className={styles.dailyMeta}>
            <CalendarClockIcon size={18} />
            <span>
              Cambia en <b>{formatCountdown(data.daily.nextAt - serverNow)}</b>
            </span>
            <small>{data.daily.played} {data.daily.played === 1 ? "día" : "días"} con reto (hora de Madrid)</small>
          </div>
        </div>
      ) : !error ? (
        <p className={styles.muted}>
          <LoaderCircleIcon size={16} className={styles.spin} /> Cargando…
        </p>
      ) : null}

      <div className={styles.sectionHead}>
        <h2>Retos eventuales</h2>
        {data && !draft ? (
          <button type="button" className={styles.primary} onClick={() => setDraft(emptyDraft())}>
            <PlusIcon size={16} /> Nuevo reto
          </button>
        ) : null}
      </div>

      {draft ? (
        <ChallengeForm
          initial={draft}
          onCancel={() => setDraft(null)}
          onSaved={(next) => {
            apply(next);
            setDraft(null);
          }}
        />
      ) : null}

      {data && data.events.length === 0 && !draft ? <p className={styles.empty}>Todavía no hay retos eventuales.</p> : null}

      <ul className={styles.events}>
        {data?.events.map((event) => {
          const plays = event.levels.reduce((sum, level) => sum + level.plays, 0);
          return (
            <li key={event.id} className={styles.event} style={{ "--accent": event.color } as CSSProperties} data-phase={event.phase}>
              <span className={styles.eventIcon}>
                <ChallengeIcon icon={shownIcon(event.icon)} size={22} className={styles.eventIconImg} />
              </span>
              <div className={styles.eventText}>
                <strong>{event.name}</strong>
                <small>
                  <span className={styles.phase} data-phase={event.phase}>
                    {PHASE_LABEL[event.phase]}
                  </span>
                  {event.startsAt ? ` · desde ${formatWhen(event.startsAt)}` : " · desde ya"}
                  {event.endsAt ? ` · hasta ${formatWhen(event.endsAt)}` : " · sin final"}
                </small>
                <span className={styles.levelChips}>
                  {event.levels.map((level) => (
                    <span key={level.id} data-chart={level.chart} title={`${level.name} · ${CHART_LABEL[level.chart] ?? level.chart}`}>
                      {level.number}
                    </span>
                  ))}
                  <em>
                    {event.players} jugadores · {plays} marcas
                  </em>
                </span>
              </div>
              <div className={styles.eventActions}>
                <button type="button" onClick={() => setDraft(draftOf(event))} disabled={Boolean(draft)} aria-label={`Editar ${event.name}`}>
                  <PencilIcon size={15} />
                </button>
                <button type="button" onClick={() => void remove(event)} aria-label={`Borrar ${event.name}`} data-danger>
                  <Trash2Icon size={15} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function DailyCard({ title, day }: { title: string; day: AdminDailyDay }) {
  return (
    <div className={styles.dailyCard}>
      <span className={styles.cover}>
        {day.iconUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={getMediaUrl(day.iconUrl)} alt="" />
        ) : (
          <Music2Icon size={18} />
        )}
      </span>
      <div>
        <small>
          {title} · {day.date}
        </small>
        <strong>{day.name || "Sin elegir todavía"}</strong>
        {day.chart ? <em data-chart={day.chart}>{CHART_LABEL[day.chart] ?? day.chart}</em> : null}
      </div>
    </div>
  );
}

// --- Formulario --------------------------------------------------------------

function ChallengeForm({ initial, onCancel, onSaved }: { initial: Draft; onCancel: () => void; onSaved: (next: AdminChallenges) => void }) {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<RitmoCatalog | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [youtube, setYoutube] = useState("");
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([loadRitmoCatalog(), listHiddenSongIds().catch(() => [] as string[])]).then(
      ([nextCatalog, hiddenIds]) => {
        if (!alive) return;
        setCatalog(nextCatalog);
        setHidden(new Set(hiddenIds));
      },
      () => alive && setError("No se pudo cargar el catálogo de canciones."),
    );
    return () => {
      alive = false;
    };
  }, []);

  const patch = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));
  const patchLevel = (key: string, next: Partial<DraftLevel>) =>
    setDraft((current) => ({ ...current, levels: current.levels.map((level) => (level.key === key ? { ...level, ...next } : level)) }));
  const moveLevel = (index: number, delta: number) =>
    setDraft((current) => {
      const levels = [...current.levels];
      const [level] = levels.splice(index, 1);
      levels.splice(Math.max(0, Math.min(levels.length, index + delta)), 0, level);
      return { ...current, levels };
    });
  const addLevel = (song: { id: string; name: string; iconUrl?: string | null }) =>
    setDraft((current) => ({
      ...current,
      levels: [...current.levels, { key: newKey(), songId: song.id, name: song.name, iconUrl: song.iconUrl ?? null, difficulty: "normal" }],
    }));

  const results = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!catalog || text.length < 2) return [];
    return catalog.songs.filter((song) => song.name.toLowerCase().includes(text)).slice(0, 8);
  }, [catalog, query]);

  const importFromYoutube = async () => {
    if (!youtubeVideoId(youtube)) {
      setError("Pega un enlace de YouTube válido (vídeo, short o YouTube Music).");
      return;
    }
    setImporting(true);
    setError("");
    try {
      const song = await importYoutubeTrack(youtube.trim());
      addLevel(song);
      setYoutube("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo añadir el vídeo.");
    } finally {
      setImporting(false);
    }
  };

  const onIconFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const { icon } = await uploadChallengeIcon(await squareIcon(file));
      patch({ icon });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo subir la imagen.");
    } finally {
      setUploading(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const input: ChallengeInput = {
      name: draft.name,
      description: draft.description,
      icon: draft.icon,
      color: draft.color,
      startsAt: fromLocalInput(draft.startsAt),
      endsAt: fromLocalInput(draft.endsAt),
      levels: draft.levels.map((level) => ({ id: level.id, songId: level.songId, difficulty: level.difficulty })),
    };
    if (input.startsAt && input.endsAt && input.endsAt <= input.startsAt) {
      setError("El final tiene que ir después del inicio.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      onSaved(draft.id ? await updateChallenge(draft.id, input) : await createChallenge(input));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar el reto.");
      setSaving(false);
    }
  };

  return (
    <form className={styles.form} onSubmit={submit} style={{ "--accent": draft.color } as CSSProperties}>
      <div className={styles.formHead}>
        <span className={styles.preview}>
          <ChallengeIcon icon={shownIcon(draft.icon)} size={30} className={styles.previewImg} />
        </span>
        <div>
          <h3>{draft.id ? "Editar reto" : "Nuevo reto"}</h3>
          <p>{draft.name || "Sin nombre"} · {draft.levels.length} {draft.levels.length === 1 ? "nivel" : "niveles"}</p>
        </div>
      </div>

      <div className={styles.fields}>
        <label className={styles.field}>
          <span>Nombre</span>
          <input value={draft.name} onChange={(e) => patch({ name: e.target.value })} maxLength={48} required placeholder="Ej.: Noche de clásicos" />
        </label>
        <label className={`${styles.field} ${styles.wide}`}>
          <span>Descripción</span>
          <textarea
            value={draft.description}
            onChange={(e) => patch({ description: e.target.value })}
            maxLength={400}
            rows={3}
            placeholder="De qué va el reto, qué hay que conseguir…"
          />
        </label>

        <div className={`${styles.field} ${styles.wide}`}>
          <span>Icono</span>
          <div className={styles.glyphs}>
            {Object.entries(CHALLENGE_GLYPHS).map(([name, Glyph]) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                aria-pressed={draft.icon.kind === "glyph" && draft.icon.glyph === name}
                onClick={() => patch({ icon: { kind: "glyph", glyph: name } })}
              >
                <Glyph size={18} />
              </button>
            ))}
            <label className={styles.upload} aria-pressed={draft.icon.kind === "image"}>
              {uploading ? <LoaderCircleIcon size={16} className={styles.spin} /> : <ImageUpIcon size={16} />}
              {draft.icon.kind === "image" ? "Cambiar imagen" : "Subir imagen"}
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => void onIconFile(e.target.files?.[0])} hidden />
            </label>
          </div>
        </div>

        <div className={`${styles.field} ${styles.wide}`}>
          <span>Color</span>
          <div className={styles.colors}>
            {COLORS.map((color) => (
              <button
                key={color}
                type="button"
                style={{ background: color }}
                aria-label={`Color ${color}`}
                aria-pressed={draft.color === color}
                onClick={() => patch({ color })}
              />
            ))}
            <input type="color" value={draft.color} onChange={(e) => patch({ color: e.target.value })} aria-label="Otro color" />
          </div>
        </div>

        <label className={styles.field}>
          <span>Empieza</span>
          <input type="datetime-local" value={draft.startsAt} onChange={(e) => patch({ startsAt: e.target.value })} />
          <small>{draft.startsAt ? <button type="button" onClick={() => patch({ startsAt: "" })}>Que empiece ya</button> : "Vacío: empieza al guardar."}</small>
        </label>
        <label className={styles.field}>
          <span>Termina</span>
          <input type="datetime-local" value={draft.endsAt} onChange={(e) => patch({ endsAt: e.target.value })} />
          <small>{draft.endsAt ? <button type="button" onClick={() => patch({ endsAt: "" })}>Sin fecha de fin</button> : "Vacío: sin fecha de fin."}</small>
        </label>
      </div>

      <div className={styles.levelsHead}>
        <h4>Niveles</h4>
        <small>Cambiar la canción o la dificultad de un nivel ya jugado reinicia su clasificación.</small>
      </div>
      {draft.levels.length ? (
        <ol className={styles.levels}>
          {draft.levels.map((level, index) => (
            <li key={level.key}>
              <span className={styles.levelNumber}>{index + 1}</span>
              <span className={styles.cover}>
                {level.iconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={getMediaUrl(level.iconUrl)} alt="" />
                ) : (
                  <Music2Icon size={16} />
                )}
              </span>
              <span className={styles.levelName}>
                {level.name}
                {level.songId.startsWith("youtube:") ? <em>YouTube</em> : null}
                {hidden.has(level.songId) ? <em data-warn>Oculta</em> : null}
              </span>
              <select value={level.difficulty} onChange={(e) => patchLevel(level.key, { difficulty: e.target.value as RitmoDifficulty })}>
                {DIFFICULTIES.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
              <span className={styles.levelTools}>
                <button type="button" onClick={() => moveLevel(index, -1)} disabled={index === 0} aria-label="Subir">
                  <ArrowUpIcon size={14} />
                </button>
                <button type="button" onClick={() => moveLevel(index, 1)} disabled={index === draft.levels.length - 1} aria-label="Bajar">
                  <ArrowDownIcon size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((current) => ({ ...current, levels: current.levels.filter((l) => l.key !== level.key) }))}
                  aria-label="Quitar"
                  data-danger
                >
                  <XIcon size={14} />
                </button>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className={styles.empty}>Añade canciones de Farreo o de YouTube: cada una es un nivel.</p>
      )}

      <div className={styles.adders}>
        <div className={styles.search}>
          <SearchIcon size={15} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={catalog ? "Buscar en Farreo…" : "Cargando catálogo…"} />
          {results.length ? (
            <ul>
              {results.map((song) => (
                <li key={song.id}>
                  <button
                    type="button"
                    disabled={hidden.has(song.id)}
                    onClick={() => {
                      addLevel(song);
                      setQuery("");
                    }}
                  >
                    <span className={styles.cover}>
                      {song.iconUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={getMediaUrl(song.iconUrl)} alt="" />
                      ) : (
                        <Music2Icon size={14} />
                      )}
                    </span>
                    {song.name}
                    {hidden.has(song.id) ? <em data-warn>Oculta</em> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className={styles.youtube}>
          <input value={youtube} onChange={(e) => setYoutube(e.target.value)} placeholder="Enlace de YouTube" />
          <button type="button" onClick={() => void importFromYoutube()} disabled={importing || !youtube.trim()}>
            {importing ? <LoaderCircleIcon size={15} className={styles.spin} /> : <PlusIcon size={15} />} Añadir
          </button>
        </div>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      <div className={styles.formActions}>
        <button type="button" onClick={onCancel} className={styles.secondary}>
          Cancelar
        </button>
        <button type="submit" className={styles.primary} disabled={saving || uploading || !draft.levels.length}>
          {saving ? <LoaderCircleIcon size={16} className={styles.spin} /> : null} {draft.id ? "Guardar cambios" : "Crear reto"}
        </button>
      </div>
    </form>
  );
}
