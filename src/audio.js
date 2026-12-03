// Sound effects: built-in synthesised sounds, timeline playback and the export mix.
const RATE = 48000;
let ctx = null;
export const context = () => (ctx ||= new AudioContext());
export const decode = async blob => context().decodeAudioData(await blob.arrayBuffer());

// Small original sounds generated from maths, so no audio files need to ship with the app.
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const tone = (t, f) => Math.sin(2 * Math.PI * f * t);
export const BUILTIN = {
  Whoosh: [0.7, (t, d, s) => { s.y += (rnd() - s.y) * (0.02 + 0.3 * Math.sin(Math.PI * t / d)); return s.y * Math.sin(Math.PI * t / d) * 1.5; }],
  Pop: [0.15, t => tone(t, 500 - 1500 * t) * Math.exp(-35 * t)],
  Hit: [0.35, t => (tone(t, 120 - 150 * t) + rnd() * Math.exp(-40 * t)) * Math.exp(-12 * t) * 0.7],
  Boom: [1.4, (t, d, s) => { s.y += (rnd() - s.y) * 0.015; return (tone(t, 55 - 15 * t) * 0.6 + s.y * 3) * Math.exp(-3.5 * t); }],
  Beep: [0.25, (t, d) => tone(t, 880) * Math.min(1, t * 100, (d - t) * 100) * 0.5],
  Jump: [0.3, (t, d) => tone(t, 250 + 900 * t) * (1 - t / d) * 0.6],
  Sparkle: [0.8, t => (tone(t, 1568) + tone(t, 2093) * (t > 0.1) + tone(t, 2637) * (t > 0.2)) * Math.exp(-4 * t) * 0.25]
};
export function builtin(name) {
  const [duration, fn] = BUILTIN[name];
  const n = Math.round(duration * RATE), pcm = new DataView(new ArrayBuffer(44 + n * 2)), state = { y: 0 };
  const text = (at, s) => [...s].forEach((c, i) => pcm.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); pcm.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  [[16, 16, 4], [20, 1, 2], [22, 1, 2], [24, RATE, 4], [28, RATE * 2, 4], [32, 2, 2], [34, 16, 2]].forEach(([at, v, size]) => pcm[size === 4 ? 'setUint32' : 'setUint16'](at, v, true));
  text(36, 'data'); pcm.setUint32(40, n * 2, true);
  seed = 1;
  for (let i = 0; i < n; i++) pcm.setInt16(44 + i * 2, Math.max(-1, Math.min(1, fn(i / RATE, duration, state))) * 32767, true);
  return new Blob([pcm.buffer], { type: 'audio/wav' });
}

// Schedule every sound that is audible at or after `from` seconds.
function schedule(audio, sounds, buffers, from, length) {
  const sources = [];
  for (const s of sounds) {
    const buffer = buffers.get(s.asset);
    if (!buffer || s.start >= length || s.start + buffer.duration <= from) continue;
    const source = audio.createBufferSource(), gain = audio.createGain();
    source.buffer = buffer;
    gain.gain.value = s.volume;
    source.connect(gain).connect(audio.destination);
    const offset = Math.max(0, from - s.start);
    source.start(audio.currentTime + Math.max(0, s.start - from), offset, Math.min(buffer.duration - offset, length - Math.max(from, s.start)));
    sources.push(source);
  }
  return sources;
}
let playing = [];
export function stop() { playing.forEach(s => s.stop()); playing = []; }
export function start(sounds, buffers, from, length) {
  stop();
  if (!sounds.length) return;
  context().resume();
  playing = schedule(context(), sounds, buffers, from, length);
}
export async function mix(sounds, buffers, length) {
  if (!sounds.some(s => s.start < length && s.volume > 0)) return null;
  const offline = new OfflineAudioContext(2, Math.ceil(length * RATE), RATE);
  schedule(offline, sounds, buffers, 0, length);
  return offline.startRendering();
}
