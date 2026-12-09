import api from './axios';

export async function mapVoiceFormFields(transcript, fields) {
  const { data } = await api.post('/ai-accountant/voice-fill', { transcript, fields });
  return data.values || {};
}
