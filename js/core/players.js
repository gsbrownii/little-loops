// Players: "Who is playing?" (#/players), the player button on home, and the grown-up Players and
// Backup sections in settings. The data side (one progress blob per player) is js/core/storage.js.
//
// A player is an animal face (the Coloring animals in the Story Movie colors), so a child who cannot
// read still finds their own. Grown-ups add, change and remove players in settings; with one player
// (the default) nothing here shows up and the app behaves as it always has.
import { h, icon } from './dom.js';
import { storage, MAX_PLAYERS, PLAYER_ANIMALS } from './storage.js';
import { sound } from './sound.js';
import { loadJSON } from './data.js';
import { APP } from '../config.js';

export const SAY_WHO = 'Who is playing? Tap your animal.';

// Player colors (the ring around each face), one per slot.
const SLOT_COLORS = { p1: '#FFD166', p2: '#4CC9F0', p3: '#FF8FAB', p4: '#3DDC97' };
const NAMES = { cat: 'Cat', dog: 'Dog', bunny: 'Bunny', bear: 'Bear', penguin: 'Penguin', dinosaur: 'Dinosaur' };
export const animalName = (a) => NAMES[a] || a;

let artLoad = null;
/** The animal art (loaded once). Resolves null when it cannot be loaded (faces then show a dot). */
function loadFaces() {
  if (!artLoad) {
    artLoad = Promise.all([import('../modules/story/cast.js'), import('../modules/maker/ui.js')])
      .then(async ([cast, ui]) => {
        const art = await cast.loadArt(loadJSON);
        return (animal) => ui.castThumb(art, animal, null, { frame: 'face' });
      })
      .catch((err) => { console.warn('players: no animal art', err); artLoad = null; return null; });
  }
  return artLoad;
}

/** An element showing player p's face; the art fills in when it has loaded. */
export function face(p, cls = '') {
  const el = h('span', { class: `pl-face ${cls}`, style: { '--pl-color': SLOT_COLORS[p.id] || '#FFD166' }, dataset: { animal: p.animal } });
  loadFaces().then((draw) => {
    if (!draw) return;
    const markup = draw(p.animal);
    if (markup) el.innerHTML = markup; // our own SVG from validated art
  });
  return el;
}

/** More than one player on this device? (Then the app asks who is playing.) */
export const hasPlayers = () => storage.players.list().length > 1;

/** The home-screen button that shows who is playing (only when there is more than one player). */
export function playerButton(go) {
  if (!hasPlayers()) return null;
  const me = storage.players.current();
  const btn = h('button', { class: 'btn-round pl-me', type: 'button', 'aria-label': `Who is playing: ${animalName(me.animal)}` }, face(me)); // not spoken
  btn.addEventListener('click', () => { sound.play('tap'); go('#/players'); });
  return btn;
}

/** #/players: a big face per player; a tap picks that player and goes home. */
export function renderPlayers(root, { chrome, go }) {
  document.body.dataset.screen = 'players';
  chrome.setBack({ icon: 'home', to: '#/' });
  chrome.setActions([]);
  const cur = storage.players.current().id;
  const grid = h('div', { class: 'pl-grid', dataset: { count: String(storage.players.list().length) } },
    ...storage.players.list().map((p) => {
      const b = h('button', {
        class: p.id === cur ? 'pl-pick is-current' : 'pl-pick',
        type: 'button',
        dataset: { id: p.id },
        'aria-label': animalName(p.animal),
        style: { '--pl-color': SLOT_COLORS[p.id] },
      }, face(p, 'pl-face-big'));
      b.addEventListener('click', () => {
        storage.players.use(p.id);
        sound.play('pick');
        go('#/', { replace: true });
      });
      return b;
    }));
  root.replaceChildren(h('div', { class: 'screen-root players' }, grid));
  chrome.setInstruction(SAY_WHO);
}

