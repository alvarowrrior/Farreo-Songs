#!/usr/bin/env python3
"""Analisis de audio de canciones para las recomendaciones de Farreo.

Lee una lista de trabajos (JSON: [{"id", "audio", "output"}, ...]), carga los
modelos una sola vez y escribe por cancion un JSON con:

- embedding: huella de audio de Discogs-EffNet (media de los parches, L2 = 1);
- styles: estilos de la taxonomia de Discogs ("Rock---Thrash") con su peso;
- moods / danceability / voice: cabezas de clasificacion sobre la huella;
- features: BPM, tonalidad, energia, brillo, densidad de golpes...
- temporal (version 2): como cambia la cancion a lo largo del tiempo (si el
  volumen sube y baja, si el tempo es estable, cuanto tiene voz, si cambia de
  ambiente o de seccion). Dos canciones de estilos distintos pueden coincidir
  aqui (lentas, sin altibajos...).

Por stdout escribe una linea por cancion: "OK <id>" o "ERR <id> <motivo>".
Los modelos (essentia.upf.edu/models, licencia CC BY-NC-SA 4.0) van en
--models; ver backend/analysis/requirements.txt.
"""

import argparse
import json
import math
import os
import sys
import time
from pathlib import Path

ANALYSIS_VERSION = 2
SAMPLE_RATE = 44100
MODEL_RATE = 16000
EMBEDDING_MODEL = "discogs-effnet-bs64-1"
STYLE_MODEL = "genre_discogs400-discogs-effnet-1"
# Cabezas de una clase «positiva» sobre la huella: nombre -> (modelo, clase).
HEADS = {
    "happy": ("mood_happy-discogs-effnet-1", "happy"),
    "sad": ("mood_sad-discogs-effnet-1", "sad"),
    "aggressive": ("mood_aggressive-discogs-effnet-1", "aggressive"),
    "relaxed": ("mood_relaxed-discogs-effnet-1", "relaxed"),
    "party": ("mood_party-discogs-effnet-1", "party"),
    "danceability": ("danceability-discogs-effnet-1", "danceable"),
    "voice": ("voice_instrumental-discogs-effnet-1", "voice"),
}
MAX_STYLES = 15
MIN_STYLE_SCORE = 0.02


def fail(message):
    print(f"ERROR: {message}", file=sys.stderr, flush=True)
    sys.exit(1)


def load_meta(models_dir, name):
    path = models_dir / f"{name}.json"
    graph = models_dir / f"{name}.pb"
    if not path.exists() or not graph.exists():
        fail(f"Falta el modelo {name} (.pb y .json) en {models_dir}")
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle), str(graph)


def schema_name(meta, key, purpose=None):
    items = meta.get("schema", {}).get(key, [])
    for item in items:
        if purpose is None or item.get("output_purpose") == purpose:
            return item["name"]
    fail(f"El modelo {meta.get('name')} no tiene {key} {purpose or ''}")


