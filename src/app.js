import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import * as db from './db.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { EASES, bezier, sample, setKey, removeKey } from './anim.js';
import { FX, createFx } from './fx.js';
import { meshes, countTris, simplify, restore } from './mesh.js';
import { encode, deliver } from './export.js';
import { icon } from './icons.js';
import * as audio from './audio.js';
import { PARTS, MOTIONS, detect, writeMotion } from './motions.js';
import { PARTICLES, particles, updateParticles } from './sim.js';

const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.flat().filter(k => k != null && k !== false)); return e; };
const btn = (label, fn, cls = '', ic) => { const b = h('button', { className: cls, onclick: fn }); if (ic) b.innerHTML = icon(ic); if (label) b.append(h('span', {}, label)); return b; };
const prefs = { fps: 30, aspect: '16:9', quality: 1.5, autosave: true, grid: true, theme: 'light' };
try { Object.assign(prefs, JSON.parse(localStorage.prefs || '{}')); } catch {}
const savePrefs = () => { try { localStorage.prefs = JSON.stringify(prefs); } catch {} document.body.dataset.theme = prefs.theme; };
const clone = o => JSON.parse(JSON.stringify(o));

// ---------- dialogs ----------
function sheet(title, ...body) {
  const close = () => back.remove();
  const back = h('div', { className: 'modal', onclick: e => { if (e.target === back && !back.dataset.lock) close(); } },
    h('div', { className: 'dialog' }, h('div', { className: 'grab' }), h('h3', {}, title), ...body));
  document.body.append(back);
  return { close, el: back };
}
const menu = (title, items) => { const m = sheet(title, items.map(([label, fn]) => btn(label, () => { m.close(); fn(); }, 'wide'))); };
const field = (label, input) => h('label', { className: 'field' }, h('span', {}, label), input);
const choose = (values, value, onchange) => {
  const s = h('select', { onchange: () => onchange?.(s.value) }, values.map(v => h('option', { value: v }, String(v))));
  s.value = value;
  return s;
};

// ---------- three ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
$('stage').append(renderer.domElement);
const canvas = renderer.domElement;
const scene = new THREE.Scene();
const view = new THREE.PerspectiveCamera(45, 1, 0.05, 2000);
const shot = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 2000);
const shotHelper = new THREE.CameraHelper(shot);
const grid = new THREE.GridHelper(20, 20, 0x3a8dff, 0x34343c);
const sun = new THREE.DirectionalLight();
sun.position.set(3, 7, 4);
sun.castShadow = true;
Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
const ambient = new THREE.HemisphereLight(0xffffff, 0x444455);
const sunGuide = new THREE.DirectionalLightHelper(sun, 0.6);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 }));
ground.receiveShadow = true;
const boneDots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false, transparent: true }));
boneDots.renderOrder = 10; boneDots.frustumCulled = false;
const outline = new THREE.BoxHelper(ground, 0x22d3ee);
const orbit = new OrbitControls(view, canvas);
const gizmo = new TransformControls(view, canvas);
const gizmoHelper = gizmo.getHelper();
scene.add(grid, sun, ambient, ground, shot, shotHelper, sunGuide, boneDots, outline, gizmoHelper);
const fx = createFx(renderer);

// ---------- state ----------
let P = null;          // open project: meta
let S = null;          // editable settings: fps, duration, aspect, tracks, fx, light
let items = [];        // objects in the scene
let registry = new Map();  // every item loaded this session, so undo can bring one back
let clips = new Map(), buffers = new Map();  // sound files and their decoded audio, kept for undo
let sel = null;        // 'cam' | item id | null
let bone = -1;
let tool = '', tab = 'Transform', frame = 0, playing = false, camView = false, dirty = false, busy = false;
let undo = [], redo = [], last = '', timer = 0, saving = Promise.resolve(), zoom = 4, scroll = 0, picked = null, clipboard = null;
const expanded = new Set();
let autoKey = false, motionLength = 4, travel = true;
let selecting = null; placing = false;  // Set of 'channel@frame' while multi-selecting
const presets = () => { try { return JSON.parse(localStorage.presets || '[]'); } catch { return []; } };
const storePresets = list => { try { localStorage.presets = JSON.stringify(list); } catch { alert('Could not save the preset. Storage may be full.'); } };

const item = () => items.find(i => i.id === sel);
const startSound = () => audio.start(S.sounds, buffers, frame / S.fps, S.duration);
const end = () => Math.max(1, Math.round(S.duration * S.fps));
const aspect = () => { const [a, b] = S.aspect.split(':').map(Number); return a / b || 16 / 9; };

// ---------- channels: every animatable value ----------
function channel(ch) {
  const [kind, id, a, b] = ch.split('|');
  const vec = (o, p) => ({ get: () => o[p].toArray().slice(0, p === 'quaternion' ? 4 : 3), set: v => o[p].fromArray(v) });
  if (kind === 'cam') {
    if (id === 'fov') return { get: () => [shot.fov], set: v => { shot.fov = v[0]; shot.updateProjectionMatrix(); } };
    return vec(shot, id);
  }
  if (kind === 'fx') {
    const s = S.fx[id];
    return s && { get: () => [s[a]], set: v => { s[a] = v[0]; } };
  }
  const it = items.find(i => i.id === id);
  if (!it) return null;
  if (kind === 'b') return it.bones[a] && vec(it.bones[a], b);
  if (a === 'visible') return { step: true, get: () => [+it.object.visible], set: v => { it.object.visible = !!v[0]; } };
  return vec(it.object, a);
}
function evaluate(f) {
  for (const [ch, keys] of Object.entries(S.tracks)) { const c = channel(ch); if (c) c.set(sample(keys, f, c.step)); }
  for (const it of items) {
    if (it.mixer && it.clip >= 0) it.mixer.setTime((f / S.fps) % (it.object.userData.clips[it.clip].duration || 1));
  }
  // Keys override the file's own clip.
  if (items.some(i => i.clip >= 0)) for (const [ch, keys] of Object.entries(S.tracks)) if (ch.startsWith('b|')) channel(ch)?.set(sample(keys, f));
  items.forEach(i => { if (i.billboard) i.object.quaternion.copy(shot.quaternion); });
}
// After a manual edit: properties that are already animated get a key at the playhead.
function edited(chs) {
  // With Auto on, a first change also records where it started, so it animates straight away.
  const before = autoKey && last ? JSON.parse(last) : null;
  for (const ch of chs) {
    const c = channel(ch);
    if (!c) continue;
    const now = c.get();
    if (!S.tracks[ch]) {
      if (!before) continue;
      const [kind, id, a, b] = ch.split('|');
      const old = before.items.find(i => i.id === id);
      const was = kind === 'cam' ? (id === 'fov' ? [before.shot.fov] : before.shot[id]) : kind === 'm' ? (a === 'visible' ? [+old.visible] : old[a]) : kind === 'b' ? old.bones[a][['position', 'quaternion', 'scale'].indexOf(b)] : [before.fx[id]?.[a] ?? now[0]];
      if (JSON.stringify(was) === JSON.stringify(now)) continue;
      if (frame > 0) setKey(S.tracks, ch, 0, was);
    }
    setKey(S.tracks, ch, frame, now);
  }
  commit();
}
const targetChannels = () => {
  if (sel === 'cam') return ['cam|position', 'cam|quaternion', 'cam|fov'];
  const it = item();
  if (!it) return [];
  if (tool === 'pose' && bone >= 0) return ['position', 'quaternion', 'scale'].map(p => `b|${it.id}|${bone}|${p}`);
  return ['position', 'quaternion', 'scale', 'visible'].map(p => `m|${it.id}|${p}`);
};
const keyed = chs => chs.length && chs.every(ch => S.tracks[ch]?.some(k => k.f === frame));
function toggleKey(chs = targetChannels()) {
  if (!chs.length) return alert('Select a model, bone, camera or effect first.');
  const has = keyed(chs);
  for (const ch of chs) { if (has) removeKey(S.tracks, ch, frame); else setKey(S.tracks, ch, frame, channel(ch).get()); }
  if (!has) picked = { chs, f: frame };
  commit(); refresh();
}

// ---------- history and saving ----------
function snapshot() {
  return clone({
    ...S,
    items: items.map(it => ({
      id: it.id, type: it.type, name: it.name, billboard: it.billboard, overlay: it.overlay, clip: it.clip, preview: it.preview, p: it.p && { ...it.p },
      position: it.object.position.toArray(), quaternion: it.object.quaternion.toArray(), scale: it.object.scale.toArray(), visible: it.object.visible,
      opacity: it.opacity, tint: it.tint,
      bones: it.bones.map(b => [b.position.toArray(), b.quaternion.toArray(), b.scale.toArray()])
    })),
    shot: { position: shot.position.toArray(), quaternion: shot.quaternion.toArray(), fov: shot.fov }
  });
}
function apply(data) {
  const { items: list, shot: c, ...settings } = clone(data);
  S = settings;
  S.sounds ||= [];
  items.forEach(i => i.object.removeFromParent());
  items = list.map(d => {
    const it = registry.get(d.id);
    Object.assign(it, { name: d.name, billboard: d.billboard, overlay: d.overlay, clip: d.clip, opacity: d.opacity, tint: d.tint });
    if (d.p) it.p = { ...d.p };
    (it.overlay ? shot : scene).add(it.object);
    it.object.position.fromArray(d.position); it.object.quaternion.fromArray(d.quaternion); it.object.scale.fromArray(d.scale);
    it.object.visible = d.visible;
    d.bones.forEach(([p, q, s], i) => { const b = it.bones[i]; b?.position.fromArray(p); b?.quaternion.fromArray(q); b?.scale.fromArray(s); });
    material(it);
    return it;
  });
  shot.position.fromArray(c.position); shot.quaternion.fromArray(c.quaternion); shot.fov = c.fov;
  shot.aspect = aspect(); shot.updateProjectionMatrix();
  environment();
}
function commit() {
  const now = JSON.stringify(snapshot());
  if (now === last) return;
  undo.push(last); if (undo.length > 60) undo.shift();
  redo = []; last = now;
  touch();
}
function step(from, to) {
  if (!from.length) return;
  to.push(last); last = from.pop();
  apply(JSON.parse(last));
  if (!items.some(i => i.id === sel) && sel !== 'cam') sel = null;
  bone = -1;
  fx.reset(); touch(); refresh();
}
function status(text) { $('status').textContent = text; }
function touch() {
  dirty = true;
  status(prefs.autosave ? 'Saving…' : 'Unsaved');
  clearTimeout(timer);
  if (prefs.autosave) timer = setTimeout(save, 1200);
}
function save() {
  clearTimeout(timer);
  if (!P || busy) return saving;
  const meta = P, state = snapshot();
  const assets = [...items.map(i => ({ id: i.id, files: i.files })), ...[...new Set(S.sounds.map(s => s.asset))].map(id => ({ id, files: [clips.get(id)] }))];
  meta.thumb = thumbnail() || meta.thumb;
  Object.assign(meta, { modified: Date.now(), duration: S.duration, fps: S.fps, aspect: S.aspect, count: items.length });
  dirty = false;
  saving = saving.then(() => db.save(meta, { state, assets })).then(
    () => { if (!dirty) status('Saved'); checkStorage(); },
    e => { dirty = true; status('Save failed'); alert('Save failed. Your device may be out of storage. ' + (e?.message || '')); });
  return saving;
}

