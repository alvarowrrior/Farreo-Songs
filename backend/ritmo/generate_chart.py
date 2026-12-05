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
import os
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

# 2: beats suavizados (rejilla regular). 3: motor v3e (silabas, sostenidos que
# siguen el tono, sin relleno en pausas). Subirlo invalida los charts guardados.
CHART_FORMAT = 3


DIFFICULTY_CONFIG = {
    "easy": {
        "min_ioi_ms": 260,
        "strength_quantile": 0.42,
        "allow_doubles": False,
        "sustain_min_ms": 360,
        "hold_accent_every": 0,
        # Ataque que corta un sostenido aunque el volumen no baje (cuantil de
        # fuerza de los ataques de la voz); >1 = nunca, fácil conserva largos.
        "cut_quantile": 1.01,
        "held_cut_quantile": 1.01,
        # Respiración: valle de volumen por debajo de este ratio del pico previo.
        "breath_ratio": 0.45,
        "fill_pauses": False,
    },
    "normal": {
        "min_ioi_ms": 150,
        "strength_quantile": 0.18,
        "allow_doubles": False,
        "sustain_min_ms": 280,
        "hold_accent_every": 2,
        "cut_quantile": 0.5,
        "held_cut_quantile": 1.01,
        "breath_ratio": 0.6,
        "fill_pauses": False,
    },
    "hard": {
        "min_ioi_ms": 95,
        "strength_quantile": 0.06,
        "allow_doubles": True,
        "sustain_min_ms": 240,
        "hold_accent_every": 1,
        "cut_quantile": 0.0,
        "held_cut_quantile": 0.85,
        "breath_ratio": 0.68,
        "fill_pauses": False,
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

    stem_dir = work_dir / "htdemucs" / audio_path.stem
    if all((stem_dir / n).exists() for n in ("vocals.wav", "drums.wav", "other.wav", "bass.wav")):
        return stem_dir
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


SNAP_TOLERANCE_SEC = 0.015
# El pico de la envolvente de ataques (bloques de 128) llega ~10 ms despues
# del ataque real (medido con ataques sinteticos en momentos conocidos).
ATTACK_BIAS_SEC = 0.010


def snap_time_to_grid(t_sec: float, beat_times: np.ndarray, subdiv: int = 4) -> float:
    """Encaja la nota en la rejilla (1/subdiv o tresillos) solo si la voz ya
    cae casi encima: los cantantes adelantan y retrasan, y forzar la rejilla
    con mucha tolerancia separaba la flecha de la voz hasta 35 ms."""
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
    best = None
    for div in (subdiv, 3):
        step = beat_dur / div
        snapped = b0 + round((t_sec - b0) / step) * step
        if best is None or abs(snapped - t_sec) < abs(best - t_sec):
            best = snapped
    if abs(best - t_sec) <= SNAP_TOLERANCE_SEC:
        return float(best)
    return float(t_sec)


def refine_onset_time(t_sec: float, env_fine: np.ndarray, sr: int, hop_fine: int, window_sec: float = 0.045) -> float:
    """El pico de ataque con bloques de 23 ms llega ~20 ms tarde: se busca el
    pico real en un analisis 4 veces mas fino alrededor del candidato."""
    center = int(round(t_sec * sr / hop_fine))
    radius = int(round(window_sec * sr / hop_fine))
    lo, hi = max(0, center - radius), min(len(env_fine), center + radius + 1)
    if hi - lo < 3:
        return t_sec
    peak = lo + int(np.argmax(env_fine[lo:hi]))
    return float(peak * hop_fine / sr) - ATTACK_BIAS_SEC


def calibrate_grid(beat_times: np.ndarray, y_source: np.ndarray, sr: int) -> np.ndarray:
    """Coloca la rejilla sobre los golpes reales: el detector de beats deja
    los pulsos ~20 ms tarde. Se mide la mediana del desfase con los ataques
    de la fuente del ritmo y se corrige."""
    hop = 128
    env = librosa.onset.onset_strength(y=y_source, sr=sr, hop_length=hop)
    onsets = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=hop, units="time")
    if len(onsets) < 8 or len(beat_times) < 8:
        return beat_times
    idx = np.clip(np.searchsorted(onsets, beat_times), 1, len(onsets) - 1)
    nearest = np.where(
        np.abs(onsets[idx] - beat_times) < np.abs(onsets[idx - 1] - beat_times), onsets[idx], onsets[idx - 1]
    )
    offsets = nearest - beat_times
    close = np.abs(offsets) < 0.07
    if close.mean() < 0.3:
        return beat_times
    return beat_times + float(np.median(offsets[close])) - ATTACK_BIAS_SEC


def extend_grid(beat_times: np.ndarray, duration_sec: float, edge_beats: int = 8) -> np.ndarray:
    """Prolonga la rejilla hasta el principio y el final de la cancion con el
    tempo de sus extremos (intros y finales sin pulso claro)."""
    if len(beat_times) < edge_beats + 1:
        return beat_times
    first_step = float(np.median(np.diff(beat_times[: edge_beats + 1])))
    last_step = float(np.median(np.diff(beat_times[-edge_beats - 1 :])))
    head = []
    t = beat_times[0] - first_step
    while t >= 0:
        head.append(t)
        t -= first_step
    tail = []
    t = beat_times[-1] + last_step
    while t <= duration_sec:
        tail.append(t)
        t += last_step
    return np.concatenate([np.array(head[::-1]), beat_times, np.array(tail)])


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


HELD_MIN_MS = 240


def held_segments(f0: np.ndarray, rms_norm: np.ndarray, sr: int, hop: int) -> list[tuple[int, int]]:
    """Notas mantenidas de verdad: tono estable (sigue la deriva lenta y el
    vibrato, corta si salta mas de 1 semitono) y voz continua. Devuelve
    (frame_inicio, frame_fin)."""
    midi = np.where(f0 > 0, 12.0 * np.log2(np.maximum(f0, 1e-6) / 440.0) + 69.0, np.nan)
    min_frames = int(HELD_MIN_MS / 1000.0 * sr / hop)
    segments = []
    n = len(midi)
    i = 0
    while i < n:
        if np.isnan(midi[i]) or rms_norm[i] < 0.05:
            i += 1
            continue
        j, ref, gap, peak = i, midi[i], 0, rms_norm[i]
        while j + 1 < n:
            # Una caida fuerte de volumen es otra silaba aunque siga el tono.
            if rms_norm[j + 1] < 0.4 * peak:
                break
            peak = max(peak, rms_norm[j + 1])
            m = midi[j + 1]
            if np.isnan(m):
                gap += 1
            else:
                if abs(m - ref) > 1.0:
                    break
                gap = 0
                ref = 0.8 * ref + 0.2 * m
            if gap > 3 or rms_norm[j + 1] < 0.05:
                break
            j += 1
        if j - i >= min_frames:
            segments.append((i, j))
        i = j + 1
    return segments


def analyze_stem(
    y_signal: np.ndarray,
    sr: int,
    is_percussive: bool = False,
    fmin_hz: float = 120.0,
    fmax_hz: float = 4500.0,
    y_timing: np.ndarray | None = None,
) -> dict:
    """Precompute onset envelope, onset frames, RMS, and pitch contour for one AI stem.
    y_timing: la misma pista sin filtrar, para afinar el momento de cada ataque."""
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
        # pyin dice ademas si hay nota (voiced): sin eso yin se inventa un tono
        # en los silencios y los sostenidos y carriles salen erraticos.
        f0, voiced, _ = librosa.pyin(
            y_signal,
            fmin=librosa.note_to_hz("C2"),
            fmax=librosa.note_to_hz("C6"),
            sr=sr,
            hop_length=hop_length,
        )
        f0 = np.where(voiced, np.nan_to_num(f0, nan=0.0), 0.0)
    else:
        centroid = librosa.feature.spectral_centroid(
            y=y_signal, sr=sr, hop_length=hop_length
        )[0]
        f0 = centroid * 0.25

    hop_fine = 128
    # Banda completa y sin filtrar: el filtro paso banda retrasaba el pico del
    # ataque 12-18 ms (se notaba en las intros instrumentales).
    env_fine = librosa.onset.onset_strength(y=y_timing if y_timing is not None else y_signal, sr=sr, hop_length=hop_fine)
    held = [] if is_percussive else held_segments(f0, rms_norm, sr, hop_length)

    return {
        "hop_length": hop_length,
        "onset_env": onset_env_norm,
        "onset_frames": onset_frames,
        "rms_norm": rms_norm,
        "f0": f0,
        "env_fine": env_fine,
        "hop_fine": hop_fine,
        "held": held,
        # Volumen en los ~150 ms siguientes: en el instante del ataque la voz
        # aun no ha subido, y mirar solo ese frame descartaba los ataques mas
        # claros de las entradas suaves.
        "rms_ahead": np.array([float(np.max(rms_norm[i : i + 7])) for i in range(len(rms_norm))]),
    }


HOLD_MAX_MS = 1600
HOLD_GAP_MS = 110
SEG_START_FRAMES = 9  # ~200 ms: una flecha mas tarde ya no es el arranque de la nota
DEBUG = bool(os.environ.get("RITMO_DEBUG"))
ENTRY_GAP_MS = 700
TAIL_GAP_MS = 900
TAIL_PEAK_RATIO = 0.35
SAME_SYLLABLE_MS = 260
SAME_SYLLABLE_RATIO = 0.5
ENTRY_WEAK_RMS = 0.18
ENTRY_LOOKAHEAD_MS = 400
HELD_BREATH_RATIO = 0.4
UNVOICED_BREATH_RATIO = 0.72
UNVOICED_HOLD_MAX_MS = 900
BREATH_GAP_FRAMES = 6  # ~140 ms sin tono
SWALLOW_STRENGTH = 0.35


def semitones(a_hz: float, b_hz: float) -> float:
    return abs(12.0 * math.log2(a_hz / b_hz))


def hold_extent_ms(layer: dict, frame: int, pitch_hz: float, sr: int) -> int:
    """Cuanto dura de verdad la nota que empieza en `frame`: sigue mientras
    haya energia (relativa al propio ataque, no al maximo de la cancion) y,
    si tiene tono, mientras no cambie de nota (>1,5 semitonos)."""
    rms_norm, f0, hop = layer["rms_norm"], layer["f0"], layer["hop_length"]
    n = len(rms_norm)
    attack = float(np.max(rms_norm[frame : min(n, frame + 3)])) if frame < n else 0.0
    floor = max(0.05, attack * 0.35)
    max_frames = int(HOLD_MAX_MS / 1000.0 * sr / hop)
    unvoiced_run = 0
    ref_hz = pitch_hz
    f = frame + 1
    end = min(n, frame + max_frames)
    while f < end:
        if rms_norm[f] < floor:
            break
        if pitch_hz > 0:
            if f0[f] <= 0:
                unvoiced_run += 1
                if unvoiced_run > 3:
                    break
            else:
                unvoiced_run = 0
                # Sigue los deslizamientos lentos del tono (final de frase
                # alargado); solo corta en un salto real de nota.
                if semitones(f0[f], ref_hz) > 1.5:
                    break
                ref_hz = 0.5 * ref_hz + 0.5 * f0[f]
        f += 1
    return int(round((f - frame) * hop / sr * 1000))


def instrument_hold_accents(notes: list[dict], inst_times: np.ndarray, beat_times: np.ndarray, every: int) -> list[dict]:
    """Mientras la voz mantiene una nota, los golpes fuertes del instrumento
    (piano, guitarra...) se tocan en otros carriles: el reto ligero sigue a la
    musica en vez de al metronomo."""
    if every <= 0 or len(inst_times) == 0:
        return []
    min_gap = 220 if every == 1 else 420
    extra = []
    taken = {(n["t"], n["lane"]) for n in notes}
    inst_ms = np.sort((inst_times * 1000).astype(int))
    for n in notes:
        if n["sustain"] < 600 or not n.get("_voice", True):
            continue  # sobre una nota larga del propio instrumento sobraba
        lo, hi = n["t"] + 200, n["t"] + n["sustain"] - 120
        last = n["t"]
        k = 0
        for a in inst_ms[(inst_ms >= lo) & (inst_ms <= hi)]:
            t = int(round(snap_time_to_grid(a / 1000.0, beat_times, subdiv=4) * 1000))
            if t - last < min_gap:
                continue
            lane = (n["lane"] + 1 + (k % 3)) % 4
            if (t, lane) not in taken:
                extra.append({"t": t, "lane": lane, "sustain": 0, "energy": n["energy"]})
                if DEBUG:
                    extra[-1]["src"] = "acento-instr"
                taken.add((t, lane))
                last, k = t, k + 1
    return extra


def hold_accents(notes: list[dict], beat_times: np.ndarray, accent_times: np.ndarray, every: int) -> list[dict]:
    """Reto ligero en los sostenidos largos: toques en otros carriles sobre los
    pulsos en los que suena un golpe real, mientras se mantiene la nota."""
    if every <= 0 or len(accent_times) == 0:
        return []
    extra = []
    beats_ms = (beat_times * 1000).astype(int)
    acc_ms = (accent_times * 1000).astype(int)
    taken = {(n["t"], n["lane"]) for n in notes}
    for n in notes:
        if n["sustain"] < 700:
            continue
        lo, hi = n["t"] + 250, n["t"] + n["sustain"] - 150
        inside = beats_ms[(beats_ms >= lo) & (beats_ms <= hi)][::every]
        for k, b in enumerate(inside):
            j = int(np.searchsorted(acc_ms, b))
            near = [acc_ms[x] for x in (j - 1, j) if 0 <= x < len(acc_ms)]
            if not near or min(abs(a - b) for a in near) > 30:
                continue
            lane = (n["lane"] + 1 + (k % 3)) % 4
            if (int(b), lane) not in taken:
                extra.append({"t": int(b), "lane": lane, "sustain": 0, "energy": n["energy"]})
                if DEBUG:
                    extra[-1]["src"] = "acento-pulso"
                taken.add((int(b), lane))
    return extra


def first_valley(rms: np.ndarray, start: int, end: int, ratio: float):
    """Primer valle claro (respiración o sílaba pegada) dentro de una nota:
    el volumen cae por debajo de `ratio` del pico reciente y vuelve a subir.
    Devuelve (frame_del_valle, frame_de_la_subida) o None."""
    n = len(rms)
    end = min(end, n - 2)
    for f in range(start + 5, end - 2):
        v = rms[f]
        if v > rms[f - 1] or v > rms[f + 1]:
            continue
        peak = float(np.max(rms[max(start, f - 10) : f]))
        if v >= ratio * peak:
            continue
        after = rms[f + 1 : min(n, f + 9)]
        if len(after) == 0:
            continue
        k = int(np.argmax(after))
        if after[k] >= 1.3 * v and after[k] >= 0.6 * peak:
            return f, f + 1 + k
    return None


def segment_at(layer: dict, frame: int, sr: int, lead_sec: float = 0.15):
    """Nota mantenida que empieza cerca de `frame` (o lo contiene)."""
    slack = int(round(lead_sec * sr / layer["hop_length"]))
    hits = [(start, end) for start, end in layer["held"] if start - slack <= frame <= end]
    if not hits:
        return None
    # Si el ataque cae en la cola de una nota y justo antes de la siguiente,
    # es la siguiente.
    ahead = [h for h in hits if h[0] >= frame - 3]
    return ahead[0] if ahead else hits[0]


def is_rearticulation(layer: dict, frame: int) -> bool:
    """Silaba nueva sobre el mismo tono: el volumen cae justo antes del ataque."""
    rms = layer["rms_norm"]
    if frame < 12:
        return True
    before = float(np.max(rms[frame - 12 : frame - 3]))
    dip = float(np.min(rms[frame - 4 : frame + 1]))
    return dip < 0.45 * before


def build_notes_from_candidates(
    candidates: list[tuple[int, float, dict]],
    sr: int,
    beat_times: np.ndarray,
    duration_sec: float,
    cfg: dict,
    is_percussive: bool = False,
) -> list[dict]:
    """Dos pasadas: primero se eligen las notas (tiempo afinado, carril; los
    falsos ataques dentro de una nota mantenida se descartan y las notas
    mantenidas sin flecha reciben una); despues cada sostenido se ajusta a
    la siguiente nota elegida."""
    if not candidates:
        return []

    candidates.sort(key=lambda x: x[0])
    picked = []
    subdiv = 4 if cfg["min_ioi_ms"] <= 220 else 2
    hold_until_ms = -1
    hold_layer = None

    def note_time(frame: int, layer: dict) -> int:
        raw_t = float(librosa.frames_to_time(frame, sr=sr, hop_length=layer["hop_length"]))
        fine_t = refine_onset_time(raw_t, layer["env_fine"], sr, layer["hop_fine"])
        return int(round(snap_time_to_grid(fine_t, beat_times, subdiv=subdiv) * 1000))

    def fine_peak(layer: dict, t_ms: int) -> float:
        """Altura del ataque en la envolvente fina (+-30 ms)."""
        env, hf = layer["env_fine"], layer["hop_fine"]
        c = int(round(t_ms / 1000.0 * sr / hf))
        w = int(round(0.03 * sr / hf))
        seg = env[max(0, c - w) : c + w + 1]
        return float(np.max(seg)) if len(seg) else 0.0

    def pitch_at(frame: int, layer: dict) -> float:
        f0 = layer["f0"]
        win = f0[frame : min(len(f0), frame + 6)]
        voiced = win[win > 0]
        return float(np.median(voiced)) if len(voiced) else 0.0

    def extent_for(frame: int, t_ms: int, layer: dict, pitch_hz: float) -> int:
        seg = segment_at(layer, frame, sr)
        if seg is not None:
            end_ms = int(round(seg[1] * layer["hop_length"] / sr * 1000))
            return max(0, end_ms - t_ms)
        return hold_extent_ms(layer, frame, pitch_hz, sr)

    strengths = {}
    for _, st, layer in candidates:
        strengths.setdefault(id(layer), []).append(st)
    cut_thresh = {lid: float(np.quantile(v, min(1.0, cfg["cut_quantile"]))) if cfg["cut_quantile"] <= 1 else float("inf") for lid, v in strengths.items()}

    def breath_clip(frame: int, layer: dict, t_ms: int, extent: int):
        """Recorta el sostenido en la primera respiración; devuelve (extent, rebrote)."""
        hop = layer["hop_length"]
        end_frame = frame + int(round(extent / 1000.0 * sr / hop))
        # Dentro de una nota mantenida de verdad (tono estable) el vibrato y el
        # autotune hacen ondas de volumen: ahi solo cuenta una caida honda.
        ratio = HELD_BREATH_RATIO if segment_at(layer, frame, sr) is not None else cfg["breath_ratio"]
        f0 = layer["f0"]
        voiced_start = float(np.max(f0[frame : frame + 4])) > 0 if frame < len(f0) else False
        if not voiced_start:
            # Sin tono reconocible (autotune, efectos, voz rota): solo el
            # volumen manda, asi que se exige mas y se limita la duracion.
            ratio = max(ratio, UNVOICED_BREATH_RATIO)
            cap = int(round(UNVOICED_HOLD_MAX_MS / 1000.0 * sr / hop))
            end_frame = min(end_frame, frame + cap)
            extent = min(extent, UNVOICED_HOLD_MAX_MS)
        else:
            # Hueco largo sin voz dentro de la nota: respiracion.
            run = 0
            for f in range(frame + 1, min(end_frame, len(f0))):
                run = run + 1 if f0[f] <= 0 else 0
                if run >= BREATH_GAP_FRAMES:
                    end_frame = f - run + 1
                    extent = min(extent, int(round(end_frame * hop / sr * 1000)) - t_ms)
                    break
        valley = first_valley(layer["rms_norm"], frame, end_frame, ratio)
        if valley is None:
            return extent, None
        v_ms = int(round(valley[0] * hop / sr * 1000))
        return max(0, v_ms - t_ms), valley[1]

    held_cut = {lid: float(np.quantile(v, cfg["held_cut_quantile"])) if cfg["held_cut_quantile"] <= 1 else float("inf") for lid, v in strengths.items()}

    def inside_held(layer: dict, frame: int) -> bool:
        # El final de la nota se detecta tarde: un ataque en sus ultimos
        # ~120 ms ya es la nota siguiente.
        f0 = layer["f0"]
        for a, b in layer["held"]:
            if not (a + 3 < frame <= b):
                continue
            if frame <= b - 5:
                return True
            # En la cola: es la nota siguiente si otra nota mantenida empieza ya.
            if any(frame - 2 <= a2 <= frame + 4 for a2, _ in layer["held"] if a2 > a):
                return False
            seg_f0 = f0[a:b][f0[a:b] > 0]
            here = f0[frame : frame + 4]
            here = here[here > 0]
            if len(seg_f0) == 0 or len(here) == 0:
                return True
            return semitones(float(np.median(here)), float(np.median(seg_f0))) < 1.0
        return False

    rebounds = []
    used_segments = set()
    for frame, st, layer in candidates:
        raw_t = float(librosa.frames_to_time(frame, sr=sr, hop_length=layer["hop_length"]))
        if raw_t < 0.35 or raw_t > duration_sec - 0.35:
            continue
        t_ms = note_time(frame, layer)
        if picked and t_ms - picked[-1]["t"] < cfg["min_ioi_ms"]:
            continue
        # La vocal tras la consonante da un segundo ataque flojo: misma silaba.
        peak = fine_peak(layer, t_ms)
        starts = [(a, b) for a, b in layer["held"] if abs(a - frame) <= 3]
        if (
            picked
            and picked[-1].get("layer") is layer
            and t_ms - picked[-1]["t"] < SAME_SYLLABLE_MS
            and peak < SAME_SYLLABLE_RATIO * picked[-1].get("peak", 0.0)
        ):
            if not starts:
                continue
            if t_ms - picked[-1]["t"] < 150:
                # Consonante y luego la vocal mantenida: el sostenido es de la
                # flecha del ataque.
                end_ms = int(round(starts[0][1] * layer["hop_length"] / sr * 1000))
                prev_note = picked[-1]
                prev_note["extent"] = max(prev_note["extent"], end_ms - prev_note["t"])
                used_segments.add((id(layer), starts[0]))
                if prev_note["extent"] >= cfg["sustain_min_ms"]:
                    hold_until_ms, hold_layer = prev_note["t"] + prev_note["extent"], layer
                continue
        # Dentro de una nota mantenida solo vale una silaba nueva de verdad.
        if (
            t_ms < hold_until_ms
            and layer is hold_layer
            and (st < cut_thresh[id(layer)] or (inside_held(layer, frame) and st < held_cut[id(layer)]))
            and not is_rearticulation(layer, frame)
        ):
            continue
        pitch_hz = pitch_at(frame, layer)
        extent = 0 if is_percussive else extent_for(frame, t_ms, layer, pitch_hz)
        full_extent = extent
        if extent >= cfg["sustain_min_ms"]:
            extent, rebound = breath_clip(frame, layer, t_ms, extent)
            if rebound is not None:
                rest = t_ms + full_extent - int(round(rebound * layer["hop_length"] / sr * 1000))
                rebounds.append((rebound, layer, rest))
        seg = segment_at(layer, frame, sr)
        if seg is not None and frame <= seg[0] + SEG_START_FRAMES:
            used_segments.add((id(layer), seg))
        picked.append({"t": t_ms, "energy": round(float(st), 3), "extent": extent, "pitch": pitch_hz, "rms": float(layer["rms_ahead"][frame]), "st": float(st), "peak": peak, "frame": frame, "layer": layer, "src": layer.get("name", "?") + "-ataque", "raw": int(round(raw_t * 1000))})
        if extent >= cfg["sustain_min_ms"]:
            hold_until_ms, hold_layer = t_ms + extent, layer

    # Tras un silencio, un ataque flojo justo antes de la entrada de verdad
    # (respiracion, eco, ruido) adelantaba la flecha a la voz: fuera.
    clean = []
    for i, p in enumerate(picked):
        prev_t = clean[-1]["t"] if clean else -10**9
        nxt = picked[i + 1] if i + 1 < len(picked) else None
        if (
            p["t"] - prev_t >= ENTRY_GAP_MS
            and p["rms"] < ENTRY_WEAK_RMS
            and nxt is not None
            and nxt["t"] - p["t"] <= ENTRY_LOOKAHEAD_MS
            and nxt["rms"] >= 2.0 * max(p["rms"], 0.05)
        ):
            continue
        clean.append(p)
    picked = clean
    while len(picked) >= 2 and "rms" in picked[-1] and picked[-1]["rms"] < 0.35 * picked[-2].get("rms", 0.0):
        picked.pop()  # la ultima palabra apagandose no es una nota

    # Cola de una frase: tras el ultimo golpe del combo llega un ataque mucho
    # mas flojo (eco, arrastre de la ultima silaba) y despues silencio.
    clean = []
    for i, p in enumerate(picked):
        nxt_t = picked[i + 1]["t"] if i + 1 < len(picked) else 10**9
        prev = [q for q in clean[-4:] if "peak" in q]
        if (
            "peak" in p
            and prev
            and nxt_t - p["t"] >= TAIL_GAP_MS
            and p["t"] - clean[-1]["t"] <= 450
            and p["peak"] < TAIL_PEAK_RATIO * float(np.median([q["peak"] for q in prev]))
            and p["rms"] < 0.6 * clean[-1].get("rms", 0.0)
        ):
            continue
        clean.append(p)
    picked = clean

    # La voz vuelve tras una respiración sin un ataque detectado: segunda flecha
    # (dos sostenidos en vez de uno que se come la respiración).
    for rb_frame, layer, rest in rebounds:
        if rest < cfg["sustain_min_ms"]:
            continue
        t_ms = note_time(rb_frame, layer)
        times = [p["t"] for p in picked]
        k = int(np.searchsorted(times, t_ms))
        if k > 0 and t_ms - picked[k - 1]["t"] < cfg["min_ioi_ms"]:
            continue
        if k < len(picked) and picked[k]["t"] - t_ms < cfg["min_ioi_ms"]:
            continue
        picked.insert(k, {"t": t_ms, "energy": 0.5, "extent": rest, "pitch": pitch_at(rb_frame, layer), "src": "respiro"})

    # Notas mantenidas largas que se quedaron sin flecha (la voz entra suave y
    # el detector de ataques no la vio).
    layers = {id(layer): layer for _, _, layer in candidates}
    voice = next((l for l in layers.values() if l.get("name") == "voz"), None)
    # La voz primero: sus notas mantenidas mandan sobre las del instrumento.
    ordered = sorted(layers.items(), key=lambda kv: kv[1].get("name") != "voz")
    for lid, layer in ordered:
        is_voice = layer is voice
        for seg in layer["held"]:
            if (lid, seg) in used_segments:
                continue
            seg_ms = (seg[1] - seg[0]) * layer["hop_length"] / sr * 1000
            # Notas cortas de voz tambien llevan flecha en normal y dificil; las
            # del instrumento solo si son largas (si no, llenaban las pausas).
            short_ok = cfg["min_ioi_ms"] < 200 and is_voice
            min_len = cfg["sustain_min_ms"] + 60 if short_ok else 450
            if seg_ms < min_len:
                continue
            if not is_voice and voice is not None:
                # Nota larga del instrumento mientras canta la voz: sostenido
                # inventado que compite con la letra.
                lo, hi = max(0, seg[0] - 7), seg[1] + 7
                if float(np.max(voice["rms_ahead"][lo:hi])) >= 0.12:
                    continue
            t_ms = note_time(seg[0], layer)
            if t_ms < 350 or t_ms > duration_sec * 1000 - 350:
                continue
            end_ms = int(round(seg[1] * layer["hop_length"] / sr * 1000))
            seg_pitch = pitch_at(seg[0], layer)
            if is_voice:
                # La vocal empezo antes que la flecha que tenia (ligada, sin
                # ataque): las flechas de en medio de la misma vocal sobran.
                def same_vowel(p):
                    if p.get("layer") is not layer or "frame" not in p:
                        return False
                    if not (seg[0] + 3 < p["frame"] <= seg[1]):
                        return False
                    if is_rearticulation(layer, p["frame"]):
                        return False
                    return p["pitch"] <= 0 or seg_pitch <= 0 or semitones(p["pitch"], seg_pitch) < 1.0
                mids = [p for p in picked if same_vowel(p)]
                if mids:
                    rest = [p for p in picked if p not in mids]
                    times = [p["t"] for p in rest]
                    k = int(np.searchsorted(times, t_ms))
                    if (k == 0 or t_ms - rest[k - 1]["t"] >= cfg["min_ioi_ms"]) and (k >= len(rest) or rest[k]["t"] - t_ms >= cfg["min_ioi_ms"]):
                        rest.insert(k, {"t": t_ms, "energy": max(m["energy"] for m in mids), "extent": end_ms - t_ms, "pitch": seg_pitch, "src": "voz-ligada"})
                        picked = rest
                    continue
            times = [p["t"] for p in picked]
            k = int(np.searchsorted(times, t_ms))
            prev_free = is_voice or picked[k - 1]["t"] + picked[k - 1]["extent"] <= t_ms if k > 0 else True
            prev_ok = k == 0 or (t_ms - picked[k - 1]["t"] >= cfg["min_ioi_ms"] and prev_free)
            next_ok = k >= len(picked) or picked[k]["t"] - t_ms >= cfg["min_ioi_ms"]
            if prev_ok and next_ok:
                picked.insert(k, {"t": t_ms, "energy": 0.5, "extent": end_ms - t_ms, "pitch": seg_pitch, "src": layer.get("name", "?") + "-larga"})

    notes = []
    prev_pitch, prev_lane = 0.0, 0
    for i, note in enumerate(picked):
        lane = choose_lane(
            pitch_hz=note["pitch"],
            prev_pitch_hz=prev_pitch,
            prev_lane=prev_lane,
            energy=note["energy"],
            beat_pos=(note["t"] / 1000.0) % 1.0,
        )
        next_t = picked[i + 1]["t"] if i + 1 < len(picked) else int(duration_sec * 1000)
        held = min(note["extent"], next_t - note["t"] - HOLD_GAP_MS)
        sustain_ms = held if held >= cfg["sustain_min_ms"] else 0
        notes.append({"t": note["t"], "lane": lane, "sustain": sustain_ms, "energy": note["energy"], "_voice": note.get("layer", {}).get("name") == "voz" or str(note.get("src", "")).startswith("voz") or note.get("src") == "respiro"})
        if DEBUG:
            notes[-1]["src"] = note.get("src", "?")
            notes[-1]["raw"] = note.get("raw")
            notes[-1]["extent"] = note["extent"]
        if cfg["allow_doubles"] and note["energy"] >= 0.72 and sustain_ms == 0:
            notes.append({"t": note["t"], "lane": (lane + 2) % 4, "sustain": 0, "energy": note["energy"]})
            if DEBUG:
                notes[-1]["src"] = "doble"
        if note["pitch"] > 0:
            prev_pitch = note["pitch"]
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
            if st >= v_thresh and vocal_layer["rms_ahead"][fr_i] >= 0.08:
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

    # Huecos cortos de la voz (< 4,5 s): en difícil, golpes fuertes del
    # instrumento o efectos que suenan mientras la voz calla.
    if cfg.get("fill_pauses") and len(o_frames) > 0:
        o_strong = float(np.quantile(o_strengths, 0.7))
        v_set = np.asarray(v_frames)
        for fr, st in zip(o_frames, o_strengths):
            fr_i = int(fr)
            if not vocal_active_mask[min(fr_i, len(vocal_active_mask) - 1)]:
                continue  # ya cubierto arriba
            lo, hi = max(0, fr_i - 6), fr_i + 7
            if st < o_strong or other_layer["rms_norm"][fr_i] < 0.25:
                continue
            if float(np.max(vocal_layer["rms_norm"][lo:hi])) >= 0.12:
                continue
            if len(v_set) and np.min(np.abs(v_set - fr_i)) <= 6:
                continue
            candidates.append((fr_i, float(st) * 0.8, other_layer))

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
        y_mix, _ = librosa.load(str(audio_path), sr=sr, mono=True)
        return y_vocals, y_drums, bandpass_filter(y_other, sr, 260.0, 3500.0), y_mix, y_other

    # Sin Demucs: separacion armonica/percusiva de librosa. Peor calidad,
    # solo para pruebas o servidores sin PyTorch.
    print("Separando con HPSS de librosa (sin Demucs)...", file=sys.stderr)
    y, _ = librosa.load(str(audio_path), sr=sr, mono=True)
    harmonic, percussive = librosa.effects.hpss(y)
    return (
        bandpass_filter(harmonic, sr, 160.0, 4000.0),
        percussive,
        bandpass_filter(harmonic, sr, 260.0, 3500.0),
        y,
        harmonic,
    )


def generate_chart(audio_path: Path, work_dir: Path, engine: str, max_seconds: float) -> dict:
    duration_sec = audio_duration_sec(audio_path)
    if duration_sec <= 1:
        raise RuntimeError("El audio esta vacio o no se puede leer")
    if duration_sec > max_seconds:
        raise RuntimeError(f"La cancion dura mas de {int(max_seconds // 60)} minutos")

    sr = 22050
    y_vocals, y_drums, y_other_lead, y_mix, y_other_raw = load_sources(audio_path, work_dir, engine, sr)
    duration_sec = float(librosa.get_duration(y=y_vocals, sr=sr))

    print("Calculando BPM y rejilla de pulsos...", file=sys.stderr)
    # La bateria da el pulso mas limpio, pero solo si la cancion la tiene:
    # sin bateria, Demucs deja una pista casi muda y el ritmo salia de ruido.
    drum_ratio = float(np.sqrt(np.mean(y_drums**2)) / (np.sqrt(np.mean(y_mix[: len(y_drums)] ** 2)) + 1e-9))
    beat_source = y_drums if drum_ratio >= 0.15 else y_mix
    print(f"Fuente del ritmo: {'bateria' if beat_source is y_drums else 'mezcla'} (bateria/mezcla {drum_ratio:.2f})", file=sys.stderr)
    tempo, beat_frames = librosa.beat.beat_track(y=beat_source, sr=sr)
    bpm = float(np.atleast_1d(tempo)[0])
    # Pulsos regulares: la rejilla en la que se encajan las notas y el latido
    # del fondo del juego. Con Portasland la desviacion baja de 11,6 a 3,2 ms.
    beat_times = steady_beats(librosa.frames_to_time(beat_frames, sr=sr))
    beat_times = calibrate_grid(beat_times, beat_source, sr)
    beat_times = extend_grid(beat_times, duration_sec)

    accent_env = librosa.onset.onset_strength(y=beat_source, sr=sr, hop_length=128)
    accent_times = librosa.onset.onset_detect(onset_envelope=accent_env, sr=sr, hop_length=128, units="time")

    print("Analizando voz e instrumento principal...", file=sys.stderr)
    vocal_layer = analyze_stem(y_vocals, sr, is_percussive=False, fmin_hz=120.0, fmax_hz=4500.0)
    vocal_layer["name"] = "voz"
    other_layer = analyze_stem(y_other_lead, sr, is_percussive=False, fmin_hz=260.0, fmax_hz=3500.0, y_timing=y_other_raw)
    other_layer["name"] = "instr"

    # Las pausas cortas de la voz (< 4,5 s) son silencios naturales: solo se
    # usa el instrumento cuando la voz falta durante 4,5 s seguidos o mas.
    vocal_active_raw = vocal_layer["rms_norm"] >= 0.075
    vocal_dilated = maximum_filter1d(vocal_active_raw.astype(np.uint8), size=15) > 0
    inst_frames_min = int(round(4.5 * sr / vocal_layer["hop_length"]))
    sustained_inst = binary_opening(~vocal_dilated, structure=np.ones(inst_frames_min, dtype=bool))
    vocal_active_mask = ~sustained_inst

    # Golpes fuertes del instrumento principal, afinados al ataque real.
    o_fr = other_layer["onset_frames"]
    inst_times = np.array([])
    if len(o_fr):
        o_st = other_layer["onset_env"][o_fr]
        o_q = float(np.quantile(o_st, 0.5))
        inst_times = np.array([
            refine_onset_time(float(librosa.frames_to_time(int(f), sr=sr, hop_length=other_layer["hop_length"])), other_layer["env_fine"], sr, other_layer["hop_fine"])
            for f, st_ in zip(o_fr, o_st)
            if st_ >= o_q and other_layer["rms_norm"][int(f)] >= 0.2
        ])

    difficulties = {}
    for diff_name, cfg in DIFFICULTY_CONFIG.items():
        candidates = select_player_candidates(vocal_layer, other_layer, vocal_active_mask, cfg)
        notes = build_notes_from_candidates(candidates, sr, beat_times, duration_sec, cfg, is_percussive=False)
        extra = instrument_hold_accents(notes, inst_times, beat_times, cfg["hold_accent_every"])
        # Sin golpes de instrumento dentro del sostenido, los del ritmo de siempre.
        holds_with_inst = [n for n in notes if n["sustain"] >= 600 and any(n["t"] < e["t"] < n["t"] + n["sustain"] for e in extra)]
        rest = [n for n in notes if n not in holds_with_inst]
        notes += extra + hold_accents(rest, beat_times, accent_times, cfg["hold_accent_every"])
        for n in notes:
            n.pop("_voice", None)
        notes.sort(key=lambda n: (n["t"], n["lane"]))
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
