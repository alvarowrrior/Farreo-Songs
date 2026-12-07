"use client";

// Administracion del analisis de audio: progreso, que estilos ve la IA en las
// canciones de cada tema, y marcar cada tema como «tema» (propio de Farreo) o
// «estilo» (estilo musical: mas adelante lo asignara el analisis).

import { useCallback, useEffect, useMemo, useState } from "react";
import { AudioWaveformIcon, LoaderCircleIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import {
  MOOD_LABELS,
  genreLabel,
  getSongAnalysisReport,
  getSongAnalysisStatus,
  rescanSongAnalysis,
  styleLabel,
  type SongAnalysisReport,
  type StyleShare,
} from "@/lib/songAnalysis";
import { setSongThemeKind, type SongThemeKind } from "@/lib/songThemes";
import { getMediaUrl } from "@/lib/radioApi";
import styles from "./AdminSongAnalysis.module.scss";

const pct = (value: number) => `${Math.round(value)} %`;

function Shares({ items, kind }: { items: StyleShare[]; kind: "genre" | "style" }) {
  if (!items.length) return <span className={styles.muted}>—</span>;
  return (
    <ul className={styles.chips}>
      {items.map((item) => {
        const label = kind === "genre" ? genreLabel(item.name) : styleLabel(item.name).style;
        const title = `${item.name}: ${item.count} canciones (${item.share} %)${item.lift ? `, ${item.lift}× más que en el catálogo` : ""}`;
        return (
          <li key={item.name} title={title} data-strong={(item.lift ?? 0) >= 2 || undefined}>
            {label} <b>{pct(item.share)}</b>
          </li>
        );
      })}
    </ul>
  );
}

export default function AdminSongAnalysis() {
  const [report, setReport] = useState<SongAnalysisReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    try {
      setReport(await getSongAnalysisReport());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar el análisis.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (!cancelled) await load();
    };
    void tick();
    return () => {
      cancelled = true;
    };
  }, [load]);

  // Mientras quedan canciones por analizar se consulta solo el estado (barato);
  // el informe entero se recalcula cada vez que hay 25 canciones nuevas.
  const pending = report?.status.pending ?? 0;
  // catalog.analyzed solo cambia al recargar el informe entero.
  const analyzedAt = report?.catalog.analyzed ?? 0;
  useEffect(() => {
    if (!pending) return;
    const id = window.setInterval(async () => {
      try {
        const status = await getSongAnalysisStatus();
        if (status.analyzed - analyzedAt >= 25 || (!status.pending && status.analyzed !== analyzedAt)) await load();
        else setReport((r) => (r ? { ...r, status } : r));
      } catch {
        /* se reintenta en el siguiente */
      }
    }, 10_000);
    return () => window.clearInterval(id);
  }, [pending, analyzedAt, load]);

  const themeNames = useMemo(() => new Map((report?.themes ?? []).map((t) => [t.id, t.name])), [report]);

  const songs = useMemo(() => {
    const list = report?.songs ?? [];
    const q = query.trim().toLowerCase();
    return q ? list.filter((s) => s.name.toLowerCase().includes(q)) : list;
  }, [report, query]);

  const setKind = async (themeId: string, kind: SongThemeKind) => {
    setSaving(themeId);
    try {
      await setSongThemeKind(themeId, kind);
      setReport((r) => (r ? { ...r, themes: r.themes.map((t) => (t.id === themeId ? { ...t, kind, learned: undefined } : t)) } : r));
      // El estilo aprendido se calcula en el servidor: recargar para ver su nota.
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
    } finally {
      setSaving(null);
    }
  };

  const rescan = async () => {
    setBusy(true);
    try {
      await rescanSongAnalysis();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo relanzar.");
    } finally {
      setBusy(false);
    }
  };

  if (!report) {
    return (
      <section className={styles.page}>
        {error ? <p className={styles.error}>{error}</p> : <p className={styles.muted}><LoaderCircleIcon size={16} className={styles.spin} /> Cargando análisis…</p>}
      </section>
    );
  }

  const { status, catalog } = report;
  const progress = status.total ? (status.analyzed / status.total) * 100 : 0;
  const themes = [...report.themes].sort((a, b) => b.songCount - a.songCount);

  return (
    <section className={styles.page}>
      <header className={styles.head}>
        <h1>
          <AudioWaveformIcon size={24} /> Análisis de audio
        </h1>
        <p>
          Huella, estilos de Discogs y ambiente de cada canción, para las recomendaciones. Marca qué temas son estilos musicales: cuando el análisis cubra el catálogo y
          coincida, esos dejarán de ponerse a mano.
        </p>
      </header>

      {error ? <p className={styles.error}>{error}</p> : null}

      <div className={styles.status}>
        {!status.enabled ? (
          <p>
            <b>Desactivado en el servidor.</b> Falta instalar Essentia y los modelos y definir <code>SONG_ANALYSIS_PYTHON</code> y <code>SONG_ANALYSIS_MODELS</code> (ver{" "}
            <code>backend/analysis/requirements.txt</code>).
          </p>
        ) : null}
        <div className={styles.progress} aria-label="Progreso">
          <i style={{ width: `${progress}%` }} />
        </div>
        <div className={styles.statusRow}>
          <span>
            <b>{status.analyzed}</b> de {status.total} canciones analizadas
            {status.pending ? ` · ${status.pending} en cola` : ""}
            {status.waitingForCharts ? " · esperando a que termine un chart de Ritmo" : ""}
            {status.failed.length ? ` · ${status.failed.length} con error` : ""}
          </span>
          <button type="button" onClick={() => void rescan()} disabled={busy || !status.enabled}>
            <RefreshCwIcon size={15} className={busy ? styles.spin : undefined} /> Buscar canciones nuevas
          </button>
        </div>
        {status.failed.length ? (
          <details className={styles.failed}>
            <summary>Ver errores</summary>
            <ul>
              {status.failed.map((f) => (
                <li key={f.songId}>
                  <b>{f.songId}</b>: {f.error}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      <h2>Catálogo</h2>
      <Shares items={catalog.genres} kind="genre" />

      <h2>Temas</h2>
      <p className={styles.muted}>
        Qué ve la IA en las canciones de cada tema. En verde, lo que aparece al menos el doble que en el catálogo (lo que caracteriza al tema).
      </p>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Tema</th>
              <th>Tipo</th>
              <th>Analizadas</th>
              <th>Géneros</th>
              <th>Estilos</th>
            </tr>
          </thead>
          <tbody>
            {themes.map((theme) => (
              <tr key={theme.id}>
                <th scope="row">{theme.name}</th>
                <td>
                  <div className={styles.kind} role="radiogroup" aria-label={`Tipo de ${theme.name}`}>
                    {(["tema", "estilo"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        role="radio"
                        aria-checked={(theme.kind ?? "tema") === kind}
                        disabled={saving === theme.id}
                        onClick={() => void setKind(theme.id, kind)}
                      >
                        {kind === "tema" ? "Tema" : "Estilo"}
                      </button>
                    ))}
                  </div>
                  {theme.kind === "estilo" ? (
                    <small className={styles.kindNote}>
                      {theme.coveredByDiscogs
                        ? "Lo detecta Discogs"
                        : theme.learned === undefined
                          ? "Calculando…"
                          : theme.learned?.ready
                          ? `Estilo de Farreo: aprendido de ${theme.learned.examples}, encontradas ${theme.learned.matches} más`
                          : theme.learned?.reason === "incoherent"
                            ? "Sus canciones no suenan parecidas: mejor como Tema"
                            : `Estilo de Farreo: faltan ejemplos (${theme.learned?.examples ?? 0}/3 analizadas)`}
                    </small>
                  ) : null}
                </td>
                <td className={styles.num}>
                  {theme.analyzedCount}/{theme.songCount}
                </td>
                <td>
                  <Shares items={theme.genres} kind="genre" />
                </td>
                <td>
                  <Shares items={theme.styles} kind="style" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Canciones</h2>
      <label className={styles.search}>
        <SearchIcon size={15} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar canción" />
      </label>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Canción</th>
              <th>Temas</th>
              <th>Estilos (IA)</th>
              <th>Ambiente</th>
              <th>BPM</th>
              <th>Bailable</th>
              <th>Voz</th>
            </tr>
          </thead>
          <tbody>
            {songs.slice(0, 300).map((song) => {
              const mood = song.moods ? Object.entries(song.moods).sort((a, b) => b[1] - a[1])[0] : null;
              return (
                <tr key={song.id} data-pending={!song.analyzed || undefined}>
                  <th scope="row">
                    <span className={styles.song}>
                      {song.iconUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={getMediaUrl(song.iconUrl) ?? undefined} alt="" loading="lazy" />
                      ) : (
                        <span className={styles.noArt} />
                      )}
                      {song.name}
                    </span>
                  </th>
                  <td className={styles.small}>{song.themeIds.map((id) => themeNames.get(id)).filter(Boolean).join(", ") || "—"}</td>
                  <td className={styles.small}>
                    {song.farreoStyles?.length ? (
                      <span className={styles.farreoStyles}>
                        {song.farreoStyles.map((s) => (
                          <b key={s.name} title={s.example ? "Canción de ejemplo de este estilo" : `Se parece a los ejemplos (${Math.round(s.score * 100)})`}>
                            ★ {styleLabel(s.name).style}
                            {s.example ? "" : ` (${Math.round(s.score * 100)})`}
                          </b>
                        ))}
                      </span>
                    ) : null}
                    {song.analyzed
                      ? song.styles.map((s) => `${styleLabel(s.name).style} (${Math.round(s.score * 100)})`).join(", ") || "—"
                      : "Pendiente"}
                  </td>
                  <td className={styles.small}>{mood ? `${MOOD_LABELS[mood[0]] ?? mood[0]} ${Math.round(mood[1] * 100)} %` : "—"}</td>
                  <td className={styles.num}>{song.bpm ?? "—"}</td>
                  <td className={styles.num}>{song.danceability == null ? "—" : pct(song.danceability * 100)}</td>
                  <td className={styles.num}>{song.voice == null ? "—" : pct(song.voice * 100)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {songs.length > 300 ? <p className={styles.muted}>Mostrando 300 de {songs.length}: usa el buscador.</p> : null}
    </section>
  );
}
