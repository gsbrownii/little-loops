// Loop School — the marble jar view (DOM). Marbles per step, never a score: one group of slots per
// jar step (4 + 3 + 3 with jar.steps [4, 7, 10]), the current step's group outlined, a sticker
// once the jar is full. Built from progress.js jarView().
import { h, fromMarkup } from '../../core/dom.js';
import { jarView } from './progress.js';
import { marbleSVG, stickerSVG, MARBLE_COLORS } from './art.js';

/** A jar element; `update(progress)` redraws it, `marbleAt(i)` = the slot element of marble i. */
export function jarEl(progress, jar, { size = 'small' } = {}) {
  const el = h('div', { class: `sc-jar is-${size}`, 'aria-hidden': 'true' });
  let slots = [];
  const update = (p) => {
    el.replaceChildren();
    slots = [];
    const view = jarView(p, jar);
    view.forEach((seg, i) => {
      const group = h('span', { class: `sc-jar-step${p.step === seg.step && !p.done ? ' is-now' : ''}`, dataset: { step: String(seg.step) } });
      for (let k = 0; k < seg.size; k++) {
        const filled = k < seg.filled;
        const slot = h('span', { class: `sc-marble${filled ? ' is-full' : ''}` }, fromMarkup(marbleSVG(filled ? MARBLE_COLORS[i % MARBLE_COLORS.length] : null)));
        group.append(slot);
        slots.push(slot);
      }
      el.append(group);
    });
    if (p.done) el.append(h('span', { class: 'sc-sticker' }, fromMarkup(stickerSVG())));
    el.dataset.marbles = String(p.m);
  };
  update(progress);
  return { el, update, slot: (i) => slots[i] || null };
}
