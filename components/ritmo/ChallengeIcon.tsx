"use client";

// Icono de un reto: la imagen que sube la administracion o uno de estos
// simbolos genericos. El nombre del simbolo es lo que se guarda en el servidor.

import type { CSSProperties } from "react";
import {
  AudioLinesIcon,
  CarIcon,
  CrownIcon,
  Disc3Icon,
  FlameIcon,
  Gamepad2Icon,
  GemIcon,
  GhostIcon,
  GuitarIcon,
  HeadphonesIcon,
  HeartIcon,
  MicVocalIcon,
  MoonIcon,
  PartyPopperIcon,
  RadioIcon,
  RocketIcon,
  SkullIcon,
  SnowflakeIcon,
  SparklesIcon,
  StarIcon,
  SunIcon,
  SwordsIcon,
  TrophyIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { getMediaUrl } from "@/lib/radioApi";
import type { ChallengeIcon as Icon } from "@/lib/ritmo/challenges";

export const CHALLENGE_GLYPHS: Record<string, LucideIcon> = {
  trophy: TrophyIcon,
  flame: FlameIcon,
  zap: ZapIcon,
  radio: RadioIcon,
  star: StarIcon,
  crown: CrownIcon,
  disc: Disc3Icon,
  headphones: HeadphonesIcon,
  mic: MicVocalIcon,
  wave: AudioLinesIcon,
  guitar: GuitarIcon,
  sparkles: SparklesIcon,
  rocket: RocketIcon,
  car: CarIcon,
  gamepad: Gamepad2Icon,
  swords: SwordsIcon,
  gem: GemIcon,
  ghost: GhostIcon,
  skull: SkullIcon,
  heart: HeartIcon,
  party: PartyPopperIcon,
  moon: MoonIcon,
  sun: SunIcon,
  snowflake: SnowflakeIcon,
};

export function ChallengeIcon({ icon, size, className, style }: { icon: Icon; size: number; className?: string; style?: CSSProperties }) {
  if (icon.kind === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={getMediaUrl(icon.url)} alt="" className={className} style={style} draggable={false} />
    );
  }
  const Glyph = CHALLENGE_GLYPHS[icon.glyph] ?? TrophyIcon;
  return <Glyph size={size} className={className} style={style} aria-hidden="true" />;
}
