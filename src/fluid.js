// Particle liquid (position based fluids) on the CPU, drawn as one smooth surface.
// Inspired by what the CC0 Flowcraft mod does on desktop GPUs; none of its code is used.
import * as THREE from 'three';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';

export const LIQUIDS = {
  Water: { color: '#2f9fe0', rough: 0.05, opacity: 0.8, stick: 0.02, glow: 0 },
  Lava: { color: '#ff5a08', rough: 0.6, opacity: 1, stick: 0.25, glow: 0.9 },
  Slime: { color: '#59d13a', rough: 0.1, opacity: 0.85, stick: 0.15, glow: 0 },
  Blood: { color: '#8c0309', rough: 0.15, opacity: 0.95, stick: 0.08, glow: 0 }
};
const MAX = 700, H = 0.22, REST = 0.12, DT = 1 / 60, HALF = 2.5, TALL = 5;

export function fluid(kind) {
  const d = LIQUIDS[kind];
  const material = new THREE.MeshStandardMaterial({ color: d.color, roughness: d.rough, metalness: 0.1, transparent: d.opacity < 1, opacity: d.opacity, emissive: d.color, emissiveIntensity: d.glow });
  const surface = new MarchingCubes(44, material, false, false, 30000);
  surface.scale.setScalar(HALF);
  surface.frustumCulled = false;
  const group = new THREE.Group();
  group.add(surface);
  group.userData.fluid = { surface, list: [], last: null, born: 0 };
  return group;
}

// colliders: [{ c: Vector3 (world), r, v: Vector3 (movement per second) }]
function step(f, d, origin, colliders, flow) {
  const list = f.list;
  for (let n = 0; n < flow; n++) {
    const a = f.born++ * 2.4;
    const p = { x: origin.x + Math.cos(a) * 0.07, y: origin.y, z: origin.z + Math.sin(a) * 0.07, vx: 0, vy: -1, vz: 0 };
    if (list.length < MAX) list.push(p); else list[f.born % MAX] = p;
  }
  const grid = new Map(), key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;
  for (const p of list) {
    p.vy -= 9.8 * DT;
    p.ox = p.x; p.oy = p.y; p.oz = p.z;
    p.x += p.vx * DT; p.y += p.vy * DT; p.z += p.vz * DT;
    const k = key(Math.floor(p.x / H), Math.floor(p.y / H), Math.floor(p.z / H));
    (grid.get(k) || grid.set(k, []).get(k)).push(p);
  }
  // Keep neighbours about REST apart (double density relaxation).
  for (const p of list) {
    const cx = Math.floor(p.x / H), cy = Math.floor(p.y / H), cz = Math.floor(p.z / H), near = [];
    let density = 0, close = 0;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      for (const q of grid.get(key(cx + x, cy + y, cz + z)) || []) {
        if (q === p) continue;
        const r = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
        if (r >= H || r < 1e-6) continue;
        const w = 1 - r / H;
        density += w * w; close += w * w * w;
        near.push(q, r, w);
      }
    }
    const press = 0.012 * (density - (1 - REST / H) * 4), nearPress = 0.02 * close;
    for (let i = 0; i < near.length; i += 3) {
      const q = near[i], r = near[i + 1], w = near[i + 2];
      const push = Math.max(-0.004, Math.min(0.02, (press * w + nearPress * w * w))) / 2 / r;
      const x = (q.x - p.x) * push, y = (q.y - p.y) * push, z = (q.z - p.z) * push;
      q.x += x; q.y += y; q.z += z; p.x -= x; p.y -= y; p.z -= z;
    }
  }
  for (const p of list) {
    let touched = false;
    for (const s of colliders) {
      const x = p.x - s.c.x, y = p.y - s.c.y, z = p.z - s.c.z, r = Math.hypot(x, y, z);
      if (r >= s.r || r < 1e-6) continue;
      const k = s.r / r;
      p.x = s.c.x + x * k; p.y = s.c.y + y * k; p.z = s.c.z + z * k;
      // A moving limb throws the liquid with it.
      p.ox -= s.v.x * DT * 0.8; p.oy -= s.v.y * DT * 0.8; p.oz -= s.v.z * DT * 0.8;
      touched = true;
    }
    if (p.y < 0.04) { p.y = 0.04; touched = true; }
    const slow = touched ? 1 - d.stick : 1;
    p.vx = Math.max(-6, Math.min(6, (p.x - p.ox) / DT)) * slow;
    p.vy = Math.max(-8, Math.min(6, (p.y - p.oy) / DT));
    p.vz = Math.max(-6, Math.min(6, (p.z - p.oz) / DT)) * slow;
  }
}

export function updateFluid(group, kind, p, colliders, time) {
  const f = group.userData.fluid, s = f.surface;
  if (f.last === null || time < f.last || time - f.last > 0.5) { f.list = []; f.born = 0; f.last = time; }
  const steps = Math.min(8, Math.floor((time - f.last) / DT + 1e-6));
  if (steps <= 0) return;
  f.last += steps * DT;
  const origin = group.getWorldPosition(new THREE.Vector3());
  for (let i = 0; i < steps; i++) step(f, LIQUIDS[kind], origin, colliders, Math.round(p.flow));
  // The surface box follows the tap sideways and stands on the floor, in world space.
  s.position.set(0, HALF, 0).add(new THREE.Vector3(origin.x, 0, origin.z));
  group.worldToLocal(s.position);
  s.reset();
  for (const q of f.list) {
    const x = (q.x - origin.x) / (HALF * 2) + 0.5, y = q.y / (HALF * 2), z = (q.z - origin.z) / (HALF * 2) + 0.5;
    if (x > 0.05 && x < 0.95 && y < Math.min(0.95, TALL / HALF / 2) && z > 0.05 && z < 0.95) s.addBall(x, y + 0.012, z, 0.07, 12);
  }
  s.update();
}
