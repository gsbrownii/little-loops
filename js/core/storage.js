// Tiny localStorage wrapper. Each player's progress lives in one JSON blob; grown-up settings
// (paths under 'settings.') live in the first blob, APP.storageKey, whoever is playing.
// Falls back to memory-only if storage is unavailable (private mode, blocked site data).
//
// Players (up to MAX_PLAYERS, each shown as an animal; see docs/ARCHITECTURE.md "Players"):
//   APP.storageKey            player slot p1's progress + the shared grown-up settings (the blob
//                             every earlier version wrote, so existing progress is player 1's)
//   APP.storageKey + ':p2'..  slots p2..p4: that player's progress only
//   APP.storageKey + ':players'  { v: 1, list: [{ id: 'p1', animal: 'cat' }, ...], current: 'p1' }
// With no players record there is one player (p1, the cat). Modules never see any of this: their
// ctx.store paths are read from and written to the current player's blob.
//
// Several copies of the app can share the blobs at the same time: two tabs, the installed app
// plus a browser tab, or a second deploy on the same github.io origin. So every write is
// read-modify-write: it re-reads the stored blob, changes only its own path and writes it back,
// and a 'storage' event from another copy drops the cached blob. One copy never erases what
// another one saved (two writes to the very same path: the last one wins).
//
// Paths are dot-separated ('robot.done.r01') and their segments come from content ids, so they
// are hardened: '__proto__', 'constructor' and 'prototype' are stored under an escaped key
// ('~__proto__') and never touch Object.prototype, and a node that is not a plain object (an
// array or a value left by a corrupt or foreign blob) counts as missing and is replaced on write.
import { APP } from '../config.js';

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const seg = (k) => (RESERVED.has(k) ? `~${k}` : k);

export const MAX_PLAYERS = 4;
export const PLAYER_SLOTS = ['p1', 'p2', 'p3', 'p4'];
/** The animals a player can be (the Coloring animals, in their order). */
export const PLAYER_ANIMALS = ['cat', 'dog', 'bunny', 'bear', 'penguin', 'dinosaur'];
export const BACKUP_FORMAT = 'little-loops-backup/1';
const BACKUP_MAX_CHARS = 4_500_000; // about what one site may keep in localStorage

const UNREADABLE = 0; // localStorage itself threw (private mode, blocked site data)
const CORRUPT = 1;    // something is stored, but it is not a JSON object

const slotKey = (id) => (id === 'p1' ? APP.storageKey : `${APP.storageKey}:${id}`);
const metaKey = () => `${APP.storageKey}:players`;

function lsGet(key) {
  try {
    return { raw: window.localStorage.getItem(key) };
  } catch {
    return null;
  }
}

/** One stored JSON blob, cached in memory. */
function makeBlob(key) {
  let data = null;
  let persistent = true;
  const read = () => {
    const r = lsGet(key);
    if (!r) return UNREADABLE;
    if (!r.raw) return {};
    try {
      const v = JSON.parse(r.raw);
      if (isObj(v)) return v;
    } catch { /* fall through */ }
    return CORRUPT;
  };
  const blob = {
    key,
    load() {
      if (data) return data;
      const stored = read();
      // Only an unreadable storage means "not saving". A corrupt blob is simply started afresh
      // (the next save overwrites it).
      if (stored === UNREADABLE) persistent = false;
      data = isObj(stored) ? stored : {};
      return data;
    },
    /** Before a write: pick up what other copies of the app saved since we last looked. */
    refresh() {
      if (data && persistent) {
        const stored = read();
        if (isObj(stored)) data = stored; // unreadable / corrupt: keep what we have in memory
      }
      return blob.load();
    },
    replace(v) { data = v; },
    /** Write the blob. Returns false when storage refused it (full, blocked): memory-only from then on. */
    save() {
      try {
        window.localStorage.setItem(key, JSON.stringify(data));
        persistent = true;
      } catch {
        persistent = false;
      }
      return persistent;
    },
    drop() { if (persistent) data = null; },
    forget() { data = null; },
    get persistent() { blob.load(); return persistent; },
  };
  return blob;
}

// ---- players ------------------------------------------------------------------------------------

/** A clean players record from anything (always at least one player; ids and animals unique). */
export function cleanPlayers(raw) {
  const list = [];
  const ids = new Set();
  const animals = new Set();
  const src = isObj(raw) && Array.isArray(raw.list) ? raw.list : [];
  for (const p of src) {
    if (!isObj(p) || !PLAYER_SLOTS.includes(p.id) || ids.has(p.id)) continue;
    let animal = PLAYER_ANIMALS.includes(p.animal) && !animals.has(p.animal) ? p.animal : null;
    if (!animal) animal = PLAYER_ANIMALS.find((a) => !animals.has(a));
    ids.add(p.id);
    animals.add(animal);
    list.push({ id: p.id, animal });
    if (list.length >= MAX_PLAYERS) break;
  }
  if (!list.length) list.push({ id: 'p1', animal: 'cat' });
  const current = isObj(raw) && list.some((p) => p.id === raw.current) ? raw.current : list[0].id;
  return { v: 1, list, current };
}

