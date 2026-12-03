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

export async function encode({ canvas, width, height, fps, bitrate, frames, draw, progress, cancelled }) {
  const { config, mux } = await pick(width, height, fps, bitrate);
  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: mux, width, height }, fastStart: 'in-memory' });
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
