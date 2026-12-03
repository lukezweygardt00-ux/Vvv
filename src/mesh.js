// UNRENDER: preview geometry shares the original vertex data (so skin weights, UVs and
// morphs are untouched) and only swaps in a shorter index list. The original is kept.
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const meshes = object => { const out = []; object.traverse(o => { if (o.isMesh) out.push(o); }); return out; };
const tris = g => (g.index ? g.index.count : g.attributes.position.count) / 3;
export const countTris = (object, original) => Math.round(meshes(object).reduce((n, m) => n + tris(original ? m.userData.original || m.geometry : m.geometry), 0));

export function restore(object) {
  for (const m of meshes(object)) {
    if (!m.userData.original) continue;
    m.geometry.dispose();
    m.geometry = m.userData.original;
    delete m.userData.original;
  }
}

export async function simplify(object, target) {
  await MeshoptSimplifier.ready;
  restore(object);
  const ratio = target / countTris(object);
  if (!(ratio < 1)) return;
  for (const m of meshes(object)) {
    const full = m.geometry;
    const base = full.index ? full : mergeVertices(full);
    const pos = base.attributes.position;
    const xyz = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) xyz.set([pos.getX(i), pos.getY(i), pos.getZ(i)], i * 3);
    const all = Uint32Array.from(base.index.array);
    const groups = base.groups.length && Array.isArray(m.material) ? base.groups : [{ start: 0, count: all.length, materialIndex: 0 }];
    const out = [], preview = new THREE.BufferGeometry();
    for (const g of groups) {
      const part = all.slice(g.start, g.start + g.count);
      const want = Math.max(3, Math.floor(part.length * ratio / 3) * 3);
      let [result] = MeshoptSimplifier.simplify(part, xyz, 3, want, 1);
      // Seams can block the careful simplifier; allow it to cross them for a rough preview.
      if (result.length > want * 1.5) [result] = MeshoptSimplifier.simplify(part, xyz, 3, want, 1, ['Permissive']);
      if (Array.isArray(m.material)) preview.addGroup(out.length, result.length, g.materialIndex);
      for (const i of result) out.push(i);
    }
    for (const [n, a] of Object.entries(base.attributes)) preview.setAttribute(n, a);
    preview.morphAttributes = base.morphAttributes;
    preview.morphTargetsRelative = base.morphTargetsRelative;
    preview.setIndex(out);
    m.userData.original = full;
    m.geometry = preview;
  }
}