// ---------- loading ----------
const isModel = n => /\.(glb|gltf|obj)$/i.test(n);
const isImage = n => /\.(png|jpe?g|webp|gif)$/i.test(n);
async function parse(files) {
  const main = files[0];
  const urls = new Map(files.map(f => [f.name.toLowerCase(), URL.createObjectURL(f.blob)]));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(u => urls.get(decodeURIComponent(u.split('/').pop()).toLowerCase()) || u);
  try {
    if (/\.obj$/i.test(main.name)) return { content: new OBJLoader(manager).parse(await main.blob.text()), clips: [] };
    const g = await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(await main.blob.arrayBuffer(), '');
    return { content: g.scene, clips: g.animations };
  } finally {
    setTimeout(() => urls.forEach(u => URL.revokeObjectURL(u)), 30000);
  }
}
async function create(id, type, files, name) {
  const object = new THREE.Group();
  const it = { id, type, name, files, object, bones: [], rest: [], clip: -1, opacity: 1, tint: '#ffffff', billboard: false, overlay: false, preview: 0 };
  if (type === 'particles') {
    it.p = { kind: name, start: 0, length: 600, power: 1 };
    object.add(particles(name));
  } else if (type === 'image') {
    const bmp = await createImageBitmap(files[0].blob, { imageOrientation: 'flipY' });
    const map = new THREE.Texture(bmp); map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.needsUpdate = true;
    const w = 2 * Math.min(1, bmp.width / bmp.height), hh = w * bmp.height / bmp.width;
    object.add(new THREE.Mesh(new THREE.PlaneGeometry(w, hh), new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.01, side: THREE.DoubleSide })));
    object.position.y = hh / 2;
  } else {
    const { content, clips } = await parse(files);
    const inner = new THREE.Group(); inner.add(content); object.add(inner);
    const box = new THREE.Box3().setFromObject(content), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const k = 2 / (Math.max(size.x, size.y, size.z) || 1);
    inner.scale.setScalar(k); inner.position.set(-c.x * k, -box.min.y * k, -c.z * k);
    content.traverse(o => { if (o.isBone) it.bones.push(o); });
    it.rest = it.bones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
    object.userData.clips = clips;
    if (clips.length) it.mixer = new THREE.AnimationMixer(content);
    // Bone poses move vertices outside the rest bounds, so do not cull skinned meshes.
    meshes(object).forEach(m => { m.castShadow = true; if (m.isSkinnedMesh) m.frustumCulled = false; });
  }
  meshes(object).forEach(m => [m.material].flat().forEach(mat => { mat.userData.base = { color: mat.color?.clone(), opacity: mat.opacity, transparent: mat.transparent }; }));
  object.userData.item = id;
  registry.set(id, it);
  return it;
}
function material(it) {
  meshes(it.object).forEach(m => [m.material].flat().forEach(mat => {
    const base = mat.userData.base;
    if (!base) return;
    if (base.color) mat.color.copy(base.color).multiply(new THREE.Color(it.tint));
    mat.opacity = base.opacity * it.opacity;
    const see = base.transparent || it.opacity < 1;
    if (mat.transparent !== see) { mat.transparent = see; mat.needsUpdate = true; }
    if (it.overlay) mat.depthTest = false;
    m.renderOrder = it.overlay ? 5 : 0;
  }));
}
function addThing(type, name) {
  create(uid(), type, [], name).then(it => {
    if (type === 'particles') { it.p.start = frame / S.fps; it.object.position.y = 1; }
    add(it); commit(); refresh();
  });
}
function simulate() {
  const time = frame / S.fps;
  items.filter(i => i.type === 'particles').forEach(i => updateParticles(i.object.children[0], i.p.kind, i.p, time));
}
function add(it) {
  items.push(it); scene.add(it.object);
  sel = it.id; bone = -1;
}
async function importFiles(list) {
  const files = [...list].map(f => ({ name: f.name, blob: f }));
  const mains = files.filter(f => isModel(f.name));
  const images = mains.length ? [] : files.filter(f => isImage(f.name));
  if (!mains.length && !images.length) return alert('Choose GLB, GLTF, OBJ or image files. For GLTF, select its .bin and textures together.');
  const extras = files.filter(f => !mains.includes(f));
  const project = P;
  status('Importing…');
  for (const main of [...mains, ...images]) {
    try {
      const type = isModel(main.name) ? 'model' : 'image';
      const it = await create(uid(), type, type === 'model' ? [main, ...extras] : [main], main.name.replace(/\.\w+$/, ''));
      if (P !== project) return;
      add(it);
    } catch (e) { alert(`Could not import ${main.name}: ${e.message}`); }
  }
  commit(); refresh(); status(dirty ? 'Saving…' : 'Saved');
}
async function duplicate() {
  const src = item();
  if (!src) return;
  const project = P;
  const it = await create(uid(), src.type, src.files, src.name + ' copy');
  if (P !== project) return;
  Object.assign(it, { billboard: src.billboard, overlay: src.overlay, opacity: src.opacity, tint: src.tint, clip: src.clip });
  if (src.p) it.p = { ...src.p };
  add(it);
  if (src.overlay) shot.add(it.object);
  for (const p of ['position', 'quaternion', 'scale']) it.object[p].copy(src.object[p]);
  it.object.position.x += 0.7;
  src.bones.forEach((b, i) => { for (const p of ['position', 'quaternion', 'scale']) it.bones[i][p].copy(b[p]); });
  material(it); commit(); refresh();
}

// ---------- sounds ----------
async function addSound(name, blob) {
  const project = P, asset = uid();
  let buffer;
  try { buffer = await audio.decode(blob); } catch { return alert(`Could not read ${name} as audio. Try an MP3, WAV, M4A or OGG file.`); }
  if (P !== project) return;
  clips.set(asset, { name, blob });
  buffers.set(asset, buffer);
  // A sound added at the very end starts at the beginning instead of falling off the timeline.
  const sound = { id: uid(), asset, name, start: frame >= end() ? 0 : frame / S.fps, volume: 1 };
  S.sounds.push(sound);
  sel = sound.id; commit(); refresh();
}

// ---------- environment ----------
let bgTexture = null, bgBlob = null;
function environment() {
  const l = S.light;
  sun.intensity = l.main; sun.color.set(l.color); ambient.intensity = l.ambient; sun.castShadow = ground.visible = l.shadows;
  if (S.backdrop && bgTexture) scene.background = bgTexture;
  else scene.background = new THREE.Color(S.bg);
  sunGuide.update();
}
async function backdrop(blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY' });
  bgTexture?.dispose();
  bgTexture = new THREE.Texture(bmp); bgTexture.flipY = false; bgTexture.colorSpace = THREE.SRGBColorSpace; bgTexture.needsUpdate = true;
  bgBlob = blob;
}

// ---------- first person ----------
// The eye point is stored relative to a bone (or the model itself), so it moves with it.
let placing = false;
const eyeMark = new THREE.Mesh(new THREE.SphereGeometry(0.05), new THREE.MeshBasicMaterial({ color: '#ff3df0', depthTest: false, transparent: true }));
eyeMark.renderOrder = 20;
scene.add(eyeMark);
const povParent = () => {
  const it = S.pov && items.find(i => i.id === S.pov.id);
  return it ? it.bones[S.pov.bone] || it.object : null;
};
// point is in world space; the view starts out looking where the model faces.
function setPov(it, boneIndex, point) {
  it.object.updateMatrixWorld(true);
  const parent = it.bones[boneIndex] || it.object;
  const facing = it.object.getWorldQuaternion(new THREE.Quaternion()).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
  S.pov = { on: true, id: it.id, bone: boneIndex, pos: parent.worldToLocal(point.clone()).toArray(), quat: parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(facing).toArray(), turn: 0, tilt: 0 };
  commit(); refresh();
}
function autoPov(it) {
  it.object.updateMatrixWorld(true);
  const head = it.bones.findIndex(b => /head/i.test(b.name) && !/end|top/i.test(b.name));
  const box = new THREE.Box3().setFromObject(it.object);
  const point = head >= 0 ? it.bones[head].getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3()).setY(box.max.y - (box.max.y - box.min.y) * 0.1);
  point.add(new THREE.Vector3(0, 0.08, 0.25).applyQuaternion(it.object.getWorldQuaternion(new THREE.Quaternion())));
  setPov(it, head, point);
}
// Temporarily moves the shot camera to the eye point; returns a function that puts it back.
function povCamera() {
  const parent = povParent();
  eyeMark.visible = false;
  if (!S.pov?.on || !parent) return () => {};
  const position = shot.position.clone(), quaternion = shot.quaternion.clone();
  scene.updateMatrixWorld();
  shot.position.copy(parent.localToWorld(new THREE.Vector3().fromArray(S.pov.pos)));
  shot.quaternion.copy(parent.getWorldQuaternion(new THREE.Quaternion()).multiply(new THREE.Quaternion().fromArray(S.pov.quat))
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(S.pov.tilt), THREE.MathUtils.degToRad(S.pov.turn), 0, 'YXZ'))));
  eyeMark.position.copy(shot.position);
  return () => { shot.position.copy(position); shot.quaternion.copy(quaternion); };
}

