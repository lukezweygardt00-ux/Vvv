// Particles (a pure function of time, so scrubbing and export match) and a water pool.
import * as THREE from 'three';

// v: speed, up: upward bias, g: gravity, life: seconds, n: count, s: size
export const PARTICLES = {
  Blood: { color: '#a00008', v: 3, up: 1.5, g: -9, life: 0.9, n: 250, s: 0.09, burst: true },
  'Water splash': { color: '#9fd8ff', v: 2.5, up: 3, g: -9, life: 1, n: 300, s: 0.07, burst: true },
  Fire: { color: '#ff7a18', v: 0.25, up: 1.4, g: 0.5, life: 0.9, n: 300, s: 0.22, glow: true },
  Smoke: { color: '#8a8a8a', v: 0.25, up: 0.8, g: 0.1, life: 2.5, n: 160, s: 0.4 },
  Sparks: { color: '#ffd45a', v: 3.5, up: 1, g: -7, life: 0.6, n: 150, s: 0.05, glow: true },
  Explosion: { color: '#ff9a30', v: 5, up: 0, g: -2, life: 0.8, n: 400, s: 0.2, glow: true, burst: true },
  Snow: { color: '#ffffff', v: 0.1, up: -0.7, g: 0, life: 4, n: 350, s: 0.06, area: 5, high: 3 },
  Rain: { color: '#a9c8ff', v: 0, up: -6, g: -2, life: 0.7, n: 500, s: 0.04, area: 5, high: 4 },
  Confetti: { color: 'rainbow', v: 1.5, up: 3.5, g: -4, life: 2.2, n: 250, s: 0.08, burst: true },
  Bubbles: { color: '#d8f4ff', v: 0.15, up: 0.7, g: 0.1, life: 2, n: 80, s: 0.08 }
};
const rand = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
let dot;
function sprite() {
  if (dot) return dot;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), fade = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  fade.addColorStop(0, '#fff'); fade.addColorStop(0.6, '#fffc'); fade.addColorStop(1, '#fff0');
  g.fillStyle = fade; g.fillRect(0, 0, 64, 64);
  return (dot = new THREE.CanvasTexture(c));
}
export function particles(kind) {
  const d = PARTICLES[kind];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(d.n * 3), 3));
  const colors = new Float32Array(d.n * 3), c = new THREE.Color();
  for (let i = 0; i < d.n; i++) { if (d.color === 'rainbow') c.setHSL(rand(i), 0.9, 0.6); else c.set(d.color); colors.set([c.r, c.g, c.b], i * 3); }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({ map: sprite(), size: d.s, vertexColors: true, transparent: true, depthWrite: false, blending: d.glow ? THREE.AdditiveBlending : THREE.NormalBlending }));
  points.frustumCulled = false;
  return points;
}
// p: { start, length, power }
export function updateParticles(points, kind, p, time) {
  const d = PARTICLES[kind], a = points.geometry.attributes.position;
  const t = time - p.start;
  for (let i = 0; i < d.n; i++) {
    // Bursts leave together; streams are spread over one lifetime and repeat.
    const delay = d.burst ? rand(i) * 0.12 : rand(i) * d.life;
    let age = t - delay;
    const born = age >= 0 && (d.burst ? age < d.life : t - (age % d.life) < p.length);
    if (!born) { a.setXYZ(i, 0, -9999, 0); continue; }
    age %= d.life;
    const angle = rand(i + 1000) * Math.PI * 2, spread = rand(i + 2000), speed = d.v * p.power * (0.3 + rand(i + 3000));
    const area = d.area || 0.15;
    a.setXYZ(i,
      (rand(i + 4000) - 0.5) * area + Math.cos(angle) * spread * speed * age,
      (d.high || 0) + d.up * p.power * (0.4 + rand(i + 5000) * 0.8) * age + 0.5 * d.g * age * age,
      (rand(i + 6000) - 0.5) * area + Math.sin(angle) * spread * speed * age);
  }
  a.needsUpdate = true;
  points.geometry.computeBoundingSphere();
}

