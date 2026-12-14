#!/usr/bin/env node
// Chess tests (node, zero deps, seeded): rules (perft, castling, en passant, promotion, check,
// mate, every draw rule, saves), the robot (legal moves within budget, the easy levels' no-mate
// filter, strength), the game flow (win policy / do-over, undo, save format), the lessons'
// single-piece movement helper and par, puzzle checks, and the board tap help.
// Usage: node tools/test-chess.mjs
import {
  WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, FIFTY_PLIES, EN_PASSANT, CASTLE,
  newGame, parseFEN, toFEN, START_FEN, legalMoves, generateMoves, makeMove, unmakeMove, applyMove,
  gameStatus, wouldMate, matingMoves, moveName, findMove, replay, sqFromName, sqName, inCheck,
  insufficientMaterial, positionKey, movableSquares, targetsOf, movesBetween, capturedPieces,
} from '../js/modules/games/chess/rules.js';
import { LEVELS, chooseMove, hintMove, DEFAULT_MAX_MS, levelById, evaluate } from '../js/modules/games/chess/robot.js';
import { robotReply, undoLength, doOverLength, doOverHint, escapeMoves, saveOf, loadSave } from '../js/modules/games/chess/flow.js';
import { pieceMoves, solveBoard, squareOf, nameOf, checkLesson, checkPuzzle, prepareContent } from '../js/modules/games/chess/content.js';
import { resolveTap } from '../js/modules/games/checkers/tap.js';
import fs from 'node:fs';

