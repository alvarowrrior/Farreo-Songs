import { LoaderCircleIcon, PauseIcon, PlayIcon } from "lucide-react";
import styles from "./Home.module.scss";

export default function PlayGlyph({ loading, playing, size = 20 }: { loading: boolean; playing: boolean; size?: number }) {
  if (loading) return <LoaderCircleIcon size={size} className={styles.spin} />;
  return playing ? <PauseIcon size={size} fill="currentColor" /> : <PlayIcon size={size} fill="currentColor" />;
}
