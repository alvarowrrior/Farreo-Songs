export interface LyricWord {
  start: number;
  end: number;
  text: string;
  /** The file never says when it ends: `end` is just the start of the next line. */
  openEnd?: boolean;
}

export interface LyricCue {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: LyricWord[];
}

const parseSrtTime = (value: string) => {
  const normalized = value.trim().replace(",", ".");
  const parts = normalized.split(":");
  if (parts.length < 2) return 0;

  const seconds = Number(parts.pop());
  const minutes = Number(parts.pop());
  const hours = parts.length > 0 ? Number(parts.pop()) : 0;

  if ([hours, minutes, seconds].some((part) => Number.isNaN(part))) {
    return 0;
  }

  return (hours * 3600) + (minutes * 60) + seconds;
};

/** Matches karaoke word-timing marks `<hh:mm:ss.mmm>` or `<mm:ss.mmm>`. */
const WORD_TIME_RE = /<(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}>/g;

const hasWordTimeMarks = (text: string) => {
  WORD_TIME_RE.lastIndex = 0;
  return WORD_TIME_RE.test(text);
};

const stripTags = (text: string) =>
  text
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Turns text segments (each with its own start) into words, splitting each
 * segment's span proportionally to word length. The last segment ends at `end`.
 */
const segmentsToWords = (segments: { start: number; text: string }[], end: number): LyricWord[] => {
  const words: LyricWord[] = [];
  segments.forEach((seg, i) => {
    const parts = seg.text.split(/\s+/).filter(Boolean);
    if (!parts.length) return;
    const segEnd = i + 1 < segments.length ? segments[i + 1].start : end;
    const span = Math.max(0, segEnd - seg.start);
    const total = parts.reduce((acc, p) => acc + p.length, 0) || parts.length;
    let chars = 0;
    for (const part of parts) {
      const start = seg.start + span * (chars / total);
      chars += part.length;
      words.push({ start, end: seg.start + span * (chars / total), text: part });
    }
  });
  return words;
};

/**
 * Splits a line containing word-timing marks into segments: the text before
 * the first mark starts at `fallbackStart`; each mark starts its segment.
 */
const splitWordSegments = (line: string, fallbackStart: number) => {
  const segments: { start: number; text: string }[] = [];
  const marks: { index: number; end: number; start: number }[] = [];
  WORD_TIME_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TIME_RE.exec(line)) !== null) {
    marks.push({ index: match.index, end: match.index + match[0].length, start: parseSrtTime(match[0].slice(1, -1)) });
  }
  if (!marks.length) return segments;
  const prefix = stripTags(line.slice(0, marks[0].index));
  if (prefix) segments.push({ start: fallbackStart, text: prefix });
  marks.forEach((mark, i) => {
    const stop = i + 1 < marks.length ? marks[i + 1].index : line.length;
    segments.push({ start: mark.start, text: stripTags(line.slice(mark.end, stop)) });
  });
  return segments;
};

/**
 * Parses an SRT/VTT block, extracting per-word timings when the text carries
 * karaoke marks like `<00:00:12.000>`. Falls back to plain text (no `words`)
 * exactly as before when there are no marks.
 */
const parseSrtBlocks = (content: string): LyricCue[] =>
  content
    .replace(/\r/g, "")
    .split(/\n\s*\n/g)
    .map((block) => {
      const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
      const timingIndex = lines.findIndex((line) => line.includes("-->"));
      if (timingIndex === -1) return null;

      const [rawStart, rawEnd] = lines[timingIndex].split("-->").map((part) => part.trim());
      const rawText = lines.slice(timingIndex + 1).join(" ");
      const text = stripTags(rawText);

      if (!rawStart || !rawEnd || !text) return null;

      const start = parseSrtTime(rawStart.split(/\s+/)[0]);
      const end = parseSrtTime(rawEnd.split(/\s+/)[0]);
      if (end <= start) return null;

      const cue: LyricCue = {
        id: `${start}-${end}-${text}`,
        start,
        end,
        text,
      };

      if (hasWordTimeMarks(rawText)) {
        const words = segmentsToWords(splitWordSegments(rawText, start), end);
        if (words.length) cue.words = words;
      }

      return cue;
    })
    .filter((cue): cue is LyricCue => Boolean(cue));

/** Matches the time prefix of an LRC line, e.g. `[00:12.00]` or `[12:34]`. */
const LRC_TIME_RE = /^\[(\d{1,2}:\d{2}(?:[.:]\d{1,3})?)\]/;