let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`); }
}
const names = (moves) => moves.map(moveName).sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fen = (f) => {
  const s = parseFEN(f);
  if (!s) throw new Error(`bad test FEN ${f}`);
  return s;
};
const play = (state, list) => list.reduce((s, n) => {
  const m = findMove(s, n);
  if (!m) throw new Error(`illegal test move ${n} in ${toFEN(s)}`);
  return applyMove(s, m);
}, state);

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
// Published counts: chessprogramming.org "Perft Results" (checked 2026-12-12).
function perft(pos, depth) {
  const moves = generateMoves(pos);
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) {
    const u = makeMove(pos, m);
    n += perft(pos, depth - 1);
    unmakeMove(pos, m, u);
  }
  return n;
}
const PERFT = [
  ['start', START_FEN, [20, 400, 8902, 197281]],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['position 3', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238, 674624]],
  ['position 4', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333]],
  ['position 5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
  ['position 6', 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890]],
];
for (const [label, f, expected] of PERFT) {
  const s = fen(f);
  const before = toFEN(s);
  const t0 = Date.now();
  const got = expected.map((_, i) => perft(s, i + 1));
  check(`perft ${label}`, same(got, expected), `got ${got.join(', ')}`);
  check(`perft ${label} leaves the position unchanged`, toFEN(s) === before);
  console.log(`perft ${label.padEnd(10)} ${got.join(', ')} (${Date.now() - t0} ms)`);
}

// ---- notation & FEN ----
check('a1 is square 0, h8 is 63', sqFromName('a1') === 0 && sqName(63) === 'h8' && sqFromName('z9') === -1);
check('FEN round trip (start)', toFEN(newGame()) === START_FEN);
check('FEN round trip (kiwipete)', toFEN(fen(PERFT[1][1])) === PERFT[1][1]);
check('FEN: two white kings rejected', parseFEN('4k3/8/8/8/8/8/8/3KK3 w - - 0 1') === null);
check('FEN: no black king rejected', parseFEN('8/8/8/8/8/8/8/4K3 w - - 0 1') === null);
check('FEN: pawn on the last row rejected', parseFEN('P3k3/8/8/8/8/8/8/4K3 w - - 0 1') === null);
check('FEN: side not to move in check rejected', parseFEN('4k3/4R3/8/8/8/8/8/4K3 w - - 0 1') === null && parseFEN('4k3/8/8/8/8/8/8/4K2r w - - 0 1') !== null);
check('FEN: castling right without its rook rejected', parseFEN('4k3/8/8/8/8/8/8/4K3 w K - 0 1') === null);
check('FEN: en passant square without the pawn rejected', parseFEN('4k3/8/8/8/8/8/8/4K3 w - e6 0 1') === null);
check('FEN: garbage rejected', parseFEN('hello') === null && parseFEN('8/8/8 w - - 0 1') === null);
check('opening: 20 moves, knights and pawns movable', legalMoves(newGame()).length === 20 && movableSquares(legalMoves(newGame())).length === 10);
check('tap helper: targets of e2', same(targetsOf(legalMoves(newGame()), sqFromName('e2')).map(sqName).sort(), ['e3', 'e4']));

// ---- castling-rights edge cases ----
{
  const base = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const castles = (s) => legalMoves(s).filter((m) => m.flag === CASTLE).map(moveName).sort();
  check('castling: both sides when free', same(castles(fen(base)), ['e1c1', 'e1g1']));
  const short = applyMove(fen(base), findMove(fen(base), 'e1g1'));
  check('castling: the rook jumps over', short.board[sqFromName('f1')] === ROOK && short.board[sqFromName('g1')] === KING && short.board[sqFromName('h1')] === 0);
  check('castling: rights end after castling', (short.castle & 3) === 0 && (short.castle & 12) === 12);
  check('castling: not out of check', castles(fen('r3k2r/8/8/8/8/8/4r3/R3K2R w KQkq - 0 1')).length === 0);
  check('castling: not through an attacked square', same(castles(fen('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1')), ['e1c1']));
  check('castling: not into check', same(castles(fen('r3k2r/8/8/8/8/8/6r1/R3K2R w KQkq - 0 1')), ['e1c1']));
  check('castling: long side may pass an attacked b1', same(castles(fen('r3k2r/8/8/8/8/8/1r6/R3K2R w KQkq - 0 1')), ['e1c1', 'e1g1']));
  check('castling: not through a piece', same(castles(fen('r3k2r/8/8/8/8/8/8/RN2K2R w KQkq - 0 1')), ['e1g1']));
  const kingMoved = play(fen(base), ['e1f1', 'e8f8', 'f1e1', 'f8e8']);
  check('castling: a king that moved and came back cannot castle', castles(kingMoved).length === 0 && kingMoved.castle === 0);
  const rookMoved = play(fen(base), ['h1h2', 'a8a7', 'h2h1', 'a7a8']);
  check('castling: a rook that moved loses only its side', same(castles(rookMoved), ['e1c1']) && rookMoved.castle === (2 | 4));
  const taken = play(fen('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1'), ['a8a1']);
  check('castling: a rook captured at home ends that right', (taken.castle & 2) === 0 && (taken.castle & 1) === 1 && (taken.castle & 8) === 0);
  check('castling: is named by the king move', findMove(fen(base), 'e1g1').flag === CASTLE && findMove(fen(base), 'h1g1') !== null);
}

// ---- en passant ----
{
  const s = play(newGame(), ['e2e4', 'a7a6', 'e4e5', 'd7d5']);
  const ep = findMove(s, 'e5d6');
  check('en passant: available right after the double step', !!ep && ep.flag === EN_PASSANT);
  const after = applyMove(s, ep);
  check('en passant: removes the passed pawn', after.board[sqFromName('d5')] === 0 && after.board[sqFromName('d6')] === PAWN);
  check('en passant: counts as a capture', after.half === 0 && capturedPieces([ep]).white[0] === PAWN);
  const late = play(s, ['h2h3', 'h7h6']);
  check('en passant: gone one move later', !findMove(late, 'e5d6'));
  // Pin along the rank: taking would leave both pawns off rank 5 and expose the king to the rook.
  const pin = fen('8/8/8/K2pP2r/8/8/8/7k w - d6 0 1');
  check('en passant: illegal when it exposes the king on the rank', !findMove(pin, 'e5d6') && !!findMove(pin, 'e5e6'));
  const nopin = fen('8/8/8/K2pP3/8/8/8/7k w - d6 0 1');
  check('en passant: legal without the rook', !!findMove(nopin, 'e5d6'));
  // Diagonal pins: off the pin line the capture is illegal, along it (toward the pinner) it is legal.
  const pinned = fen('7b/8/8/3pP3/8/8/1K6/7k w - d6 0 1');
  check('en passant: a pawn pinned across the capture cannot take', !findMove(pinned, 'e5d6') && legalMoves(pinned).every((m) => m.from !== sqFromName('e5')));
  const along = fen('1b6/8/8/3pP3/8/8/7K/k7 w - d6 0 1');
  check('en passant: a pawn pinned along the capture may take', !!findMove(along, 'e5d6') && !findMove(along, 'e5e6'));
  // Check by the double-stepped pawn can be answered by taking it en passant.
  const chk = fen('8/8/8/2k5/3Pp3/8/8/4K3 b - d3 0 1');
  check('en passant: captures a checking pawn', inCheck(chk) && !!findMove(chk, 'e4d3'));
  // Repetition keys ignore an en passant square nobody can use.
  const e4 = play(newGame(), ['e2e4']);
  check('repetition key: phantom en passant square is ignored', e4.ep === sqFromName('e3') && positionKey(e4) === positionKey({ ...e4, ep: -1 }));
  check('repetition key: a usable en passant square counts', positionKey(s) !== positionKey({ ...s, ep: -1 }));
}

// ---- promotion ----
{
  const s = fen('1n2k3/P7/8/8/8/8/8/4K3 w - - 0 1');
  const promos = legalMoves(s).filter((m) => m.promo);
  check('promotion: four choices straight and four with a capture', same(names(promos), ['a7a8b', 'a7a8n', 'a7a8q', 'a7a8r', 'a7b8b', 'a7b8n', 'a7b8q', 'a7b8r']));
  check('promotion: movesBetween gives the 4 choices, queen first', same(movesBetween(legalMoves(s), sqFromName('a7'), sqFromName('a8')).map((m) => m.promo), [QUEEN, ROOK, BISHOP, KNIGHT]));
  for (const [ch, t] of [['q', QUEEN], ['r', ROOK], ['b', BISHOP], ['n', KNIGHT]]) {
    const a = applyMove(s, findMove(s, `a7a8${ch}`));
    check(`promotion to ${ch}`, a.board[sqFromName('a8')] === t && a.board[sqFromName('a7')] === 0);
    const c = applyMove(s, findMove(s, `a7b8${ch}`));
    check(`promotion to ${ch} with a capture`, c.board[sqFromName('b8')] === t && c.half === 0);
  }
  check('promotion: a plain a7a8 is not a move', !findMove(s, 'a7a8'));
  const black = fen('4k3/8/8/8/8/8/p7/4K3 b - - 0 1');
  check('promotion: black promotes on row 1', applyMove(black, findMove(black, 'a2a1n')).board[0] === -KNIGHT);
}

// ---- check, checkmate, stalemate ----
{
  const fool = play(newGame(), ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  const st = gameStatus(fool);
  check("checkmate: fool's mate, black wins", st.over && st.reason === 'checkmate' && st.winner === BLACK && st.check);
  const pre = play(newGame(), ['f2f3', 'e7e5', 'g2g4']);
  check('wouldMate: Qh4 mates', wouldMate(pre, findMove(pre, 'd8h4')) && !wouldMate(pre, findMove(pre, 'd8g5')));
  check('matingMoves finds exactly the mate', same(names(matingMoves(pre)), ['d8h4']));
  const back = fen('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1');
  check('wouldMate: back-rank Ra8', same(names(matingMoves(back)), ['a1a8']));
  const stale = fen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  const ss = gameStatus(stale);
  check('stalemate is a draw', ss.over && ss.reason === 'stalemate' && ss.winner === 0 && !ss.check);
  const inChk = fen('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1');
  check('check: only moves that answer it', legalMoves(inChk).every((m) => !inCheck({ ...applyMove(inChk, m), turn: WHITE })) && gameStatus(inChk).check);
  const pinnedKnight = fen('4k3/4r3/8/8/8/8/4N3/4K3 w - - 0 1');
  check('a pinned piece cannot move', !legalMoves(pinnedKnight).some((m) => m.from === sqFromName('e2')));
  check('game in progress', !gameStatus(newGame()).over);
}

// ---- insufficient material ----
{
  const draw = (f) => { const st = gameStatus(fen(f)); return st.over && st.reason === 'material' && st.winner === 0; };
  check('material: K v K', draw('4k3/8/8/8/8/8/8/4K3 w - - 0 1'));
  check('material: K+B v K', draw('4k3/8/8/8/8/8/8/2B1K3 w - - 0 1'));
  check('material: K+N v K', draw('4k3/8/8/8/8/8/8/1N2K3 b - - 0 1'));
  // c1 and f8 are both dark squares; c8 is light.
  check('material: K+B v K+B, same color', draw('4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1') && insufficientMaterial(fen('4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1').board));
  check('material: K+B v K+B, opposite colors plays on', !gameStatus(fen('2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1')).over);
  check('material: K+N+N v K plays on', !gameStatus(fen('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1')).over);
  check('material: K+P v K plays on', !gameStatus(fen('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')).over);
  check('material: K+R v K plays on', !gameStatus(fen('4k3/8/8/8/8/8/8/R3K3 w - - 0 1')).over);
  const takeLast = fen('4k3/8/8/8/8/8/3q4/4K3 w - - 0 1');
  const st = gameStatus(applyMove(takeLast, findMove(takeLast, 'e1d2')));
  check('material: taking the last piece ends in a draw', st.over && st.reason === 'material');
}

// ---- 50-move rule and threefold repetition ----
{
  const s = fen('4k3/8/8/8/8/8/8/R3K3 w - - 98 80');
  const a = play(s, ['a1a2']);
  check('fifty: 99 plies plays on', a.half === 99 && !gameStatus(a).over);
  const b = play(a, ['e8d8']);
  const st = gameStatus(b);
  check('fifty: 100 quiet plies is a draw', b.half === FIFTY_PLIES && st.over && st.reason === 'fifty' && st.winner === 0);
  check('fifty: a pawn move resets the count', play(fen('4k3/8/8/8/8/8/4P3/4K3 w - - 60 80'), ['e2e3']).half === 0);
  check('fifty: a capture resets the count', play(fen('4k3/8/8/8/8/8/3r4/4K3 w - - 60 80'), ['e1d2']).half === 0);
  // Mate on the 100th ply still wins.
  const mateLast = fen('6k1/5ppp/8/8/8/8/8/R5K1 w - - 99 80');
  const mst = gameStatus(applyMove(mateLast, findMove(mateLast, 'a1a8')));
  check('fifty: a mate on the last ply still wins', mst.over && mst.reason === 'checkmate' && mst.winner === WHITE);

  const cycle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  let r = newGame();
  let plies = 0;
  let rs = gameStatus(r);
  while (!rs.over && plies < 20) {
    r = applyMove(r, findMove(r, cycle[plies % 4]));
    plies++;
    rs = gameStatus(r);
  }
  check('threefold repetition is a draw', rs.over && rs.reason === 'repeat' && rs.winner === 0 && plies === 8, `${rs.reason} after ${plies}`);
  // Same pieces but a lost castling right is a different position: the count starts again.
  let c = fen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  c = play(c, ['e1f1', 'e8f8', 'f1e1', 'f8e8']);
  check('repetition: losing castling rights starts a new count', c.seen.length === 3, `seen ${c.seen.length}`);
  const c2 = play(c, ['e1f1', 'e8f8', 'f1e1', 'f8e8', 'e1f1', 'e8f8', 'f1e1', 'f8e8']);
  check('repetition: without rights the shuffle repeats', gameStatus(c2).reason === 'repeat');
}

// ---- immutability, save/replay ----
{
  const s = newGame();
  const before = toFEN(s);
  const after = applyMove(s, findMove(s, 'e2e4'));
  check('applyMove does not change the old state', toFEN(s) === before && s.turn === WHITE && after.turn === BLACK);
  check('applyMove keeps FEN counters', toFEN(play(s, ['e2e4', 'e7e5', 'g1f3'])) === 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
  const r = replay(['e2e4', 'e7e5', 'g1f3', 'b8c6']);
  check('replay a legal save', !!r && r.turn === WHITE && r.board[sqFromName('c6')] === -KNIGHT);
  check('replay rejects an illegal move', replay(['e2e4', 'e2e4']) === null);
  check('replay rejects a move of the wrong side', replay(['e7e5']) === null);
  check('replay rejects a move into check', replay(['f2f3', 'e7e5', 'e1f2', 'd8h4', 'f2g3']) === null
    && !!replay(['f2f3', 'e7e5', 'e1f2', 'd8h4', 'f2e3']));
  check('replay rejects a promotion without a piece', replay(['a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6b7', 'h7h6', 'b7a8']) === null
    && !!replay(['a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6b7', 'h7h6', 'b7a8q']));
  check('replay rejects moves after the game ended', replay(['f2f3', 'e7e5', 'g2g4', 'd8h4', 'a2a3']) === null);
  check('replay rejects junk', replay([42]) === null && replay(['zz']) === null);
  check('replay of nothing is the start', toFEN(replay([])) === START_FEN);
  check('replay from a custom start', !!replay(['a1a8'], fen('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1')));
}

// ---- no spoken sentence literals in the engine (the voice collector records them) ----
{
  const { readFileSync } = await import('node:fs');
  for (const f of ['rules.js', 'robot.js']) {
    const src = readFileSync(new URL(`../js/modules/games/chess/${f}`, import.meta.url), 'utf8');
    const lits = [...src.matchAll(/(['"`])([A-Z][^'"`\n]*[.!?])\1/g)].map((m) => m[2]);
    check(`${f}: no sentence literals`, lits.length === 0, lits.join(' | '));
  }
}

