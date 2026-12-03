import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import * as db from './db.js';

const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- viewport ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
$('view').append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x141726);
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 2000);
const grid = new THREE.GridHelper(20, 20, 0x4a6cff, 0x2a2f48);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(3, 6, 4);
scene.add(grid, sun, new THREE.HemisphereLight(0xffffff, 0x333355, 1.5));
const orbit = new OrbitControls(camera, renderer.domElement);
const gizmo = new TransformControls(camera, renderer.domElement);
gizmo.setSize(1.2);
const helper = gizmo.getHelper();
scene.add(helper);
gizmo.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; if (!e.value) changed(); });

let project = null;   // metadata of the open project
let models = [];      // { id, name, files, object }
let selected = null;
let dirty = false, timer = 0, queue = Promise.resolve();

const draw = () => renderer.render(scene, camera);
function frame() {
  if (!project) return;
  const { clientWidth: w, clientHeight: h } = $('view');
  const size = renderer.getSize(new THREE.Vector2());
  if (w && h && (size.x !== w || size.y !== h)) {
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  draw();
  requestAnimationFrame(frame);
}

// ---------- model import ----------
// files: [{name, blob}] — the originals are stored untouched, so textures, materials and rigs survive.
async function parse(files) {
  const main = files.find(f => /\.(glb|gltf|obj)$/i.test(f.name));
  if (!main) throw new Error('Choose a .glb, .gltf or .obj file');
  const urls = new Map(files.map(f => [f.name.toLowerCase(), URL.createObjectURL(f.blob)]));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(u => urls.get(decodeURIComponent(u.split('/').pop()).toLowerCase()) || u);
  try {
    if (/\.obj$/i.test(main.name)) return new OBJLoader(manager).parse(await main.blob.text());
    const gltf = await new GLTFLoader(manager).parseAsync(await main.blob.arrayBuffer(), '');
    gltf.scene.animations = gltf.animations;
    return gltf.scene;
  } finally {
    setTimeout(() => urls.forEach(u => URL.revokeObjectURL(u)), 30000);
  }
}

// Wrap the model so that user transforms never overwrite the file's own root transform.
function wrap(content, normalise) {
  const object = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(content);
  object.add(inner);
  const box = new THREE.Box3().setFromObject(content);
  const size = box.getSize(new THREE.Vector3());
  const k = 2 / (Math.max(size.x, size.y, size.z) || 1);
  const c = box.getCenter(new THREE.Vector3());
  inner.scale.setScalar(k);
  inner.position.set(-c.x * k, -box.min.y * k, -c.z * k);
  return object;
}

async function importFiles(list) {
  const files = [...list].map(f => ({ name: f.name, blob: f }));
  const mains = files.filter(f => /\.(glb|gltf|obj)$/i.test(f.name));
  if (!mains.length) return alert('Choose a .glb, .gltf or .obj file. For .gltf, select its .bin and textures at the same time.');
  const extras = files.filter(f => !mains.includes(f));
  const target = project;
  for (const main of mains) {
    $('status').textContent = 'Importing…';
    try {
      const own = [main, ...extras];
      const object = wrap(await parse(own));
      if (project !== target) return;
      const m = { id: uid(), name: main.name.replace(/\.\w+$/, ''), files: own, object };
      models.push(m);
      scene.add(object);
      select(m);
      changed();
    } catch (e) {
      alert(`Could not import ${main.name}: ${e.message}`);
      $('status').textContent = '';
    }
  }
}

function select(m) {
  selected = m;
  if (m && m.object.visible) gizmo.attach(m.object); else gizmo.detach();
  $('models').replaceChildren(...models.map(x => {
    const b = document.createElement('button');
    b.textContent = x.name + (x.object.visible ? '' : ' (hidden)');
    b.className = x === selected ? 'on' : '';
    b.onclick = () => select(x);
    return b;
  }));
  $('warn').hidden = models.length <= 5;
}

// ---------- saving ----------
function changed() {
  dirty = true;
  $('status').textContent = 'Unsaved';
  clearTimeout(timer);
  timer = setTimeout(save, 1500);
}

function snapshot() {
  return {
    camera: { position: camera.position.toArray(), target: orbit.target.toArray() },
    models: models.map(m => ({
      id: m.id, name: m.name, files: m.files, visible: m.object.visible,
      position: m.object.position.toArray(), rotation: m.object.quaternion.toArray(), scale: m.object.scale.toArray()
    }))
  };
}

function save() {
  clearTimeout(timer);
  if (!project) return queue;
  const meta = project, data = snapshot();
  draw();
  const thumb = document.createElement('canvas');
  thumb.width = 320; thumb.height = 240;
  const src = renderer.domElement;
  if (src.width && src.height) {
    const k = Math.max(320 / src.width, 240 / src.height);
    thumb.getContext('2d').drawImage(src, (320 - src.width * k) / 2, (240 - src.height * k) / 2, src.width * k, src.height * k);
    meta.thumb = thumb.toDataURL('image/jpeg', 0.7);
  }
  meta.modified = Date.now();
  dirty = false;
  queue = queue.then(() => db.save(meta, data)).then(
    () => { if (!dirty) $('status').textContent = 'Saved'; },
    e => { dirty = true; $('status').textContent = 'Save failed'; alert('Save failed. Your device may be out of storage. ' + (e?.message || '')); }
  );
  return queue;
}

// ---------- editor open / close ----------
async function openProject(meta) {
  const data = await db.load(meta.id);
  const loaded = [];
  try {
    for (const s of data.models) {
      const object = wrap(await parse(s.files));
      object.position.fromArray(s.position);
      object.quaternion.fromArray(s.rotation);
      object.scale.fromArray(s.scale);
      object.visible = s.visible;
      loaded.push({ id: s.id, name: s.name, files: s.files, object });
    }
  } catch (e) {
    return alert('This project could not be opened. It has not been changed. ' + e.message);
  }
  project = meta;
  models = loaded;
  models.forEach(m => scene.add(m.object));
  camera.position.fromArray(data.camera.position);
  orbit.target.fromArray(data.camera.target);
  orbit.update();
  $('title').textContent = meta.name;
  $('status').textContent = 'Saved';
  $('home').hidden = true;
  $('editor').hidden = false;
  setMode('translate');
  select(null);
  frame();
}

async function close() {
  if (dirty) await save(); else await queue;
  if (dirty && !confirm('The latest changes are not saved. Leave anyway?')) return;
  clearTimeout(timer);
  gizmo.detach();
  models.forEach(m => scene.remove(m.object));
  // Duplicated models share GPU resources, so dispose each resource once.
  const used = new Set();
  models.forEach(m => m.object.traverse(o => {
    if (o.geometry) used.add(o.geometry);
    [o.material].flat().filter(Boolean).forEach(mat => {
      used.add(mat);
      Object.values(mat).forEach(v => v?.isTexture && used.add(v));
    });
  }));
  used.forEach(r => r.dispose());
  models = []; selected = null; project = null; dirty = false;
  $('editor').hidden = true;
  $('home').hidden = false;
  home();
}

// ---------- home ----------
function card(meta) {
  const el = document.createElement('div');
  el.className = 'card';
  const pic = document.createElement(meta.thumb ? 'img' : 'span');
  if (meta.thumb) pic.src = meta.thumb; else pic.className = 'blank';
  const body = document.createElement('div');
  const name = document.createElement('b');
  name.textContent = meta.name;
  const dates = document.createElement('small');
  dates.textContent = `Edited ${new Date(meta.modified).toLocaleString()}`;
  const made = document.createElement('small');
  made.textContent = `Created ${new Date(meta.created).toLocaleDateString()}`;
  const act = document.createElement('p');
  act.className = 'act';
  const button = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = e => { e.stopPropagation(); fn(); };
    act.append(b);
  };
  button('Rename', async () => {
    const n = prompt('Project name', meta.name)?.trim();
    if (n) { await db.save({ ...meta, name: n, modified: Date.now() }); home(); }
  });
  button('Duplicate', async () => {
    try {
      await db.save({ ...meta, id: uid(), name: meta.name + ' copy', created: Date.now(), modified: Date.now() }, await db.load(meta.id));
    } catch { alert('Could not duplicate. Storage may be full.'); }
    home();
  });
  button('Delete', async () => {
    if (confirm(`Delete "${meta.name}" permanently?`)) { await db.remove(meta.id); home(); }
  });
  body.append(name, dates, made, act);
  el.append(pic, body);
  el.onclick = () => openProject(meta);
  return el;
}

