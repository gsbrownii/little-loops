#!/usr/bin/env node
// Players and backups: the real js/core/storage.js on a fake localStorage (no browser).
//   node tools/test-players.mjs
let passes = 0;
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passes++; console.log(`  PASS  ${name}`); } else { failures++; console.log(`  FAIL  ${name}${detail ? ` -- ${detail}` : ''}`); }
};

// A fake browser: localStorage plus the 'storage' event another tab would send.
const ls = new Map();
let refuse = false;
const listeners = [];
globalThis.window = {
  addEventListener: (type, fn) => { if (type === 'storage') listeners.push(fn); },
  localStorage: {
    getItem: (k) => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => { if (refuse) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' }); ls.set(k, String(v)); },
    removeItem: (k) => ls.delete(k),
  },
};
/** Another copy of the app changed storage (key null = it cleared everything). */
const otherTab = (key) => listeners.forEach((fn) => fn({ key }));
const raw = (k) => JSON.parse(ls.get(k) || 'null');

const { storage, BACKUP_FORMAT, MAX_PLAYERS, cleanPlayers } = await import('../js/core/storage.js');
const { APP } = await import('../js/config.js');
const K = APP.storageKey;

console.log('\none player (the default, as before players existed)');
{
  // progress saved by an earlier version of the app
  ls.set(K, JSON.stringify({ settings: { rate: 'slow' }, robot: { done: { r01: true } } }));
  otherTab(null);
  check('one player, the cat', storage.players.list().length === 1 && storage.players.current().animal === 'cat');
  check('the old progress is player 1’s', storage.get('robot.done.r01') === true);
  storage.set('robot.done.r02', true);
  check('it is still saved in the same place', raw(K).robot.done.r02 === true && !ls.has(`${K}:players`));
}

console.log('\nseveral players');
{
  const dog = storage.players.add('dog');
  check('add a player', dog && dog.id === 'p2' && dog.animal === 'dog' && storage.players.list().length === 2);
  check('the new player does not start playing', storage.players.current().id === 'p1');
  storage.players.use('p2');
  check('switch player', storage.players.current().id === 'p2');
  check('the new player starts with no progress', storage.get('robot.done', null) === null);
  check('settings are shared', storage.get('settings.rate') === 'slow');
  storage.set('robot.done.r05', true);
  storage.set('settings.sound', false);
  check('their progress is saved apart', raw(`${K}:p2`).robot.done.r05 === true && !raw(K).robot.done.r05);
  check('settings are written to the shared blob', raw(K).settings.sound === false && !raw(`${K}:p2`).settings);
  storage.players.use('p1');
  check('back to player 1: their own progress', storage.get('robot.done.r05', false) === false && storage.get('robot.done.r01') === true && storage.get('settings.sound') === false);
  check('a taken animal is not given twice', storage.players.add('dog').animal !== 'dog');
  storage.players.add();
  check(`at most ${MAX_PLAYERS} players`, storage.players.list().length === MAX_PLAYERS && storage.players.add() === null);
  check('change an animal (a free one)', storage.players.setAnimal('p3', 'penguin') && storage.players.list()[2].animal === 'penguin');
  check('change an animal to a taken one is refused', !storage.players.setAnimal('p3', 'dog'));
}

console.log('\nshared grown-up switches');
{
  storage.share(['robot.unlockAll']);
  storage.players.use('p2');
  storage.set('robot.unlockAll', true);
  storage.players.use('p1');
  check('a game’s grown-up switch is the same for every player', storage.get('robot.unlockAll') === true && raw(K).robot.unlockAll === true);
}

console.log('\nreset and remove');
{
  storage.players.use('p2');
  storage.set('machine.best.big', 3);
  storage.resetProgress(['robot.unlockAll']);
  check('reset clears only the current player', storage.get('machine.best', null) === null && raw(K).robot.done.r01 === true);
  check('reset keeps settings and shared switches', storage.get('settings.rate') === 'slow' && storage.get('robot.unlockAll') === true);
  storage.players.use('p1');
  storage.resetProgress(['robot.unlockAll']);
  check('resetting player 1 keeps settings and shared switches', raw(K).settings.rate === 'slow' && raw(K).robot.unlockAll === true && !raw(K).robot.done);
  storage.set('robot.done.r03', true);
  storage.players.use('p2');
  storage.set('robot.done.r09', true);
  check('remove a player: their progress is deleted', storage.players.remove('p2') && !ls.has(`${K}:p2`) && storage.players.list().length === 3);
  check('removing the current player switches to the first one', storage.players.current().id === 'p1');
  storage.players.use('p3');
  check('remove player 1: their progress goes, settings stay', storage.players.remove('p1') && raw(K).settings.rate === 'slow' && raw(K).robot.unlockAll === true && !raw(K).robot.done);
  check('the current player is still playing', storage.players.current().id === 'p3');
  const re = storage.players.add('cat');
  check('a new player in a freed slot starts clean', re.id === 'p1' && (storage.players.use('p1'), storage.get('robot.done', null) === null));
  while (storage.players.list().length > 1) storage.players.remove(storage.players.list().at(-1).id);
  check('the last player cannot be removed', storage.players.remove(storage.players.list()[0].id) === false);
}

console.log('\nbackup');
{
  ls.clear();
  otherTab(null);
  storage.set('settings.rate', 'fast');
  storage.set('builder.movies', [{ id: 'm1' }]);
  storage.players.add('bear');
  storage.players.use('p2');
  storage.set('music.songs', [{ id: 's-abcde' }]);
  const bk = JSON.parse(JSON.stringify(storage.exportBackup(Date.UTC(2026, 11, 17))));
  check('a backup has its format, date and every player', bk.format === BACKUP_FORMAT && bk.created.startsWith('2026-12-17') && Object.keys(bk.players).join() === 'p1,p2');
  check('settings are in the backup once (not inside a player)', bk.settings.rate === 'fast' && !bk.players.p1.settings);
  // change everything, then restore
  storage.set('music.songs', []);
  storage.players.add('bunny');
  storage.set('settings.rate', 'slow');
  check('restore', storage.restoreBackup(bk) === true);
  check('restore: the players are back (and the extra one is gone)', storage.players.list().map((p) => p.animal).join() === 'cat,bear' && !ls.has(`${K}:p3`));
  check('restore: settings and progress are back', storage.get('settings.rate') === 'fast' && storage.get('builder.movies')[0].id === 'm1');
  storage.players.use('p2');
  check('restore: the second player’s songs are back', storage.get('music.songs')[0].id === 's-abcde');
  check('not a backup is refused', !storage.checkBackup({ hello: 1 }).ok && !storage.checkBackup(null).ok && storage.restoreBackup({ format: 'x' }) === false);
  check('a backup with no good players is refused', !storage.checkBackup({ format: BACKUP_FORMAT, list: [{ id: 'p9' }] }).ok);
  check('a huge backup is refused', !storage.checkBackup({ format: BACKUP_FORMAT, list: [{ id: 'p1', animal: 'cat' }], players: { p1: { big: 'x'.repeat(5_000_000) } } }).ok);
  const before = ls.get(K);
  storage.checkBackup(bk);
  check('checking a backup changes nothing', ls.get(K) === before);
  refuse = true;
  check('a restore the browser refuses reports false', storage.restoreBackup(bk) === false);
  refuse = false;
}

console.log('\nbroken or odd players records');
{
  check('nothing stored: one cat', JSON.stringify(cleanPlayers(null).list) === '[{"id":"p1","animal":"cat"}]');
  const odd = cleanPlayers({ list: [{ id: 'p2', animal: 'dog' }, { id: 'p2', animal: 'cat' }, { id: 'p7' }, { id: 'p3', animal: 'dog' }, 'x'], current: 'p9' });
  check('duplicate ids and unknown slots are dropped; a taken animal is replaced', odd.list.map((p) => `${p.id}:${p.animal}`).join() === 'p2:dog,p3:cat');
  check('an unknown current player becomes the first one', odd.current === 'p2');
  ls.set(`${K}:players`, '{not json');
  otherTab(`${K}:players`);
  check('a corrupt players record reads as one player', storage.players.list().length === 1);
}

delete globalThis.window;
console.log(`\n${failures ? 'FAILED' : 'PASSED'}: ${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
