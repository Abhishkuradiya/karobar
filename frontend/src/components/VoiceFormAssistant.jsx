import { useEffect, useRef, useState } from 'react';
import { transcribeAudio } from '../api/voice';
import { monitorSpeechEnd } from '../utils/voiceSilence';

function writeValue(element, value) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function fillTarget(target, text, setMessage) {
  if (target.tagName === 'SELECT') {
    const lower = text.toLowerCase();
    const match = Array.from(target.options).find((option) => option.text.toLowerCase().includes(lower) || lower.includes(option.text.toLowerCase()));
    if (!match) { setMessage(`No option matched "${text}".`); return; }
    writeValue(target, match.value);
  } else writeValue(target, text);
  setMessage(`Filled ${target.name || 'field'} with "${text}". Review before saving.`);
}

function browserRecognition(target, setListening, setMessage) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { setMessage('Voice input is not available. Please type instead.'); return null; }
  const recognition = new SpeechRecognition();
  recognition.lang = 'en-IN'; recognition.continuous = false; recognition.interimResults = false; recognition.maxAlternatives = 3;
  recognition.onresult = (event) => { const text = Array.from(event.results).map((result) => result[0].transcript).join(' ').trim(); if (text) fillTarget(target, text, setMessage); };
  recognition.onerror = () => setMessage('Voice input stopped. Please try again or type instead.');
  recognition.onend = () => setListening(false);
  try { recognition.start(); setListening(true); setMessage(`Listening for ${target.name || 'this field'}...`); return recognition; } catch { setMessage('Could not start voice input. Please try again.'); return null; }
}

export default function VoiceFormAssistant({ formRef, formSelector, label = 'Fill by voice' }) {
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('Focus any field, then speak to fill it.');
  const recognitionRef = useRef(null);
  const recorderRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const silenceMonitorRef = useRef(null);
  const lastFieldRef = useRef(null);
  useEffect(() => () => { window.clearTimeout(recordingTimerRef.current); silenceMonitorRef.current?.(); recognitionRef.current?.stop(); recorderRef.current?.stop(); }, []);
  useEffect(() => {
    const rememberField = (event) => { const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null); if (form && form.contains(event.target) && event.target.matches('input, textarea, select')) lastFieldRef.current = event.target; };
    document.addEventListener('focusin', rememberField);
    return () => document.removeEventListener('focusin', rememberField);
  }, [formRef, formSelector]);

  const start = () => {
    if (listening) { window.clearTimeout(recordingTimerRef.current); silenceMonitorRef.current?.(); recognitionRef.current?.stop(); recorderRef.current?.stop(); return; }
    const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null);
    const target = lastFieldRef.current || form?.querySelector('input:not([type="hidden"]), textarea, select');
    if (!target) { setMessage('Focus a field first, then tap the microphone.'); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { recognitionRef.current = browserRecognition(target, setListening, setMessage); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks = [];
      recorderRef.current = recorder;
      recorder.onstart = () => { setListening(true); setMessage(`Listening for ${target.name || 'this field'}...`); };
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        window.clearTimeout(recordingTimerRef.current);
        silenceMonitorRef.current?.();
        stream.getTracks().forEach((track) => track.stop()); setListening(false);
        try { const result = await transcribeAudio(new Blob(chunks, { type: recorder.mimeType }), 'en'); if (result.text?.trim()) fillTarget(target, result.text, setMessage); else setMessage('No speech was detected. Please try again.'); }
        catch { setMessage('Voice transcription failed. Please try again or type instead.'); }
      };
      recorder.start();
      silenceMonitorRef.current = monitorSpeechEnd(stream, () => { if (recorder.state === 'recording') recorder.stop(); });
      recordingTimerRef.current = window.setTimeout(() => {
        if (recorder.state === 'recording') {
          setMessage('Processing your voice input…');
          recorder.stop();
        }
      }, 10000);
    }).catch(() => { recognitionRef.current = browserRecognition(target, setListening, setMessage); });
  };
  const review = () => { const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null); setMessage(form?.reportValidity() ? 'All required fields look valid. Review the totals, then save.' : 'Please complete the highlighted required fields before saving.'); };
  return <div className="voice-form-assistant"><button type="button" className={`voice-form-button${listening ? ' is-listening' : ''}`} onClick={start} aria-pressed={listening}><i className="bx bx-microphone" /> {listening ? 'Listening...' : label}</button><button type="button" className="voice-review-button" onClick={review}>Review form</button><small aria-live="polite">{message}</small></div>;
}

export function VoiceCommandButton({ onCommand, label = 'Open by voice' }) {
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState('');
  const recorderRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const silenceMonitorRef = useRef(null);
  useEffect(() => () => { window.clearTimeout(recordingTimerRef.current); silenceMonitorRef.current?.(); recorderRef.current?.stop(); }, []);
  const browserCommandFallback = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) { setStatus('Voice input is unavailable in this browser.'); return; }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN'; recognition.continuous = false; recognition.interimResults = false;
    recognition.onresult = (event) => { const text = Array.from(event.results).map((result) => result[0].transcript).join(' ').trim(); if (text) onCommand(text); };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => { setListening(false); setStatus('Voice input stopped. Please try again.'); };
    try { setStatus(''); recognition.start(); setListening(true); } catch { setListening(false); setStatus('Could not start voice input.'); }
  };
  const start = () => {
    if (listening) { window.clearTimeout(recordingTimerRef.current); silenceMonitorRef.current?.(); recorderRef.current?.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { browserCommandFallback(); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType }); const chunks = []; recorderRef.current = recorder;
      recorder.onstart = () => { setStatus(''); setListening(true); }; recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => { window.clearTimeout(recordingTimerRef.current); silenceMonitorRef.current?.(); stream.getTracks().forEach((track) => track.stop()); setListening(false); setStatus('Processing voice...'); try { const result = await transcribeAudio(new Blob(chunks, { type: recorder.mimeType }), null); if (result.text?.trim()) { setStatus(''); onCommand(result.text); } else setStatus('No speech detected. Please try again.'); } catch { setStatus('Transcription service unavailable. Please try again.'); browserCommandFallback(); } };
      recorder.start();
      silenceMonitorRef.current = monitorSpeechEnd(stream, () => { if (recorder.state === 'recording') recorder.stop(); });
      recordingTimerRef.current = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 10000);
    }).catch(() => browserCommandFallback());
  };
  return <><button type="button" className={`voice-command-button${listening ? ' is-listening' : ''}`} onClick={start} aria-pressed={listening} title={status || 'Say what you want to open'}><i className="bx bx-microphone" /> {listening ? 'Listening...' : label}</button>{status && <small className="voice-command-status" aria-live="polite">{status}</small>}</>;
}
