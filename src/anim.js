// Keyframes: tracks[channel] = [{f, v:[numbers], e:ease, b:[x1,y1,x2,y2]}] sorted by frame.
// A key's ease shapes the segment that starts at it.
import { Quaternion } from 'three';
export const EASES = {
  linear: [0, 0, 1, 1], 'ease in': [0.42, 0, 1, 1], 'ease out': [0, 0, 0.58, 1],
  'ease in-out': [0.42, 0, 0.58, 1], smooth: [0.25, 0.1, 0.25, 1], custom: [0.7, 0, 0.3, 1]
};
export function bezier([x1, y1, x2, y2], x) {
  const at = (a, b, t) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (at(x1, x2, m) < x) lo = m; else hi = m; }
  return at(y1, y2, (lo + hi) / 2);
}
export function sample(keys, f, step) {
  if (f <= keys[0].f) return keys[0].v;
  let i = keys.length - 1;
  if (f >= keys[i].f) return keys[i].v;
  while (keys[i].f > f) i--;
  const a = keys[i], z = keys[i + 1];
  if (step) return a.v;
  const t = bezier(a.b || EASES[a.e] || EASES.linear, (f - a.f) / (z.f - a.f));
  if (a.v.length === 4) return new Quaternion().fromArray(a.v).slerp(new Quaternion().fromArray(z.v), t).toArray();
  return a.v.map((v, j) => v + (z.v[j] - v) * t);
}
export function setKey(tracks, ch, f, v) {
  const keys = tracks[ch] ||= [];
  const old = keys.find(k => k.f === f);
  if (old) old.v = v;
  else { keys.push({ f, v, e: 'linear' }); keys.sort((a, b) => a.f - b.f); }
}
export function removeKey(tracks, ch, f) {
  if (!tracks[ch]) return;
  tracks[ch] = tracks[ch].filter(k => k.f !== f);
  if (!tracks[ch].length) delete tracks[ch];
}
