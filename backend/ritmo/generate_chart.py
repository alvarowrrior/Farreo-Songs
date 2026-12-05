"""
Generador de charts del modo Ritmo de Farreo.

Separa la cancion en pistas con Demucs (htdemucs) y saca de la voz (o del
instrumento principal cuando no hay voz) el tiempo, la altura y la duracion de
cada nota con librosa. Portado del prototipo original: el analisis es el mismo,
pero ya no genera la pista del rival y no deja las pistas separadas en disco.

Uso (lo lanza backend/ritmoCharts.js):
    python generate_chart.py AUDIO --output chart.json --work-dir DIR
           [--engine demucs|librosa] [--threads N] [--max-seconds S]

Sale con codigo 0 y el JSON escrito en --output, o con codigo distinto de 0 y
un mensaje de una linea en stderr.
"""

import argparse
import json
import math
import sys
import traceback
from pathlib import Path

try:
    import librosa
    import numpy as np
    from scipy.ndimage import binary_opening, maximum_filter1d
    from scipy.signal import butter, sosfiltfilt
except ImportError as missing:  # se avisa a Node con un mensaje claro
    print(f"Python usado: {sys.executable}", file=sys.stderr)
    print(f"ERROR: Falta instalar {missing.name} en el Python del generador", file=sys.stderr)
    sys.exit(2)

# 2: beats suavizados (rejilla regular). Subirlo invalida los charts guardados.
CHART_FORMAT = 2


DIFFICULTY_CONFIG = {
    "easy": {
        "min_ioi_ms": 260,
        "strength_quantile": 0.42,
        "allow_doubles": False,
        "sustain_min_ms": 360,
    },
    "normal": {
        "min_ioi_ms": 150,
        "strength_quantile": 0.18,
        "allow_doubles": False,
        "sustain_min_ms": 280,
    },
    "hard": {
        "min_ioi_ms": 95,
        "strength_quantile": 0.06,
        "allow_doubles": True,
        "sustain_min_ms": 240,
    },
}


def bandpass_filter(y: np.ndarray, sr: int, low_hz: float, high_hz: float) -> np.ndarray:
    """Zero-phase Butterworth bandpass filter for instrumental lead melody."""
    nyq = 0.5 * sr
    low = max(20.0, low_hz) / nyq
    high = min(nyq - 100.0, high_hz) / nyq
    sos = butter(4, [low, high], btype="band", output="sos")
    return sosfiltfilt(sos, y)


def audio_duration_sec(audio_path: Path) -> float:
    try:
        return float(librosa.get_duration(path=str(audio_path)))
    except TypeError:  # librosa < 0.10
        return float(librosa.get_duration(filename=str(audio_path)))


def separate_with_demucs(audio_path: Path, work_dir: Path) -> Path:
    """Separa en pistas dentro de este mismo proceso: si se mata el proceso,
    Demucs muere con el y no queda consumiendo CPU."""
    from demucs import separate

    separate.main(["-n", "htdemucs", "-o", str(work_dir), str(audio_path)])
    stem_dir = work_dir / "htdemucs" / audio_path.stem
    for name in ("vocals.wav", "drums.wav", "other.wav"):
        if not (stem_dir / name).exists():
            raise RuntimeError(f"Demucs no genero {name}")
    return stem_dir


def steady_beats(beat_times: np.ndarray, window: int = 6) -> np.ndarray:
    """El detector de beats de librosa tiembla (saltos de +-70 ms entre pulsos
    de una cancion con tempo fijo). Cada beat se recoloca con un ajuste lineal
    de sus vecinos (+-window beats): se quita el temblor y se siguen los
    cambios de tempo reales. La misma correccion hace el cliente."""
    n = len(beat_times)
    if n < window * 2:
        return beat_times
    smoothed = np.empty(n)
    for i in range(n):
        lo, hi = max(0, i - window), min(n - 1, i + window)
        ks = np.arange(lo, hi + 1, dtype=float)
        slope, intercept = np.polyfit(ks, beat_times[lo : hi + 1], 1)
        smoothed[i] = slope * i + intercept
    return smoothed


def snap_time_to_grid(t_sec: float, beat_times: np.ndarray, subdiv: int = 4) -> float:
    """Snap an onset timestamp to the nearest 1/subdiv beat grid if close enough."""
    if len(beat_times) < 2:
        return t_sec
    idx = int(np.searchsorted(beat_times, t_sec))
    if idx <= 0:
        b0, b1 = beat_times[0], beat_times[1]
    elif idx >= len(beat_times):
        b0, b1 = beat_times[-2], beat_times[-1]
    else:
        b0, b1 = beat_times[idx - 1], beat_times[idx]

    beat_dur = max(b1 - b0, 0.1)
    step = beat_dur / subdiv
    snapped = b0 + round((t_sec - b0) / step) * step
    if abs(snapped - t_sec) <= 0.035:
        return float(snapped)
    return float(t_sec)


