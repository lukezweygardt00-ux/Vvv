// Finds body parts by bone-name keywords and writes Idle / Walk / Run cycles as keyframes.
import * as THREE from 'three';
import { setKey } from './anim.js';

export const PARTS = { hips: 'Hips', spine: 'Spine', head: 'Head', armL: 'Left upper arm', foreL: 'Left forearm', handL: 'Left hand', armR: 'Right upper arm', foreR: 'Right forearm', handR: 'Right hand', legL: 'Left thigh', shinL: 'Left shin', footL: 'Left foot', legR: 'Right thigh', shinR: 'Right shin', footR: 'Right foot' };

// "mixamorig:LeftForeArm", "Bip01_L_Forearm", "forearm.L", "armLowerLeft" -> words
function words(name) {
  return name.replace(/mixamorig\d*:?|bip0*\d*|^def[-_]|valvebiped/gi, '').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}
export function detect(bones) {
  const found = {};
  const put = (key, i) => { if (found[key] === undefined) found[key] = i; };
  bones.forEach((b, i) => {
    const w = words(b.name), all = w.join('');
    if (/thumb|index|middle|ring|pinky|finger|toe|twist|end|nub|ik|pole|target|ctrl/.test(w.join(' ').replace(/\b(\w*ring)\b/, '$1'))) return;
    const side = w.includes('l') || /left|izquierd|gauche|links/.test(all) ? 'L' : w.includes('r') || /right|derech|droit|rechts/.test(all) ? 'R' : '';
    if (!side) {
      if (/head|kopf|cabeza/.test(all)) put('head', i);
      else if (/hip|pelvis|waist/.test(all)) put('hips', i);
      else if (/spine|chest|torso|abdomen|body/.test(all)) put('spine', i);
      return;
    }
    if (/fore|lowerarm|armlower|elbow/.test(all)) put('fore' + side, i);
    else if (/hand|wrist/.test(all)) put('hand' + side, i);
    else if (/shoulder|clav|collar/.test(all)) return;
    else if (/arm/.test(all)) put('arm' + side, i);
    else if (/shin|calf|lowerleg|leglower|knee/.test(all)) put('shin' + side, i);
    else if (/foot|ankle/.test(all)) put('foot' + side, i);
    else if (/thigh|upleg|upperleg|legupper|hip/.test(all)) put('leg' + side, i);
    else if (/leg/.test(all)) put(found['leg' + side] === undefined ? 'leg' + side : 'shin' + side, i);
  });
  return found;
}

export const MOTIONS = { Idle: { cycle: 3, speed: 0 }, Walk: { cycle: 1.1, speed: 1.2 }, Run: { cycle: 0.7, speed: 3.2 } };

// Joint angles for one moment of a cycle (p from 0 to 1).
function gait(kind, p) {
  const s = Math.sin(p * Math.PI * 2), c = Math.cos(p * Math.PI * 2);
  if (kind === 'Idle') return { thighL: 0, thighR: 0, kneeL: 0, kneeR: 0, swingL: s * 0.03, swingR: s * 0.03, elbow: 0.18 + s * 0.04, out: 0.16 + s * 0.02, lean: s * 0.025, twist: 0, nod: -s * 0.02, bob: s * 0.008 };
  const run = kind === 'Run';
  return {
    thighL: s * (run ? 0.8 : 0.45), thighR: -s * (run ? 0.8 : 0.45),
    // The knee bends most while the leg swings forward.
    kneeL: 0.08 + Math.max(0, c) * (run ? 1.6 : 0.9), kneeR: 0.08 + Math.max(0, -c) * (run ? 1.6 : 0.9),
    swingL: -s * (run ? 0.8 : 0.35), swingR: s * (run ? 0.8 : 0.35), elbow: run ? 1.5 : 0.3, out: 0.14,
    lean: run ? 0.22 : 0.05, twist: s * (run ? 0.14 : 0.08), nod: 0, bob: Math.abs(c) * (run ? 0.12 : 0.045) - (run ? 0.05 : 0.025)
  };
}
// Rotate a bone by a world-space rotation, whatever its local axes are.
function turn(bone, q) {
  const parent = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.premultiply(parent.clone().invert().multiply(q).multiply(parent));
  bone.updateMatrixWorld(true);
}
function aim(bone, child, dir) {
  if (!bone || !child) return;
  const now = child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
  turn(bone, new THREE.Quaternion().setFromUnitVectors(now, dir.normalize()));
}

// Returns false when no limbs were recognised.
export function writeMotion(tracks, it, parts, kind, { start, seconds, fps, travel }) {
  const m = MOTIONS[kind], bone = k => it.bones[parts[k]];
  const used = Object.keys(PARTS).filter(k => bone(k));
  if (!used.length) return false;
  const pose = it.bones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  const home = it.object.position.clone(), facing = it.object.quaternion.clone();
  const frames = Math.max(2, Math.round(seconds * fps)), step = Math.max(1, Math.round(m.cycle * fps / 12));
  const dir = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(facing);
  const about = (x, y, z, a) => new THREE.Quaternion().setFromAxisAngle(dir(x, y, z), a);
  // Old keys on these properties inside the range would fight the new cycle.
  const channels = [...used.map(k => `b|${it.id}|${parts[k]}|quaternion`), `m|${it.id}|position`];
  for (const c of channels) if (tracks[c]) { tracks[c] = tracks[c].filter(k => k.f < start || k.f > start + frames); if (!tracks[c].length) delete tracks[c]; }
  const list = [];
  for (let n = 0; n < frames; n += step) list.push(n);
  list.push(frames);
  for (const n of list) {
    const t = n / fps, g = gait(kind, (t / m.cycle) % 1);
    it.rest.forEach(([p, q, s], i) => { it.bones[i].position.copy(p); it.bones[i].quaternion.copy(q); it.bones[i].scale.copy(s); });
    it.object.updateMatrixWorld(true);
    if (bone('spine')) { turn(bone('spine'), about(1, 0, 0, g.lean)); turn(bone('spine'), about(0, 1, 0, g.twist)); }
    if (bone('head')) { turn(bone('head'), about(0, 1, 0, -g.twist)); turn(bone('head'), about(1, 0, 0, g.nod - g.lean * 0.6)); }
    for (const [side, x] of [['L', 1], ['R', -1]]) {
      const child = (k, next) => bone(next + side) || bone(k + side)?.children.find(c => c.isBone);
      const swing = g['swing' + side], thigh = g['thigh' + side], knee = g['knee' + side];
      aim(bone('arm' + side), child('arm', 'fore'), dir(x * g.out, -Math.cos(swing), Math.sin(swing)));
      aim(bone('fore' + side), child('fore', 'hand'), dir(x * g.out * 0.5, -Math.cos(swing + g.elbow), Math.sin(swing + g.elbow)));
      aim(bone('leg' + side), child('leg', 'shin'), dir(0, -Math.cos(thigh), Math.sin(thigh)));
      aim(bone('shin' + side), child('shin', 'foot'), dir(0, -Math.cos(thigh - knee), Math.sin(thigh - knee)));
    }
    for (const k of used) setKey(tracks, `b|${it.id}|${parts[k]}|quaternion`, start + n, bone(k).quaternion.toArray());
    const at = home.clone().add(dir(0, 0, travel ? m.speed * t : 0));
    at.y += g.bob * it.object.scale.y;
    setKey(tracks, `m|${it.id}|position`, start + n, at.toArray());
  }
  pose.forEach(([p, q, s], i) => { it.bones[i].position.copy(p); it.bones[i].quaternion.copy(q); it.bones[i].scale.copy(s); });
  it.object.position.copy(home);
  return true;
}
