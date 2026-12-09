import api from './axios';

/**
 * Send every navigation request to the server-side Claude router. There is no
 * browser phrase list here: the model receives the complete transcript and
 * understands English, Hindi, Hinglish, incomplete grammar, and local speech.
 */
export async function resolveVoiceCommand(transcript, pageContext = null) {
  const value = String(transcript || '').trim();
  if (!value) return { intent: 'unknown', reference: null, text: '', search: '', filters: [], clear: false };

  const { data } = await api.post('/voice/command', {
    transcript: value,
    ...(pageContext ? { page_context: pageContext } : {}),
  });
  return {
    intent: data?.intent || 'unknown',
    reference: data?.reference || null,
    text: data?.text || value,
    search: data?.search || '',
    filters: Array.isArray(data?.filters) ? data.filters : [],
    clear: Boolean(data?.clear),
  };
}