def choose_lane(
    pitch_hz: float,
    prev_pitch_hz: float,
    prev_lane: int,
    energy: float,
    beat_pos: float,
) -> int:
    """Map melodic pitch contour + rhythmic position to 4 arrow lanes."""
    if pitch_hz > 0 and prev_pitch_hz > 0:
        ratio = pitch_hz / prev_pitch_hz
        if ratio > 1.07:
            return 2 if prev_lane != 2 else 3
        if ratio < 0.93:
            return 1 if prev_lane != 1 else 0

    if pitch_hz > 0:
        norm = np.clip((math.log2(pitch_hz) - math.log2(110.0)) / 2.6, 0.0, 0.999)
        candidate = int(norm * 4)
    else:
        candidate = int(round(beat_pos * 4)) % 4

    if candidate == prev_lane and energy < 0.85:
        candidate = (candidate + 1) % 4
    return int(candidate)


def analyze_stem(
    y_signal: np.ndarray,
    sr: int,
    is_percussive: bool = False,
    fmin_hz: float = 120.0,
    fmax_hz: float = 4500.0,
) -> dict:
    """Precompute onset envelope, onset frames, RMS, and pitch contour for one AI stem."""
    hop_length = 512
    onset_env = librosa.onset.onset_strength(
        y=y_signal,
        sr=sr,
        hop_length=hop_length,
        fmin=fmin_hz,
        fmax=fmax_hz,
    )
    rms = librosa.feature.rms(y=y_signal, hop_length=hop_length)[0]
    rms_norm = rms / (float(np.max(rms)) + 1e-6)

    if np.max(onset_env) > 0:
        onset_env_norm = onset_env / float(np.max(onset_env))
        onset_frames = librosa.onset.onset_detect(
            onset_envelope=onset_env_norm,
            sr=sr,
            hop_length=hop_length,
            backtrack=False,
            pre_max=3,
            post_max=3,
            pre_avg=6,
            post_avg=6,
            delta=0.045 if not is_percussive else 0.055,
            wait=2,
            units="frames",
        )
    else:
        onset_env_norm = onset_env
        onset_frames = np.array([], dtype=int)

    if not is_percussive:
        f0 = librosa.yin(
            y_signal,
            fmin=librosa.note_to_hz("C2"),
            fmax=librosa.note_to_hz("C6"),
            sr=sr,
            hop_length=hop_length,
        )
        f0 = np.nan_to_num(f0, nan=0.0)
    else:
        centroid = librosa.feature.spectral_centroid(
            y=y_signal, sr=sr, hop_length=hop_length
        )[0]
        f0 = centroid * 0.25

    return {
        "hop_length": hop_length,
        "onset_env": onset_env_norm,
        "onset_frames": onset_frames,
        "rms_norm": rms_norm,
        "f0": f0,
    }


