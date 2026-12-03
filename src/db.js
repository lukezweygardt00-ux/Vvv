// Projects (metadata) and scenes (full editable data, including model files) live in IndexedDB.
const open = new Promise((res, rej) => {
  const r = indexedDB.open('studio', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('scene'); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

async function run(stores, mode, fn) {
  const db = await open;
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode);
    const out = fn(t);
    t.oncomplete = () => res(out && out.result);
    t.onabort = t.onerror = () => rej(t.error);
  });
}

export const list = () => run(['meta'], 'readonly', t => t.objectStore('meta').getAll());
export const load = id => run(['scene'], 'readonly', t => t.objectStore('scene').get(id));
export const save = (meta, scene) => run(['meta', 'scene'], 'readwrite', t => {
  t.objectStore('meta').put(meta);
  if (scene) t.objectStore('scene').put(scene, meta.id);
});
export const remove = id => run(['meta', 'scene'], 'readwrite', t => {
  t.objectStore('meta').delete(id);
  t.objectStore('scene').delete(id);
  t.objectStore('scene').delete(id + ':bg');
});
export const getBackdrop = id => load(id + ':bg');
export const putBackdrop = (id, blob) => run(['scene'], 'readwrite', t => t.objectStore('scene').put(blob, id + ':bg'));
