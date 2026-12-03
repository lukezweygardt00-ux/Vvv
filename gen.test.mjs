// Checks the movie maker on a simple T-pose skeleton: node gen.test.mjs
import * as THREE from 'three';
import assert from 'node:assert';
import { generate, limbs } from './src/generate.js';
const object = new THREE.Group(), bones = [];
const bone = (name, parent, x, y, z) => { const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); bones.push(b); return b; };
const hips = bone('mixamorigHips', object, 0, 1, 0), spine = bone('mixamorigSpine', hips, 0, .3, 0);
for (const [S, k] of [['Left', 1], ['Right', -1]]) {
  bone(`mixamorig${S}Hand`, bone(`mixamorig${S}ForeArm`, bone(`mixamorig${S}Arm`, spine, .2 * k, .3, 0), .3 * k, 0, 0), .3 * k, 0, 0);
  bone(`mixamorig${S}Foot`, bone(`mixamorig${S}Leg`, bone(`mixamorig${S}UpLeg`, hips, .1 * k, 0, 0), 0, -.5, 0), 0, -.5, 0);
}
assert.equal(Object.keys(limbs(bones)).length, 13);
const it = { id: 'a', object, bones, rest: bones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()]) };
const movie = generate({ text: 'cheer', seconds: 4, fps: 30, actors: [it], props: [], spot: null });
bones.forEach((b, j) => { const k = movie.tracks[`b|a|${j}|quaternion`]; if (k) b.quaternion.fromArray(k[0].v); });
object.updateMatrixWorld(true);
const y = n => bones.find(b => b.name.endsWith(n)).getWorldPosition(new THREE.Vector3()).y;
assert(y('LeftHand') > y('LeftArm') + 0.4 && y('RightHand') > y('RightArm') + 0.4, 'hands should be raised');
assert.equal(movie.tracks['cam|position'].at(-1).f, 119);
console.log('movie maker OK');
