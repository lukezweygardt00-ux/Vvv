// Frame-exact MP4 encoding with WebCodecs.
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

async function pick(width, height, fps, bitrate) {
  if (!window.VideoEncoder) throw new Error('This device cannot encode video. Update Android System WebView.');
  for (const [codec, mux] of [['avc1.640033', 'avc'], ['avc1.42003e', 'avc'], ['avc1.42001f', 'avc'], ['vp09.00.40.08', 'vp9']]) {
    const config = { codec, width, height, framerate: fps, bitrate };
    if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, mux };
  }
  throw new Error('No MP4 video encoder is available at this resolution. Try a lower one.');
}

async function pickAudio() {
  if (!window.AudioEncoder) return null;
  for (const [codec, mux] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
    const config = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 };
    if ((await AudioEncoder.isConfigSupported(config)).supported) return { config, mux };
  }
  return null;
}

async function writeAudio(muxer, config, buffer) {
  let error = null;
  const encoder = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => { error = e; } });
  encoder.configure(config);
  for (let at = 0; at < buffer.length; at += 4800) {
    const n = Math.min(4800, buffer.length - at), data = new Float32Array(n * 2);
    data.set(buffer.getChannelData(0).subarray(at, at + n), 0);
    data.set(buffer.getChannelData(1).subarray(at, at + n), n);
    const chunk = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(at / 48000 * 1e6), data });
    encoder.encode(chunk);
    chunk.close();
  }
  await encoder.flush();
  encoder.close();
  if (error) throw error;
}

export async function encode({ canvas, width, height, fps, bitrate, frames, audio, draw, progress, cancelled }) {
  const { config, mux } = await pick(width, height, fps, bitrate);
  const sound = audio && await pickAudio();
  if (audio && !sound) throw new Error('This device cannot encode audio. Remove the sounds to export a silent video.');
  const muxer = new Muxer({
    target: new ArrayBufferTarget(), video: { codec: mux, width, height }, fastStart: 'in-memory',
    ...(sound && { audio: { codec: sound.mux, sampleRate: 48000, numberOfChannels: 2 } })
  });
  let error = null;
  const encoder = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { error = e; } });
  encoder.configure(config);
  try {
    for (let i = 0; i < frames; i++) {
      if (cancelled()) return null;
      if (error) throw error;
      draw(i);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      progress((i + 1) / frames);
      do await new Promise(r => setTimeout(r)); while (encoder.encodeQueueSize > 4 && !error);
    }
    await encoder.flush();
    if (error) throw error;
    if (sound) await writeAudio(muxer, sound.config, audio);
    muxer.finalize();
    return new Blob([muxer.target.buffer], { type: 'video/mp4' });
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

export async function deliver(blob, name) {
  const file = name.replace(/[^\w -]+/g, '_') + '.mp4';
  if (!Capacitor.isNativePlatform()) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file;
    a.click();
    return;
  }
  // Write in pieces so large videos do not exhaust the bridge.
  const step = 3 * 256 * 1024;
  for (let at = 0; at < blob.size; at += step) {
    const data = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob.slice(at, at + step)); });
    await Filesystem[at ? 'appendFile' : 'writeFile']({ path: file, data, directory: Directory.Cache });
  }
  const { uri } = await Filesystem.getUri({ path: file, directory: Directory.Cache });
  await Share.share({ title: file, files: [uri] }).catch(() => {});
}
