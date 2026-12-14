// Loop School — numbers as spoken words (PURE, no DOM). Shared with tools/voice-lines.mjs,
// tools/validate-school.mjs and tools/test-school.mjs.
//
// Every number the app says is a fixed, recorded clip, written as US English words ("seven",
// "fourteen", "twenty-one"; never digits, so the voice never has to guess). v1 math stays within
// 0..MAX_NUMBER, so the whole number bank is small and enumerable:
//   "Seven!"     said alone (a tapped answer, counting aloud, the answer after a hint)
//   "seven,"     inside a read-aloud list ("Is it six, seven, or eight?")
//   "or seven?"  last in that list

/** The biggest number v1 math ever shows or says (ages 4-7: within 20). */
export const MAX_NUMBER = 20;

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** 'seven', 'fourteen', 'twenty-one' (0..99, US English). Throws outside 0..99. */
export function numberWord(n) {
  if (!Number.isInteger(n) || n < 0 || n > 99) throw new RangeError(`numberWord: ${n} is not a whole number 0-99`);
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Seven!" */
export const numberSay = (n) => `${cap(numberWord(n))}!`;
/** "seven," (a list part) */
export const numberMid = (n) => `${numberWord(n)},`;
/** "or seven?" (the last list part) */
export const numberLast = (n) => `or ${numberWord(n)}?`;

/** Is `n` a number v1 can show and say? */
export const inNumberRange = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_NUMBER;