/** Grown-up settings: the Players section (add / change animal / remove). */
export function playersSection(section, { onChange } = {}) {
  const body = h('div', { class: 'pl-set' });
  const render = () => {
    const list = storage.players.list();
    const cur = storage.players.current().id;
    const taken = new Set(list.map((p) => p.animal));
    const rows = list.map((p) => {
      const sel = h('select', { class: 'set-select pl-animal', 'aria-label': `Player animal: ${animalName(p.animal)}` }, // not spoken
        ...PLAYER_ANIMALS.filter((a) => a === p.animal || !taken.has(a)).map((a) => {
          const o = h('option', { value: a }, animalName(a));
          o.selected = a === p.animal;
          return o;
        }));
      sel.addEventListener('change', () => { storage.players.setAnimal(p.id, sel.value); sound.play('tap'); render(); onChange?.(); });
      const rm = list.length > 1
        ? h('button', {
            type: 'button', class: 'btn-pill btn-danger pl-remove', dataset: { id: p.id },
            onClick: () => {
              if (!window.confirm(`Remove the ${animalName(p.animal)} player? Their progress on this device will be deleted.`)) return; // not spoken
              storage.players.remove(p.id);
              sound.play('remove');
              render();
              onChange?.();
            },
          }, icon('trash'), 'Remove') // not spoken
        : null;
      return h('div', { class: 'set-row pl-row', dataset: { id: p.id } },
        h('span', { class: 'set-label pl-label' }, face(p), h('span', null, animalName(p.animal), p.id === cur ? h('small', null, 'Playing now') : null)), // not spoken
        h('span', { class: 'pl-controls' }, sel, rm));
    });
    const add = list.length < MAX_PLAYERS
      ? h('div', { class: 'set-row' },
          h('span', { class: 'set-label' }, 'Add a player', h('small', null, 'Each player keeps their own progress. Settings are shared.')), // not spoken
          h('button', {
            type: 'button', class: 'btn-pill pl-add',
            onClick: () => { storage.players.add(); sound.play('pick'); render(); onChange?.(); },
          }, 'Add player')) // not spoken
      : h('p', { class: 'set-note' }, `${MAX_PLAYERS} players is the most for one device.`); // not spoken
    body.replaceChildren(...rows, add,
      list.length > 1 ? h('p', { class: 'set-note' }, 'The app asks “Who is playing?” at the start. The face on the home screen switches player.') : null); // not spoken
  };
  render();
  return section('Players', body);
}

/** Grown-up settings: the Backup section (save a file / restore from a file). */
export function backupSection(section, { onRestored } = {}) {
  const status = h('p', { class: 'set-note pl-backup-status', 'aria-live': 'polite' });
  const file = h('input', { type: 'file', accept: '.json,application/json', class: 'pl-file', hidden: true });
  const save = () => {
    const doc = storage.exportBackup();
    const blob = new Blob([JSON.stringify(doc, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const day = doc.created.slice(0, 10);
    const a = h('a', { href: url, download: `little-loops-backup-${day}.json`, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    sound.play('drop');
    status.textContent = 'Backup file saved. Keep it somewhere safe, like your Files app or computer.'; // not spoken
  };
  file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (!f) return;
    let doc = null;
    try { doc = JSON.parse(await f.text()); } catch { doc = null; }
    const res = storage.checkBackup(doc);
    if (!res.ok) {
      status.textContent = res.error || 'That file could not be read.'; // not spoken
      sound.play('locked');
      return;
    }
    const n = res.backup.list.length;
    if (!window.confirm(`Restore this backup (${n} player${n === 1 ? '' : 's'})? Everything saved on this device now will be replaced.`)) return; // not spoken
    const ok = storage.restoreBackup(doc);
    sound.play(ok ? 'success' : 'locked');
    status.textContent = ok ? 'Backup restored.' : 'Restored, but this browser could not save all of it (storage full or private mode).'; // not spoken
    onRestored?.(ok);
  });
  return section('Backup',
    h('div', { class: 'set-row' },
      h('span', { class: 'set-label' }, 'Save a backup', h('small', null, 'A file with every player’s progress and these settings. Nothing is uploaded.')), // not spoken
      h('button', { type: 'button', class: 'btn-pill pl-save', onClick: save }, 'Save file')), // not spoken
    h('div', { class: 'set-row' },
      h('span', { class: 'set-label' }, 'Restore a backup', h('small', null, `Load a ${APP.name} backup file (replaces what is on this device).`)), // not spoken
      h('button', { type: 'button', class: 'btn-pill pl-restore', onClick: () => file.click() }, 'Choose file')), // not spoken
    file, status);
}
