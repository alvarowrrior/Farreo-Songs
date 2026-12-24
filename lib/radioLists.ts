"use client";

import { addAlbumToRadio, getAlbum } from "@/lib/albums";
import { radioPost, type RadioInsertAt, type RadioState } from "@/lib/radioApi";

export interface RadioAddOptions {
  insertAt?: RadioInsertAt;
  randomPitch?: boolean;
  pitch?: number;
  addedBy?: string;
  shuffle?: boolean;
}

/** Mete una playlist o un álbum entero en la cola de la radio. */
export async function addListToRadio(
  list: { type: "global" | "private" | "album"; id: string } | { type: "external"; url: string },
  options: RadioAddOptions,
): Promise<RadioState> {
  if (list.type === "album") {
    const album = await getAlbum(list.id);
    const entryIds = album.tracks
      .filter((entry) => entry.song && (entry.state === "revealed" || entry.state === "normal"))
      .map((entry) => entry.entryId);
    if (!entryIds.length) throw new Error("Este álbum aún no tiene canciones disponibles para la radio.");
    return addAlbumToRadio<RadioState>(list.id, { entryIds, ...options });
  }
  if (list.type === "global") {
    return radioPost<RadioState>("/radio/queue/global-playlist", { playlistId: list.id, ...options });
  }
  const url = list.type === "external" ? list.url : `${window.location.origin}/user-playlist/${encodeURIComponent(list.id)}`;
  return radioPost<RadioState>("/radio/queue/user-playlist-url", { url, ...options });
}
