#!/usr/bin/env python3
"""Huella de significado de las letras de Farreo (para las recomendaciones).

Lee una lista de trabajos (JSON: [{"id", "name", "text"}, ...]) y escribe en
--output un JSON {"model": ..., "songs": {id: [vector]}}. Cada letra se limpia
(tiempos de SRT/VTT, acotaciones [Coro] y (efectos)), se trocea en partes de
unas 120 palabras y se hace la media de sus huellas (L2 = 1).

Sirve para que «arc raiders» y «helldivers» queden cerca: dos letras que hablan
de lo mismo con palabras distintas. Va en su propio entorno (PyTorch); ver
backend/analysis/requirements-lyrics.txt.
"""

import argparse
import json
import os
import re
import sys

DEFAULT_MODEL = "intfloat/multilingual-e5-small"
CHUNK_WORDS = 120
MIN_WORDS = 15


def clean(text):
    text = str(text or "").replace("WEBVTT", " ")
    text = re.sub(r"^\d+\s*$", " ", text, flags=re.M)
    text = re.sub(r"[\d:.,]+\s*-->\s*[\d:.,]+", " ", text)
    text = re.sub(r"\[[^\]]*\]", " ", text)
    text = re.sub(r"\([^)]*\)", " ", text)
    return "\n".join(line.strip() for line in text.splitlines() if line.strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jobs")
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    args = parser.parse_args()

    with open(args.jobs, "r", encoding="utf-8") as handle:
        jobs = json.load(handle)

    try:
        from sentence_transformers import SentenceTransformer

        model = SentenceTransformer(args.model, device="cpu")
    except Exception as error:  # noqa: BLE001
        print(f"ERROR: no se pudo cargar el modelo {args.model}: {error}", file=sys.stderr, flush=True)
        sys.exit(1)

    prefix = "passage: " if "e5" in args.model.lower() else ""
    out = {}
    for job in jobs:
        song_id = str(job.get("id", ""))
        words = clean(job.get("text")).split()
        if len(words) < MIN_WORDS:
            print(f"SKIP {song_id}", flush=True)
            continue
        parts = [
            f"{prefix}{job.get('name') or ''}. " + " ".join(words[i:i + CHUNK_WORDS])
            for i in range(0, len(words), CHUNK_WORDS)
        ]
        try:
            vectors = model.encode(parts, normalize_embeddings=True)
            mean = vectors.mean(axis=0)
            norm = float((mean ** 2).sum()) ** 0.5 or 1.0
            out[song_id] = [round(float(v) / norm, 5) for v in mean]
            print(f"OK {song_id}", flush=True)
        except Exception as error:  # noqa: BLE001
            print(f"ERR {song_id} {str(error)[:200]}", flush=True)

    temporary = f"{args.output}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump({"model": args.model, "songs": out}, handle, separators=(",", ":"))
    os.replace(temporary, args.output)


if __name__ == "__main__":
    main()
