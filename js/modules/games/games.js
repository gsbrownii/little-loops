// Games — module entry (see docs/ARCHITECTURE.md, "Module spec: Games").
//   #/games                       game picker: Checkers, Chess
//   #/games/checkers              opponent picker: four robots (checkers/robot.js LEVELS) + Play a friend
//   #/games/checkers/<mode>       a game; <mode> = a robot level id or 'friend' (pass and play)
//   #/games/chess                 opponent picker: four robots (chess/robot.js LEVELS) + Play a friend,
//                                 plus Lessons and Puzzles
//   #/games/chess/<mode>          a chess game; <mode> = a robot level id or 'friend'
//   #/games/chess/lesson          the piece lessons;  #/games/chess/lesson/<n>  lesson n (1-based)
//   #/games/chess/puzzle          the puzzles;        #/games/chess/puzzle/<n>  puzzle n (1-based)
// Anything else redirects to the nearest picker (replacing the history entry).
// Checkers: rules.js, robot.js, flow.js, tap.js (pure; tap.js is the shared board tap help).
// Chess: rules.js, robot.js, flow.js, content.js (pure); board.js, game.js, lesson.js, puzzle.js.
// Pickers: picker.js. Art: art.js. Chess lessons and puzzles: data/games/chess.json.
import { levelById } from './checkers/robot.js';
import { levelById as chessLevelById } from './chess/robot.js';
import { prepareContent } from './chess/content.js';
import {
  mountGamePicker, mountCheckersPicker, mountChessPicker, mountChessLessons, mountChessPuzzles, CHESS_CONTENT,
} from './picker.js';
import { mountCheckers } from './checkers/game.js';
import { mountChess } from './chess/game.js';
import { mountLesson } from './chess/lesson.js';
import { mountPuzzle } from './chess/puzzle.js';

/** '3' -> 2 when 1 <= 3 <= count, else -1. */
function itemIndex(param, count) {
  if (!/^[1-9][0-9]*$/.test(param || '')) return -1;
  const n = Number(param);
  return n <= count ? n - 1 : -1;
}

async function mountChessRoute(root, ctx, mode, n, rest) {
  if (mode == null) return mountChessPicker(root, ctx);
  if (mode === 'lesson' || mode === 'puzzle') {
    const doc = await ctx.loadJSON(CHESS_CONTENT);
    if (!ctx.isActive()) return undefined;
    const { lessons, puzzles } = prepareContent(doc, (msg) => console.warn(msg));
    const items = mode === 'lesson' ? lessons : puzzles;
    const list = `#/games/chess/${mode}`;
    if (rest.length) { ctx.navigate(list, { replace: true }); return undefined; }
    if (n == null) return mode === 'lesson' ? mountChessLessons(root, ctx, lessons) : mountChessPuzzles(root, ctx, puzzles);
    const i = itemIndex(n, items.length);
    if (i < 0) { ctx.navigate(list, { replace: true }); return undefined; }
    return mode === 'lesson' ? mountLesson(root, ctx, lessons, i) : mountPuzzle(root, ctx, puzzles, i);
  }
  if (n != null || rest.length || (mode !== 'friend' && !chessLevelById(mode))) {
    ctx.navigate('#/games/chess', { replace: true });
    return undefined;
  }
  return mountChess(root, ctx, mode);
}

export default {
  id: 'games',

  mount(root, ctx) {
    const [game, mode, ...rest] = ctx.params;
    if (game == null) return mountGamePicker(root, ctx);
    if (game === 'chess') return mountChessRoute(root, ctx, mode, rest[0], rest.slice(1));
    if (game !== 'checkers') {
      ctx.navigate('#/games', { replace: true });
      return undefined;
    }
    if (mode == null) return mountCheckersPicker(root, ctx);
    if (rest.length || (mode !== 'friend' && !levelById(mode))) {
      ctx.navigate('#/games/checkers', { replace: true });
      return undefined;
    }
    return mountCheckers(root, ctx, mode);
  },
};
