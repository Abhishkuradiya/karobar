import api from './axios';

export async function transcribeAudio(blob, language = 'en') {
  const form = new FormData();
  form.append('audio', blob, `karobar-voice.${blob.type.includes('ogg') ? 'ogg' : 'webm'}`);
  if (language) form.append('language', language);
  const { data } = await api.post('/voice/transcribe', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 95000,
  });
  return data;
}