// ---- robot: legal moves within budget from 50 random positions ----
function randomPosition(random) {
  let s = newGame();
  const plies = Math.floor(random() * 80);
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
  check('no move when the game is over', chooseMove(play(newGame(), ['f2f3', 'e7e5', 'g2g4', 'd8h4']), 'brainy') === null);
  check('evaluate is symmetric at the start', evaluate(newGame().board, WHITE) === 0);
}

// ---- robot: easy levels never play a mating move while another move exists ----
{
  const random = rng(2026);
  const mates = [
    fen('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'),
    play(newGame(), ['f2f3', 'e7e5', 'g2g4']),
    fen('k7/8/1K6/8/8/8/7Q/8 w - - 0 1'),
  ];
  // Plus positions from random games where a mate in one exists.
  while (mates.length < 25) {
    const s = randomPosition(random);
    const moves = legalMoves(s);
    if (!gameStatus(s, moves).over && moves.length > 1 && matingMoves(s, moves).length) mates.push(s);
  }
  for (const id of ['sleepy', 'playful']) {
    let mated = 0;
    for (const s of mates) {
      for (let k = 0; k < 8; k++) {
        const res = chooseMove(s, id, { random });
        if (wouldMate(s, res.move) || res.wouldWin) mated++;
      }
    }
    check(`${id}: never mates when another move exists (${mates.length * 8} tries)`, mated === 0, `${mated} mates`);
  }
  check('easy levels may not win', LEVELS.filter((l) => !l.mayWin).map((l) => l.id).join() === 'sleepy,playful');
  check('brainy takes the mate', chooseMove(mates[0], 'brainy', { random }).wouldWin === true);
  // Levels carry what the pickers show.
  check('levels have kid names, stars, ages', LEVELS.every((l, i) => /Robot$/.test(l.name) && l.stars === i + 1 && /^\d+-\d+$/.test(l.ages)) && levelById('brainy').mayWin);
}

