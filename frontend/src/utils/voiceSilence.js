export function monitorSpeechEnd(stream, onSpeechEnd, { maxDuration = 10000, silenceDuration = 1200 } = {}) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return () => {};

  const context = new AudioContextClass();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  const startedAt = Date.now();
  let heardSpeech = false;
  let lastLoudAt = startedAt;
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    window.clearInterval(timer);
    source.disconnect();
    analyser.disconnect();
    context.close().catch(() => {});
    onSpeechEnd();
  };

  const timer = window.setInterval(() => {
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) {
      const normalized = (sample - 128) / 128;
      sum += normalized * normalized;
    }
    const rms = Math.sqrt(sum / samples.length);
    if (rms > 0.025) {
      heardSpeech = true;
      lastLoudAt = Date.now();
    }
    if ((heardSpeech && Date.now() - lastLoudAt >= silenceDuration) || Date.now() - startedAt >= maxDuration) finish();
  }, 100);

  return () => {
    if (finished) return;
    finished = true;
    window.clearInterval(timer);
    source.disconnect();
    analyser.disconnect();
    context.close().catch(() => {});
  };
}
