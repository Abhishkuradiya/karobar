import os
from functools import lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile

import av
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from faster_whisper import WhisperModel
import faster_whisper.audio as faster_whisper_audio

# PyAV 19 removed the ``metadata_errors`` keyword that faster-whisper still
# passes while opening browser-recorded WebM files. Keep the service compatible
# with the installed PyAV version without changing the external API.
_av_open = av.open


def _compatible_av_open(input_file, *args, metadata_errors=None, **kwargs):
    return _av_open(input_file, *args, **kwargs)


faster_whisper_audio.av.open = _compatible_av_open

app = FastAPI(title="Karobar Faster Whisper Service")


@app.get("/")
def root():
    return {
        "service": "Karobar Faster Whisper",
        "status": "ok",
        "engine": "faster-whisper",
        "endpoints": {"health": "/health", "transcription": "POST /transcribe"},
    }


@lru_cache(maxsize=1)
def model():
    size = os.getenv("WHISPER_MODEL", "small")
    device = os.getenv("WHISPER_DEVICE", "cpu")
    compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
    return WhisperModel(size, device=device, compute_type=compute_type)


@app.get("/health")
def health():
    return {"status": "ok", "engine": "faster-whisper"}


@app.post("/transcribe")
async def transcribe(
    audio: UploadFile = File(...),
    language: str | None = Form(default=None),
    authorization: str | None = Header(default=None),
):
    expected = os.getenv("WHISPER_SERVICE_TOKEN", "")
    if expected and authorization != f"Bearer {expected}":
        raise HTTPException(status_code=401, detail="Unauthorized")

    suffix = Path(audio.filename or "audio.webm").suffix or ".webm"
    with NamedTemporaryFile(delete=False, suffix=suffix) as temporary:
        temporary.write(await audio.read())
        source = temporary.name
    try:
        segments, info = model().transcribe(
            source,
            language=language or None,
            beam_size=5,
            vad_filter=True,
            condition_on_previous_text=False,
        )
        text = " ".join(segment.text.strip() for segment in segments).strip()
        return {"text": text, "language": info.language, "language_probability": info.language_probability}
    finally:
        Path(source).unlink(missing_ok=True)