// ---- game flow (games/chess/flow.js): robot win policy, undo, do-over, saves ----
{
  // Black (the robot) is in check from Qd1; its king has no square (the knights and the queen
  // cover a2, b2, b1), so its only legal move is Rd8xd1, which checkmates White on the back rank.
  // So every move it has would win (a hand-built case: random searches never find one).
  const trap = fen('3r4/8/8/8/1NN5/8/6PP/k2Q3K b - - 0 1');
  const only = legalMoves(trap);
  check('flow: trap position: one legal move, and it mates', only.length === 1 && moveName(only[0]) === 'd8d1' && wouldMate(trap, only[0]));
  check('flow: sleepy offers a do-over instead of winning', robotReply(trap, levelById('sleepy'), { random: rng(3) }).doOver === true);
  check('flow: playful offers a do-over instead of winning', robotReply(trap, levelById('playful'), { random: rng(3) }).doOver === true);
  const br = robotReply(trap, levelById('brainy'), { random: rng(3) });
  check('flow: brainy may win', !!br.move && moveName(br.move) === 'd8d1');
  // The child's previous turn: Qd3-d1+ walks into it; other moves escape.
  const prev = fen('3r4/8/8/8/1NN5/3Q4/6PP/k6K w - - 0 1');
  const d1 = findMove(prev, 'd3d1');
  check('flow: d3d1 leads to the trap', !!d1 && toFEN(applyMove(prev, d1)).startsWith('3r4/8/8/8/1NN5/8/6PP/k2Q3K b'));
  const escapes = escapeMoves(prev);
  check('flow: escape moves leave out the trap move', escapes.length > 10 && !escapes.some((m) => moveName(m) === 'd3d1'));
  const trail = [prev, applyMove(prev, d1)];
  check('flow: do-over goes back to the child turn', doOverLength(trail, WHITE) === 1);
  const dh = doOverHint(prev, { random: rng(4) });
  check('flow: the do-over hint escapes', !!dh && escapes.some((m) => moveName(m) === moveName(dh)), dh && moveName(dh));
  // An easy robot with a mate AND other moves plays another move (robot.js filter).
  const s = fen('6k1/5ppp/8/8/8/8/r4PPP/6K1 b - - 0 1'); // ...Ra1# exists
  check('flow: test position has a mate and other moves', matingMoves(s).length >= 1 && legalMoves(s).length > 1);
  let mated = 0;
  for (let i = 0; i < 50; i++) {
    const r = robotReply(s, levelById('sleepy'), { random: rng(100 + i) });
    if (!r.move || wouldMate(s, r.move)) mated++;
  }
  check('flow: sleepy plays a move that does not mate', mated === 0, `${mated} bad replies`);

  // Undo
  const states = [newGame()];
  for (const n of ['e2e4', 'e7e5', 'g1f3', 'b8c6']) states.push(applyMove(states[states.length - 1], findMove(states[states.length - 1], n)));
  check('flow: friend undo takes back one move', undoLength(states, 0) === 4);
  check('flow: robot undo takes back the robot reply too', undoLength(states, WHITE) === 3 && states[2].turn === WHITE);
  check('flow: robot undo while the robot is to move', undoLength(states.slice(0, 4), WHITE) === 3);
  check('flow: nothing to undo at the start', undoLength(states.slice(0, 1), WHITE) === 1 && undoLength(states.slice(0, 1), 0) === 1);

  // Saves
  const moves = states.slice(1).map((st, i) => findMove(states[i], ['e2e4', 'e7e5', 'g1f3', 'b8c6'][i]));
  const save = saveOf(moves);
  check('flow: save format', save.v === 1 && same(save.moves, ['e2e4', 'e7e5', 'g1f3', 'b8c6']));
  const loaded = loadSave(save);
  check('flow: a save loads back to the same position', !!loaded && loaded.states.length === 5 && toFEN(loaded.states[4]) === toFEN(states[4]));
  check('flow: a save with an illegal move is dropped', loadSave({ v: 1, moves: ['e2e4', 'e2e4'] }) === null);
  check('flow: junk saves are dropped', loadSave({ v: 99, moves: [] }) === null && loadSave(null) === null && loadSave({ v: 1, moves: [3] }) === null && loadSave({ v: 1 }) === null);
  const fool = loadSave({ v: 1, moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'] });
  check('flow: a finished game loads (it reopens on its end card)', !!fool && gameStatus(fool.states[4]).reason === 'checkmate');
  check('flow: no move after the end of a game', loadSave({ v: 1, moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4', 'a2a3'] }) === null);
  check('flow: castling and promotion names round-trip', findMove(fen('4k3/1P6/8/8/8/8/8/4K2R w K - 0 1'), 'e1g1') && findMove(fen('4k3/1P6/8/8/8/8/8/4K2R w K - 0 1'), 'b7b8n'));
}

// ---- lessons: the single-piece movement helper and par (games/chess/content.js) ----
{
  const sq = (n, size = 5) => squareOf(n, size);
  const ns = (list, size = 5) => list.map((s) => nameOf(s, size)).sort().join(' ');
  check('lesson: squares on a 5x5 board', sq('a1') === 0 && sq('e5') === 24 && sq('f1') === -1 && nameOf(12, 5) === 'c3');
  check('lesson: rook from c3', ns(pieceMoves('rook', sq('c3'), 5)) === 'a3 b3 c1 c2 c4 c5 d3 e3');
  check('lesson: rocks stop the rook', ns(pieceMoves('rook', sq('c3'), 5, (s) => s === sq('c4') || s === sq('d3'))) === 'a3 b3 c1 c2');
  check('lesson: bishop from a1', ns(pieceMoves('bishop', sq('a1'), 5)) === 'b2 c3 d4 e5');
  check('lesson: queen = rook + bishop', pieceMoves('queen', sq('c3'), 5).length === 16);
  check('lesson: king steps once', ns(pieceMoves('king', sq('a1'), 4), 4) === 'a2 b1 b2');
  check('lesson: knight jumps over rocks', ns(pieceMoves('knight', sq('c3'), 5, (s) => s !== sq('c3') && Math.abs((s % 5) - 2) <= 1 && Math.abs(Math.floor(s / 5) - 2) <= 1)) === 'a2 a4 b1 b5 d1 d5 e2 e4');
  check('lesson: a knight cannot land on a rock', !pieceMoves('knight', sq('a1'), 5, (s) => s === sq('b3')).includes(sq('b3')));
  check('lesson: pawn double step from row 2 only', ns(pieceMoves('pawn', sq('b2'), 5)) === 'b3 b4' && ns(pieceMoves('pawn', sq('b3'), 5)) === 'b4');
  check('lesson: pawn blocked by a rock', pieceMoves('pawn', sq('b2'), 5, (s) => s === sq('b3')).length === 0);
  check('lesson: pawn on the top row is stuck', pieceMoves('pawn', sq('b5'), 5).length === 0);
  const board = { size: 5, start: sq('c1'), stars: [sq('b3'), sq('d3')], rocks: [sq('c2')] };
  const path = solveBoard('king', board);
  check('lesson: par by breadth-first search', !!path && path.length === 4, path && ns(path));
  check('lesson: a slide over a star does not collect it', solveBoard('rook', { size: 5, start: sq('a1'), stars: [sq('a3')], rocks: [] }).length === 1
    && solveBoard('rook', { size: 5, start: sq('a1'), stars: [sq('a3'), sq('a5')], rocks: [] }).length === 2);
  check('lesson: unreachable star -> null', solveBoard('bishop', { size: 5, start: sq('a1'), stars: [sq('a2')], rocks: [] }) === null);
  check('lesson: hint path from the middle of a board', solveBoard('king', board, sq('b2'), [sq('d3')]).length === 2);
  const bad = checkLesson({ id: 'x', piece: 'bishop', say: 'Hi!', boards: [{ size: 5, start: 'a1', stars: ['a2'] }] });
  check('lesson: an unsolvable board is reported', bad.problems.some((p) => /cannot collect/.test(p)));
  check('lesson: off-board squares are reported', checkLesson({ id: 'x', piece: 'rook', boards: [{ size: 4, start: 'a1', stars: ['e1'] }] }).problems.length > 0);
  const skip = checkLesson({ id: 'x', piece: 'pawn', boards: [{ size: 5, start: 'd2', stars: ['d3', 'd5'] }] });
  check('lesson: a pawn that can skip a star for good is reported', skip.problems.some((p) => /stuck on d4/.test(p)), skip.problems.join('; '));
  check('lesson: a pawn from row 1 with stars ahead is fine', checkLesson({ id: 'x', piece: 'pawn', boards: [{ size: 5, start: 'd1', stars: ['d2', 'd4'] }] }).problems.length === 0);
  check('lesson: a reversible piece is never stuck', checkLesson({ id: 'x', piece: 'king', boards: [{ size: 5, start: 'c1', stars: ['b3', 'd3'], rocks: ['c2'] }] }).problems.length === 0);
  check('lesson: start on a star is reported',checkLesson({ id: 'x', piece: 'rook', boards: [{ size: 4, start: 'a1', stars: ['a1'] }] }).problems.length > 0);
  check('puzzle: a good puzzle passes', checkPuzzle({ id: 'p', fen: '4k3/8/4K3/8/8/8/8/R7 w - - 0 1', solution: 'a1a8' }).problems.length === 0);
  check('puzzle: a move that does not mate is reported', checkPuzzle({ id: 'p', fen: '4k3/8/4K3/8/8/8/8/R7 w - - 0 1', solution: 'a1a7' }).problems.length === 1);
  check('puzzle: Black to move is reported', checkPuzzle({ id: 'p', fen: '4k3/8/4K3/8/8/8/8/R7 b - - 0 1', solution: 'e8d8' }).problems.length > 0);
  check('puzzle: an impossible position is reported', checkPuzzle({ id: 'p', fen: '4k3/8/8/8/8/8/8/R7 w - - 0 1', solution: 'a1a8' }).problems.length === 1);
  const { lessons, puzzles } = prepareContent(JSON.parse(fs.readFileSync(new URL('../data/games/chess.json', import.meta.url), 'utf8')));
  check('content: the shipped file has 6 lessons and 10-12 puzzles, all usable', lessons.length === 6 && puzzles.length >= 10 && puzzles.length <= 12);
  check('content: every shipped puzzle solution checkmates', puzzles.every((p) => wouldMate(p.state, p.solution)));
}

// ---- tap help on the chess boards (games/checkers/tap.js with every square playable) ----
{
  const all = () => true;
  const at = (name, dx = 0, dy = 0) => [sqFromName(name) % 8 + 0.5 + dx, 7 - (sqFromName(name) >> 3) + 0.5 + dy];
  const s0 = newGame();
  const occ = (sq) => s0.board[sq] !== 0;
  let r = resolveTap(...at('e2'), { occupied: occ, playable: all });
  check('chess tap: a piece on a light square is that square', r.kind === 'square' && r.sq === sqFromName('e2'), JSON.stringify(r));
  r = resolveTap(...at('e4', 0, 0.45), { targets: [sqFromName('e3'), sqFromName('e4')], occupied: occ, playable: all });
  check('chess tap: a target square is that square', r.kind === 'square' && r.sq === sqFromName('e4'), JSON.stringify(r));
  r = resolveTap(...at('e5', 0, 0.3), { targets: [sqFromName('e3'), sqFromName('e4')], occupied: occ, playable: all });
  check('chess tap: an empty square next to a target snaps to it', r.kind === 'snap' && r.sq === sqFromName('e4'), JSON.stringify(r));
  r = resolveTap(...at('d5'), { targets: [], occupied: occ, playable: all });
  check('chess tap: nothing lifted, an empty square is nothing', r.kind === 'none' && r.sq === sqFromName('d5'));
  // From every movable piece of the opening, no tap ON another piece ever moves something else.
  let bad = 0;
  for (const from of movableSquares(legalMoves(s0))) {
    const tg = targetsOf(legalMoves(s0), from);
    for (let x = 0.05; x < 8; x += 0.1) {
      for (let y = 0.05; y < 8; y += 0.1) {
        const res = resolveTap(x, y, { targets: tg, occupied: occ, playable: all });
        const under = (7 - Math.floor(y)) * 8 + Math.floor(x);
        if (occ(under) && !(res.kind === 'square' && res.sq === under)) bad++;
        if ((res.kind === 'snap' || res.kind === 'square') && !occ(res.sq) && !tg.includes(res.sq)) bad++;
      }
    }
  }
  check('chess tap: a piece is only ever picked by tapping its own square', bad === 0, `${bad} bad taps`);
  // Lesson boards: size 5.
  r = resolveTap(2.5, 2.5, { targets: [sqFromName('a1')], occupied: () => false, playable: all, size: 5 });
  check('lesson tap: the middle of a 5x5 board is c3, far from a1', r.kind === 'none' && r.sq === 12, JSON.stringify(r));
  r = resolveTap(1.2, 4.5, { targets: [0], occupied: () => false, playable: all, size: 5 });
  check('lesson tap: next to a1 snaps to it', r.kind === 'snap' && r.sq === 0, JSON.stringify(r));
}

// ---- no spoken-sentence literals in the pure chess code (the voice collector records them) ----
{
  for (const f of ['content.js', 'flow.js']) {
    const src = fs.readFileSync(new URL(`../js/modules/games/chess/${f}`, import.meta.url), 'utf8');
    const lits = [...src.matchAll(/'([A-Z][^'\n<>{}=#\\/@|_]*[.!?])'/g)].map((m) => m[1]);
    check(`no spoken sentences in chess/${f}`, lits.length === 0, lits.join(' | '));
  }
}

// ---- robot strength: brainy vs random, 10 games ----
function playGame(whitePick, blackPick, maxPlies = 600) {
  let s = newGame();
  for (let ply = 0; ply < maxPlies; ply++) {
    const moves = legalMoves(s);
    const st = gameStatus(s, moves);
    if (st.over) return { ...st, plies: ply };
    const pick = s.turn === WHITE ? whitePick : blackPick;
    s = applyMove(s, pick(s, moves));
  }
  return { over: true, winner: 0, reason: 'cap', plies: maxPlies };
}
{
  const random = rng(777);
  const randomPick = (s, moves) => moves[Math.floor(random() * moves.length)];
  const brainy = (s) => chooseMove(s, 'brainy', { random }).move;
  let wins = 0;
  const results = [];
  const t0 = Date.now();
  for (let g = 0; g < 10; g++) {
    const brainyIsWhite = g % 2 === 0;
    const st = brainyIsWhite ? playGame(brainy, randomPick) : playGame(randomPick, brainy);
    const me = brainyIsWhite ? WHITE : BLACK;
    if (st.winner === me) wins++;
    results.push(st.winner === me ? `W${st.plies}` : st.winner === 0 ? `D(${st.reason})` : 'L');
  }
  console.log(`brainy vs random: ${wins}/10 (${results.join(' ')}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check('brainy beats random 10/10', wins === 10, `${wins}/10`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
