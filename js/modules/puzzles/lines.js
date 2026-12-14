// Puzzle Box — every fixed line the module speaks (PURE; tools/voice-lines.mjs collects the
// literals here like everywhere else in js/, and imports symbolLine for the data-driven names).
// Keep lines short, warm, US English, never scolding. Never build a line from pieces with a
// template: pass arrays of these parts to ctx.instruct / ctx.say instead.
import { tokenName } from '../machine/tokens.js';

export const SAY = {
  // pickers
  pickKind: 'Pick a puzzle!',
  pickTier: 'Pick a size! One star is easy. Three stars is tricky!',
  pickPicture: 'Pick a picture!',
  myPainting: 'My painting!',
  resting: 'These puzzles are resting. Try another one!',
  kind: {
    jigsaw: 'Jigsaw!',
    sudoku: 'Picture sudoku!',
    sliding: 'Sliding tiles!',
    maze: 'Mazes!',
  },
  // "<Kind> are coming soon!" for a kind that is not ready yet (KINDS in content.js); none today
  soon: {},
  // shared play lines
  nextPuzzle: 'Tap the green arrow for a new puzzle!',
  // jigsaw
  jigsawIntro: 'Drag the pieces to make the picture!',
  jigsawTapToo: 'Or tap a piece, then tap its spot.',
  jigsawWrong: 'That piece goes somewhere else!',
  jigsawHint: 'Look for the glowing spot!',
  jigsawPickFirst: 'Tap a piece first!',
  jigsawLast: 'You finished every picture!',
  // picture sudoku
  sudokuRules: {
    rows: 'Each row needs one of each picture.',
    'rows-cols': 'Each row and column needs one of each picture.',
    'rows-cols-boxes': 'Each row, column and box needs one of each!',
  },
  sudokuHow: 'Tap a picture, then tap an empty spot.',
  sudokuPickFirst: 'Tap a picture first!',
  sudokuRow: 'That picture is already in this row.',
  sudokuColumn: 'That picture is already in this column.',
  sudokuBox: 'That picture is already in this box.',
  sudokuLegal: 'Not that one here. Try another picture!',
  sudokuHint: 'Only one picture fits here!',
  // sliding tiles
  slidingGoal: 'Slide the tiles to make the picture!',
  slidingHow: 'Tap a tile next to the empty spot.',
  slidingStuck: 'Only a tile next to the empty spot can slide.',
  slidingHint: 'Slide the glowing tile!',
  // mazes
  mazeGoal: 'Help the animal get to the treat!',
  mazeHow: 'Drag it along the path, or tap the next spot.',
  mazeWall: 'Bump! That is a wall. Try another way.',
  mazeFromAnimal: 'Start from the animal!',
  mazeHint: 'Follow the glowing path!',
  mazeYum: 'Yum! You found the treat!',
};

/** The palette line for a sudoku symbol: 'circle-red' -> "Red circle!", 'apple' -> "Apple!". */
export function symbolLine(token) {
  const name = tokenName(token);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}!`; // voice: enumerated (tools/voice-lines.mjs)
}