let meta = null;
function loadMeta() {
  if (meta) return meta;
  const r = lsGet(metaKey());
  let raw = null;
  if (r && r.raw) { try { raw = JSON.parse(r.raw); } catch { raw = null; } }
  meta = cleanPlayers(raw);
  return meta;
}
function saveMeta(next) {
  meta = cleanPlayers(next);
  try { window.localStorage.setItem(metaKey(), JSON.stringify(meta)); return true; } catch { return false; }
}

const shared = makeBlob(APP.storageKey); // settings (and player p1's progress)
const blobs = new Map([['p1', shared]]);
const blobFor = (id) => {
  if (!blobs.has(id)) blobs.set(id, makeBlob(slotKey(id)));
  return blobs.get(id);
};
const playerBlob = () => blobFor(loadMeta().current);

/** A fresh p1 blob that keeps only what every player shares (settings and shared game switches). */
function sharedOnly() {
  const old = shared.refresh();
  const out = isObj(old.settings) ? { settings: old.settings } : {};
  for (const p of sharedPaths) {
    const keys = p.split('.').map(seg);
    let src = old;
    for (const k of keys) src = isObj(src) && own(src, k) ? src[k] : undefined;
    if (src === undefined) continue;
    let dst = out;
    keys.slice(0, -1).forEach((k) => { if (!isObj(dst[k])) dst[k] = {}; dst = dst[k]; });
    dst[keys[keys.length - 1]] = src;
  }
  return out;
}

// Paths every player shares besides 'settings.*': each game's grown-up switches ('robot.unlockAll'),
// registered by the app when it loads a game (storage.share) and by the settings screen.
const sharedPaths = new Set();

/** Settings are shared by every player; everything else is the current player's. */
const blobOf = (path) => (String(path).split('.')[0] === 'settings' || sharedPaths.has(String(path)) ? shared : playerBlob());

function walk(blob, path, create) {
  const keys = String(path).split('.').map(seg);
  const last = keys.pop();
  let node = blob.load();
  for (const k of keys) {
    if (!own(node, k) || !isObj(node[k])) {
      if (!create) return [null, last];
      node[k] = {};
    }
    node = node[k];
  }
  return [node, last];
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Another tab / the installed app changed a blob (key null = it cleared all storage).
  // Memory-only mode keeps its unsaved state instead.
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key === metaKey()) meta = null;
    for (const b of blobs.values()) if (e.key === null || e.key === b.key) b.drop();
  });
}