// ---------- drawing ----------
let sized = '';
function layout() {
  const box = $('view'), w = box.clientWidth, hh = box.clientHeight;
  if (!w || !hh) return;
  let cw = w, ch = hh;
  if (camView) { const a = aspect(); if (w / hh > a) cw = Math.round(hh * a); else ch = Math.round(w / a); }
  const key = `${cw},${ch},${prefs.quality}`;
  if (key === sized) return;
  sized = key;
  renderer.setPixelRatio(Math.min(devicePixelRatio, prefs.quality));
  renderer.setSize(cw, ch);
  view.aspect = cw / ch; view.updateProjectionMatrix();
}
function helpers(show) {
  const edit = show && !camView;
  grid.visible = show && prefs.grid;
  shotHelper.visible = edit;
  sunGuide.visible = edit && prefs.grid;
  gizmoHelper.visible = show && !playing && !!gizmo.object;
  const it = item();
  outline.visible = show && !playing && !!it && tool !== 'pose' && it.object.visible;
  if (outline.visible) outline.setFromObject(it.object);
  boneDots.visible = show && !playing && tool === 'pose' && !!it?.bones.length;
  if (boneDots.visible) {
    const pos = [], col = [], v = new THREE.Vector3();
    it.bones.forEach((b, i) => { pos.push(...b.getWorldPosition(v).toArray()); col.push(...(i === bone ? [1, 0.8, 0] : [0.1, 0.8, 0.95])); });
    boneDots.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    boneDots.geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }
}
function render(clean) {
  simulate();
  const back = povCamera();
  eyeMark.visible = !clean && !camView && !!S.pov?.on && !!povParent();
  orbit.enabled = !(camView && S.pov?.on) && !gizmo.dragging;
  helpers(!clean);
  scene.updateMatrixWorld();
  shotHelper.update();
  fx.render(scene, camView || clean ? shot : view, S.fx, frame / S.fps);
  back();
}
function thumbnail() {
  if (!canvas.width || !canvas.height) return '';
  helpers(false); eyeMark.visible = false; scene.updateMatrixWorld();
  fx.render(scene, camView ? shot : view, S.fx, frame / S.fps);
  const t = h('canvas', { width: 320, height: 240 }), k = Math.max(320 / canvas.width, 240 / canvas.height);
  t.getContext('2d').drawImage(canvas, (320 - canvas.width * k) / 2, (240 - canvas.height * k) / 2, canvas.width * k, canvas.height * k);
  return t.toDataURL('image/jpeg', 0.7);
}
let startAt = 0, startFrame = 0;
function loop(now) {
  if (!P) return;
  requestAnimationFrame(loop);
  if (busy) return;
  if (playing) {
    const f = (startFrame + Math.floor(Math.max(0, now - startAt) / 1000 * S.fps)) % (end() + 1);
    if (f !== frame) { const wrapped = f < frame; frame = f; evaluate(frame); drawTimeline(); if (wrapped) startSound(); }
  }
  layout();
  items.forEach(i => { if (i.billboard) i.object.quaternion.copy(camView ? shot.quaternion : view.quaternion); });
  render(false);
}
function play(on = !playing) {
  if (on) {
    if (!Object.values(S.tracks).some(k => k.length > 1) && !items.some(i => i.clip >= 0) && !S.fx.Shake?.on && !S.sounds.length)
      return alert('Nothing moves yet. Add a keyframe, drag the white playhead to a later time, then move the object or bone and add another keyframe.\n\nFor an animation that came with your model: Object > Animation > File animation.');
    // Close the tool panel so the whole animation and timeline are visible.
    if (tool) { tool = ''; refresh(); }
  }
  playing = on;
  startAt = performance.now(); startFrame = frame >= end() ? 0 : frame;
  fx.reset();
  if (on) startSound(); else audio.stop();
  $('play').innerHTML = icon(on ? 'pause' : 'play');
  if (!on) { drawTimeline(); panel(); }
}
function seek(f) {
  frame = Math.max(0, Math.min(end(), Math.round(f)));
  if (playing) play(false);
  fx.reset(); evaluate(frame); drawTimeline();
}

// ---------- timeline ----------
const tl = $('timeline'), LABEL = 104, ROW = 28, RULER = 24;
const COLORS = { m: '#3a8dff', b: '#b07cff', cam: '#ffb020', fx: '#2fd39a', snd: '#ff6f91' };
let rows = [], vscroll = 0;
function buildRows() {
  const all = Object.keys(S.tracks);
  rows = [];
  const group = (id, name, chs, subs) => {
    rows.push({ id, name, chs, group: true });
    if (expanded.has(id)) for (const [n, c] of subs) rows.push({ id, name: '  ' + n, chs: c });
  };
  const subs = prefix => all.filter(c => c.startsWith(prefix)).map(c => [c.slice(prefix.length), [c]]);
  for (const it of items) {
    const own = all.filter(c => c.startsWith(`m|${it.id}|`) || c.startsWith(`b|${it.id}|`));
    const children = subs(`m|${it.id}|`).map(([n, c]) => [n === 'quaternion' ? 'rotation' : n, c]);
    it.bones.forEach((b, i) => {
      const chs = all.filter(c => c.startsWith(`b|${it.id}|${i}|`));
      if (chs.length || (sel === it.id && bone === i)) children.push([b.name || 'bone ' + i, chs]);
    });
    group(it.id, (it.type === 'image' ? '▣ ' : '◆ ') + it.name, own, children);
  }
  group('cam', '● Camera', all.filter(c => c.startsWith('cam|')), [['position', ['cam|position']], ['rotation', ['cam|quaternion']], ['zoom / FOV', ['cam|fov']]]);
  for (const s of S.sounds) rows.push({ id: s.id, name: '♪ ' + s.name, chs: [], sound: s, group: false });
  for (const n of Object.keys(S.fx)) {
    const chs = all.filter(c => c.startsWith(`fx|${n}|`));
    group('fx:' + n, '✦ ' + n, chs, subs(`fx|${n}|`));
  }
}
const fx2x = f => LABEL + 12 + f * zoom - scroll;
const framesOf = chs => [...new Set(chs.flatMap(c => (S.tracks[c] || []).map(k => k.f)))];
function drawTimeline() {
  if (!P) return;
  buildRows();
  const d = devicePixelRatio, w = tl.clientWidth, hh = tl.clientHeight;
  tl.width = w * d; tl.height = hh * d;
  const g = tl.getContext('2d'); g.scale(d, d);
  if (playing) { const x = fx2x(frame); if (x > w - 20 || x < LABEL) scroll = Math.max(0, frame * zoom - 20); }
  g.font = '11px system-ui'; g.textBaseline = 'middle';
  vscroll = Math.max(0, Math.min(vscroll, rows.length * ROW - (hh - RULER)));
  rows.forEach((r, i) => {
    const y = RULER + i * ROW - vscroll;
    g.fillStyle = r.id === sel || r.id === 'fx:' + sel ? '#2b3040' : i % 2 ? '#1c1c21' : '#202026';
    g.fillRect(0, y, w, ROW - 1);
    const color = COLORS[r.id === 'cam' ? 'cam' : r.id.startsWith('fx:') ? 'fx' : r.chs[0]?.startsWith('b|') && !r.group ? 'b' : 'm'];
    for (const f of framesOf(r.chs)) {
      const x = fx2x(f);
      if (x < LABEL) continue;
      const on = selecting ? r.chs.some(c => selecting.has(`${c}@${f}`)) : picked && picked.f === f && picked.chs.some(c => r.chs.includes(c));
      g.save(); g.translate(x, y + ROW / 2); g.rotate(Math.PI / 4);
      g.fillStyle = on ? '#fff' : color; g.fillRect(-5, -5, 10, 10); g.restore();
    }
    if (r.sound) {
      const x = fx2x(r.sound.start * S.fps), width = Math.max(6, (buffers.get(r.sound.asset)?.duration || 0) * S.fps * zoom);
      g.fillStyle = COLORS.snd; g.globalAlpha = 0.8; g.fillRect(x, y + 6, width, ROW - 13); g.globalAlpha = 1;
    }
    g.fillStyle = '#26262d'; g.fillRect(0, y, LABEL, ROW - 1);
    g.fillStyle = r.sound ? COLORS.snd : color; g.fillRect(0, y, 3, ROW - 1);
    g.fillStyle = '#ddd';
    g.fillText(((r.group ? (expanded.has(r.id) ? '▾ ' : '▸ ') : '') + r.name).slice(0, 17), 6, y + ROW / 2);
  });
  g.fillStyle = '#18181c'; g.fillRect(0, 0, w, RULER);
  const every = zoom * S.fps > 60 ? 1 : zoom * S.fps > 20 ? 5 : 10;
  g.fillStyle = '#8b8b95';
  for (let s = 0; s <= S.duration; s++) {
    const x = fx2x(s * S.fps);
    if (x < LABEL) continue;
    g.fillRect(x, 17, 1, 7);
    if (s % every === 0) g.fillText(s + 's', x + 2, 9);
  }
  const x = fx2x(frame);
  if (x >= LABEL) { g.fillStyle = '#fff'; g.fillRect(x - 1, 0, 2, hh); g.fillRect(x - 5, 0, 10, 6); }
  const t = f => `${String(Math.floor(f / S.fps / 60)).padStart(2, '0')}:${String(Math.floor(f / S.fps) % 60).padStart(2, '0')}.${String(f % S.fps).padStart(2, '0')}`;
  $('time').textContent = `${t(frame)} / ${t(end())}`;
  $('length').textContent = `Length ${S.duration}s`;
  $('key').classList.toggle('on', !!keyed(targetChannels()));
}
const touches = new Map();
let drag = null;
tl.onpointerdown = e => {
  tl.setPointerCapture(e.pointerId);
  const x = e.offsetX, y = e.offsetY;
  touches.set(e.pointerId, x);
  if (touches.size === 2) { const [a, b] = [...touches.values()]; drag = { pinch: Math.abs(a - b) || 1, zoom }; return; }
  const row = y > RULER ? rows[Math.floor((y - RULER + vscroll) / ROW)] : null;
  drag = { x, y, row, moved: false, mode: 'scrub', scroll, vscroll };
  if (row && x < LABEL) drag.mode = 'label';
  else if (row?.sound) {
    const from = fx2x(row.sound.start * S.fps), width = Math.max(24, (buffers.get(row.sound.asset)?.duration || 0) * S.fps * zoom);
    drag.mode = x >= from - 8 && x <= from + width ? 'sound' : 'pan';
    drag.start = row.sound.start;
    if (playing) play(false);
  }
  else if (row) {
    const f = framesOf(row.chs).find(f => Math.abs(fx2x(f) - x) < 10);
    if (f !== undefined && selecting) { drag = null; pickKeys(row.chs, f); return; }
    if (f !== undefined) { drag.mode = 'key'; picked = { chs: row.chs.filter(c => S.tracks[c]?.some(k => k.f === f)), f }; seek(f); }
    else drag.mode = 'pan';
    const long = drag;
    if (f !== undefined) drag.hold = setTimeout(() => { if (drag === long && !long.moved) { drag = null; keyMenu(); } }, 550);
  } else seek((x - LABEL - 12 + scroll) / zoom);
};
tl.onpointermove = e => {
  if (!touches.has(e.pointerId) || !drag) return;
  touches.set(e.pointerId, e.offsetX);
  if (drag.pinch) {
    if (touches.size === 2) { const [a, b] = [...touches.values()]; zoom = Math.max(0.5, Math.min(30, drag.zoom * Math.abs(a - b) / drag.pinch)); drawTimeline(); }
    return;
  }
  const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
  if (Math.hypot(dx, dy) > 6) { drag.moved = true; clearTimeout(drag.hold); }
  if (!drag.moved) return;
  const at = (e.offsetX - LABEL - 12 + scroll) / zoom;
  if (drag.mode === 'scrub') seek(at);
  else if (drag.mode === 'sound') { drag.row.sound.start = Math.max(0, Math.min(end() - 1, Math.round(drag.start * S.fps + dx / zoom))) / S.fps; drawTimeline(); }
  else if (drag.mode === 'key') moveKey(Math.max(0, Math.min(end(), Math.round(at))));
  else { scroll = Math.max(0, drag.scroll - dx); vscroll = drag.vscroll - dy; drawTimeline(); }
};
tl.onpointerup = tl.onpointercancel = e => {
  touches.delete(e.pointerId);
  if (!drag) return;
  clearTimeout(drag.hold);
  const { row, moved, mode } = drag;
  drag = null;
  if (mode === 'key' && moved) commit();
  if (mode === 'sound') { sel = row.id; tool = 'sound'; commit(); refresh(); }
  if (row && !moved && mode === 'label') {
    if (row.group) expanded.has(row.id) ? expanded.delete(row.id) : expanded.add(row.id);
    if (row.id === 'cam') { sel = 'cam'; tool = 'camera'; }
    else if (row.id.startsWith('fx:')) { sel = row.id.slice(3); tool = 'effects'; }
    else if (row.sound) { sel = row.id; tool = 'sound'; }
    else {
      sel = row.id; tool = 'object';
      const m = row.chs[0]?.match(/^b\|[^|]+\|(\d+)/);
      if (m && !row.group) { bone = +m[1]; tool = 'pose'; }
    }
    refresh();
  } else if (row && !moved && mode === 'pan') seek((e.offsetX - LABEL - 12 + scroll) / zoom);
};
// Moves the picked keys, refusing to overwrite other keys.
function moveKey(to) {
  if (!picked || to === picked.f) return;
  if (picked.chs.some(c => S.tracks[c].some(k => k.f === to))) return;
  for (const c of picked.chs) { S.tracks[c].find(k => k.f === picked.f).f = to; S.tracks[c].sort((a, b) => a.f - b.f); }
  picked.f = to;
  seek(to);
}
function copyKeys() {
  if (!picked) return alert('Tap a keyframe first.');
  clipboard = picked.chs.map(c => [c, clone(S.tracks[c].find(k => k.f === picked.f))]);
}
function pasteKeys() {
  if (!clipboard) return alert('Nothing copied yet.');
  for (const [c, key] of clipboard) {
    if (!channel(c)) continue;
    removeKey(S.tracks, c, frame);
    setKey(S.tracks, c, frame, [...key.v]);
    Object.assign(S.tracks[c].find(k => k.f === frame), { e: key.e, b: key.b });
  }
  evaluate(frame); commit(); refresh();
}
function keyMenu() {
  menu('Keyframe', [
    ['Edit graph', graph], ['Copy', copyKeys], ['Paste at playhead', pasteKeys],
    ['Delete', () => { picked.chs.forEach(c => removeKey(S.tracks, c, picked.f)); picked = null; commit(); refresh(); }]
  ]);
}

