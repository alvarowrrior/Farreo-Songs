"use client";

// Tus listas, las de Farreo y los álbumes como una pila de discos tumbados.

import { useState, type HTMLAttributes } from "react";
import { LoaderCircleIcon, PauseIcon, PlayIcon, PlusIcon } from "lucide-react";
import SongArtwork from "@/components/SongArtwork";
import type { HomePlayer } from "../useStageActs";
import type { ListCard } from "./types";
import styles from "./MobileHome.module.scss";

const FIRST = 7;
const KIND = { private: "Tuya", global: "Playlist", album: "Álbum", recommendation: "Selección semanal" };
type Pile = "own" | "global" | "album";

export default function MobileShelf({ own, globals, albums, player, signedIn, onOpen, onCreate, onSignIn, listProps }: {
  own: ListCard[];
  globals: ListCard[];
  albums: ListCard[];
  player: HomePlayer;
  signedIn: boolean;
  onOpen: (list: ListCard) => void;
  onCreate: () => void;
  onSignIn: () => void;
  listProps: (list: ListCard) => HTMLAttributes<HTMLElement>;
}) {
  const [picked, setPicked] = useState<Pile | null>(null);
  const [all, setAll] = useState(false);
  const pile = picked ?? (own.length > 0 || signedIn ? "own" : "global");
  const lists = pile === "own" ? own : pile === "global" ? globals : albums;
  const shown = all || lists.length <= FIRST + 1 ? lists : lists.slice(0, FIRST);
  const pick = (next: Pile) => { setPicked(next); setAll(false); };

  return (
    <section className={styles.shelf} aria-labelledby="mobile-shelf">
      <header>
        <h2 id="mobile-shelf">La estantería</h2>
        <button type="button" onClick={onCreate}><PlusIcon size={18} />Nueva</button>
      </header>
      <div className={styles.pills} role="group" aria-label="Qué listas ver">
        {([["own", "Tuyas", own.length], ["global", "Playlists", globals.length], ["album", "Álbumes", albums.length]] as [Pile, string, number][]).map(([key, name, count]) => (
          <button key={key} type="button" aria-pressed={pile === key} onClick={() => pick(key)}>{name}{count > 0 && <small>{count}</small>}</button>
        ))}
      </div>
      {lists.length === 0 && (
        <div className={styles.empty}>
          <p>{pile !== "own" ? "Todavía no hay nada aquí." : signedIn ? "Crea una lista o sigue una de Farreo y la tendrás aquí." : "Entra con tu cuenta y tus listas estarán aquí."}</p>
          {pile === "own" && !signedIn && <button type="button" onClick={onSignIn}>Entrar</button>}
        </div>
      )}
      <div className={styles.pile}>
        {shown.map((list) => {
          const source = { id: list.id, name: list.name, type: list.kind as "private" | "global" | "album" };
          const active = player.source?.id === list.id && player.source.type === list.kind;
          return (
            <article key={`${list.kind}:${list.id}`} data-current={active || undefined}>
              <SongArtwork src={list.iconUrl} alt="" sizes="360px" />
              <button type="button" className={styles.spine} onClick={() => onOpen(list)} {...listProps(list)}>
                <strong>{list.name}</strong>
                <small>{list.revelationEnabled ? "Por descubrir" : pile === "own" ? `${KIND[list.kind]}, ${list.count} canciones` : `${list.count} canciones`}</small>
              </button>
              <button type="button" className={styles.start} onClick={() => player.playList(source)} aria-label={active && player.playing ? `Pausar ${list.name}` : `Reproducir ${list.name}`}>
                {player.loadingId === list.id ? <LoaderCircleIcon size={20} className={styles.spin} />
                  : active && player.playing ? <PauseIcon size={20} fill="currentColor" /> : <PlayIcon size={20} fill="currentColor" />}
              </button>
            </article>
          );
        })}
        {shown.length < lists.length && <button type="button" className={styles.rest} onClick={() => setAll(true)}>Ver las {lists.length}</button>}
      </div>
    </section>
  );
}
