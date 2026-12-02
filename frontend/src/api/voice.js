import api from './axios';

export async function transcribeAudio(blob, language = 'en') {
  const form = new FormData();
  form.append('audio', blob, `karobar-voice.${blob.type.includes('ogg') ? 'ogg' : 'webm'}`);
  if (language) form.append('language', language);
  // Let Axios/browser add the multipart boundary automatically.
  const { data } = await api.post('/voice/transcribe', form, {
    timeout: 95000,
  });
  return data;
}
