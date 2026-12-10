import { transliterateHindi } from './hindiTransliteration.js';

export function normalizeSpeechText(value) {
  let text = String(value || '')
    .replace(/\[[\w-]+\]/g, ' ')
    .replace(/\b(?:noise|background noise|inaudible)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Speech recognition commonly confuses the spoken letter "A" with "8".
  // Inside repetition phrases, prefer the letter meaning for GSTIN/UDYAM.
  text = text
    .replace(/\b(triple|double|twice|thrice)\s+8\b/gi, '$1 A')
    .replace(/\b(4|four|5|five)\s+(times?|time|baar)\s+8\b/gi, '$1 $2 A')
    .replace(/\b8\s+(4|four|5|five)\s+(times?|time|baar)\b/gi, 'A $1 $2')
    .replace(/fortimes?([a-z])/gi, (_match, letter) => `four times ${letter}`)
    .replace(/fivetimes?([a-z])/gi, (_match, letter) => `five times ${letter}`)
    .replace(/fourtime([a-z])/gi, (_match, letter) => `four times ${letter}`)
    .replace(/triple\s+([aeiou])\b/gi, 'triple $1');

  return transliterateHindi(text);
}

export function mergeTranscriptSegments(parts) {
  let merged = '';
  for (const rawPart of parts || []) {
    const part = normalizeSpeechText(rawPart);
    if (!part) continue;
    if (!merged) {
      merged = part;
      continue;
    }

    const left = merged.toLocaleLowerCase();
    const right = part.toLocaleLowerCase();
    if (left === right || left.endsWith(right) || right.startsWith(left)) {
      merged = left.endsWith(right) ? merged : part;
      continue;
    }

    let overlap = 0;
    const maxOverlap = Math.min(merged.length, part.length);
    for (let length = maxOverlap; length > 2; length -= 1) {
      if (merged.slice(-length).toLocaleLowerCase() === part.slice(0, length).toLocaleLowerCase()) {
        overlap = length;
        break;
      }
    }
    merged = `${merged}${overlap ? part.slice(overlap) : ` ${part}`}`;
  }
  return normalizeSpeechText(merged);
}

function chooseResultAlternative(result) {
  if (!result || typeof result.length !== 'number') return null;
  let chosen = result[0];
  let chosenScore = 0;
  for (let index = 0; index < result.length; index += 1) {
    const transcript = normalizeSpeechText(result[index]?.transcript);
    let score = Number(result[index]?.confidence ?? 0);
    if (/\b(?:double|triple|twice|thrice|times?|time|baar)\b/i.test(transcript)) score += 2;
    if (/\b(?:A|aye|eight)\b/i.test(transcript)) score += 0.5;
    if (score > chosenScore) {
      chosen = result[index];
      chosenScore = score;
    }
  }
  return chosen;
}

export function createBrowserSpeechRecognition({
  onTranscript,
  onStopping,
  onError,
  onEnd,
  continuous = false,
  lang,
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
  let stopped = false;
  let restartTimer = null;
  const finalSegments = new Map();
  let interimText = '';

  recognition.continuous = continuous;
  recognition.interimResults = true;
  recognition.lang = lang || 'en-IN';
  recognition.maxAlternatives = 3;

  recognition.onresult = (event) => {
    interimText = '';
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const alternative = chooseResultAlternative(result);
      const confidence = Number(alternative?.confidence ?? 1);
      const spoken = normalizeSpeechText(alternative?.transcript);
      if (!spoken) continue;
      if (confidence < 0.15 && /^(?:noise|inaudible|background)$/i.test(spoken)) continue;

      if (result.isFinal) {
        finalSegments.set(index, spoken);
      } else {
        interimText = mergeTranscriptSegments([interimText, spoken]);
      }
    }

    const finalText = mergeTranscriptSegments([...finalSegments.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, part]) => part));
    transcript = mergeTranscriptSegments([finalText, interimText]);
    if (transcript) onTranscript?.(transcript);
  };

  recognition.onerror = (event) => {
    if (finished || aborted) return;
    if (event.error === 'no-speech') return;
    if (event.error === 'aborted') return;

    if (event.error === 'no-speech') return;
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
    if (finished || aborted) return;
    if (continuous && !stopped && !failed) {
      window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(() => {
        if (finished || stopped || aborted) return;
        try {
          recognition.start();
        } catch {
          onError?.('stop-failed');
        }
      }, 120);
      return;
    }
    finished = true;
    if (!failed) onEnd?.(transcript);
  };

  return {
    id: instanceId,
    is: (id) => id === instanceId,
    start: () => recognition.start(),
    stop: () => {
      if (finished || aborted) return false;
      stopped = true;
      window.clearTimeout(restartTimer);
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