def build_notes_from_candidates(
    candidates: list[tuple[int, float, dict]],
    sr: int,
    beat_times: np.ndarray,
    duration_sec: float,
    cfg: dict,
    is_percussive: bool = False,
) -> list[dict]:
    """Convert filtered (frame, strength, layer) candidates into sorted rhythm notes."""
    if not candidates:
        return []

    candidates.sort(key=lambda x: x[0])
    notes = []
    last_time_ms = -9999
    prev_pitch = 0.0
    prev_lane = 0
    subdiv = 4 if cfg["min_ioi_ms"] <= 220 else 2

    for i, (frame, st, layer) in enumerate(candidates):
        hop_length = layer["hop_length"]
        rms_norm = layer["rms_norm"]
        f0 = layer["f0"]

        raw_t = float(librosa.frames_to_time(frame, sr=sr, hop_length=hop_length))
        if raw_t < 0.35 or raw_t > duration_sec - 0.35:
            continue

        snapped_t = snap_time_to_grid(raw_t, beat_times, subdiv=subdiv)
        t_ms = int(round(snapped_t * 1000))

        if t_ms - last_time_ms < cfg["min_ioi_ms"]:
            continue

        p_win = f0[frame : min(len(f0), frame + 6)]
        voiced = p_win[p_win > 0]
        pitch_hz = float(np.median(voiced)) if len(voiced) > 0 else 0.0

        lane = choose_lane(
            pitch_hz=pitch_hz,
            prev_pitch_hz=prev_pitch,
            prev_lane=prev_lane,
            energy=st,
            beat_pos=(snapped_t % 1.0),
        )

        sustain_ms = 0
        if not is_percussive:
            next_t_ms = (
                int(
                    round(
                        librosa.frames_to_time(
                            candidates[i + 1][0],
                            sr=sr,
                            hop_length=candidates[i + 1][2]["hop_length"],
                        )
                        * 1000
                    )
                )
                if i + 1 < len(candidates)
                else int(duration_sec * 1000)
            )
            max_hold_ms = min(1400, max(0, next_t_ms - t_ms - 110))
            if max_hold_ms >= cfg["sustain_min_ms"]:
                start_rms = rms_norm[frame]
                hold_frames = 0
                f_idx = frame + 1
                max_f = min(
                    len(rms_norm),
                    frame + int(librosa.time_to_frames(max_hold_ms / 1000.0, sr=sr, hop_length=hop_length)),
                )
                while f_idx < max_f and rms_norm[f_idx] >= max(0.18, start_rms * 0.45):
                    hold_frames += 1
                    f_idx += 1
                held_ms = int(
                    round(librosa.frames_to_time(hold_frames, sr=sr, hop_length=hop_length) * 1000)
                )
                if held_ms >= cfg["sustain_min_ms"]:
                    sustain_ms = held_ms

        notes.append(
            {
                "t": t_ms,
                "lane": lane,
                "sustain": sustain_ms,
                "energy": round(float(st), 3),
            }
        )

        if cfg["allow_doubles"] and st >= 0.72 and sustain_ms == 0:
            notes.append(
                {
                    "t": t_ms,
                    "lane": (lane + 2) % 4,
                    "sustain": 0,
                    "energy": round(float(st), 3),
                }
            )

        last_time_ms = t_ms
        if pitch_hz > 0:
            prev_pitch = pitch_hz
        prev_lane = lane

    return notes


def select_player_candidates(
    vocal_layer: dict,
    other_layer: dict,
    vocal_active_mask: np.ndarray,
    cfg: dict,
) -> list[tuple[int, float, dict]]:
    """
    Use pure Vocals whenever singing/rapping is active, and fall back to
    Other (lead synth/instrument) only during instrumental sections.
    """
    candidates = []

    # Vocal candidates
    v_frames = vocal_layer["onset_frames"]
    if len(v_frames) > 0:
        v_strengths = vocal_layer["onset_env"][v_frames]
        v_thresh = float(np.quantile(v_strengths, cfg["strength_quantile"]))
        for fr, st in zip(v_frames, v_strengths):
            fr_i = int(fr)
            if st >= v_thresh and vocal_layer["rms_norm"][fr_i] >= 0.08:
                candidates.append((fr_i, float(st), vocal_layer))

    # Instrumental lead candidates ONLY in sustained instrumental-only sections (>= 4.5s without vocals),
    # so short/medium vocal pauses between phrases remain natural rests.
    o_frames = other_layer["onset_frames"]
    if len(o_frames) > 0:
        o_strengths = other_layer["onset_env"][o_frames]
        o_thresh = float(np.quantile(o_strengths, max(0.25, cfg["strength_quantile"])))
        for fr, st in zip(o_frames, o_strengths):
            fr_i = int(fr)
            if (
                not vocal_active_mask[min(fr_i, len(vocal_active_mask) - 1)]
                and st >= o_thresh
                and other_layer["rms_norm"][fr_i] >= 0.20
            ):
                candidates.append((fr_i, float(st), other_layer))

    return candidates


def load_sources(audio_path: Path, work_dir: Path, engine: str, sr: int):
    """Devuelve (voz, bateria, instrumento principal) como senales mono."""
    if engine == "demucs":
        print("Separando pistas con Demucs (htdemucs)...", file=sys.stderr)
        stem_dir = separate_with_demucs(audio_path, work_dir)
        y_vocals, _ = librosa.load(str(stem_dir / "vocals.wav"), sr=sr, mono=True)
        y_drums, _ = librosa.load(str(stem_dir / "drums.wav"), sr=sr, mono=True)
        y_other_st, _ = librosa.load(str(stem_dir / "other.wav"), sr=sr, mono=False)
        y_other = 0.5 * (y_other_st[0] + y_other_st[1]) if y_other_st.ndim == 2 else y_other_st
        return y_vocals, y_drums, bandpass_filter(y_other, sr, 260.0, 3500.0)

    # Sin Demucs: separacion armonica/percusiva de librosa. Peor calidad,
    # solo para pruebas o servidores sin PyTorch.
    print("Separando con HPSS de librosa (sin Demucs)...", file=sys.stderr)
    y, _ = librosa.load(str(audio_path), sr=sr, mono=True)
    harmonic, percussive = librosa.effects.hpss(y)
    return (
        bandpass_filter(harmonic, sr, 160.0, 4000.0),
        percussive,
        bandpass_filter(harmonic, sr, 260.0, 3500.0),
    )


