import { transliterateHindi } from './hindiTransliteration';

export function createBrowserSpeechRecognition({
  onTranscript,
  onStopping,
  onError,
  onEnd,
  continuous = false,
}) {
  if (typeof window === 'undefined') return null;
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return null;

  const recognition = new SpeechRecognition();
  const instanceId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  let transcript = '';
  let finished = false;
  let failed = false;
  let aborted = false;

  recognition.continuous = continuous;
  recognition.interimResults = true;
  recognition.lang = navigator.language || 'en-IN';

  recognition.onresult = (event) => {
    const parts = [];
    for (let index = 0; index < event.results.length; index += 1) {
      parts.push(event.results[index][0].transcript);
    }
    transcript = transliterateHindi(parts.join(' ').trim());
    if (transcript) onTranscript?.(transcript);
  };

  recognition.onerror = (event) => {
    if (finished || aborted) return;
    if (event.error === 'no-speech') return;
    if (event.error === 'aborted') return;

    failed = true;
    const messages = {
      'not-allowed': 'not-allowed',
      'service-not-allowed': 'not-allowed',
      'audio-capture': 'Could not access the microphone. Check your microphone and try again.',
      network: 'Browser speech recognition is unavailable. Please try again.',
      'language-not-supported': 'Speech recognition does not support the browser language.',
    };
    onError?.(messages[event.error] || event.error || 'Voice input stopped. Please try again.');
  };

  recognition.onend = () => {
    if (finished) return;
    finished = true;
    if (!failed && !aborted) onEnd?.(transcript);
  };

  return {
    id: instanceId,
    is: (id) => id === instanceId,
    start: () => recognition.start(),
    stop: () => {
      if (finished || aborted) return false;
      onStopping?.();
      try {
        recognition.stop();
        return true;
      } catch {
        failed = true;
        onError?.('stop-failed');
        return false;
      }
    },
    abort: () => {
      if (finished || aborted) return;
      aborted = true;
      try {
        recognition.abort();
      } catch {
        // The browser may already have ended the recognition session.
      }
    },
  };
}
