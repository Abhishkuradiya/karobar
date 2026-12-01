<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;

class VoiceTranscriptionController extends Controller
{
    public function transcribe(Request $request): JsonResponse
    {
        $data = $request->validate([
            'audio' => ['required', 'file', 'mimes:webm,ogg,wav,mp3,m4a,mp4', 'max:10240'],
            'language' => ['nullable', 'in:en,hi'],
        ]);

        $url = trim((string) config('services.faster_whisper.url'));
        if ($url === '') {
            return response()->json(['message' => 'Whisper transcription is not configured on the server.'], 503);
        }

        $file = $data['audio'];
        $requestBuilder = Http::timeout(90)->acceptJson();
        $token = trim((string) config('services.faster_whisper.token'));
        if ($token !== '') {
            $requestBuilder = $requestBuilder->withToken($token);
        }

        try {
            $response = $requestBuilder
                ->attach('audio', fopen($file->getRealPath(), 'r'), $file->getClientOriginalName())
                ->post(rtrim($url, '/').'/transcribe', [
                    'language' => $data['language'] ?? null,
                ]);
        } catch (\Throwable $exception) {
            report($exception);
            return response()->json(['message' => 'Whisper transcription service is unavailable.'], 503);
        }

        if ($response->failed()) {
            return response()->json(['message' => 'Whisper transcription failed.'], 502);
        }

        $text = trim((string) $response->json('text', ''));
        if ($text === '') {
            return response()->json(['message' => 'No speech was detected.'], 422);
        }

        return response()->json([
            'text' => $text,
            'language' => $response->json('language'),
            'engine' => 'faster-whisper',
        ]);
    }
}
