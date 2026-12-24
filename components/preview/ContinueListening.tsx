"use client";

// «Sigue por donde ibas»: las listas que más se tienen entre manos ahora mismo. Cuanto
// más pesan (lib/recents.ts), más sitio ocupan; al cambiar, se recolocan deslizándose.

import type { CSSProperties, HTMLAttributes } from "react";
import type { MusicPlaylistSource } from "@/components/MusicPlayerProvider";
import SongArtwork from "@/components/SongArtwork";
import { dayPart, rankRecents, useRecents, type RankedRecent } from "@/lib/recents";
import { titleFit } from "@/lib/titleFit";
import CoverGlow from "./CoverGlow";
import OpenTarget from "./OpenTarget";
import PlayGlyph from "./PlayGlyph";
import type { ActTarget, HomePlayer } from "./useStageActs";
import styles from "./ContinueListening.module.scss";

const GREETING = ["Buenos días", "Buenas tardes", "Buenas noches"];
/** Con menos listas propias que estas, se completa con otras para que el hueco nunca quede vacío. */
const MIN = 3;
export interface FillList { source: MusicPlaylistSource; iconUrl?: string | null; count: number }
interface Box { left: number; top: number; width: number; height: number }

/** Reparte una fila entre varias según su peso, sin que ninguna se quede en nada. */
function split(row: RankedRecent[], area: Box): Box[] {
  const share = row.map((entry) => 0.55 + entry.weight);
  const total = share.reduce((sum, value) => sum + value, 0);
  let left = area.left;
  return share.map((value) => {
    const box = { ...area, left, width: (area.width * value) / total };
    left += box.width;
    return box;
  });
}

/** La primera manda (a la izquierda, o arriba en el móvil) y las demás se reparten el resto. En %. */
function arrange(list: RankedRecent[], phone: boolean): Box[] {
  if (list.length === 1) return [{ left: 0, top: 0, width: 100, height: 100 }];
  const rest = list.slice(1);
  const cut = rest.length < (phone ? 3 : 2) ? rest.length : Math.floor(rest.length / 2);
  const rows = [rest.slice(0, cut), rest.slice(cut)].filter((row) => row.length > 0);
  const lead = phone ? 100 / (rows.length + 1) * 1.15 : rest.length === 1 ? 58 : 40;
  const area = phone ? { left: 0, top: lead, width: 100, height: 100 - lead } : { left: lead, top: 0, width: 100 - lead, height: 100 };
  const height = area.height / rows.length;
  return [
    phone ? { left: 0, top: 0, width: 100, height: lead } : { left: 0, top: 0, width: lead, height: 100 },
    ...rows.flatMap((row, index) => split(row, { ...area, top: area.top + index * height, height })),
  ];
}

export default function ContinueListening({ player, fill, isVisible, ready, phone = false, onOpen, menuProps }: {
  player: HomePlayer;
  /** Por orden de preferencia. */
  fill: FillList[];
  isVisible: (songId: string) => boolean;
  /** Hasta saber qué está oculto no se enseña ninguna canción. */
  ready: boolean;
  phone?: boolean;
  onOpen?: (target: ActTarget) => void;
  menuProps: (source: MusicPlaylistSource, play: () => void) => HTMLAttributes<HTMLElement>;
}) {
  // La última ya está arriba, en el escenario.
  const recents = useRecents();
  const mine = recents.slice(1);
  const known = new Set(recents.map(({ source }) => `${source.type}:${source.id}`));
  const ranked: (RankedRecent & { count?: number })[] = [
    ...(mine.length > 0 ? rankRecents(mine, 5) : []),
    ...fill.filter(({ source }) => !known.has(`${source.type}:${source.id}`)).slice(0, Math.max(0, MIN - mine.length))
      .map(({ source, iconUrl, count }) => ({ item: { source, trackId: "", trackName: "", iconUrl: iconUrl ?? null, at: 0 }, weight: 0.3, why: null, count })),
  ];
  if (ranked.length === 0) return null;
  const boxes = arrange(ranked, phone);
  // Siempre en el mismo orden en el documento: si un nodo cambia de sitio, su transición se corta.
  const tiles = ranked.map((entry, index) => ({ ...entry, box: boxes[index], lead: index === 0 }))
    .sort((a, b) => a.item.source.id.localeCompare(b.item.source.id));

  return (
    <section className={styles.section} data-phone={phone || undefined} aria-labelledby="farreo-continue">
      <h2 id="farreo-continue">{GREETING[dayPart()]}</h2>
      <p>{mine.length > 0 ? "Sigue por donde ibas" : "Para ponerte algo"}</p>
      <div className={styles.table} data-rows={!phone && ranked.length < 3 ? 1 : 2}>
        {tiles.map(({ item, box, why, lead, count }) => {
          const { source } = item;
          const active = player.source?.id === source.id && player.source.type === source.type;
          const playing = active && player.playing;
          const shown = ready && isVisible(item.trackId);
          const play = () => player.playList(source, item.trackId || undefined);
          return (
            <article
              key={`${source.type}:${source.id}`}
              className={styles.tile}
              data-lead={lead || undefined}
              data-active={active || undefined}
              style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%`, "--share": box.width / 100, ...titleFit(source.name) } as CSSProperties}
              {...menuProps(source, play)}
            >
              <div>
                <CoverGlow src={shown ? item.iconUrl : null} className={styles.glow} sizes="96px" />
                <SongArtwork src={shown ? item.iconUrl : null} sizes={lead ? "380px" : "190px"} className={styles.art} />
                <OpenTarget target={{ type: "list", source }} onOpen={onOpen} className={styles.open}>
                  <strong>{source.name}</strong>
                  <small>{count !== undefined ? `${count} canciones` : shown ? `${playing ? "Suena" : "Ibas por"} ${item.trackName}` : "Sigue donde la dejaste"}</small>
                  {why && <small className={styles.why}>{why}</small>}
                </OpenTarget>
                <button type="button" className={styles.play} onClick={play} aria-label={playing ? `Pausar ${source.name}` : `${count === undefined ? "Seguir con" : "Reproducir"} ${source.name}`}>
                  <PlayGlyph loading={player.loadingId === source.id} playing={playing} size={lead ? 22 : 18} />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