/**
 * Parses LRC / enhanced-LRC content. Supports multiple time marks per line
 * (the line repeats), `[offset:+/-ms]` (positive advances, i.e. subtracts),
 * header tags are ignored, and `<mm:ss.xx>` word marks produce `words`.
 */
const parseLrc = (content: string): LyricCue[] => {
  const lines = content.replace(/\r/g, "").split("\n").map((line) => line.trim()).filter(Boolean);

  let shift = 0;
  const entries: { start: number; text: string; line: number }[] = [];
  let lineId = 0;

  for (const line of lines) {
    const offsetMatch = line.match(/^\[offset:([+-]?\d+)\]$/i);
    if (offsetMatch) {
      shift = Number(offsetMatch[1]) / 1000;
      continue;
    }

    const times: number[] = [];
    let rest = line;
    let timeMatch: RegExpMatchArray | null;
    while ((timeMatch = rest.match(LRC_TIME_RE)) !== null) {
      // [mm:ss:xx] (centesimas con dos puntos) no son horas.
      times.push(parseSrtTime(timeMatch[1].replace(/^(\d{1,2}:\d{2}):(\d{1,3})$/, "$1.$2")));
      rest = rest.slice(timeMatch[0].length);
    }
    if (!times.length) continue; // header tags like [ar:...], [ti:...], ...

    lineId += 1;
    for (const time of times) {
      entries.push({ start: time, text: rest, line: lineId });
    }
  }

  // Entries stay in file order so "end = start of the next line" follows the
  // file (repeated marks on one line share a start); empty lines still cut.
  const cues: LyricCue[] = [];
  entries.forEach((entry, index) => {
    const start = entry.start - shift;
    const raw = entry.text;
    const text = stripTags(raw.replace(WORD_TIME_RE, " "));

    // End = start of the next line; marks of the SAME line sharing a start
    // get the same end.
    let groupLast = index;
    while (
      groupLast + 1 < entries.length
      && entries[groupLast + 1].line === entry.line
      && entries[groupLast + 1].start === entry.start
    ) {
      groupLast += 1;
    }
    let nextStart: number | null = null;
    for (let j = groupLast + 1; j < entries.length; j += 1) {
      if (entries[j].start > entry.start) {
        nextStart = entries[j].start - shift;
        break;
      }
    }

    let end: number;
    if (nextStart !== null) {
      end = nextStart;
    } else {
      end = start + 5;
      const marks = entries[groupLast].text.match(WORD_TIME_RE);
      if (marks?.length) {
        const lastMark = parseSrtTime(marks[marks.length - 1].slice(1, -1));
        end = Math.max(end, lastMark + 1);
      }
    }
    if (end <= start || !text) return;

    const cue: LyricCue = {
      id: `${start}-${end}-${text}`,
      start,
      end,
      text,
    };

    if (hasWordTimeMarks(raw)) {
      const segments = splitWordSegments(raw, start);
      const words = segmentsToWords(segments, end);
      // Closed by a final mark (`word<00:12.00>`) or by an empty timed line.
      const closed = !segments[segments.length - 1]?.text || entries[groupLast + 1]?.text === "";
      if (words.length && !closed) words[words.length - 1].openEnd = true;
      if (words.length) cue.words = words;
    }

    cues.push(cue);
  });

  return cues.sort((a, b) => a.start - b.start);
};

/**
 * Parses a lyrics string in any supported format into ordered cues:
 * SRT/WebVTT (with optional karaoke word marks), plain LRC and enhanced LRC.
 * Detects the format: `-->` means SRT/VTT, otherwise `[mm:ss` lines mean LRC.
 */
