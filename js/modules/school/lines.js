// Loop School — every fixed line the module speaks, and the few line builders whose results are
// enumerated (PURE). tools/voice-lines.mjs records the literals below like everywhere else in js/,
// and records the built lines through allLines() in engine.js, which lists every line every
// question can say. Keep lines short, warm, US English, never scolding, numbers as words.
// Never build a spoken line with a template inside ctx.say / ctx.instruct: pass arrays of these.
import { numberWord, numberSay, numberMid, numberLast, MAX_NUMBER } from './numbers.js';

export const SAY = {
  // the question, per generator (counting lines with a picture name are built: howMany)
  ask: {
    inAll: 'How many in all?',
    left: 'How many are left?',
    moreGroup: 'Which group has more?',
    fewerGroup: 'Which group has fewer?',
    pattern: 'What comes next in the pattern?',
    next: 'What number comes next?',
    before: 'What number comes before?',
    missing: 'What number is missing?',
    makeTen: 'How many more make ten?',
    bigger: 'Which number is bigger?',
    smaller: 'Which number is smaller?',
    biggest: 'Which number is the biggest?',
    smallest: 'Which number is the smallest?',
    tens: 'How many cubes in all?',
  },
  // the first miss (a gentle try-again; the tapped card grays out but stays)
  retry: ['Almost! Try another one.', "Let's look again!"],
  // the second miss (or a miss that leaves only the answer): a hint that shows the way, then
  // the answer glows and SAY.tapGlow is said
  hint: {
    countAll: "Let's count them all together!",
    countLeft: "Let's count the ones that stay!",
    matchMore: 'Match them up! The group with extras has more.',
    matchFewer: 'Match them up! The group that runs out has fewer.',
    // (shapes: the target's own fact is the hint, e.g. "A circle is round. It has no corners!")
    pattern: 'Say the pattern with me!',
    countUp: 'Count up, one at a time!',
    emptySpots: 'Count the empty spots!',
    moreDots: 'Count the dots! More dots is bigger.',
    fewerDots: 'Count the dots! Fewer dots is smaller.',
    line: 'Count the jumps from zero!',
    tens: 'A long bar is ten. Then count the ones!',
  },
  tapGlow: 'Tap the glowing one!',
  // said after the answer is found (when the question has no number fact to say)
  explain: {
    more: 'This group has more!',
    fewer: 'This group has fewer!',
    pattern: 'The pattern goes on and on!',
  },
  // read-aloud of the answer cards: ['Is it', 'six,', 'or seven?']
  isIt: 'Is it',
  // the "?" box when a number row is read aloud: ['blank,', 'fifteen,', 'sixteen,', 'seventeen,']
  blank: 'blank,',
  // the jar (marbles per step; never a score)
  jar: {
    tomorrow: 'Your jar will grow more tomorrow!',
    full: 'You filled the jar! You earned a sticker!',
    stepUp: 'Your jar is filling up! Here come trickier ones.',
  },
  // the screens (school.js, pickers.js, practice.js)
  ui: {
    welcome: 'Loop School!',
    pickSubject: 'Pick a subject!',
    pickBand: 'Pick a plant! The seed is easier. The sprout is trickier.',
    pickSkill: 'Pick something to learn!',
    more: 'Tap the green arrow to keep learning!',
    // the end of the last skill of a band (there is no green arrow there)
    again: 'Tap the yellow button to play again!',
  },
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const article = (w) => (/^[aeiou]/.test(w) ? 'an' : 'a');

// ---- lines built from data (each enumerated by engine.js allLines) ------------------------------
/** "Apple!" — a picture's name said alone. */
export const nameSay = (pic) => `${cap(pic.name)}!`; // voice: enumerated
/** "apple," — a picture inside a read-aloud list. */
export const nameMid = (pic) => `${pic.name},`;
/** "or apple?" */
export const nameLast = (pic) => `or ${pic.name}?`;
/** "How many apples?" (counters have a plural). */
export const howMany = (pic) => `How many ${pic.plural}?`; // voice: enumerated
/** "Which one is a triangle?" */
export const whichShape = (pic) => `Which one is ${article(pic.name)} ${pic.name}?`; // voice: enumerated
/** "Where does seven go?" */
export const whereGoes = (n) => `Where does ${numberWord(n)} go?`; // voice: enumerated
/** "Two and three make five!" */
export const factAdd = (a, b) => `${cap(numberWord(a))} and ${numberWord(b)} make ${numberWord(a + b)}!`; // voice: enumerated
/** "Seven take away three is four!" */
export const factSub = (a, b) => `${cap(numberWord(a))} take away ${numberWord(b)} is ${numberWord(a - b)}!`; // voice: enumerated

export { numberSay, numberMid, numberLast };

/** Every number line form for 0..max: "Seven!", "seven,", "or seven?". */
export function numberLines(max = MAX_NUMBER) {
  const out = [];
  for (let n = 0; n <= max; n++) out.push(numberSay(n), numberMid(n), numberLast(n));
  return out;
}

/** Every literal string in SAY (nested objects and arrays). */
export function sayLines(table = SAY) {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(table);
  return out;
}