def generate_chart(audio_path: Path, work_dir: Path, engine: str, max_seconds: float) -> dict:
    duration_sec = audio_duration_sec(audio_path)
    if duration_sec <= 1:
        raise RuntimeError("El audio esta vacio o no se puede leer")
    if duration_sec > max_seconds:
        raise RuntimeError(f"La cancion dura mas de {int(max_seconds // 60)} minutos")

    sr = 22050
    y_vocals, y_drums, y_other_lead = load_sources(audio_path, work_dir, engine, sr)
    duration_sec = float(librosa.get_duration(y=y_vocals, sr=sr))

    print("Calculando BPM y rejilla de pulsos...", file=sys.stderr)
    beat_source = y_drums if np.max(np.abs(y_drums)) > 0.01 else y_other_lead
    tempo, beat_frames = librosa.beat.beat_track(y=beat_source, sr=sr)
    bpm = float(np.atleast_1d(tempo)[0])
    # Pulsos regulares: la rejilla en la que se encajan las notas y el latido
    # del fondo del juego. Con Portasland la desviacion baja de 11,6 a 3,2 ms.
    beat_times = steady_beats(librosa.frames_to_time(beat_frames, sr=sr))

    print("Analizando voz e instrumento principal...", file=sys.stderr)
    vocal_layer = analyze_stem(y_vocals, sr, is_percussive=False, fmin_hz=120.0, fmax_hz=4500.0)
    other_layer = analyze_stem(y_other_lead, sr, is_percussive=False, fmin_hz=260.0, fmax_hz=3500.0)

    # Las pausas cortas de la voz (< 4,5 s) son silencios naturales: solo se
    # usa el instrumento cuando la voz falta durante 4,5 s seguidos o mas.
    vocal_active_raw = vocal_layer["rms_norm"] >= 0.075
    vocal_dilated = maximum_filter1d(vocal_active_raw.astype(np.uint8), size=15) > 0
    inst_frames_min = int(round(4.5 * sr / vocal_layer["hop_length"]))
    sustained_inst = binary_opening(~vocal_dilated, structure=np.ones(inst_frames_min, dtype=bool))
    vocal_active_mask = ~sustained_inst

    difficulties = {}
    for diff_name, cfg in DIFFICULTY_CONFIG.items():
        candidates = select_player_candidates(vocal_layer, other_layer, vocal_active_mask, cfg)
        notes = build_notes_from_candidates(candidates, sr, beat_times, duration_sec, cfg, is_percussive=False)
        difficulties[diff_name] = {"player": notes}
        print(f"  {diff_name}: {len(notes)} notas", file=sys.stderr)

    return {
        "format": CHART_FORMAT,
        "engine": engine,
        "bpm": round(bpm, 2),
        "durationMs": int(round(duration_sec * 1000)),
        "beatsMs": [int(round(float(b) * 1000)) for b in beat_times],
        "difficulties": difficulties,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Genera el chart del modo Ritmo de Farreo.")
    parser.add_argument("audio", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--engine", choices=("demucs", "librosa"), default="demucs")
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--max-seconds", type=float, default=720)
    args = parser.parse_args()

    if args.engine == "demucs":
        try:
            import demucs.separate  # noqa: F401 - solo se comprueba que exista
            import torch
        except ImportError as missing:
            print(f"Python usado: {sys.executable}", file=sys.stderr)
            print(f"ERROR: Falta instalar {missing.name} en el Python del generador", file=sys.stderr)
            return 2
        torch.set_num_threads(max(1, args.threads))

    args.work_dir.mkdir(parents=True, exist_ok=True)
    try:
        chart = generate_chart(args.audio, args.work_dir, args.engine, args.max_seconds)
    except RuntimeError as error:  # errores previstos, con mensaje para el usuario
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    except Exception:  # noqa: BLE001 - el detalle va al log del servidor
        traceback.print_exc()
        print("ERROR: No se pudo leer o analizar el audio", file=sys.stderr)
        return 1
    args.output.write_text(json.dumps(chart, separators=(",", ":")), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
