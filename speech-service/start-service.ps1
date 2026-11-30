$ErrorActionPreference = 'Stop'

$env:WHISPER_MODEL = 'small'
$env:WHISPER_DEVICE = 'cpu'
$env:WHISPER_COMPUTE_TYPE = 'int8'
$env:WHISPER_SERVICE_TOKEN = 'change-this-secret'

Set-Location $PSScriptRoot
& (Join-Path $PSScriptRoot '.venv\Scripts\python.exe') -m uvicorn app:app --host 127.0.0.1 --port 8010