export const parseLyrics = (content?: string | null): LyricCue[] => {
  if (!content) return [];
  if (!content.includes("-->") && /^\s*\[\d{1,2}:\d{2}/m.test(content)) return parseLrc(content);
  return parseSrtBlocks(content).sort((a, b) => a.start - b.start);
};

/** Kept as the historic name: parses SRT/VTT (and any other lyrics format). */
export const parseSrt = parseLyrics;

/** True when at least one cue carries per-word timings. */
export const hasWordTimings = (cues: LyricCue[]) => cues.some((cue) => (cue.words?.length ?? 0) > 0);

/** Formats seconds as the VTT timestamp `HH:MM:SS.mmm`. */
const formatVttTime = (seconds: number): string => {
  // Se redondea el total en ms: 0,9996 s es 00:00:01.000, no 00:00:00.1000.
  const total = Math.round(Math.max(0, seconds) * 1000);
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const secs = Math.floor((total % 60000) / 1000);
  const ms = total % 1000;
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}.${pad(ms, 3)}`;
};

/**
 * Builds a WebVTT string from cues, writing `<hh:mm:ss.mmm>` word marks when
 * a cue has `words`, plain text otherwise. parseLyrics round-trips this.
 */
export const buildWordVtt = (cues: LyricCue[]): string => {
  const blocks = cues
    .filter((cue) => cue.text.trim() && cue.end > cue.start)
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((cue) => {
      const timing = `${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}`;
      const text = cue.words?.length
        ? cue.words.map((word) => `<${formatVttTime(word.start)}>${word.text}`).join(" ")
        : cue.text.trim();
      return `${timing}\n${text}`;
    });
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
};

/**
 * Palabras de una linea con sus tiempos. Si la letra solo trae tiempos por
 * linea, se reparten segun lo larga que es cada palabra (como mucho 0,7 s de media).
 */
export const cueWords = (cue: LyricCue): LyricWord[] => {
  if (cue.words?.length) return cue.words;
  const texts = cue.text.split(/\s+/).filter(Boolean);
  const weights = texts.map((text) => text.length + 2);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const span = Math.min((cue.end - cue.start) * 0.92, texts.length * 0.7);
  let at = cue.start;
  return texts.map((text, index) => {
    const start = at;
    at += (span * weights[index]) / total;
    return { start, end: at, text };
  });
};

export interface CurrentLyric {
  id: string;
  text: string;
  state: "active" | "past" | "silence";
  /** Tiempos por palabra de la linea (letras ultradinamicas), si los tiene. */
  words?: LyricWord[];
}

/**
 * Given cues sorted by start time and the current playback position, returns
 * the lyric line to show, mirroring exactly how the player renders lyrics:
 * the active line, the last line as "past", or a "♫" silence marker in gaps.
 * Shared by the player and the lyrics editor preview so they never drift.
 */
export const computeCurrentLyric = (
  cues: LyricCue[],
  currentTime: number,
  duration: number,
): CurrentLyric | null => {
  if (cues.length === 0) return null;

  const activeCue = cues.find((cue) => currentTime >= cue.start && currentTime <= cue.end);
  if (activeCue) {
    return { id: activeCue.id, text: activeCue.text, state: "active", words: activeCue.words };
  }

  const firstCue = cues[0];
  if (currentTime < firstCue.start) {
    if (firstCue.start > 2) {
      return { id: `silence-start-${firstCue.id}`, text: "♫", state: "silence" };
    }
    return null;
  }

  let previousIndex = -1;
  for (let i = 0; i < cues.length; i += 1) {
    if (currentTime > cues[i].end) previousIndex = i;
    else break;
  }

  const previousCue = previousIndex >= 0 ? cues[previousIndex] : null;
  if (previousCue) {
    const nextCue = cues[previousIndex + 1];
    if (nextCue && currentTime < nextCue.start && nextCue.start - previousCue.end > 2) {
      return { id: `silence-${previousCue.id}-${nextCue.id}`, text: "♫", state: "silence" };
    }

    const hasLongOutro = duration > 0
      ? duration - previousCue.end > 2
      : currentTime - previousCue.end > 2;
    if (!nextCue && hasLongOutro) {
      return { id: `silence-end-${previousCue.id}`, text: "♫", state: "silence" };
    }

    return { id: previousCue.id, text: previousCue.text, state: "past", words: previousCue.words };
  }

  return null;
};

/** Formats seconds as the SRT timestamp `HH:MM:SS,mmm`. */
export const formatSrtTime = (seconds: number): string => {
  const safe = Math.max(0, seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)},${pad(ms, 3)}`;
};

export interface BuildableCue {
  start: number;
  end: number;
  text: string;
}

/**
 * Builds a valid SRT string from cues. Skips cues without text or with
 * end <= start, sorts by start time and renumbers the blocks from 1.
 */
export const buildSrt = (cues: BuildableCue[]): string => {
  return cues
    .filter((cue) => cue.text.trim() && cue.end > cue.start)
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((cue, index) => {
      return `${index + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.text.trim()}`;
    })
    .join("\n\n") + "\n";
};