async function home() {
  const all = (await db.list()).sort((a, b) => b.modified - a.modified);
  $('recent').replaceChildren(...all.slice(0, 3).map(card));
  $('all').replaceChildren(...all.map(card));
  if (!all.length) $('all').textContent = 'No projects yet.';
  const est = await navigator.storage?.estimate?.();
  $('storage').textContent = est?.quota && est.quota - est.usage < 200e6 ? 'Storage is running low. Free up space to keep saving safely.' : '';
}

// ---------- buttons ----------
$('new').onclick = async () => {
  const name = prompt('Project name', 'My animation')?.trim();
  if (!name) return;
  const meta = { id: uid(), name, created: Date.now(), modified: Date.now() };
  await db.save(meta, { models: [], camera: { position: [4, 3, 6], target: [0, 1, 0] } });
  openProject(meta);
};
$('back').onclick = close;
$('save').onclick = save;
$('file').onchange = async e => { await importFiles(e.target.files); e.target.value = ''; };

function setMode(mode) {
  gizmo.setMode(mode);
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
}
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));

$('hide').onclick = () => { if (selected) { selected.object.visible = !selected.object.visible; select(selected); changed(); } };
$('ren').onclick = () => {
  const n = selected && prompt('Model name', selected.name)?.trim();
  if (n) { selected.name = n; select(selected); changed(); }
};
$('del').onclick = () => {
  if (!selected || !confirm(`Delete "${selected.name}" from the scene?`)) return;
  scene.remove(selected.object);
  models = models.filter(m => m !== selected);
  select(null);
  changed();
};
$('dup').onclick = async () => {
  if (!selected) return;
  const src = selected, target = project;
  const object = wrap(await parse(src.files));
  if (project !== target) return;
  object.position.copy(src.object.position).x += 1;
  object.quaternion.copy(src.object.quaternion);
  object.scale.copy(src.object.scale);
  const m = { id: uid(), name: src.name + ' copy', files: src.files, object };
  models.push(m);
  scene.add(object);
  select(m);
  changed();
};
$('focus').onclick = () => {
  if (!selected) return;
  const c = new THREE.Box3().setFromObject(selected.object).getCenter(new THREE.Vector3());
  camera.position.add(c.clone().sub(orbit.target));
  orbit.target.copy(c);
  orbit.update();
  changed();
};
$('reset').onclick = () => { camera.position.set(4, 3, 6); orbit.target.set(0, 1, 0); orbit.update(); changed(); };
orbit.addEventListener('end', () => changed());

// Tap (not drag) selects a model.
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = gizmo.axis ? null : [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  const r = renderer.domElement.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const hit = ray.intersectObjects(models.filter(m => m.object.visible).map(m => m.object), true)[0];
  let o = hit?.object;
  while (o && !models.some(m => m.object === o)) o = o.parent;
  select(models.find(m => m.object === o) || null);
});

// Save when Android puts the app in the background.
document.addEventListener('visibilitychange', () => { if (document.hidden && dirty) save(); });
navigator.storage?.persist?.();
home();
