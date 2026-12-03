// Movie maker: a rule-based "director" that runs on the device. It reads move words from the
// request, finds limbs by bone name, and writes poses, camera shots and sounds.
import * as THREE from 'three';
import { setKey } from './anim.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Y = V(0, 1, 0);
const WORDS = [['dance', /danc|party|groov/], ['wave', /wav|hello|\bhi\b|greet/], ['run', /\brun|chase|race/], ['walk', /walk|go to|come|enter|arrive/],
  ['jump', /jump|hop|leap/], ['spin', /spin|turn|twirl/], ['bow', /\bbow|thank/], ['cheer', /cheer|celebrat|\bwin|happy/], ['nod', /\bnod|agree|\byes\b/], ['punch', /punch|fight|battle|box/]];

export function limbs(bones) {
  const out = {};
  for (const b of bones) {
    const raw = b.name.replace(/mixamorig:?/i, '');
    const n = raw.toLowerCase();
    const side = /left/.test(n) || /(^|[_. -])l($|[_. -])/.test(n) ? 'L' : /right/.test(n) || /(^|[_. -])r($|[_. -])/.test(n) ? 'R' : '';
    let part = null;
    if (/thumb|index|middle|ring|pinky|finger|toe|twist|_end|ik/.test(n)) continue;
    if (side) {
      if (/fore.?arm|lower.?arm|elbow/.test(n)) part = 'fore';
      else if (/hand|wrist/.test(n)) part = 'hand';
      else if (/arm/.test(n) && !/shoulder|clav|armature/.test(n)) part = 'arm';
      else if (/shin|calf|lower.?leg|knee/.test(n)) part = 'shin';
      else if (/up.?leg|upper.?leg|thigh/.test(n)) part = 'leg';
      else if (/leg/.test(n)) part = out['leg' + side] ? 'shin' : 'leg';
      else if (/foot|ankle/.test(n)) part = 'foot';
    } else if (/head/.test(n)) part = 'head';
    else if (/spine|chest|torso/.test(n)) part = 'spine';
    if (part && !out[part + side]) out[part + side] = b;
  }
  return out;
}

// Directions are given in the character's own space: +X is its left, +Z is forward.
function pose(move, t) {
  const s = Math.sin(t * Math.PI * 2), a = Math.abs(s), beat = Math.sin(t * Math.PI * 4);
  const p = { armL: V(0.25, -1, 0), armR: V(-0.25, -1, 0), foreL: V(0.1, -1, 0.1), foreR: V(-0.1, -1, 0.1), legL: V(0, -1, 0), legR: V(0, -1, 0), shinL: V(0, -1, 0), shinR: V(0, -1, 0), nod: 0, lean: 0, sway: 0 };
  if (move === 'wave') { p.armR = V(-1, 0.3, 0); p.foreR = V(-0.3 + 0.5 * beat, 1, 0); }
  if (move === 'walk' || move === 'run') {
    const k = move === 'run' ? 0.9 : 0.5;
    p.legL = V(0, -1, s * k); p.legR = V(0, -1, -s * k);
    p.shinL = V(0, -1, s * k - Math.max(0, -s) * k); p.shinR = V(0, -1, -s * k - Math.max(0, s) * k);
    p.armL = V(0.2, -1, -s * k); p.armR = V(-0.2, -1, s * k);
    p.foreL = V(0.1, -1, -s * k + 0.3); p.foreR = V(-0.1, -1, s * k + 0.3);
    p.lean = move === 'run' ? 0.25 : 0.05;
  }
  if (move === 'dance') {
    p.armL = V(1, s, 0.2); p.armR = V(-1, -s, 0.2); p.foreL = V(0.2, beat, 0.6); p.foreR = V(-0.2, -beat, 0.6);
    p.legL = V(Math.max(0, s) * 0.5, -1, 0); p.legR = V(-Math.max(0, -s) * 0.5, -1, 0); p.sway = s * 0.25; p.nod = beat * 0.15;
  }
  if (move === 'cheer') { p.armL = V(0.5, 1, 0); p.armR = V(-0.5, 1, 0); p.foreL = V(0.2 * beat, 1, 0); p.foreR = V(-0.2 * beat, 1, 0); }
  if (move === 'jump') { p.armL = V(1 - a * 0.5, a * 2 - 1, 0); p.armR = V(-1 + a * 0.5, a * 2 - 1, 0); p.foreL = p.armL; p.foreR = p.armR; }
  if (move === 'punch') { const l = Math.max(0, s), r = Math.max(0, -s); p.armL = V(0.2, l - 1, 0.3 + l); p.armR = V(-0.2, r - 1, 0.3 + r); p.foreL = V(0, 1 - l, 0.3 + l); p.foreR = V(0, 1 - r, 0.3 + r); p.lean = 0.1; }
  if (move === 'bow') p.lean = Math.sin(Math.min(1, t) * Math.PI) * 0.9;
  if (move === 'nod') p.nod = Math.max(0, beat) * 0.4;
  return p;
}