export const storage = {
  /** get('robot.done.r01', false) */
  get(path, fallback) {
    const [node, last] = walk(blobOf(path), path, false);
    if (!node || !own(node, last)) return fallback;
    return node[last];
  },
  /** Returns true when the value reached localStorage, false when only memory holds it. */
  set(path, value) {
    const blob = blobOf(path);
    blob.refresh();
    const [node, last] = walk(blob, path, true);
    node[last] = value;
    return blob.save();
  },
  remove(path) {
    const blob = blobOf(path);
    blob.refresh();
    const [node, last] = walk(blob, path, false);
    if (node && own(node, last)) {
      delete node[last];
      blob.save();
    }
  },
  /** Wipe the current player's progress but keep grown-up settings (and any extra dot-paths in `keep`). */
  resetProgress(keep = []) {
    const blob = playerBlob();
    blob.refresh();
    const kept = keep.filter((p) => blobOf(p) === blob).map((p) => [p, storage.get(p)]).filter(([, v]) => v !== undefined);
    const settings = blob === shared ? blob.load().settings : undefined;
    const sharedKept = blob === shared ? [...sharedPaths].map((p) => [p, storage.get(p)]).filter(([, v]) => v !== undefined) : [];
    blob.replace(isObj(settings) ? { settings } : {});
    kept.push(...sharedKept);
    // Write the kept paths straight into the new blob (storage.set would re-read the old one).
    for (const [p, v] of kept) {
      const [node, last] = walk(blob, p, true);
      node[last] = v;
    }
    blob.save();
  },
  /** A view of storage rooted at `prefix` (each module gets storage.scope(moduleId)). */
  scope(prefix) {
    return {
      get: (p, fallback) => storage.get(`${prefix}.${p}`, fallback),
      set: (p, v) => storage.set(`${prefix}.${p}`, v), // true = saved, false = memory only
      remove: (p) => storage.remove(`${prefix}.${p}`),
      all: () => storage.get(prefix, {}),
    };
  },
  isPersistent: () => shared.persistent && playerBlob().persistent,

  /** Make these exact paths (a game's grown-up switches) shared by every player, like settings. */
  share(paths = []) { for (const p of paths) if (typeof p === 'string' && p) sharedPaths.add(p); },

  /** The players on this device (grown-ups add and remove them in settings). */
  players: {
    list: () => loadMeta().list.map((p) => ({ ...p })),
    current: () => ({ ...loadMeta().list.find((p) => p.id === loadMeta().current) }),
    /** Switch to player `id` (from now on every module path is that player's). */
    use(id) {
      const m = loadMeta();
      if (!m.list.some((p) => p.id === id) || m.current === id) return m.current === id;
      playerBlob().forget();
      saveMeta({ ...m, current: id });
      return true;
    },
    /** Add a player (the first free slot). Returns the new player, or null when the device is full. */
    add(animal) {
      const m = loadMeta();
      const id = PLAYER_SLOTS.find((s) => !m.list.some((p) => p.id === s));
      if (!id || m.list.length >= MAX_PLAYERS) return null;
      const used = new Set(m.list.map((p) => p.animal));
      const pick = PLAYER_ANIMALS.includes(animal) && !used.has(animal) ? animal : PLAYER_ANIMALS.find((a) => !used.has(a));
      // a slot that is free has no progress (removing a player clears it): start it clean
      const blob = blobFor(id);
      blob.replace(id === 'p1' ? sharedOnly() : {});
      blob.save();
      saveMeta({ ...m, list: [...m.list, { id, animal: pick }] });
      return { id, animal: pick };
    },
    /** Give player `id` another animal (one not taken by another player). */
    setAnimal(id, animal) {
      const m = loadMeta();
      if (!PLAYER_ANIMALS.includes(animal) || m.list.some((p) => p.id !== id && p.animal === animal)) return false;
      return saveMeta({ ...m, list: m.list.map((p) => (p.id === id ? { ...p, animal } : p)) });
    },
    /** Remove player `id` and their progress (never the last player). Settings stay. */
    remove(id) {
      const m = loadMeta();
      if (m.list.length <= 1 || !m.list.some((p) => p.id === id)) return false;
      const blob = blobFor(id);
      if (id === 'p1') {
        shared.replace(sharedOnly());
        shared.save();
      } else {
        try { window.localStorage.removeItem(blob.key); } catch { /* ignore */ }
        blob.forget();
      }
      const list = m.list.filter((p) => p.id !== id);
      saveMeta({ ...m, list, current: m.current === id ? list[0].id : m.current });
      return true;
    },
  },

  /** Everything this device saved (settings + every player's progress), as a backup object. */
  exportBackup(now = Date.now()) {
    const m = loadMeta();
    const players = {};
    for (const p of m.list) players[p.id] = JSON.parse(JSON.stringify(blobFor(p.id).refresh()));
    const settings = isObj(players.p1?.settings) ? players.p1.settings : (shared.refresh().settings || {});
    for (const id of Object.keys(players)) delete players[id].settings;
    return { format: BACKUP_FORMAT, app: APP.name, version: APP.version, created: new Date(now).toISOString(), list: m.list, settings, players };
  },

  /**
   * Check a backup (parsed JSON). Returns { ok, error?, backup? } where backup is the cleaned copy
   * restoreBackup writes. Nothing is changed.
   */
  checkBackup(doc) {
    if (!isObj(doc) || doc.format !== BACKUP_FORMAT) return { ok: false, error: 'This is not a Little Loops backup file.' }; // not spoken
    const list = cleanPlayers({ list: doc.list }).list.filter((p) => !Array.isArray(doc.list) || doc.list.some((q) => isObj(q) && q.id === p.id));
    if (!list.length) return { ok: false, error: 'The backup has no players in it.' }; // not spoken
    const players = {};
    for (const p of list) players[p.id] = isObj(doc.players?.[p.id]) ? doc.players[p.id] : {};
    const settings = isObj(doc.settings) ? doc.settings : {};
    let size = 0;
    try { size = JSON.stringify({ settings, players }).length; } catch { return { ok: false, error: 'The backup file is damaged.' }; } // not spoken
    if (size > BACKUP_MAX_CHARS) return { ok: false, error: 'The backup is too big for this browser.' }; // not spoken
    return { ok: true, backup: { list, settings, players } };
  },

  /** Replace everything on this device with a backup (after checkBackup). Returns true when it all saved. */
  restoreBackup(doc) {
    const res = storage.checkBackup(doc);
    if (!res.ok) return false;
    const { list, settings, players } = res.backup;
    // clear every slot first, so a player missing from the backup leaves nothing behind
    for (const id of PLAYER_SLOTS) {
      if (id !== 'p1') { try { window.localStorage.removeItem(slotKey(id)); } catch { /* ignore */ } }
      blobFor(id).forget();
    }
    let ok = true;
    for (const id of PLAYER_SLOTS) {
      const has = list.some((p) => p.id === id);
      if (id !== 'p1' && !has) continue;
      const blob = blobFor(id);
      const data = has ? JSON.parse(JSON.stringify(players[id])) : {};
      delete data.settings;
      blob.replace(id === 'p1' ? { ...data, settings: JSON.parse(JSON.stringify(settings)) } : data);
      ok = blob.save() && ok;
    }
    ok = saveMeta({ v: 1, list, current: list[0].id }) && ok;
    return ok;
  },
};