class Analyzer:
    def __init__(self, models_dir, max_seconds):
        import essentia
        import essentia.standard as es

        essentia.log.infoActive = False
        essentia.log.warningActive = False
        self.es = es
        self.max_seconds = max_seconds

        meta, graph = load_meta(models_dir, EMBEDDING_MODEL)
        self.embedder = es.TensorflowPredictEffnetDiscogs(
            graphFilename=graph, output=schema_name(meta, "outputs", "embeddings")
        )

        meta, graph = load_meta(models_dir, STYLE_MODEL)
        self.style_classes = meta["classes"]
        self.styler = es.TensorflowPredict2D(
            graphFilename=graph,
            input=schema_name(meta, "inputs"),
            output=schema_name(meta, "outputs", "predictions"),
        )

        self.heads = {}
        for key, (name, positive) in HEADS.items():
            meta, graph = load_meta(models_dir, name)
            classes = meta["classes"]
            if positive not in classes:
                fail(f"{name}: no tiene la clase {positive} ({classes})")
            model = es.TensorflowPredict2D(
                graphFilename=graph,
                input=schema_name(meta, "inputs"),
                output=schema_name(meta, "outputs", "predictions"),
            )
            self.heads[key] = (model, classes.index(positive))

    def analyze(self, audio_path):
        import numpy as np

        es = self.es
        audio = es.MonoLoader(filename=audio_path, sampleRate=SAMPLE_RATE, resampleQuality=4)()
        duration = len(audio) / SAMPLE_RATE
        if duration < 5:
            raise ValueError("el audio dura menos de 5 segundos")
        if duration > self.max_seconds:
            # Se analiza el centro: suele ser lo mas representativo.
            keep = int(self.max_seconds * SAMPLE_RATE)
            start = (len(audio) - keep) // 2
            audio = audio[start:start + keep]

        audio16 = es.Resample(inputSampleRate=SAMPLE_RATE, outputSampleRate=MODEL_RATE, quality=4)(audio)
        patches = self.embedder(audio16)
        if patches.ndim != 2 or patches.shape[0] == 0:
            raise ValueError("el modelo no devolvio huella")

        mean = patches.mean(axis=0)
        norm = float(np.linalg.norm(mean)) or 1.0
        embedding = (mean / norm).astype(float)

        styles = self.styler(patches).mean(axis=0)
        order = np.argsort(-styles)
        top = [
            {"name": self.style_classes[int(i)], "score": round(float(styles[i]), 4)}
            for i in order[:MAX_STYLES]
            if styles[i] >= MIN_STYLE_SCORE
        ]

        heads = {}
        curves = {}
        for key, (model, index) in self.heads.items():
            values = model(patches)
            heads[key] = round(float(values.mean(axis=0)[index]), 4)
            curves[key] = values[:, index]

        features, rhythm = self.features(audio)
        return {
            "duration": round(duration, 2),
            "embedding": [round(float(v), 5) for v in embedding],
            "styles": top,
            "moods": {k: heads[k] for k in ("happy", "sad", "aggressive", "relaxed", "party")},
            "danceability": heads["danceability"],
            "voice": heads["voice"],
            "features": features,
            "temporal": self.temporal(audio, patches, curves, rhythm),
        }

    def temporal(self, audio, patches, curves, rhythm):
        """Rasgos de como evoluciona la cancion (todos escalares)."""
        import numpy as np

        es = self.es
        out = {}
        # Volumen segundo a segundo (dB). Se ignoran silencios del principio y del final.
        try:
            hop = SAMPLE_RATE // 2
            frames = es.FrameGenerator(audio, frameSize=SAMPLE_RATE, hopSize=hop, startFromZero=True)
            db = np.array([20 * math.log10(max(float(np.sqrt(np.mean(np.square(f)))), 1e-9)) for f in frames])
            peak = float(np.max(db)) if len(db) else -90.0
            active = np.where(db > peak - 40)[0]
            if len(active) >= 8:
                db = db[active[0]:active[-1] + 1]
                p10, p50, p90 = np.percentile(db, [10, 50, 90])
                out["loudnessRange"] = round(float(p90 - p10), 2)  # altibajos de volumen
                out["loudnessStd"] = round(float(np.std(db)), 2)
                out["quietShare"] = round(float(np.mean(db < p90 - 10)), 3)  # parte en «calma»
                # Cambio tipico de un segundo al siguiente (0,5 s de paso -> diferencia a 1 s).
                out["loudnessFlux"] = round(float(np.mean(np.abs(db[2:] - db[:-2]))), 2)
                # Mayor subida en ~8 s (crescendos, «drops»).
                window = 16
                rises = [float(np.max(db[i:i + window]) - db[i]) for i in range(0, max(1, len(db) - window))]
                out["buildUp"] = round(max(rises), 2) if rises else 0.0
                # Como evoluciona: final respecto al principio (tercios).
                third = len(db) // 3
                out["loudnessArc"] = round(float(np.mean(db[-third:]) - np.mean(db[:third])), 2)
        except Exception:
            pass
        # Tempo: estabilidad de los intervalos entre pulsos.
        try:
            intervals = rhythm.get("intervals")
            if intervals is not None and len(intervals) > 8:
                intervals = np.asarray(intervals, dtype=float)
                intervals = intervals[(intervals > 0.2) & (intervals < 2.0)]
                if len(intervals) > 8:
                    out["tempoStability"] = round(float(1 - min(1.0, np.std(intervals) / np.mean(intervals))), 3)
        except Exception:
            pass
        # Densidad de golpes por tramos de 5 s: ¿hay partes tranquilas y partes cargadas?
        try:
            onsets = rhythm.get("onsets")
            if onsets is not None and len(onsets) > 4:
                length = len(audio) / SAMPLE_RATE
                bins = np.histogram(onsets, bins=max(2, int(length // 5)), range=(0, length))[0] / 5.0
                out["onsetSpread"] = round(float(np.std(bins) / (np.mean(bins) + 1e-6)), 3)
        except Exception:
            pass
        # Huella y ambiente a lo largo del tiempo (cada parche ~1 s).
        try:
            unit = patches / (np.linalg.norm(patches, axis=1, keepdims=True) + 1e-9)
            center = unit.mean(axis=0)
            center = center / (np.linalg.norm(center) + 1e-9)
            out["soundSpread"] = round(float(1 - np.mean(unit @ center)), 4)  # cuanto cambia el sonido
            # Secciones: tramos de ~6 s comparados con el anterior.
            size = 6
            blocks = [unit[i:i + size].mean(axis=0) for i in range(0, len(unit) - size + 1, size)]
            if len(blocks) >= 3:
                blocks = [b / (np.linalg.norm(b) + 1e-9) for b in blocks]
                sims = np.array([float(blocks[i] @ blocks[i - 1]) for i in range(1, len(blocks))])
                out["sectionContrast"] = round(float(1 - np.min(sims)), 4)  # el cambio mas brusco
                out["repetition"] = round(float(np.mean(sims)), 4)  # lo parecido que sigue cada tramo
            for key in ("aggressive", "relaxed", "happy", "sad", "party", "danceability"):
                if key in curves and len(curves[key]) > 4:
                    out[f"{key}Spread"] = round(float(np.std(curves[key])), 4)
            if "voice" in curves and len(curves["voice"]) > 4:
                out["voiceShare"] = round(float(np.mean(curves["voice"] > 0.5)), 3)
        except Exception:
            pass
        return out

    def features(self, audio):
        import numpy as np

        es = self.es
        out = {}
        rhythm = {}
        try:
            bpm, _, confidence, _, intervals = es.RhythmExtractor2013(method="multifeature")(audio)
            out["bpm"] = round(float(bpm), 1)
            out["bpmConfidence"] = round(float(confidence), 3)
            rhythm["intervals"] = intervals
        except Exception:
            pass
        try:
            key, scale, strength = es.KeyExtractor(profileType="bgate")(audio)
            out["key"] = key
            out["scale"] = scale
            out["keyStrength"] = round(float(strength), 3)
        except Exception:
            pass
        try:
            complexity, loudness = es.DynamicComplexity()(audio)
            out["dynamicComplexity"] = round(float(complexity), 3)
            out["loudness"] = round(float(loudness), 2)
        except Exception:
            pass
        try:
            onsets, rate = es.OnsetRate()(audio)
            out["onsetRate"] = round(float(rate), 3)
            rhythm["onsets"] = onsets
        except Exception:
            pass
        try:
            window = es.Windowing(type="hann")
            spectrum = es.Spectrum()
            centroid = es.Centroid(range=SAMPLE_RATE / 2)
            values = [
                centroid(spectrum(window(frame)))
                for frame in es.FrameGenerator(audio, frameSize=2048, hopSize=4096, startFromZero=True)
            ]
            if values:
                out["brightness"] = round(float(np.mean(values)), 1)
            rms = float(np.sqrt(np.mean(np.square(audio))))
            out["energy"] = round(20 * math.log10(max(rms, 1e-9)), 2)
        except Exception:
            pass
        return out, rhythm


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, separators=(",", ":"))
    os.replace(temporary, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jobs", help="JSON con [{id, audio, output, source}]")
    parser.add_argument("--models", required=True)
    parser.add_argument("--max-seconds", type=float, default=600)
    args = parser.parse_args()

    with open(args.jobs, "r", encoding="utf-8") as handle:
        jobs = json.load(handle)
    if not isinstance(jobs, list):
        fail("la lista de trabajos no es valida")

    try:
        analyzer = Analyzer(Path(args.models), args.max_seconds)
    except SystemExit:
        raise
    except Exception as error:  # noqa: BLE001
        fail(f"no se pudieron cargar los modelos: {error}")

    for job in jobs:
        song_id = str(job.get("id", ""))
        started = time.time()
        try:
            result = analyzer.analyze(str(job["audio"]))
            result.update({
                "version": ANALYSIS_VERSION,
                "model": EMBEDDING_MODEL,
                "songId": song_id,
                "source": job.get("source"),
                "analyzedAt": int(time.time() * 1000),
                "seconds": round(time.time() - started, 1),
            })
            write_json(Path(job["output"]), result)
            print(f"OK {song_id}", flush=True)
        except Exception as error:  # noqa: BLE001
            reason = str(error).replace("\n", " ")[:300]
            print(f"ERR {song_id} {reason}", flush=True)


if __name__ == "__main__":
    main()
