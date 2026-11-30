import { useEffect, useRef, useState } from 'react';

function writeValue(element, value) {
  const prototype = element instanceof HTMLSelectElement
    ? HTMLSelectElement.prototype
    : element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

export default function VoiceFormAssistant({ formRef, formSelector, label = 'Fill by voice', className = '' }) {
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('Focus any field, then speak to fill it.');
  const recognitionRef = useRef(null);
  const lastFieldRef = useRef(null);
  useEffect(() => () => recognitionRef.current?.stop(), []);

  useEffect(() => {
    const rememberField = (event) => {
      const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null);
      if (form && form.contains(event.target) && event.target.matches('input, textarea, select')) lastFieldRef.current = event.target;
    };
    document.addEventListener('focusin', rememberField);
    return () => document.removeEventListener('focusin', rememberField);
  }, [formRef, formSelector]);
  const start = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) { setMessage('Voice input is not supported in this browser.'); return; }
    if (listening) { recognitionRef.current?.stop(); return; }
    const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null);
    const target = lastFieldRef.current || form?.querySelector('input:not([type="hidden"]), textarea, select');
    if (!target) { setMessage('Focus a field first, then tap the microphone.'); return; }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN'; recognition.continuous = false; recognition.interimResults = false; recognition.maxAlternatives = 3;
    recognition.onstart = () => { setListening(true); setMessage(`Listening for ${target.name || 'this field'}…`); };
    recognition.onresult = (event) => {
      const text = Array.from(event.results).map((result) => result[0].transcript).join(' ').trim();
      if (!text) return;
      if (target.tagName === 'SELECT') {
        const match = Array.from(target.options).find((option) => option.text.toLowerCase().includes(text.toLowerCase()) || text.toLowerCase().includes(option.text.toLowerCase()));
        if (match) writeValue(target, match.value); else setMessage(`No option matched “${text}”.`);
      } else writeValue(target, text);
      setMessage(`Filled ${target.name || 'field'} with “${text}”. Review before saving.`);
    };
    recognition.onerror = (event) => { setListening(false); if (event.error !== 'no-speech' && event.error !== 'aborted') setMessage('Voice input stopped. Please try again.'); };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    try { recognition.start(); } catch { setListening(false); setMessage('Could not start voice input. Please try again.'); }
  };
  const review = () => {
    const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null);
    if (form?.reportValidity()) setMessage('All required fields look valid. Review the totals, then save.');
    else setMessage('Please complete the highlighted required fields before saving.');
  };
  return <div className="voice-form-assistant"><button type="button" className={`voice-form-button${listening ? ' is-listening' : ''}`} onClick={start} aria-pressed={listening}><i className="bx bx-microphone" /> {listening ? 'Listening…' : label}</button><button type="button" className="voice-review-button" onClick={review}>Review form</button><small aria-live="polite">{message}</small></div>;
}

export function VoiceCommandButton({ onCommand, label = 'Open by voice' }) {
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef(null);
  useEffect(() => () => recognitionRef.current?.stop(), []);

  const start = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    if (listening) { recognitionRef.current?.stop(); return; }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onstart = () => setListening(true);
    recognition.onresult = (event) => {
      const text = Array.from(event.results).map((result) => result[0].transcript).join(' ').trim();
      if (text) onCommand(text);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognitionRef.current = recognition;
    try { recognition.start(); } catch { setListening(false); }
  };

  return <button type="button" className={`voice-command-button${listening ? ' is-listening' : ''}`} onClick={start} aria-pressed={listening} title="Say new sale, new purchase, new expense, or add product"><i className="bx bx-microphone" /> {listening ? 'Listening…' : label}</button>;
}
