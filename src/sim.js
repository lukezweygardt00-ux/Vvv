// Particles are a pure function of time, so scrubbing and export match.
import * as THREE from 'three';

// v: speed, up: upward bias, g: gravity, life: seconds, n: count, s: size
export const PARTICLES = {
  Blood: { color: '#a00008', v: 3, up: 1.5, g: -9, life: 0.9, n: 250, s: 0.09, burst: true },
  Fire: { color: '#ff7a18', v: 0.25, up: 1.4, g: 0.5, life: 0.9, n: 300, s: 0.22, glow: true },
  Smoke: { color: '#8a8a8a', v: 0.25, up: 0.8, g: 0.1, life: 2.5, n: 160, s: 0.4 },
  Sparks: { color: '#ffd45a', v: 3.5, up: 1, g: -7, life: 0.6, n: 150, s: 0.05, glow: true },
  Explosion: { color: '#ff9a30', v: 5, up: 0, g: -2, life: 0.8, n: 400, s: 0.2, glow: true, burst: true },
  Snow: { color: '#ffffff', v: 0.1, up: -0.7, g: 0, life: 4, n: 350, s: 0.06, area: 5, high: 3 },
  Rain: { color: '#a9c8ff', v: 0, up: -6, g: -2, life: 0.7, n: 500, s: 0.04, area: 5, high: 4 },
  Confetti: { color: 'rainbow', v: 1.5, up: 3.5, g: -4, life: 2.2, n: 250, s: 0.08, burst: true }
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

