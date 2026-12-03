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
const N = 64, SIZE = 4, LEVEL = 0.6;
export function water() {
  const group = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(SIZE, SIZE, N - 1, N - 1).rotateX(-Math.PI / 2);
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * N * 3), 3));
  const surface = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.1, clearcoat: 1, transparent: true, opacity: 0.78 }));
  surface.position.y = LEVEL;
  surface.receiveShadow = true;
  group.add(surface);
  const wall = new THREE.MeshStandardMaterial({ color: '#c9d6dc', roughness: 0.6 });
  const box = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wall); m.position.set(x, y, z); m.receiveShadow = true; group.add(m); };
  box(SIZE, 0.04, SIZE, 0, 0.02, 0);
  for (const s of [-1, 1]) { box(0.12, 0.72, SIZE + 0.24, s * (SIZE / 2 + 0.06), 0.36, 0); box(SIZE, 0.72, 0.12, 0, 0.36, s * (SIZE / 2 + 0.06)); }
  group.userData.water = { surface, h: new Float32Array(N * N), v: new Float32Array(N * N), foam: new Float32Array(N * N), last: null, seen: new Map() };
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
  if (w.last === null || time < w.last || time - w.last > 0.5) { w.h.fill(0); w.v.fill(0); w.foam.fill(0); w.seen.clear(); w.last = time; }
  const steps = Math.min(30, Math.floor((time - w.last) * 60 + 1e-6));
  if (steps > 0) {
    w.last += steps / 60;
    group.updateMatrixWorld(true);
    for (const body of bodies) body.points.forEach((world, n) => {
      const key = body.id + ':' + n, p = group.worldToLocal(world.clone()), old = w.seen.get(key);
      w.seen.set(key, p);
      if (Math.abs(p.x) >= SIZE / 2 || Math.abs(p.z) >= SIZE / 2 || p.y > LEVEL + 0.1 || p.y < 0) return;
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
// How far a floating object at this world position should be lifted (null if not in the pool).
export function floatAt(group, world, time) {
  const w = group.userData.water, p = group.worldToLocal(world.clone());
  if (Math.abs(p.x) >= SIZE / 2 || Math.abs(p.z) >= SIZE / 2 || p.y >= LEVEL - 0.15 || p.y < -0.5) return null;
  const i = Math.round((p.z / SIZE + 0.5) * (N - 1)) * N + Math.round((p.x / SIZE + 0.5) * (N - 1));
  return (LEVEL - 0.15 - p.y + w.h[i] + Math.sin(time * 2 + p.x * 3) * 0.03) * group.scale.y;
}
