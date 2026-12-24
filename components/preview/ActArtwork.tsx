import { Disc3Icon, RadioIcon, SparklesIcon } from "lucide-react";
import RecommendationArtwork from "@/components/RecommendationArtwork";
import SongArtwork from "@/components/SongArtwork";
import type { Act } from "./useStageActs";
import styles from "./Home.module.scss";

/** Portada de lo que sale en Inicio; el misterio y la radio sin canción tienen su propio dibujo. */
export default function ActArtwork({ act, sizes }: { act: Act; sizes: string }) {
  if (act.mystery) return <span className={styles.unknown}><SparklesIcon /></span>;
  if (act.collage) return <RecommendationArtwork songs={act.collage} sizes={sizes} />;
  if (act.art) return <SongArtwork src={act.art} alt="" sizes={sizes} eager />;
  return <span className={styles.unknown}>{act.key === "radio" ? <RadioIcon /> : <Disc3Icon />}</span>;
}