// Rotate a bone by a world-space rotation, whatever its local axes are.
function turn(bone, q) {
  const parent = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.premultiply(parent.clone().invert().multiply(q).multiply(parent));
  bone.updateMatrixWorld(true);
}
function aim(bone, child, dir) {
  if (!bone || !child) return;
  const now = child.getWorldPosition(V()).sub(bone.getWorldPosition(V())).normalize();
  turn(bone, new THREE.Quaternion().setFromUnitVectors(now, dir.clone().normalize()));
}
function strike(it, L, p, facing) {
  it.rest.forEach(([pos, q, sc], i) => { it.bones[i].position.copy(pos); it.bones[i].quaternion.copy(q); it.bones[i].scale.copy(sc); });
  it.object.updateMatrixWorld(true);
  const axis = (v, angle) => new THREE.Quaternion().setFromAxisAngle(v.applyQuaternion(facing), angle);
  if (L.spine) { turn(L.spine, axis(V(1, 0, 0), p.lean)); turn(L.spine, axis(V(0, 0, 1), p.sway)); }
  if (L.head) turn(L.head, axis(V(1, 0, 0), p.nod));
  for (const s of ['L', 'R']) {
    const w = d => d.clone().applyQuaternion(facing);
    aim(L['arm' + s], L['fore' + s], w(p['arm' + s]));
    aim(L['fore' + s], L['hand' + s] || L['fore' + s]?.children.find(c => c.isBone), w(p['fore' + s]));
    aim(L['leg' + s], L['shin' + s], w(p['leg' + s]));
    aim(L['shin' + s], L['foot' + s], w(p['shin' + s]));
  }
}

export const wantedMoves = text => WORDS.map(([m, re]) => [m, text.toLowerCase().search(re)]).filter(x => x[1] >= 0).sort((a, b) => a[1] - b[1]).map(x => x[0]);

// actors have bones, props do not. spot is an optional {x,z} the action should head to.
export function generate({ text, seconds, fps, actors, props, spot }) {
  const tracks = {}, sounds = [], cast = [...actors, ...props];
  const asked = wantedMoves(text);
  const moves = asked.length ? asked : ['walk', 'wave', 'dance', 'jump', 'spin', 'cheer', 'bow'];
  const count = Math.max(1, Math.round(seconds / 4)), length = seconds / count;
  const centre = V(spot?.x || 0, 0, spot?.z || 0);
  const homes = cast.map((it, i) => V(centre.x + (i - (cast.length - 1) / 2) * 1.8, it.object.position.y, centre.z));
  const base = cast.map(it => ({ q: it.object.quaternion.clone(), saved: it.object.position.clone(), bones: limbs(it.bones) }));
  const eye = new THREE.PerspectiveCamera();
  const total = Math.round(seconds * fps), every = Math.max(1, Math.round(fps / 8));
  for (let n = 0; n < count; n++) {
    // With enough shots every requested move appears; the list repeats to fill longer films.
    let move = moves[n % moves.length];
    const first = Math.round(n * length * fps), last = Math.min(total, Math.round((n + 1) * length * fps) - 1);
    if (n) sounds.push({ name: 'Whoosh', start: first / fps, volume: 0.35 });
    if (move === 'jump') sounds.push({ name: 'Jump', start: first / fps, volume: 0.7 });
    if (move === 'dance') for (let t = 0; t < length - 0.1; t += 0.5) sounds.push({ name: 'Hit', start: first / fps + t, volume: 0.35 });
    if (move === 'cheer' || move === 'bow') sounds.push({ name: 'Sparkle', start: first / fps, volume: 0.6 });
    for (let f = first; f <= last; f = f === last ? last + 1 : Math.min(last, f + every)) {
      const k = (f - first) / Math.max(1, last - first), t = (f - first) / fps;
      cast.forEach((it, i) => {
        const travel = move === 'walk' || move === 'run';
        const pos = homes[i].clone();
        if (travel) pos.z += (k - 1) * (move === 'run' ? 5 : 3);
        if (move === 'jump') pos.y += Math.abs(Math.sin(t * Math.PI)) * 0.9;
        if (move === 'dance') pos.y += Math.abs(Math.sin(t * Math.PI * 2)) * 0.12;
        const q = new THREE.Quaternion().setFromAxisAngle(Y, move === 'spin' ? k * Math.PI * 2 : 0).multiply(base[i].q);
        setKey(tracks, `m|${it.id}|position`, f, pos.toArray());
        setKey(tracks, `m|${it.id}|quaternion`, f, q.toArray());
        if (!it.bones.length) return;
        it.object.position.copy(base[i].saved);
        const speed = move === 'bow' ? k : t * (move === 'run' ? 2 : move === 'jump' ? 0.5 : 1);
        strike(it, base[i].bones, pose(move, speed), base[i].q);
        it.bones.forEach((b, j) => {
          if (!Object.values(base[i].bones).includes(b)) return;
          setKey(tracks, `b|${it.id}|${j}|quaternion`, f, b.quaternion.toArray());
        });
      });
    }
    // Camera: alternate wide, close and circling shots.
    const kind = n % 3, wide = Math.max(6, cast.length * 2.6);
    for (let f = first; f <= last; f = f === last ? last + 1 : Math.min(last, f + every)) {
      const k = (f - first) / Math.max(1, last - first);
      const angle = kind === 2 ? -0.8 + k * 1.6 : kind === 1 ? 0.35 : 0;
      const d = kind === 1 ? wide * 0.6 - k * 0.5 : wide;
      eye.position.set(centre.x + Math.sin(angle) * d, kind === 1 ? 1.5 : 2, centre.z + Math.cos(angle) * d);
      eye.lookAt(centre.x, 1.1, centre.z - (move === 'walk' || move === 'run' ? (1 - k) * 1.5 : 0));
      setKey(tracks, 'cam|position', f, eye.position.toArray());
      setKey(tracks, 'cam|quaternion', f, eye.quaternion.toArray());
    }
  }
  cast.forEach((it, i) => { it.object.position.copy(base[i].saved); strikeRest(it); });
  return { tracks, sounds, moves: moves.slice(0, count), understood: asked.length > 0 };
}
function strikeRest(it) { it.rest.forEach(([p, q, s], i) => { it.bones[i].position.copy(p); it.bones[i].quaternion.copy(q); it.bones[i].scale.copy(s); }); }