// ---------- keyframe presets ----------
function toggleSelect() {
  selecting = selecting ? null : new Set();
  $('multi').classList.toggle('on', !!selecting);
  $('savePreset').hidden = !selecting;
  $('savePreset').textContent = 'Save (0)';
  drawTimeline();
}
function pickKeys(chs, f) {
  const ids = chs.filter(c => S.tracks[c]?.some(k => k.f === f)).map(c => `${c}@${f}`);
  const had = ids.every(i => selecting.has(i));
  ids.forEach(i => (had ? selecting.delete(i) : selecting.add(i)));
  $('savePreset').textContent = `Save (${selecting.size})`;
  drawTimeline();
}
function savePreset() {
  const chosen = [...(selecting || [])].map(id => { const [c, f] = id.split('@'); return [c, S.tracks[c]?.find(k => k.f === +f)]; }).filter(x => x[1]);
  if (!chosen.length) return alert('Tap the keyframe diamonds you want first.');
  const name = prompt('Preset name', 'My preset')?.trim();
  if (!name) return;
  const first = Math.min(...chosen.map(x => x[1].f));
  const keys = chosen.map(([c, k]) => {
    const [kind, id, a, b] = c.split('|');
    const out = { kind, prop: kind === 'cam' ? id : kind === 'm' ? a : b, t: (k.f - first) / S.fps, v: [...k.v], e: k.e, b: k.b };
    if (kind === 'fx') { out.fxName = id; out.prop = a; }
    if (kind === 'b') out.bone = items.find(i => i.id === id)?.bones[a]?.name;
    // Positions are stored as movement from where the preset starts, so they do not teleport models.
    if (out.prop === 'position') { const base = S.tracks[c].find(x => chosen.some(y => y[0] === c && y[1] === x)).v; out.v = k.v.map((v, i) => v - base[i]); }
    return out;
  });
  storePresets([...presets().filter(p => p.name !== name), { name, keys }]);
  toggleSelect();
  tool = 'presets'; refresh();
}
function applyPreset(preset) {
  const it = item(), bases = new Map();
  let used = 0;
  for (const k of preset.keys) {
    let ch = null;
    if (k.kind === 'cam') ch = `cam|${k.prop}`;
    else if (k.kind === 'fx') {
      const name = k.fxName;
      if (name && S.fx[name]) ch = `fx|${name}|${k.prop}`;
    } else if (it && k.kind === 'm') ch = `m|${it.id}|${k.prop}`;
    else if (it) { const i = it.bones.findIndex(b => b.name === k.bone); if (i >= 0) ch = `b|${it.id}|${i}|${k.prop}`; }
    const c = ch && channel(ch);
    if (!c) continue;
    if (!bases.has(ch)) bases.set(ch, c.get());
    const f = frame + Math.round(k.t * S.fps);
    setKey(S.tracks, ch, f, k.prop === 'position' ? k.v.map((v, i) => v + bases.get(ch)[i]) : [...k.v]);
    Object.assign(S.tracks[ch].find(x => x.f === f), { e: k.e, b: k.b });
    S.duration = Math.max(S.duration, Math.ceil(f / S.fps));
    used++;
  }
  if (!used) return alert('Nothing matched. Select the model you want first. Bone presets need bones with the same names.');
  evaluate(frame); commit(); refresh();
}

// ---------- ready-made motions ----------
const partsOf = it => ({ ...detect(it.bones), ...(S.parts?.[it.id] || {}) });
function addMotion(it, kind) {
  play(false);
  const seconds = motionLength;
  if (!writeMotion(S.tracks, it, partsOf(it), kind, { start: frame, seconds, fps: S.fps, travel })) return alert('I could not recognise any arms or legs. Open "Body parts" below and choose them yourself.');
  it.clip = -1; it.mixer?.stopAllAction();
  S.duration = Math.max(S.duration, Math.ceil(frame / S.fps + seconds));
  evaluate(frame); commit(); tool = ''; refresh(); play(true);
}

// ---------- graph editor ----------
function graph(chs) {
  if (!Array.isArray(chs)) chs = picked?.chs || targetChannels();
  // Use the segment containing the playhead (or the last one).
  const segs = chs.map(c => {
    const k = S.tracks[c];
    if (!k || k.length < 2) return null;
    let i = k.findLastIndex(x => x.f <= frame);
    i = Math.max(0, Math.min(i, k.length - 2));
    return [k[i], k[i + 1]];
  }).filter(Boolean);
  if (!segs.length) return alert('Add two keyframes at different times first, then open the graph.');
  const first = segs[0][0];
  let pts = [...(first.b || EASES[first.e] || EASES.linear)], name = first.e || 'linear';
  const c = h('canvas', { width: 300, height: 300, className: 'graph' }), g = c.getContext('2d');
  const X = x => 30 + x * 240, Y = y => 230 - y * 160;
  const draw = () => {
    g.clearRect(0, 0, 300, 300);
    g.strokeStyle = '#3a3a44'; g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { g.strokeRect(X(i / 4), Y(1), 0.1, 160); g.strokeRect(X(0), Y(i / 4), 240, 0.1); }
    g.strokeStyle = '#22d3ee'; g.lineWidth = 3; g.beginPath(); g.moveTo(X(0), Y(0));
    g.bezierCurveTo(X(pts[0]), Y(pts[1]), X(pts[2]), Y(pts[3]), X(1), Y(1)); g.stroke();
    for (const [ax, ay, i] of [[0, 0, 0], [1, 1, 2]]) {
      g.strokeStyle = '#aaa'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(ax), Y(ay)); g.lineTo(X(pts[i]), Y(pts[i + 1])); g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(X(pts[i]), Y(pts[i + 1]), 10, 0, 7); g.fill();
      g.fillStyle = '#ffb020'; g.fillRect(X(ax) - 5, Y(ay) - 5, 10, 10);
    }
    g.fillStyle = '#999'; g.fillText(`frame ${first.f}`, X(0), 292); g.fillText(`frame ${segs[0][1].f}`, X(1) - 50, 292);
    [...chips.children].forEach(b => b.classList.toggle('on', b.textContent === name));
  };
  const set = (e, b) => {
    for (const [k] of segs) { k.e = e; k.b = b; }
    name = e; evaluate(frame); commit(); draw();
  };
  const chips = h('div', { className: 'chips' }, Object.keys(EASES).map(n => btn(n, () => { pts = [...EASES[n]]; set(n, n === 'custom' ? [...pts] : undefined); })));
  let handle = -1;
  const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * 300 / r.width, (e.clientY - r.top) * 300 / r.height]; };
  c.onpointerdown = e => {
    c.setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    handle = Math.hypot(x - X(pts[0]), y - Y(pts[1])) < Math.hypot(x - X(pts[2]), y - Y(pts[3])) ? 0 : 2;
  };
  c.onpointermove = e => {
    if (handle < 0) return;
    const [x, y] = at(e);
    pts[handle] = Math.max(0, Math.min(1, (x - 30) / 240));
    pts[handle + 1] = Math.max(-0.4, Math.min(1.4, (230 - y) / 160));
    name = 'custom'; draw();
  };
  c.onpointerup = () => { if (handle >= 0) set('custom', [...pts]); handle = -1; };
  sheet('Graph editor', chips, c, btn('Reset to linear', () => { pts = [...EASES.linear]; set('linear'); }, 'wide'));
  draw();
}

// ---------- panels ----------
function removeItem(it) {
  if (!confirm(`Delete "${it.name}" from the scene?`)) return;
  it.object.removeFromParent(); items = items.filter(i => i !== it);
  Object.keys(S.tracks).filter(c => c.split('|')[1] === it.id).forEach(c => delete S.tracks[c]);
  sel = null; commit(); refresh();
}
// A labelled slider + number box with its own keyframe diamond.
function control(label, value, min, max, stepSize, write, chs) {
  const range = h('input', { type: 'range', min, max, step: stepSize, value });
  const num = h('input', { type: 'number', step: stepSize, value: +value.toFixed(3) });
  const input = (from, to) => { const v = parseFloat(from.value); if (!Number.isFinite(v)) return; to.value = v; write(v); };
  const done = () => { if (chs) edited(chs); else commit(); drawTimeline(); };
  range.oninput = () => input(range, num); num.oninput = () => input(num, range);
  range.onchange = num.onchange = done;
  const diamond = chs && btn('', () => { toggleKey(chs); }, 'diamond' + (keyed(chs) ? ' on' : ''));
  const graphButton = chs && btn('', () => graph(chs), 'mini', 'graph');
  return h('div', { className: 'control' }, h('span', {}, label), range, num, diamond, graphButton);
}
function vectorControls(prefix, object) {
  const out = [];
  const euler = new THREE.Euler().setFromQuaternion(object.quaternion);
  for (const [p, label, min, max, st] of [['position', 'Position', -10, 10, 0.01], ['quaternion', 'Rotation', -180, 180, 1], ['scale', 'Scale', 0.05, 5, 0.01]]) {
    if (prefix === 'cam' && p === 'scale') continue;
    const ch = prefix === 'cam' ? `cam|${p}` : `${prefix}|${p}`;
    ['x', 'y', 'z'].forEach(axis => {
      const rot = p === 'quaternion';
      out.push(control(`${label} ${axis.toUpperCase()}`, rot ? THREE.MathUtils.radToDeg(euler[axis]) : object[p][axis], min, max, st, v => {
        if (rot) { euler[axis] = THREE.MathUtils.degToRad(v); object.quaternion.setFromEuler(euler); } else object[p][axis] = v;
      }, [ch]));
    });
  }
  return out;
}
function boneTree(it) {
  const box = h('div', { className: 'tree' });
  const depth = b => { let n = 0; for (let p = b.parent; p; p = p.parent) if (p.isBone) n++; return n; };
  const hidden = b => { for (let p = b.parent; p; p = p.parent) if (p.isBone && expanded.has('closed:' + p.uuid)) return true; return false; };
  it.bones.forEach((b, i) => {
    if (hidden(b)) return;
    const kids = b.children.some(c => c.isBone), shut = expanded.has('closed:' + b.uuid);
    const row = h('div', { className: i === bone ? 'on' : '' },
      h('button', { className: 'mini', onclick: () => { shut ? expanded.delete('closed:' + b.uuid) : expanded.add('closed:' + b.uuid); panel(); } }, kids ? (shut ? '▸' : '▾') : '·'),
      h('button', { onclick: () => { bone = i; refresh(); } }, b.name || 'bone ' + i));
    row.style.paddingLeft = depth(b) * 10 + 'px';
    box.append(row);
  });
  return box;
}
function resetBones(it, list) {
  list.forEach(i => { const [p, q, s] = it.rest[i]; it.bones[i].position.copy(p); it.bones[i].quaternion.copy(q); it.bones[i].scale.copy(s); });
  edited(list.flatMap(i => ['position', 'quaternion', 'scale'].map(p => `b|${it.id}|${i}|${p}`)));
  refresh();
}
const pick = (accept, multiple, fn) => { const i = h('input', { type: 'file', accept, multiple }); i.id = 'picker'; i.hidden = true; $('picker')?.remove(); document.body.append(i); i.onchange = () => fn(i.files); i.click(); };

