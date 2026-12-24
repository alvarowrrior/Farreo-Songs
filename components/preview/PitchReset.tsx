import { RotateCcwIcon } from "lucide-react";

/** Tecla para volver a ×1; no sale si ya está ahí o si no se puede cambiar. Guarda su hueco aunque no salga: si no, el fader cambiaría de ancho al moverlo. */
export default function PitchReset({ pitch, disabled = false, className, onReset }: { pitch: number; disabled?: boolean; className?: string; onReset: () => void }) {
  return (
    <button type="button" className={className} disabled={disabled} onClick={onReset} title="Volver a 1.00×" aria-label="Volver el pitch a 1.00"
      style={disabled || Math.abs(pitch - 1) < 0.005 ? { visibility: "hidden" } : undefined}>
      <RotateCcwIcon aria-hidden="true" />
    </button>
  );
}
