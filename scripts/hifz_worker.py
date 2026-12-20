"""Persistent local faster-whisper worker for the Hifz checker.

Protocol: newline-delimited JSON on stdin/stdout (UTF-8).
Request:  {"id": n, "type": "warm"|"partial"|"final", "pcm": "<base64 little-endian int16 mono 16k>"}
Response: {"id": n, "type": ..., "text": str, "confidence": float,
           "words": [{"word": str, "startMs": int, "endMs": int, "confidence": float}]}
Error:    {"id": n, "error": {"code": "model-unavailable"|"worker-failed", "message": str}}

Audio is decoded in memory only. Nothing in this process writes audio to disk.
"""

import base64
import json
import logging
import os
import signal
import sys
import warnings

# Keep stdout exclusively for protocol frames. Even C-level writes to fd 1 are
# redirected to stderr; protocol output uses a private duplicate of the original
# stdout descriptor.
_protocol_fd = os.dup(1)
os.dup2(2, 1)
_protocol_out = os.fdopen(_protocol_fd, "w", encoding="utf-8", buffering=1)
sys.stdout = sys.stderr

warnings.filterwarnings("ignore")
logging.basicConfig(stream=sys.stderr, level=logging.WARNING)

MODEL_FILES = ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt")


class ModelUnavailable(Exception):
    pass


_np = None
_WhisperModel = None
_import_error = None
_model = None
_model_dir = None


def _load_runtime():
    global _np, _WhisperModel, _import_error
    if _np is not None and _WhisperModel is not None:
        return
    if _import_error is not None:
        raise RuntimeError(_import_error)
    try:
        import numpy as np
        from faster_whisper import WhisperModel
    except Exception as exc:  # pragma: no cover - environment failure
        _import_error = f"Speech runtime import failed: {exc}"
        raise RuntimeError(_import_error) from exc
    _np = np
    _WhisperModel = WhisperModel


def get_model():
    global _model
    if _model is not None:
        return _model
    directory = _model_dir
    missing = [
        name
        for name in MODEL_FILES
        if not os.path.isfile(os.path.join(directory, name))
    ]
    if missing:
        raise ModelUnavailable(
            f"Speech model missing from {directory}: {', '.join(missing)}"
        )
    _load_runtime()
    try:
        _model = _WhisperModel(
            directory,
            device="cpu",
            compute_type="int8",
            cpu_threads=4,
            local_files_only=True,
        )
    except Exception as exc:
        raise ModelUnavailable(f"Speech model could not be loaded: {exc}") from exc
    return _model


def _clamp(value, low=0.0, high=1.0):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return low
    if number != number:  # NaN
        return low
    return max(low, min(high, number))


def _recognize(kind, pcm_b64):
    if not isinstance(pcm_b64, str) or not pcm_b64:
        raise ValueError("Missing PCM audio")
    try:
        raw = base64.b64decode(pcm_b64, validate=True)
    except Exception as exc:
        raise ValueError(f"Invalid base64 audio: {exc}") from exc
    if len(raw) < 2 or len(raw) % 2 != 0:
        raise ValueError("PCM audio must contain whole 16-bit samples")

    model = get_model()
    audio = _np.frombuffer(raw, dtype="<i2").astype(_np.float32) / 32768.0

    if kind == "partial":
        segments, _info = model.transcribe(
            audio,
            language="ar",
            task="transcribe",
            beam_size=1,
            best_of=1,
            temperature=0.0,
            condition_on_previous_text=False,
            vad_filter=False,
            without_timestamps=True,
            word_timestamps=False,
            initial_prompt=None,
            hotwords=None,
        )
        texts = []
        for segment in segments:
            text = (segment.text or "").strip()
            if text:
                texts.append(text)
        return " ".join(texts), 0.0, []

    segments, _info = model.transcribe(
        audio,
        language="ar",
        task="transcribe",
        beam_size=5,
        best_of=5,
        temperature=0.0,
        condition_on_previous_text=False,
        vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=600, min_speech_duration_ms=200),
        without_timestamps=False,
        word_timestamps=True,
        initial_prompt=None,
        hotwords=None,
    )
    texts = []
    words = []
    probabilities = []
    for segment in segments:
        text = (segment.text or "").strip()
        if text:
            texts.append(text)
        for word in segment.words or ():
            token = (word.word or "").strip()
            if not token:
                continue
            probability = _clamp(word.probability)
            probabilities.append(probability)
            words.append(
                {
                    "word": token,
                    "startMs": max(0, int(round(word.start * 1000))),
                    "endMs": max(0, int(round(word.end * 1000))),
                    "confidence": round(probability, 4),
                }
            )
    confidence = (
        round(sum(probabilities) / len(probabilities), 4) if probabilities else 0.0
    )
    return " ".join(texts), confidence, words


def _handle(request):
    if not isinstance(request, dict):
        raise ValueError("Request must be a JSON object")
    kind = request.get("type")
    if kind not in ("warm", "partial", "final"):
        raise ValueError("Unknown request type")
    if kind == "warm":
        get_model()
        return {"type": "warm", "text": "", "confidence": 0.0, "words": []}
    text, confidence, words = _recognize(kind, request.get("pcm"))
    return {
        "type": kind,
        "text": text,
        "confidence": confidence,
        "words": words,
    }


def _write(payload):
    _protocol_out.write(json.dumps(payload, ensure_ascii=False) + "\n")
    _protocol_out.flush()


def _exit(_signum=None, _frame=None):
    try:
        _protocol_out.flush()
    except Exception:
        pass
    raise SystemExit(0)


def main():
    global _model_dir
    if len(sys.argv) < 2:
        sys.stderr.write("usage: hifz_worker.py <model-dir>\n")
        return 2
    _model_dir = sys.argv[1]

    for name in ("SIGTERM", "SIGINT", "SIGBREAK"):
        sig = getattr(signal, name, None)
        if sig is not None:
            try:
                signal.signal(sig, _exit)
            except (ValueError, OSError):
                pass

    if hasattr(sys.stdin, "reconfigure"):
        try:
            sys.stdin.reconfigure(encoding="utf-8")
        except Exception:
            pass

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request_id = None
        try:
            request = json.loads(line)
            if isinstance(request, dict):
                request_id = request.get("id")
            result = _handle(request)
            response = {"id": request_id}
            response.update(result)
            _write(response)
        except ModelUnavailable as exc:
            _write(
                {
                    "id": request_id,
                    "error": {"code": "model-unavailable", "message": str(exc)},
                }
            )
        except SystemExit:
            raise
        except Exception as exc:
            _write(
                {
                    "id": request_id,
                    "error": {"code": "worker-failed", "message": str(exc)},
                }
            )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    finally:
        try:
            _protocol_out.flush()
            _protocol_out.close()
        except Exception:
            pass
