# Karobar Faster Whisper service

This optional local service provides accurate server-side speech-to-text. The Laravel API proxies authenticated requests to it; the browser recognizer remains the fallback when this service is unavailable.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:WHISPER_MODEL = 'small'
$env:WHISPER_DEVICE = 'cpu'
$env:WHISPER_COMPUTE_TYPE = 'int8'
$env:WHISPER_SERVICE_TOKEN = 'change-this-secret'
uvicorn app:app --host 127.0.0.1 --port 8010
```

Configure Laravel without exposing the token to the browser:

```env
FASTER_WHISPER_URL=http://127.0.0.1:8010
FASTER_WHISPER_TOKEN=change-this-secret
```

For an NVIDIA GPU, use `WHISPER_DEVICE=cuda` and the matching CUDA/cuDNN runtime described by Faster-Whisper.