// ---------- water: a 4 x 4 pool with a height-field wave simulation ----------
const N = 64, SIZE = 4, LEVEL = 0.03, DROPS = 600;
// The pond is round: 0 at the centre, 1 at the shore.
const reach = p => Math.hypot(p.x, p.z) / (SIZE / 2);
export function water() {
  const group = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(SIZE, SIZE, N - 1, N - 1).rotateX(-Math.PI / 2);
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * N * 3), 3));
  const surface = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.1, clearcoat: 1, transparent: true, opacity: 0.78 }));
  surface.position.y = LEVEL;
  surface.receiveShadow = true;
  group.add(surface);
  // Fade the shoreline into the ground instead of drawing a box around the water.
  const shore = document.createElement('canvas'); shore.width = shore.height = 128;
  const g = shore.getContext('2d'), fade = g.createRadialGradient(64, 64, 44, 64, 64, 64);
  fade.addColorStop(0, '#fff'); fade.addColorStop(1, '#000');
  g.fillStyle = fade; g.fillRect(0, 0, 128, 128);
  surface.material.alphaMap = new THREE.CanvasTexture(shore);
  surface.material.depthWrite = false;
  surface.renderOrder = 1;
  const spray = new THREE.BufferGeometry();
  spray.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DROPS * 3).fill(-9999), 3));
  const drops = new THREE.Points(spray, new THREE.PointsMaterial({ map: sprite(), color: '#e8f8ff', size: 0.07, transparent: true, depthWrite: false }));
  drops.frustumCulled = false;
  drops.renderOrder = 2;
  group.add(drops);
  group.userData.water = { surface, drops, splashes: [], count: 0, h: new Float32Array(N * N), v: new Float32Array(N * N), foam: new Float32Array(N * N), last: null, seen: new Map() };
  return group;
}
function step(w) {
  const { h, v, foam } = w;
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const i = z * N + x;
    const around = (h[x ? i - 1 : i] + h[x < N - 1 ? i + 1 : i] + h[z ? i - N : i] + h[z < N - 1 ? i + N : i]) / 4;
    v[i] = (v[i] + (around - h[i]) * 1.2) * 0.985;
  }
  for (let i = 0; i < N * N; i++) { h[i] = (h[i] + v[i]) * 0.998; foam[i] = Math.min(1, foam[i] * 0.97 + Math.max(0, Math.abs(v[i]) - 0.006) * 2); }
}
// bodies: [{ id, points: [Vector3 in world space] }]. Moving bodies push the surface.
export function updateWater(group, bodies, time) {
  const w = group.userData.water;
  if (w.last === null || time < w.last || time - w.last > 0.5) { w.h.fill(0); w.v.fill(0); w.foam.fill(0); w.seen.clear(); w.splashes = []; w.last = time; }
  const steps = Math.min(30, Math.floor((time - w.last) * 60 + 1e-6));
  if (steps > 0) {
    w.last += steps / 60;
    group.updateMatrixWorld(true);
    for (const body of bodies) body.points.forEach((world, n) => {
      const key = body.id + ':' + n, p = group.worldToLocal(world.clone()), old = w.seen.get(key);
      w.seen.set(key, p);
      if (reach(p) >= 0.95 || p.y > LEVEL + 0.1 || p.y < -3) return;
      // Hitting the surface from above, or wading quickly, throws up spray where it happens.
      const fall = old ? old.y - p.y : 0, wade = old ? Math.hypot(p.x - old.x, p.z - old.z) : 0;
      const entered = old && old.y > LEVEL + 0.01 && p.y <= LEVEL + 0.01 && fall > 0.01;
      const power = entered ? Math.min(2, 0.6 + fall * 8) : wade > 0.04 ? 0.35 : 0;
      if (power && !w.splashes.some(s => time - s.t < 0.12 && Math.hypot(s.x - p.x, s.z - p.z) < 0.35)) {
        w.splashes.push({ t: time, x: p.x, z: p.z, power, seed: w.count++ });
        const sx = Math.round((p.x / SIZE + 0.5) * (N - 1)), sz = Math.round((p.z / SIZE + 0.5) * (N - 1)), r = Math.round(2 + power * 3);
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          const x = sx + dx, z = sz + dz, k = 1 - Math.hypot(dx, dz) / (r + 0.5);
          if (k <= 0 || x < 0 || z < 0 || x >= N || z >= N) continue;
          w.v[z * N + x] -= power * k * 0.035;
          w.foam[z * N + x] = Math.min(1, w.foam[z * N + x] + power * k);
        }
      }
      const moved = old ? Math.min(0.3, old.distanceTo(p)) : 0.15;
      if (moved < 0.002) return;
      const cx = Math.round((p.x / SIZE + 0.5) * (N - 1)), cz = Math.round((p.z / SIZE + 0.5) * (N - 1));
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const x = cx + dx, z = cz + dz;
        if (x < 0 || z < 0 || x >= N || z >= N) continue;
        const k = Math.max(0, 1 - Math.hypot(dx, dz) / 2.5);
        w.v[z * N + x] -= moved * k * 0.12;
        w.foam[z * N + x] = Math.min(1, w.foam[z * N + x] + moved * k * 3);
      }
    });
    for (let s = 0; s < steps; s++) step(w);
  }
  w.splashes = w.splashes.filter(s => time - s.t < 1.2).slice(-12);
  const d = w.drops.geometry.attributes.position;
  let n = 0;
  for (const s of w.splashes) {
    const age = time - s.t, many = Math.min(DROPS - n, Math.round(60 * s.power));
    for (let i = 0; i < many; i++) {
      const seed = s.seed * 977 + i, angle = rand(seed) * Math.PI * 2, out = (0.2 + rand(seed + 1) * 0.9) * s.power;
      const y = LEVEL + (1 + rand(seed + 2) * 2.2) * s.power * age - 4.9 * age * age;
      if (y < LEVEL) continue;
      d.setXYZ(n++, s.x + Math.cos(angle) * out * age, y, s.z + Math.sin(angle) * out * age);
    }
  }
  while (n < DROPS) d.setXYZ(n++, 0, -9999, 0);
  d.needsUpdate = true;
  const a = w.surface.geometry.attributes.position, c = w.surface.geometry.attributes.color;
  const deep = new THREE.Color('#0a5f86'), white = new THREE.Color('#ffffff'), mix = new THREE.Color();
  for (let i = 0; i < N * N; i++) {
    const x = a.getX(i), z = a.getZ(i);
    const ripple = Math.sin(x * 3.1 + time * 1.7) * 0.012 + Math.sin(z * 4.3 - time * 2.1) * 0.01 + Math.sin((x + z) * 7 + time * 3) * 0.004;
    const y = Math.max(-0.3, Math.min(0.3, w.h[i])) + ripple;
    a.setY(i, y);
    mix.copy(deep).offsetHSL(0, 0, y * 0.8).lerp(white, w.foam[i]);
    c.setXYZ(i, mix.r, mix.g, mix.b);
  }
  a.needsUpdate = c.needsUpdate = true;
  w.surface.geometry.computeVertexNormals();
}
// How far to lower (and bob) something standing in the pond, so it is in the water rather than on it.
export function sinkAt(group, world, depth, time) {
  const p = group.worldToLocal(world.clone()), r = reach(p);
  if (r >= 0.9 || p.y > 0.15 || p.y < -0.5) return null;
  const deeper = Math.min(1, (0.9 - r) / 0.3);  // sloping shore
  return -depth * deeper + Math.sin(time * 2 + p.x * 3) * 0.03 * deeper;
}
