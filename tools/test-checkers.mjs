#!/usr/bin/env node
// Checkers engine tests (node, zero deps): rules (perft, forced captures, multi-jumps,
// crowning, ties) and the robot (legal moves within budget, strength).
// Usage: node tools/test-checkers.mjs
import {
  RED, BLUE, QUIET_PLIES_TIE, newGame, parsePosition, boardRows, legalMoves, applyMove,
  generateMoves, makeMove, unmakeMove, gameStatus, wouldWin, moveName, findMove, replay,
  movableSquares, nextHops, moveFor, sqFromName, sqName,
} from '../js/modules/games/checkers/rules.js';
import { LEVELS, chooseMove, hintMove, DEFAULT_MAX_MS, levelById } from '../js/modules/games/checkers/robot.js';
import { resolveTap, squareAt } from '../js/modules/games/checkers/tap.js';
import { robotReply, undoLength, doOverLength, doOverHint, escapeMoves, saveOf, loadSave } from '../js/modules/games/checkers/flow.js';

let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`); }
}
const names = (moves) => moves.map(moveName).sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Seeded RNG (mulberry32) so every run plays the same games. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- perft ----
function perft(board, turn, depth) {
  const moves = generateMoves(board, turn);
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) {
    makeMove(board, m);
    n += perft(board, -turn, depth - 1);
    unmakeMove(board, m);
  }
  return n;
}
{
  const expected = [7, 49, 302, 1469, 7361, 36768];
  const s = newGame();
  const before = s.board.join();
  const got = expected.map((_, i) => perft(s.board, RED, i + 1));
  check('perft 1-6', same(got, expected), `got ${got.join(', ')}`);
  check('perft leaves the board unchanged', s.board.join() === before);
  console.log(`perft 1-6: ${got.join(', ')}`);
}

// ---- notation & setup ----
check('a1 is square 0 and dark', sqFromName('a1') === 0 && sqName(0) === 'a1');
check('h8 is square 63', sqFromName('h8') === 63);
check('bad square name', sqFromName('z9') === -1);
check('opening moves', same(names(legalMoves(newGame())), ['a3-b4', 'c3-b4', 'c3-d4', 'e3-d4', 'e3-f4', 'g3-f4', 'g3-h4']));
check('parse/boardRows round trip', same(boardRows(newGame().board), [
  '.b.b.b.b', 'b.b.b.b.', '.b.b.b.b', '........', '........', 'r.r.r.r.', '.r.r.r.r', 'r.r.r.r.',
]));
check('parse rejects a piece on a light square', parsePosition(['b.......', ...Array(7).fill('........')]) === null);

// ---- forced capture ----
{
  // Red man d4 can jump Blue e5 (to f6); Red also has a free man a1 with quiet moves.
  const s = parsePosition([
    '........',
    '........',
    '........',
    '....b...',
    '...r....',
    '........',
    '........',
    'r.......',
  ], RED);
  check('forced capture: only the jump is legal', same(names(legalMoves(s)), ['d4-f6']));
  check('forced capture: movable pieces = the jumper', same(movableSquares(legalMoves(s)), [sqFromName('d4')]));
  const after = applyMove(s, legalMoves(s)[0]);
  check('capture removes the jumped piece', after.board[sqFromName('e5')] === 0 && after.board[sqFromName('f6')] === 1);
  check('capture resets the quiet counter', after.quiet === 0);
}
{
  // Men cannot capture backward; kings can.
  const man = parsePosition([
    '........', '........', '........', '........',
    '...r....', '..b.....', '........', '........',
  ], RED);
  check('men do not capture backward', !legalMoves(man).some((m) => m.captures.length));
  const king = parsePosition([
    '........', '........', '........', '........',
    '...R....', '..b.....', '........', '........',
  ], RED);
  check('kings capture backward', same(names(legalMoves(king)), ['d4-b2']));
}

// ---- multi-jump ----
{
  const s = parsePosition([
    '........',
    '........',
    '.....b..',
    '........',
    '...b....',
    '..r.....',
    '........',
    '........',
  ], RED);
  const moves = legalMoves(s);
  check('multi-jump must be finished', same(names(moves), ['c3-e5-g7']));
  const m = moves[0];
  check('multi-jump captures both', same(m.captures.map(sqName), ['d4', 'f6']));
  check('tap helper: first hop', same(nextHops(moves, sqFromName('c3')), [sqFromName('e5')]));
  check('tap helper: second hop', same(nextHops(moves, sqFromName('c3'), [sqFromName('e5')]), [sqFromName('g7')]));
  check('tap helper: complete move', moveFor(moves, sqFromName('c3'), [sqFromName('e5'), sqFromName('g7')]) === m);
  check('tap helper: partial path is not a move', moveFor(moves, sqFromName('c3'), [sqFromName('e5')]) === null);
}
{
  // Choice between 1-piece and 2-piece captures: all are legal (no "most pieces" rule).
  const s = parsePosition([
    '........',
    '........',
    '.....b..',
    '........',
    '...b.b..',
    '..r.r...',
    '........',
    '........',
  ], RED);
  const got = names(legalMoves(s));
  check('any capture sequence may be chosen', same(got, ['c3-e5-g7', 'e3-c5', 'e3-g5-e7']), got.join(' '));
}
{
  // A piece cannot be jumped twice: king on a ring of 4 enemies.
  const s = parsePosition([
    '........',
    '........',
    '........',
    '..b.b...',
    '...R....',
    '..b.b...',
    '........',
    '........',
  ], RED);
  const moves = legalMoves(s);
  check('no piece is jumped twice', moves.every((m) => new Set(m.captures).size === m.captures.length));
  check('king ring jumps exist', moves.length > 0 && moves.every((m) => m.captures.length >= 1));
}

// ---- crowning ends the move ----
{
  // Red man b6 jumps c7 to d8 and is crowned; as a king it could jump e7 to f6, but the move ends.
  const s = parsePosition([
    '........',
    '..b.b...',
    '.r......',
    '........',
    '........',
    '........',
    '........',
    '........',
  ], RED);
  const moves = legalMoves(s);
  check('crowning ends the move', same(names(moves), ['b6-d8']) && moves[0].crowns, names(moves).join(' '));
  const after = applyMove(s, moves[0]);
  check('crowned piece is a king', after.board[sqFromName('d8')] === 2);
  check('turn passes after crowning', after.turn === BLUE);
  // The same jump made by a king continues.
  const k = parsePosition([
    '........',
    '..b.b...',
    '.R......',
    '........',
    '........',
    '........',
    '........',
    '........',
  ], RED);
  check('a king keeps jumping', same(names(legalMoves(k)), ['b6-d8-f6']));
  const step = parsePosition([
    '........', 'r.......', '........', '........',
    '........', '........', '........', 'b.......',
  ], RED);
  const sm = legalMoves(step);
  check('a step onto the far row crowns', same(names(sm), ['a7-b8']) && sm[0].crowns);
}
{
  // Blue crowns on row 1.
  const s = parsePosition([
    '........', '........', '........', '........',
    '........', '........', '.b......', '........',
  ], BLUE);
  const moves = legalMoves(s);
  check('blue man crowns on row 1', moves.length === 2 && moves.every((m) => m.crowns));
}

// ---- end of game ----
{
  const noPieces = parsePosition([
    '........', '........', '........', '........',
    '........', '........', '........', 'r.......',
  ], BLUE);
  const st = gameStatus(noPieces);
  check('no pieces: other side wins', st.over && st.winner === RED && st.reason === 'noPieces');
  // Blue man b8 is boxed in: a7 and c7 are taken and d6 guards c7.
  const blocked = parsePosition([
    '.b......',
    'r.r.....',
    '...r....',
    '........', '........', '........', '........', '........',
  ], BLUE);
  const st2 = gameStatus(blocked);
  check('no legal moves: other side wins', st2.over && st2.winner === RED && st2.reason === 'noMoves', JSON.stringify(st2));
  // wouldWin: Red jumps Blue's last piece.
  const last = parsePosition([
    '........', '........', '........', '....b...',
    '...r....', '........', '........', 'r.......',
  ], RED);
  const m = legalMoves(last)[0];
  check('wouldWin: capturing the last piece', wouldWin(last, m));
  check('wouldWin: normal move', !wouldWin(newGame(), legalMoves(newGame())[0]));
}

// ---- ties ----
{
  const s0 = parsePosition([
    '.......B', '........', '........', '........',
    '........', '........', '........', 'R.......',
  ], RED);
  // Kings shuffle a1-b2-a1 / h8-g7-h8: the start position returns with Red to move after 4 plies.
  let s = s0;
  const cycle = ['a1-b2', 'h8-g7', 'b2-a1', 'g7-h8'];
  let plies = 0;
  let st = gameStatus(s);
  while (!st.over && plies < 20) {
    s = applyMove(s, findMove(s, cycle[plies % 4]));
    plies++;
    st = gameStatus(s);
  }
  check('threefold repetition is a tie', st.over && st.winner === 0 && st.reason === 'repeat' && plies === 8, `${st.reason} after ${plies}`);

  // Quiet rule: walk kings without repeating, count must reach 80 plies.
  let q = { ...s0, quiet: QUIET_PLIES_TIE - 1 };
  q = applyMove(q, findMove(q, 'a1-b2'));
  const sq = gameStatus(q);
  check('40 moves each without capture or man move is a tie', sq.over && sq.winner === 0 && sq.reason === 'quiet');
  // A man move resets the counter.
  const withMan = parsePosition([
    '.......B', '........', '........', '........',
    '........', '........', '........', 'r.......',
  ], RED);
  const r = applyMove({ ...withMan, quiet: 50 }, legalMoves(withMan)[0]);
  check('a man move resets the quiet counter', r.quiet === 0);
  const k = applyMove({ ...s0, quiet: 50 }, findMove(s0, 'a1-b2'));
  check('a king move counts as quiet', k.quiet === 51);
}

// ---- immutability, save/replay ----
{
  const s = newGame();
  const before = s.board.join();
  const after = applyMove(s, legalMoves(s)[0]);
  check('applyMove does not change the old state', s.board.join() === before && s.turn === RED && after.turn === BLUE);
  const game = ['c3-d4', 'f6-e5', 'd4-f6'];
  const r = replay(game);
  check('replay a legal save', !!r && r.turn === BLUE && r.board[sqFromName('f6')] === 1);
  check('replay rejects an illegal save', replay(['c3-d4', 'c3-d4']) === null);
  check('replay rejects a skipped forced capture', replay(['c3-d4', 'f6-e5', 'b2-c3']) === null);
}

// ---- robot: legal moves within budget from 50 random positions ----
function randomPosition(random) {
  let s = newGame();
  const plies = Math.floor(random() * 60);
  for (let i = 0; i < plies; i++) {
    const moves = legalMoves(s);
    if (gameStatus(s, moves).over) break;
    s = applyMove(s, moves[Math.floor(random() * moves.length)]);
  }
  return s;
}
{
  const random = rng(12345);
  const positions = [];
  while (positions.length < 50) {
    const s = randomPosition(random);
    if (!gameStatus(s).over) positions.push(s);
  }
  for (const level of LEVELS) {
    let illegal = 0, slow = 0, maxMs = 0, maxNodes = 0, depthSum = 0;
    for (const s of positions) {
      const res = chooseMove(s, level.id, { random });
      const legal = !!res && !!findMove(s, moveName(res.move));
      if (!legal) illegal++;
      if (res.ms > DEFAULT_MAX_MS) slow++;
      maxMs = Math.max(maxMs, res.ms);
      maxNodes = Math.max(maxNodes, res.nodes);
      depthSum += res.depth;
    }
    check(`${level.id}: legal moves from 50 positions`, illegal === 0, `${illegal} illegal`);
    check(`${level.id}: every move within ${DEFAULT_MAX_MS} ms`, slow === 0, `${slow} slow, max ${maxMs.toFixed(1)} ms`);
    if (level.nodes) check(`${level.id}: node budget kept`, maxNodes <= level.nodes, `max ${maxNodes}`);
    console.log(`${level.id.padEnd(8)} max ${maxMs.toFixed(1).padStart(6)} ms, max nodes ${String(maxNodes).padStart(6)}, avg depth ${(depthSum / positions.length).toFixed(1)}`);
  }
  const tight = chooseMove(newGame(), 'brainy', { random, maxMs: 0 });
  check('time cap still returns a legal move', !!findMove(newGame(), moveName(tight.move)));
  const h = hintMove(positions[0], { random });
  check('hint is a legal move', !!h && !!findMove(positions[0], moveName(h)));
}

// ---- robot strength: brainy vs random ----
function playGame(redPick, bluePick, maxPlies = 400) {
  let s = newGame();
  for (let ply = 0; ply < maxPlies; ply++) {
    const moves = legalMoves(s);
    const st = gameStatus(s, moves);
    if (st.over) return st;
    const pick = s.turn === RED ? redPick : bluePick;
    s = applyMove(s, pick(s, moves));
  }
  return { over: true, winner: 0, reason: 'cap' };
}
{
  const random = rng(777);
  const randomPick = (s, moves) => moves[Math.floor(random() * moves.length)];
  const brainy = (s) => chooseMove(s, 'brainy', { random }).move;
  let wins = 0;
  const results = [];
  for (let g = 0; g < 10; g++) {
    const brainyIsRed = g % 2 === 0;
    const st = brainyIsRed ? playGame(brainy, randomPick) : playGame(randomPick, brainy);
    const me = brainyIsRed ? RED : BLUE;
    if (st.winner === me) wins++;
    results.push(st.winner === me ? 'W' : st.winner === 0 ? `T(${st.reason})` : 'L');
  }
  console.log(`brainy vs random: ${wins}/10 (${results.join(' ')})`);
  check('brainy beats random in >= 9/10 games', wins >= 9, `${wins}/10`);
}
{
  // Easy robots report wouldWin so the UI can offer a do-over instead of finishing the win.
  const last = parsePosition([
    '........', '........', '........', '........',
    '........', '....b...', '...r....', '........',
  ], BLUE);
  for (const id of ['sleepy', 'playful']) {
    const res = chooseMove(last, id, { random: rng(1) });
    check(`${id}: reports wouldWin`, res.wouldWin === true);
  }
  check('easy levels may not win', LEVELS.filter((l) => !l.mayWin).map((l) => l.id).join() === 'sleepy,playful');
}

// ---- tap help (games/checkers/tap.js): never picks a piece the child did not touch ----
{
  const occ = (list) => (sq) => list.includes(sq);
  // Centre of square sq in tap coordinates (x = columns from the left, y = rows from the top).
  const at = (name, dx = 0, dy = 0) => { const sq = sqFromName(name); return [(sq & 7) + 0.5 + dx, 7 - (sq >> 3) + 0.5 + dy]; };
  const c3 = sqFromName('c3'), d4 = sqFromName('d4'), b4 = sqFromName('b4'), e3 = sqFromName('e3');
  // 1. A tap on a piece's square is that square, even right next to a target.
  let r = resolveTap(...at('e3', 0.45, -0.45), { targets: [d4], occupied: occ([c3, e3]) });
  check('tap: a piece square resolves to the piece, never snaps', r.kind === 'square' && r.sq === e3, JSON.stringify(r));
  // 2. Snapping only reaches targets (empty landing squares), never pieces: with no piece lifted
  //    there are no targets, so a near miss next to a piece selects nothing.
  r = resolveTap(...at('d3'), { targets: [], occupied: occ([c3, e3]) }); // d3 is light, between c3 and e3
  check('tap: a near miss with nothing lifted selects nothing', r.kind === 'none', JSON.stringify(r));
  // 3. A tap on the light square beside a target, close to it, snaps to it.
  r = resolveTap(...at('c4', 0.3, 0), { targets: [b4, d4], occupied: occ([c3]) });
  check('tap: a near miss snaps to the nearer target', r.kind === 'snap' && r.sq === d4, JSON.stringify(r));
  // 4. Exactly between two targets: ambiguous (the UI asks, it is not a miss).
  r = resolveTap(...at('c4'), { targets: [b4, d4], occupied: occ([c3]) });
  check('tap: halfway between two targets is ambiguous', r.kind === 'ambiguous' && same(r.sqs.slice().sort(), [b4, d4].sort()), JSON.stringify(r));
  // 5. Far away (more than 0.6 squares outside every target): nothing.
  r = resolveTap(...at('g7'), { targets: [b4, d4], occupied: occ([c3]) });
  check('tap: far from every target does nothing', r.kind === 'none', JSON.stringify(r));
  // 6. Off the board (the frame) near a target on the edge snaps; far off it does not.
  r = resolveTap(-0.2, 7 - 3 + 0.5, { targets: [sqFromName('a4')], occupied: occ([]) });
  check('tap: the board frame next to an edge target snaps to it', r.kind === 'snap' && r.sq === sqFromName('a4'), JSON.stringify(r));
  r = resolveTap(-1, 4.5, { targets: [sqFromName('a4')], occupied: occ([]) });
  check('tap: far off the board does nothing', r.kind === 'none' && r.sq === -1, JSON.stringify(r));
  // 7. From every movable piece of the opening, no tap ON another piece ever resolves to a
  //    different square (sampled 0.1 square apart over the whole board).
  const s = newGame();
  const moves = legalMoves(s);
  let bad = 0;
  for (const from of movableSquares(moves)) {
    const tg = nextHops(moves, from, []);
    const occupied = (sq) => s.board[sq] !== 0;
    for (let x = 0.05; x < 8; x += 0.1) {
      for (let y = 0.05; y < 8; y += 0.1) {
        const under = squareAt(x, y);
        const res = resolveTap(x, y, { targets: tg, occupied });
        if (under >= 0 && occupied(under) && !(res.kind === 'square' && res.sq === under)) bad++;
        if ((res.kind === 'snap' || res.kind === 'square') && !occupied(res.sq) && !tg.includes(res.sq)) bad++;
      }
    }
  }
  check('tap: a piece is only ever picked by tapping its own square', bad === 0, `${bad} bad taps`);
}

// ---- game flow (games/checkers/flow.js): robot win policy, undo, do-over, saves ----
{
  // The only Blue move takes Red's last piece: easy robots never finish the win.
  const last = parsePosition([
    '........', '........', '........', '........',
    '........', '....b...', '...r....', '........',
  ], BLUE);
  check('flow: sleepy offers a do-over instead of winning', robotReply(last, levelById('sleepy'), { random: rng(3) }).doOver === true);
  check('flow: brainy may win', !!robotReply(last, levelById('brainy'), { random: rng(3) }).move);
  // With a non-winning move available, the easy robot plays it (a3-b2 would leave Red's a1
  // man with no move; c3-b2, c3-d2 and a3-b2's alternatives do not).
  const two = parsePosition([
    '........', '........', '........', '........',
    '........', 'b.b.....', '........', 'r.......',
  ], BLUE);
  check('flow: test position has a winning move', legalMoves(two).some((m) => wouldWin(two, m)) && legalMoves(two).some((m) => !wouldWin(two, m)));
  const rr = robotReply(two, levelById('playful'), { random: rng(4) });
  check('flow: an easy robot picks a move that does not win', !!rr.move && !wouldWin(two, rr.move), moveName(rr.move || { from: 0, path: [0] }));

  // Undo: one ply with a friend; back to the child's turn against a robot.
  const states = [newGame()];
  for (let i = 0; i < 4; i++) states.push(applyMove(states[i], legalMoves(states[i])[0]));
  check('flow: friend undo takes back one move', undoLength(states, 0) === 4);
  check('flow: robot undo takes back the robot reply too', undoLength(states, RED) === 3 && states[2].turn === RED);
  check('flow: robot undo while the robot is to move', undoLength(states.slice(0, 4), RED) === 3);
  check('flow: nothing to undo at the start', undoLength(states.slice(0, 1), RED) === 1 && undoLength(states.slice(0, 1), 0) === 1);
  check('flow: do-over goes back to a child turn', states[doOverLength(states.slice(0, 4), RED) - 1].turn === RED);

  // Do-over never lands on a trap: at T (Red d4 vs Blue b6, f6, g7) both Red moves lose the
  // last piece, so the do-over goes back past T to P, and the hint there escapes.
  const P = parsePosition([
    '.......b', '........', '.b...b..', '........',
    '........', '..r.....', '........', '........',
  ], RED);
  const trail = [P];
  for (const name of ['c3-d4', 'h8-g7', 'd4-c5']) {
    const s = trail[trail.length - 1];
    trail.push(applyMove(s, findMove(s, name)));
  }
  const T = trail[2];
  check('flow: trap test position has 2 moves and no escape', legalMoves(T).length === 2 && escapeMoves(T).length === 0);
  check('flow: sleepy at the trap offers a do-over', robotReply(trail[3], levelById('sleepy'), { random: rng(6) }).doOver === true);
  check('flow: do-over goes back past a turn with no escape', doOverLength(trail, RED) === 1, `got ${doOverLength(trail, RED)}`);
  const dh = doOverHint(P, { random: rng(7) });
  check('flow: the do-over hint escapes', !!dh && escapeMoves(P).some((m) => moveName(m) === moveName(dh)));

  // Saves round-trip; damaged saves are dropped.
  const moves = states.slice(1).map((st, i) => legalMoves(states[i])[0]);
  const loaded = loadSave(saveOf(moves));
  check('flow: a save loads back to the same position', !!loaded && loaded.states.length === 5
    && same(boardRows(loaded.states[4].board), boardRows(states[4].board)));
  check('flow: a save with an illegal move is dropped', loadSave({ v: 1, moves: ['c3-d4', 'c3-d4'] }) === null);
  check('flow: a save from another version is dropped', loadSave({ v: 99, moves: [] }) === null && loadSave(null) === null);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