const panels = {
  import() {
    const list = items.map(i => h('button', { className: 'row-item', onclick: () => { sel = i.id; tool = 'object'; refresh(); } },
      h('b', {}, i.name),
      h('small', {}, !i.files.length ? i.type : `${i.files[0].name.split('.').pop().toUpperCase()} · ${(i.files.reduce((n, f) => n + f.blob.size, 0) / 1e6).toFixed(2)} MB` + (i.type === 'model' ? ` · ${countTris(i.object, true).toLocaleString()} polygons` : ' · image'))));
    return [h('div', { className: 'chips' },
      btn('3D models', () => pick('', true, importFiles), 'accent'),
      btn('Images', () => pick('image/*', true, importFiles), 'accent')),
    h('p', { className: 'note' }, 'You can pick several files. For GLTF, pick its .bin and textures with it. Project assets:'), ...list];
  },
  object() {
    const it = item();
    const chooser = h('div', { className: 'chips' }, items.map(i => btn(i.name, () => { sel = i.id; bone = -1; refresh(); }, i.id === sel ? 'on' : '')));
    if (!it) return [chooser, h('p', { className: 'note' }, items.length ? 'Tap a model to select it.' : 'Import a model first.')];
    const tabs = h('div', { className: 'tabs' }, ['Transform', 'Animation', 'Materials', 'Effects', 'Properties'].map(t => btn(t, () => { tab = t; panel(); }, t === tab ? 'on' : '')));
    const visibility = [`m|${it.id}|visible`];
    const body = {
      Transform: () => [modeChips(), ...vectorControls(`m|${it.id}`, it.object)],
      Animation: () => {
        const clips = it.object.userData.clips || [];
        return [h('div', { className: 'chips' },
          btn('Key all', () => toggleKey(['position', 'quaternion', 'scale'].map(p => `m|${it.id}|${p}`))),
          btn('Graph', () => graph(['position', 'quaternion', 'scale'].map(p => `m|${it.id}|${p}`))),
          btn('Copy key', copyKeys), btn('Paste key', pasteKeys)),
        clips.length ? field('File animation', (() => {
          const s = h('select', { onchange: () => { it.clip = +s.value; it.mixer.stopAllAction(); if (it.clip >= 0) it.mixer.clipAction(clips[it.clip]).play(); evaluate(frame); commit(); } },
            h('option', { value: -1 }, 'Off'), clips.map((c, i) => h('option', { value: i }, c.name || 'Clip ' + (i + 1))));
          s.value = it.clip; return s;
        })()) : h('p', { className: 'note' }, 'This file has no built-in animation.')];
      },
      Materials: () => [
        field('Tint', h('input', { type: 'color', value: it.tint, oninput: e => { it.tint = e.target.value; material(it); }, onchange: commit })),
        control('Opacity', it.opacity, 0, 1, 0.01, v => { it.opacity = v; material(it); })],
      Effects: () => [h('p', { className: 'note' }, 'Effects apply to the whole picture.'), btn('Open effects', () => { tool = 'effects'; refresh(); }, 'wide')],
      Properties: () => [
        h('div', { className: 'chips' },
          btn('Rename', () => { const n = prompt('Name', it.name)?.trim(); if (n) { it.name = n; commit(); refresh(); } }),
          btn('Duplicate', duplicate),
          btn(it.object.visible ? 'Hide' : 'Show', () => { it.object.visible = !it.object.visible; edited(visibility); refresh(); }),
          btn('Visibility key', () => toggleKey(visibility), keyed(visibility) ? 'on' : ''),
          btn('UNRENDER', () => { tool = 'unrender'; refresh(); }),
          btn('Delete', () => removeItem(it), 'danger')),
        it.type === 'image' ? h('div', { className: 'chips' },
          btn('Face camera', () => { it.billboard = !it.billboard; commit(); refresh(); }, it.billboard ? 'on' : ''),
          btn('Screen overlay', () => {
            it.overlay = !it.overlay; it.billboard = false;
            (it.overlay ? shot : scene).add(it.object);
            it.object.position.set(0, 0, it.overlay ? -3 : 0); it.object.quaternion.identity();
            Object.keys(S.tracks).filter(c => c.startsWith(`m|${it.id}|`)).forEach(c => delete S.tracks[c]);
            if (!it.overlay) meshes(it.object).forEach(m => { m.material.depthTest = true; });
            material(it); commit(); refresh();
          }, it.overlay ? 'on' : '')) : null]
    }[tab]();
    return [chooser, tabs, ...body];
  },
  pose() {
    const it = item();
    if (!it || !it.bones.length) {
      const rigged = items.filter(i => i.bones.length);
      return [h('p', { className: 'note' }, 'Bone animation needs a model with a compatible skeleton (a rigged GLB or GLTF).'), h('div', { className: 'chips' }, rigged.map(i => btn(i.name, () => { sel = i.id; bone = -1; refresh(); })))];
    }
    const b = it.bones[bone];
    const chs = b && targetChannels();
    return [h('div', { className: 'chips' },
      modeChips(),
      btn('Reset pose', () => resetBones(it, it.bones.map((_, i) => i)))),
    boneTree(it),
    ...(b ? [h('p', { className: 'note' }, `${b.name || 'bone ' + bone} · parent: ${b.parent?.isBone ? b.parent.name : 'none'}`),
      h('div', { className: 'chips' }, btn(keyed(chs) ? 'Remove keyframe' : 'Add keyframe', () => toggleKey(chs), 'accent'), btn('Graph', () => graph(chs)), btn('Reset bone', () => resetBones(it, [bone]))),
      ...vectorControls(`b|${it.id}|${bone}`, b)] : [h('p', { className: 'note' }, 'Tap a bone dot or pick one from the list.')])];
  },
  firstPerson() {
    const models = items.filter(i => i.type === 'model');
    const pov = S.pov, it = pov && models.find(i => i.id === pov.id);
    const out = [h('div', { className: 'chips' }, h('small', {}, 'First person'),
      models.length ? models.map(m => btn(m.name, () => autoPov(m), pov?.on && pov.id === m.id ? 'on' : '')) : h('span', { className: 'note' }, 'Import a model first.'))];
    if (!pov?.on || !it) return out;
    const nudge = axis => v => {
      const parent = povParent(), world = parent.localToWorld(new THREE.Vector3().fromArray(pov.pos));
      world[axis] = v;
      pov.pos = parent.worldToLocal(world).toArray();
    };
    const at = povParent().localToWorld(new THREE.Vector3().fromArray(pov.pos));
    return [...out,
      h('p', { className: 'note' }, 'The pink dot is the eye point. Preview and export now show this model\'s view.'),
      h('div', { className: 'chips' },
        btn('Tap to place eye', () => { placing = true; tool = ''; if (camView) setCamView(false); refresh(); alert('Tap the spot on the model where its eyes should be.'); }),
        btn('Look through', () => { setCamView(true); panel(); }, 'accent'),
        btn('Turn off', () => { pov.on = false; commit(); refresh(); })),
      it.bones.length ? field('Follows', (() => {
        const s = h('select', { onchange: () => setPov(it, +s.value, povParent().localToWorld(new THREE.Vector3().fromArray(pov.pos))) }, it.bones.map((b, i) => h('option', { value: i }, b.name || 'bone ' + i)));
        s.value = pov.bone; return s;
      })()) : null,
      control('Eye left/right', at.x, -10, 10, 0.01, nudge('x')), control('Eye height', at.y, -2, 10, 0.01, nudge('y')), control('Eye front/back', at.z, -10, 10, 0.01, nudge('z')),
      control('Look left/right', pov.turn, -180, 180, 1, v => { pov.turn = v; }), control('Look up/down', pov.tilt, -90, 90, 1, v => { pov.tilt = v; })];
  },
  camera() {
    sel = 'cam';
    const lens = v => { shot.fov = v; shot.updateProjectionMatrix(); };
    return [...panels.firstPerson(), h('div', { className: 'chips' },
      btn(camView ? 'Leave camera view' : 'Look through camera', () => { setCamView(!camView); panel(); }, 'accent'),
      btn('Use current view', () => { shot.position.copy(view.position); shot.quaternion.copy(view.quaternion); edited(['cam|position', 'cam|quaternion']); refresh(); }),
      btn('Key camera', () => toggleKey(['cam|position', 'cam|quaternion', 'cam|fov'])),
      modeChips(false)),
    control('Field of view', shot.fov, 10, 120, 1, lens, ['cam|fov']),
    control('Focal length mm', shot.getFocalLength(), 10, 200, 1, v => shot.setFocalLength(v), ['cam|fov']),
    control('Zoom (×)', Math.tan(22.5 * Math.PI / 180) / Math.tan(shot.fov * Math.PI / 360), 0.3, 4, 0.05, v => lens(2 * Math.atan(Math.tan(22.5 * Math.PI / 180) / Math.max(v, 0.1)) * 180 / Math.PI), ['cam|fov']),
    ...vectorControls('cam', shot)];
  },
  effects() {
    const browser = ['Camera', 'Visual', 'Color'].map(cat => h('div', { className: 'chips' }, h('small', {}, cat),
      Object.entries(FX).filter(([, d]) => d.cat === cat).map(([n]) => btn(n, () => {
        if (!S.fx[n]) { S.fx[n] = { on: true }; for (const [p, d] of Object.entries(FX[n].p)) S.fx[n][p] = d.v; commit(); }
        sel = n; refresh();
      }, 'fx' + (n === sel ? ' on' : S.fx[n] ? ' used' : ''), 'fx'))));
    const s = S.fx[sel];
    if (!s) return browser;
    const name = sel;
    return [...browser, h('div', { className: 'chips' }, h('b', {}, name),
      btn(s.on ? 'Enabled' : 'Disabled', () => { s.on = !s.on; commit(); refresh(); }, s.on ? 'on' : ''),
      btn('Remove', () => { delete S.fx[name]; Object.keys(S.tracks).filter(c => c.startsWith(`fx|${name}|`)).forEach(c => delete S.tracks[c]); sel = null; commit(); refresh(); }, 'danger')),
    ...Object.entries(FX[name].p).map(([p, d]) => control(p, s[p], d.min, d.max, 0.01, v => { s[p] = v; }, [`fx|${name}|${p}`]))];
  },
  background() {
    return [field('Background colour', h('input', { type: 'color', value: S.bg, oninput: e => { S.bg = e.target.value; environment(); }, onchange: commit })),
      h('div', { className: 'chips' },
        btn('Background image', () => pick('image/*', false, async f => { if (!f[0]) return; await backdrop(f[0]); S.backdrop = true; environment(); await db.putBackdrop(P.id, f[0]); commit(); }), 'accent'),
        btn('Use colour only', () => { S.backdrop = false; environment(); commit(); }),
        btn('Sky or backdrop plane', () => pick('image/*', false, async f => { await importFiles(f); const it = item(); if (it?.type === 'image') { it.object.scale.setScalar(6); it.object.position.set(0, 4, -8); commit(); } })))];
  },
  sound() {
    const s = S.sounds.find(x => x.id === sel);
    return [
      h('div', { className: 'chips' }, btn('Add audio file', () => pick('audio/*', true, async list => { for (const f of list) await addSound(f.name.replace(/\.\w+$/, ''), f); }), 'accent')),
      h('div', { className: 'chips' }, h('small', {}, 'Built in'), Object.keys(audio.BUILTIN).map(n => btn(n, () => addSound(n, audio.builtin(n))))),
      h('p', { className: 'note' }, 'New sounds start at the white playhead. Drag the pink bar on the timeline to move one.'),
      h('div', { className: 'chips' }, S.sounds.map(x => btn(x.name, () => { sel = x.id; refresh(); }, x.id === sel ? 'on' : ''))),
      ...(s ? [
        control('Start (seconds)', s.start, 0, S.duration, 1 / S.fps, v => { s.start = Math.max(0, Math.min(S.duration, v)); }),
        control('Volume', s.volume, 0, 2, 0.05, v => { s.volume = Math.max(0, Math.min(2, v)); }),
        h('div', { className: 'chips' },
          btn('Preview', () => { if (playing) play(false); audio.start([{ ...s, start: 0 }], buffers, 0, 600); }),
          btn('Move to playhead', () => { s.start = frame / S.fps; commit(); refresh(); }),
          btn('Duplicate', () => { const copy = { ...s, id: uid(), start: frame / S.fps }; S.sounds.push(copy); sel = copy.id; commit(); refresh(); }),
          btn('Delete', () => { audio.stop(); S.sounds = S.sounds.filter(x => x !== s); sel = null; commit(); refresh(); }, 'danger'))
      ] : [])];
  },
  particles() {
    const it = item()?.type === 'particles' ? item() : null;
    return [h('div', { className: 'chips' }, Object.keys(PARTICLES).map(n => btn(n, () => addThing('particles', n)))),
      h('p', { className: 'note' }, 'Added at the playhead. Press play to see it. Use Object to move it.'),
      h('div', { className: 'chips' }, items.filter(i => i.type === 'particles').map(i => btn(i.name, () => { sel = i.id; refresh(); }, i.id === sel ? 'on' : ''))),
      ...(it ? [
        control('Start (s)', it.p.start, 0, S.duration, 0.05, v => { it.p.start = v; }),
        control('Lasts (s)', Math.min(it.p.length, S.duration), 0.1, S.duration, 0.1, v => { it.p.length = v; }),
        control('Power', it.p.power, 0.2, 3, 0.05, v => { it.p.power = v; }),
        h('div', { className: 'chips' }, btn('Move it', () => { tool = 'object'; refresh(); }), btn('Delete', () => removeItem(it), 'danger'))] : [])];
  },
  presets() {
    const list = presets();
    const rigged = items.filter(i => i.bones.length);
    const it = rigged.find(i => i.id === sel) || rigged[0];
    const parts = it && partsOf(it), count = it ? Object.values(parts).filter(i => i >= 0).length : 0;
    const motion = it ? [
      h('div', { className: 'chips' }, rigged.map(i => btn(i.name, () => { sel = i.id; bone = -1; refresh(); }, i === it ? 'on' : ''))),
      h('p', { className: 'note' }, `Found ${count} body parts in ${it.name}. Tap one to add it at the playhead:`),
      h('div', { className: 'chips' }, Object.keys(MOTIONS).map(k => btn(k, () => { sel = it.id; addMotion(it, k); }, 'accent')),
        btn(travel ? 'Moves forward' : 'Stays in place', () => { travel = !travel; panel(); })),
      field('Seconds', h('input', { type: 'number', min: 1, max: 60, value: motionLength, onchange: e => { motionLength = Math.max(1, Math.min(60, +e.target.value || 4)); } })),
      btn(expanded.has('parts') ? 'Hide body parts' : 'Body parts (fix wrong ones)', () => { expanded.has('parts') ? expanded.delete('parts') : expanded.add('parts'); panel(); }, 'wide'),
      ...(expanded.has('parts') ? Object.entries(PARTS).map(([key, label]) => field(label, (() => {
        const s = h('select', { onchange: () => { ((S.parts ||= {})[it.id] ||= {})[key] = +s.value; commit(); panel(); } },
          h('option', { value: -1 }, 'none'), it.bones.map((b, i) => h('option', { value: i }, b.name || 'bone ' + i)));
        s.value = parts[key] ?? -1; return s;
      })())) : [])
    ] : [h('p', { className: 'note' }, 'Idle, Walk and Run need a rigged model. Import one first.')];
    return [h('h4', {}, 'Ready-made'), ...motion, h('h4', {}, 'My saved keyframes'),
      h('p', { className: 'note' }, 'Tap Select above the timeline, tap diamonds, then Save. To use a preset, select a model, move the playhead and tap its name.'),
      ...(list.length ? list.map(p => h('div', { className: 'chips' },
        btn(`${p.name} (${p.keys.length})`, () => applyPreset(p), 'accent'),
        btn('Delete', () => { if (confirm(`Delete preset "${p.name}"?`)) { storePresets(list.filter(x => x !== p)); panel(); } }, 'danger'))) : [h('p', { className: 'note' }, 'No presets yet.')])];
  },
  lighting() {
    const l = S.light;
    const set = k => v => { l[k] = v; environment(); };
    const preset = (n, v) => btn(n, () => { Object.assign(l, v); environment(); commit(); panel(); });
    return [h('div', { className: 'chips' },
      preset('Studio', { main: 2, ambient: 1.5, color: '#ffffff' }), preset('Sunset', { main: 2.5, ambient: 0.7, color: '#ff9a52' }),
      preset('Night', { main: 0.8, ambient: 0.35, color: '#7d9cff' }), preset('Flat', { main: 0.2, ambient: 3, color: '#ffffff' }),
      btn('Shadows', () => { l.shadows = !l.shadows; environment(); commit(); panel(); }, l.shadows ? 'on' : '')),
    control('Ambient', l.ambient, 0, 4, 0.05, set('ambient')), control('Main light', l.main, 0, 5, 0.05, set('main')),
    field('Light colour', h('input', { type: 'color', value: l.color, oninput: e => { l.color = e.target.value; environment(); }, onchange: commit }))];
  },
  text() {
    const input = h('input', { type: 'text', placeholder: 'Your text', maxLength: 60 });
    const color = h('input', { type: 'color', value: '#ffffff' });
    return [field('Text', input), field('Colour', color), btn('Add text', async () => {
      const words = input.value.trim();
      if (!words) return;
      const c = h('canvas'), g = c.getContext('2d');
      g.font = 'bold 100px system-ui';
      c.width = Math.min(2048, Math.ceil(g.measureText(words).width) + 40); c.height = 140;
      g.font = 'bold 100px system-ui'; g.textBaseline = 'middle'; g.fillStyle = color.value; g.fillText(words, 20, 74);
      const blob = await new Promise(r => c.toBlob(r));
      await importFiles([new File([blob], words.replace(/[^\w ]/g, '') + '.png', { type: 'image/png' })]);
    }, 'wide accent')];
  },
  unrender() {
    const it = item();
    const models = items.filter(i => i.type === 'model');
    const chooser = h('div', { className: 'chips' }, models.map(i => btn(i.name, () => { sel = i.id; panel(); }, i.id === sel ? 'on' : '')));
    if (!it || it.type !== 'model') return [chooser, h('p', { className: 'note' }, models.length ? 'Pick a model to simplify.' : 'Import a model first.')];
    const total = countTris(it.object, true), now = countTris(it.object);
    let target = it.preview || Math.round(total / 4);
    const apply = async t => { await simplify(it.object, t); it.preview = t < total ? t : 0; commit(); panel(); };
    return [chooser,
      h('p', { className: 'stats' }, `${it.name}\nOriginal: ${total.toLocaleString()} polygons\nPreview: ${now.toLocaleString()} polygons${now < total ? ' (SIMPLIFIED)' : ' (full)'}`),
      control('Target polygons', target, Math.min(total, 12), total, 1, v => { target = Math.round(v); }),
      h('div', { className: 'chips' }, btn('Low 10%', () => apply(Math.round(total * 0.1))), btn('Medium 25%', () => apply(Math.round(total * 0.25))), btn('High 50%', () => apply(Math.round(total * 0.5))),
        btn('Apply', () => apply(target), 'accent'), btn('RENDER (restore)', () => { restore(it.object); it.preview = 0; commit(); panel(); })),
      h('p', { className: 'note' }, 'Your original model is never changed, and export always uses it.')];
  },
  settings() {
    const num = (label, value, fn) => field(label, h('input', { type: 'number', min: 1, max: 600, value, onchange: e => { const v = +e.target.value; if (v >= 1 && v <= 600) fn(v); } }));
    return [num('Duration (seconds)', S.duration, v => { S.duration = v; seek(frame); commit(); }),
      field('Frame rate', choose([24, 30, 60], S.fps, v => {
        const k = v / S.fps;
        for (const keys of Object.values(S.tracks)) {
          const map = new Map(keys.map(x => [Math.round(x.f * k), x]));
          keys.splice(0, keys.length, ...[...map].map(([f, x]) => ({ ...x, f })));
        }
        picked = null; S.fps = +v; seek(frame * k); commit();
      })),
      field('Canvas', choose([...new Set(['16:9', '9:16', '1:1', '4:3', S.aspect])], S.aspect, v => { S.aspect = v; shot.aspect = aspect(); shot.updateProjectionMatrix(); sized = ''; commit(); })),
      btn('App settings', settings, 'wide')];
  }
};
function modeChips(scale = true) {
  return h('div', { className: 'chips inline' }, [['translate', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale']].filter(([m]) => scale || m !== 'scale')
    .map(([m, n]) => btn(n, () => { gizmo.setMode(m); panel(); }, gizmo.mode === m ? 'on' : '')));
}
function attach() {
  const it = item();
  let target = null;
  if (sel === 'cam' && tool === 'camera' && !camView) target = shot;
  else if (it && tool === 'pose') target = it.bones[bone] || null;
  else if (it && it.object.visible && !(it.overlay && !camView)) target = it.object;
  if (sel === 'cam' && gizmo.mode === 'scale') gizmo.setMode('translate');
  if (target) gizmo.attach(target); else gizmo.detach();
}
function panel() {
  const box = $('panel');
  const open = !!panels[tool];
  box.hidden = !open;
  $('editor').classList.toggle('open', open);
  document.querySelectorAll('#tools button').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
  if (!open) return;
  const at = $('panelBody').scrollTop;
  $('panelBody').replaceChildren(...panels[tool]().filter(Boolean));
  $('panelBody').scrollTop = at;
}
function refresh() {
  panel(); attach(); drawTimeline();
  $('warn').hidden = items.filter(i => i.type === 'model').length <= 5;
  $('quality').textContent = items.some(i => i.preview) ? 'LOW-POLY' : 'FULL';
}

// ---------- viewport interaction ----------
gizmo.addEventListener('dragging-changed', e => {
  orbit.enabled = !e.value;
  if (!e.value) { edited(sel === 'cam' ? ['cam|position', 'cam|quaternion'] : targetChannels().filter(c => !c.endsWith('visible'))); refresh(); }
});
orbit.addEventListener('end', () => { if (camView) { edited(['cam|position', 'cam|quaternion']); drawTimeline(); } });
function setCamView(on) {
  camView = on;
  gizmo.camera = on ? shot : view;
  orbit.object = on ? shot : view;
  if (on) {
    orbit.userData = orbit.target.clone();
    const distance = Math.max(0.5, shot.position.distanceTo(orbit.target));
    orbit.target.copy(shot.position).add(shot.getWorldDirection(new THREE.Vector3()).multiplyScalar(distance));
  } else if (orbit.userData) { orbit.target.copy(orbit.userData); orbit.update(); }
  $('camview').classList.toggle('on', on);
  sized = ''; attach();
}
let down = null;
canvas.addEventListener('pointerdown', e => { down = gizmo.axis ? null : [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6 || camView) return;
  const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const it = item();
  if (tool === 'pose' && it?.bones.length) {
    let best = 24, found = -1;
    const v = new THREE.Vector3();
    it.bones.forEach((b, i) => {
      b.getWorldPosition(v).project(view);
      const d = Math.hypot((v.x + 1) / 2 * r.width - x, (1 - v.y) / 2 * r.height - y);
      if (d < best) { best = d; found = i; }
    });
    if (found >= 0) { bone = found; refresh(); }
    return;
  }
  if (placing) {
    const target = items.find(i => i.id === S.pov?.id);
    const aimRay = new THREE.Raycaster();
    aimRay.setFromCamera(new THREE.Vector2(x / r.width * 2 - 1, 1 - y / r.height * 2), view);
    const hit = target && aimRay.intersectObject(target.object, true)[0];
    if (!hit) return;
    // Follow the head if there is one, otherwise the closest bone.
    let near = target.bones.findIndex(b => /head/i.test(b.name) && !/end|top/i.test(b.name));
    if (near < 0 && target.bones.length) near = target.bones.map((b, i) => [b.getWorldPosition(new THREE.Vector3()).distanceTo(hit.point), i]).sort((a, b) => a[0] - b[0])[0][1];
    placing = false; tool = 'camera';
    setPov(target, near, hit.point);
    return;
  }
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(x / r.width * 2 - 1, 1 - y / r.height * 2), view);
  let o = ray.intersectObjects(items.filter(i => i.object.visible && !i.overlay).map(i => i.object), true)[0]?.object;
  while (o && !o.userData.item) o = o.parent;
  sel = o?.userData.item || null;
  bone = -1;
  if (sel && tool !== 'object') tool = 'object';
  refresh();
});

// ---------- export ----------
function exportScreen() {
  play(false);
  const res = choose(['480p', '720p', '1080p'], '720p'), fps = choose([24, 30, 60], S.fps), quality = choose(['Low', 'Medium', 'High'], 'Medium');
  const estimate = h('p', { className: 'note' }), bar = h('progress', { max: 1, value: 0, hidden: true }), state = h('p', { className: 'note' });
  const dims = () => {
    const short = parseInt(res.value), a = aspect(), even = n => Math.round(n / 2) * 2;
    return a >= 1 ? [even(short * a), short] : [short, even(short / a)];
  };
  const rate = () => { const [w, hh] = dims(); return Math.round(w * hh * fps.value * { Low: 0.06, Medium: 0.12, High: 0.2 }[quality.value]); };
  const update = () => { estimate.textContent = `${dims().join(' × ')} · about ${(rate() * S.duration / 8e6).toFixed(1)} MB`; };
  res.onchange = fps.onchange = quality.onchange = update;
  let cancel = false;
  const go = btn('EXPORT VIDEO', async () => {
    go.disabled = true; bar.hidden = false; box.el.dataset.lock = 1; cancel = false; busy = true;
    const [width, height] = dims(), rateNow = rate(), f = +fps.value, resume = frame;
    const previews = items.filter(i => i.preview);
    const before = items.map(i => i.object.quaternion.clone());
    try {
      previews.forEach(i => restore(i.object));
      renderer.setPixelRatio(1); renderer.setSize(width, height, false);
      fx.reset();
      const track = await audio.mix(S.sounds, buffers, Math.max(1, Math.round(S.duration * f)) / f);
      const blob = await encode({
        audio: track,
        canvas, width, height, fps: f, bitrate: rateNow, frames: Math.max(1, Math.round(S.duration * f)),
        draw: i => { frame = i * S.fps / f; evaluate(frame); render(true); },
        progress: p => { bar.value = p; state.textContent = `Rendering ${Math.round(p * 100)}%`; },
        cancelled: () => cancel
      });
      if (blob) { state.textContent = `Done: ${(blob.size / 1e6).toFixed(1)} MB`; await deliver(blob, P.name); }
      else state.textContent = 'Export cancelled.';
    } catch (e) { state.textContent = 'Export failed: ' + e.message; }
    for (const i of previews) await simplify(i.object, i.preview);
    items.forEach((i, n) => i.object.quaternion.copy(before[n]));
    frame = resume; sized = ''; busy = false; fx.reset(); evaluate(frame); drawTimeline();
    go.disabled = false; delete box.el.dataset.lock;
  }, 'wide accent');
  const box = sheet('Export video', field('Resolution', res), field('Frame rate', fps), field('Quality', quality), estimate,
    h('p', { className: 'note' }, 'This makes an MP4. Your editable project is saved separately.'), go, bar, state,
    btn('Cancel / close', () => { if (busy) cancel = true; else box.close(); }, 'wide'));
  update();
}

// ---------- open / close ----------
async function openProject(meta) {
  if (busy) return;
  busy = true;
  const loading = sheet('Opening project…', h('div', { className: 'spinner' }));
  loading.el.dataset.lock = 1;
  try {
    const data = await db.load(meta.id);
    registry = new Map();
    const { state, assets } = upgrade(data, meta);
    bgTexture = null;
    clips = new Map(); buffers = new Map(); selecting = null;
    for (const s of state.sounds || []) {
      if (clips.has(s.asset)) continue;
      const file = assets.find(a => a.id === s.asset).files[0];
      clips.set(s.asset, file);
      buffers.set(s.asset, await audio.decode(file.blob));
    }
    const bg = await db.getBackdrop(meta.id);
    if (bg) await backdrop(bg);
    // Water was removed from the app; drop it from older projects.
    const gone = new Set(state.items.filter(d => d.type === 'water' || d.type === 'fluid' || ['Water splash', 'Bubbles'].includes(d.p?.kind)).map(d => d.id));
    state.items = state.items.filter(d => !gone.has(d.id));
    for (const c of Object.keys(state.tracks)) if (gone.has(c.split('|')[1])) delete state.tracks[c];
    for (const d of state.items) {
      const it = await create(d.id, d.type, assets.find(a => a.id === d.id).files, d.name);
      if (!d.bones) d.bones = [];
      it.preview = d.preview || 0;
      if (it.preview) await simplify(it.object, it.preview);
    }
    P = meta; items = []; apply(state);
    items.forEach(i => { if (i.clip >= 0) i.mixer.clipAction(i.object.userData.clips[i.clip]).play(); });
    sel = null; bone = -1; tool = ''; frame = 0; scroll = 0; picked = null; playing = false; undo = []; redo = []; dirty = false;
    view.position.set(4, 3, 6); orbit.target.set(0, 1, 0); orbit.object = view; orbit.update(); setCamView(false);
    last = JSON.stringify(snapshot());
    $('title').textContent = meta.name; status('Saved');
    $('home').hidden = true; $('editor').hidden = false;
    busy = false;
    try { localStorage.openProject = meta.id; } catch {}
    evaluate(0); refresh(); requestAnimationFrame(loop);
  } catch (e) {
    P = null; busy = false;
    alert('This project could not be opened. It has not been changed. ' + e.message);
  }
  loading.close();
}
const defaults = (fps, duration, aspectRatio, bg) => ({
  fps, duration, aspect: aspectRatio, bg, backdrop: false, tracks: {}, fx: {}, light: { ambient: 1.5, main: 2, color: '#ffffff', shadows: true },
  sounds: [], items: [], shot: { position: [0, 1.6, 6], quaternion: [0, 0, 0, 1], fov: 45 }
});
// Projects saved by the first release.
function upgrade(data, meta) {
  if (data.state) return data;
  const state = defaults(30, 5, '16:9', '#141726');
  state.items = data.models.map(m => ({ id: m.id, type: 'model', name: m.name, position: m.position, quaternion: m.rotation, scale: m.scale, visible: m.visible, clip: -1, opacity: 1, tint: '#ffffff', bones: [] }));
  return { state, assets: data.models.map(m => ({ id: m.id, files: [...m.files].sort((a, b) => isModel(b.name) - isModel(a.name)) })) };
}
async function closeProject() {
  if (busy) return;
  play(false);
  if (dirty) await save(); else await saving;
  if (dirty && !confirm('The latest changes are not saved. Leave anyway?')) return;
  clearTimeout(timer);
  gizmo.detach();
  const used = new Set();
  registry.forEach(it => {
    it.object.removeFromParent();
    meshes(it.object).forEach(m => {
      used.add(m.geometry); if (m.userData.original) used.add(m.userData.original);
      [m.material].flat().forEach(mat => { used.add(mat); Object.values(mat).forEach(v => v?.isTexture && used.add(v)); });
    });
  });
  used.forEach(r => r.dispose());
  registry.clear(); clips.clear(); buffers.clear(); items = []; P = null; sel = null;
  try { delete localStorage.openProject; } catch {}
  $('editor').hidden = true; $('home').hidden = false;
  home();
}

// ---------- home ----------
function newProject() {
  let ratio = prefs.aspect;
  const name = h('input', { type: 'text', value: 'My animation', maxLength: 60 });
  const custom = h('input', { type: 'text', placeholder: 'Custom, e.g. 21:9', oninput: () => { if (/^\d+:\d+$/.test(custom.value)) { ratio = custom.value; mark(); } } });
  const cards = h('div', { className: 'chips' }, ['16:9', '9:16', '1:1', '4:3'].map(r => btn(r, () => { ratio = r; custom.value = ''; mark(); }, 'ratio')));
  const mark = () => [...cards.children].forEach(b => b.classList.toggle('on', b.textContent === ratio));
  const fps = choose([24, 30, 60], prefs.fps), duration = h('input', { type: 'number', value: 5, min: 1, max: 600 }), bg = h('input', { type: 'color', value: '#1a1c24' });
  const box = sheet('New project', field('Name', name), cards, field('Custom ratio', custom), field('Frame rate', fps), field('Duration (s)', duration), field('Background', bg),
    btn('Create project', async () => {
      const [a, b] = ratio.split(':').map(Number);
      if (!(a > 0 && b > 0 && a / b <= 4 && b / a <= 4)) return alert('Use a ratio between 1:4 and 4:1.');
      const meta = { id: uid(), name: name.value.trim() || 'Untitled', created: Date.now(), modified: Date.now(), duration: Math.max(1, Math.min(600, +duration.value || 5)), fps: +fps.value, aspect: ratio, count: 0 };
      await db.save(meta, { state: defaults(meta.fps, meta.duration, ratio, bg.value), assets: [] });
      box.close(); openProject(meta);
    }, 'wide accent'));
  mark();
}
function projectMenu(meta) {
  menu(meta.name, [
    ['Open', () => openProject(meta)],
    ['Rename', async () => { const n = prompt('Project name', meta.name)?.trim(); if (n) { await db.save({ ...meta, name: n, modified: Date.now() }); home(); } }],
    ['Duplicate', async () => {
      try {
        const copy = { ...meta, id: uid(), name: meta.name + ' copy', created: Date.now(), modified: Date.now() };
        await db.save(copy, await db.load(meta.id));
        const bg = await db.getBackdrop(meta.id);
        if (bg) await db.putBackdrop(copy.id, bg);
      } catch { alert('Could not duplicate. Storage may be full.'); }
      home();
    }],
    ['Delete', async () => { if (confirm(`Delete "${meta.name}" permanently?`)) { await db.remove(meta.id); home(); } }],
    ['Project information', () => alert(`${meta.name}\nCreated: ${new Date(meta.created).toLocaleString()}\nModified: ${new Date(meta.modified).toLocaleString()}\nCanvas: ${meta.aspect || '16:9'} at ${meta.fps || 30} FPS\nDuration: ${meta.duration || 5}s\nObjects: ${meta.count ?? 'unknown'}`)]
  ]);
}
function card(meta) {
  const more = btn('', e => { e.stopPropagation(); projectMenu(meta); }, 'more', 'more');
  const el = h('div', { className: 'card', onclick: () => openProject(meta) },
    meta.thumb ? h('img', { src: meta.thumb, alt: '' }) : h('div', { className: 'blank' }),
    h('div', {}, h('b', {}, meta.name), h('small', {}, `Edited ${new Date(meta.modified).toLocaleString()}`),
      h('small', {}, `Created ${new Date(meta.created).toLocaleDateString()} · ${meta.duration || 5}s · ${meta.aspect || '16:9'}`)), more);
  el.oncontextmenu = e => { e.preventDefault(); projectMenu(meta); };
  return el;
}
async function checkStorage() {
  const est = await navigator.storage?.estimate?.();
  const low = est?.quota && est.quota - est.usage < 200e6;
  $('storage').textContent = low ? 'Storage is running low. Free up space to keep saving safely.' : '';
  return est;
}
async function home() {
  const all = (await db.list()).sort((a, b) => b.modified - a.modified);
  $('recent').replaceChildren(...all.slice(0, 4).map(card));
  $('all').replaceChildren(...all.map(card));
  if (!all.length) $('all').textContent = 'No projects yet. Tap New project to start.';
  $('recentTitle').hidden = $('recent').hidden = !all.length;
  checkStorage();
}
async function settings() {
  const est = await navigator.storage?.estimate?.();
  const set = (k, cast = String) => v => { prefs[k] = cast(v); sized = ''; savePrefs(); if (P) drawTimeline(); };
  const check = (label, k) => field(label, h('input', { type: 'checkbox', checked: prefs[k], onchange: e => set(k, Boolean)(e.target.checked) }));
  sheet('Settings',
    h('h4', {}, 'Appearance'), field('Home theme', choose(['light', 'dark'], prefs.theme, set('theme'))),
    h('h4', {}, 'New projects'), field('Frame rate', choose([24, 30, 60], prefs.fps, set('fps', Number))), field('Canvas', choose(['16:9', '9:16', '1:1', '4:3'], prefs.aspect, set('aspect'))),
    h('h4', {}, 'Editor'), field('Preview pixel density', choose([0.75, 1, 1.5, 2], prefs.quality, set('quality', Number))), check('Grid and light guide', 'grid'), check('Autosave', 'autosave'),
    h('h4', {}, 'Storage'), h('p', { className: 'note' }, est ? `${(est.usage / 1e6).toFixed(1)} MB used of about ${(est.quota / 1e9).toFixed(1)} GB available to the app.` : 'Not reported by this device.'),
    h('h4', {}, 'About'), h('p', { className: 'note' }, '3D Animation Studio 0.2'));
}

// ---------- wiring ----------
document.querySelectorAll('[data-icon]').forEach(e => e.insertAdjacentHTML('afterbegin', icon(e.dataset.icon)));
for (const [id, label] of [['import', 'Import'], ['presets', 'Animations'], ['particles', 'Particles'], ['object', 'Object'], ['pose', 'Pose'], ['camera', 'Camera'], ['effects', 'Effects'], ['sound', 'Sound'], ['background', 'Background'], ['lighting', 'Lighting'], ['text', 'Text'], ['unrender', 'UNRENDER'], ['settings', 'Settings']]) {
  const b = btn(label, () => {
    tool = tool === id ? '' : id;
    if (tool === 'effects' && !S.fx[sel]) sel = Object.keys(S.fx)[0] || sel;
    if (tool === 'camera') sel = 'cam';
    refresh();
  }, '', id);
  b.dataset.tool = id;
  $('tools').append(b);
}
$('new').onclick = newProject;
$('appSettings').onclick = settings;
$('back').onclick = closeProject;
$('save').onclick = save;
$('export').onclick = exportScreen;
$('undo').onclick = () => step(undo, redo);
$('redo').onclick = () => step(redo, undo);
$('play').onclick = () => play();
$('key').onclick = () => toggleKey();
const keyframes = () => [...new Set(Object.values(S.tracks).flatMap(k => k.map(x => x.f)))].sort((a, b) => a - b);
$('prev').onclick = () => seek(keyframes().findLast(f => f < frame) ?? 0);
$('next').onclick = () => seek(keyframes().find(f => f > frame) ?? end());
$('graph').onclick = () => graph();
$('zoomIn').onclick = () => { zoom = Math.min(30, zoom * 1.5); drawTimeline(); };
$('zoomOut').onclick = () => { zoom = Math.max(0.5, zoom / 1.5); drawTimeline(); };
$('collapse').onclick = () => { $('editor').classList.toggle('slim'); drawTimeline(); };
$('auto').onclick = () => { autoKey = !autoKey; $('auto').classList.toggle('on', autoKey); $('auto').textContent = autoKey ? 'Auto ●' : 'Auto'; };
$('multi').onclick = toggleSelect;
$('savePreset').onclick = savePreset;
$('length').onclick = () => {
  const v = Number(prompt('Animation length in seconds (1 to 600)', S.duration));
  if (!(v >= 1 && v <= 600)) return;
  S.duration = v; seek(frame); commit(); refresh();
};
// Drag the handle above the playback controls to make the timeline taller or shorter.
const setDock = px => {
  const max = document.querySelector('main').clientHeight - 120;
  $('dock').style.setProperty('--dock', Math.max(220, Math.min(max, px)) + 'px');
  $('dock').classList.add('sized');
};
let resize = null;
$('sizer').onpointerdown = e => { $('sizer').setPointerCapture(e.pointerId); resize = { y: e.clientY, h: $('dock').offsetHeight }; };
$('sizer').onpointermove = e => { if (resize) setDock(resize.h + resize.y - e.clientY); };
$('sizer').onpointerup = $('sizer').onpointercancel = () => { resize = null; };
$('close').onclick = () => { tool = ''; refresh(); };
$('grab').onclick = () => $('panel').classList.toggle('tall');
// Viewport tools: choose what a one-finger drag does.
for (const [id, action] of [['orbit', THREE.TOUCH.ROTATE], ['pan', THREE.TOUCH.PAN], ['dolly', THREE.TOUCH.DOLLY_PAN]]) {
  $(id).onclick = () => {
    orbit.touches.ONE = action === THREE.TOUCH.DOLLY_PAN ? THREE.TOUCH.PAN : action;
    orbit.mouseButtons.LEFT = { orbit: THREE.MOUSE.ROTATE, pan: THREE.MOUSE.PAN, dolly: THREE.MOUSE.DOLLY }[id];
    if (id === 'dolly') { const o = orbit.object.position; o.sub(orbit.target).multiplyScalar(0.8).add(orbit.target); orbit.update(); if (camView) edited(['cam|position']); }
    ['orbit', 'pan'].forEach(n => $(n).classList.toggle('on', n === id));
  };
}
$('focus').onclick = () => {
  const target = tool === 'pose' && item()?.bones[bone] ? item().bones[bone].getWorldPosition(new THREE.Vector3()) : item() ? new THREE.Box3().setFromObject(item().object).getCenter(new THREE.Vector3()) : null;
  if (!target) return;
  orbit.object.position.add(target.clone().sub(orbit.target)); orbit.target.copy(target); orbit.update();
  if (camView) edited(['cam|position', 'cam|quaternion']);
};
$('reset').onclick = () => { if (camView) setCamView(false); view.position.set(4, 3, 6); orbit.target.set(0, 1, 0); orbit.update(); };
$('camview').onclick = () => { setCamView(!camView); panel(); };
new ResizeObserver(() => P && drawTimeline()).observe(tl);
document.addEventListener('visibilitychange', () => { if (document.hidden && dirty) save(); });
if (Capacitor.isNativePlatform()) App.addListener('backButton', () => {
  const modal = document.querySelector('.modal:last-of-type');
  if (modal) { if (!modal.dataset.lock) modal.remove(); }
  else if (P && tool) { tool = ''; refresh(); }
  else if (P) closeProject();
  else App.exitApp();
});
savePrefs();
navigator.storage?.persist?.();
// Recovery: if the app was closed while a project was open, offer to reopen it.
home().then(async () => {
  let id;
  try { id = localStorage.openProject; delete localStorage.openProject; } catch {}
  const meta = id && (await db.list()).find(m => m.id === id);
  if (meta && confirm(`Reopen "${meta.name}" where you left off?`)) openProject(meta);
});
