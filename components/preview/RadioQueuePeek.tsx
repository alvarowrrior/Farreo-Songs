"use client";

import { useMusicPlayer } from "@/components/MusicPlayerProvider";
import queue from "@/components/PlaybackQueueIsland.module.scss";
import SongArtwork from "@/components/SongArtwork";
import { dropLine, useSongDrag } from "@/lib/songDrag";
import { useHiddenSongs } from "@/lib/useHiddenSongs";
import { usePresence } from "@/lib/usePresence";

/** Con la radio puesta y fuera de su página, su cola se asoma mientras se arrastra una canción. */
export default function RadioQueuePeek() {
  const { radioState } = useMusicPlayer();
  const { isVisible, loading } = useHiddenSongs();
  const { peek, place } = useSongDrag();
  if (!usePresence(peek, 200)) return null;

  const at = place?.zone === "radio" ? place : null;
  const current = radioState?.currentItem;
  const pending = loading ? [] : (radioState?.queue ?? []).slice(1).filter((item) => isVisible(item.song.id));
  const row = (name: string, detail: string, iconUrl?: string | null) => (
    <>
      <span className={queue.cover}><SongArtwork src={iconUrl} alt="" /></span>
      <span className={queue.songCopy}><span className={queue.songName}>{name}</span><span className={queue.songSource}>{detail}</span></span>
    </>
  );
  return (
    <aside className={`${queue.island} ${queue.open} ${queue.docked}`} data-leaving={!peek || undefined} data-song-drop="radio" aria-label="Cola de la radio">
      <div className={queue.toggle}><span className={queue.toggleName}>Cola de la radio</span></div>
      <div className={queue.body}>
        <div className={queue.scroll} data-song-scroll>
          <section className={`${queue.nowSection} ${at?.at === "now" ? queue.nowDrop : ""}`} data-song-now="">
            <div className={queue.sectionHeading}><span className={queue.playingLabel}>SONANDO</span></div>
            {current ? <div className={queue.current}>{row(current.song.name, current.source.name, current.song.iconUrl)}</div> : <p className={queue.empty}>La radio está en silencio.</p>}
          </section>
          <section className={queue.upNext}>
            <div className={queue.sectionHeading}><span>A CONTINUACIÓN</span></div>
            {pending.map((item, index) => (
              <div key={item.itemId} data-song-slot={item.itemId} className={`${queue.song} ${lineClass(dropLine(at, index, pending.length))}`}>
                <div className={queue.songMain}>{row(item.song.name, item.source.name, item.song.iconUrl)}</div>
              </div>
            ))}
            {pending.length === 0 && <p className={`${queue.empty} ${at?.at === 0 ? queue.emptyDrop : ""}`}>No hay nada más. Suéltala aquí y será la siguiente.</p>}
          </section>
        </div>
      </div>
    </aside>
  );
}

const lineClass = (line?: string) => (line === "before" ? queue.dropBefore : line === "after" ? queue.dropAfter : "");
