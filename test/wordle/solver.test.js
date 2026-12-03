import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { feedback, isConsistent, nextMove } from '../../src/games/wordle/lib/solver.js';
import { createDictionary, fold } from '../../src/core/lib/dictionary.js';

test('feedback : bien placé, mal placé, absent, règle des doublons', () => {
  assert.equal(feedback('crane', 'crane'), '22222');
  assert.equal(feedback('crane', 'nacre'), '11112');
  assert.equal(feedback('speed', 'abide'), '00101'); // un seul e dans la réponse : seul le premier e est jaune
  assert.equal(feedback('eerie', 'there'), '10102'); // e final vert, puis un seul e jaune restant, r jaune
  assert.equal(feedback('aabbb', 'ababa'), '21120'); // a vert, a jaune, b jaune, b vert, b absent (plus de b)
});

test('isConsistent : filtre sur tout l’historique', () => {
  const history = [{ guess: 'crane', pattern: feedback('crane', 'slate') }];
  assert.equal(isConsistent('slate', history), true);
  assert.equal(isConsistent('crane', history), false);
});

/** Joue des parties complètes contre des réponses tirées de la liste : résolues en 6 coups au plus ? */
function simulate(words, answers) {
  const counts = [];
  for (const answer of answers) {
    const history = [];
    for (let turn = 1; turn <= 8; turn += 1) {
      const { guess } = nextMove(words, history, { maxCandidates: 600, maxPool: 120 });
      const pattern = feedback(guess, answer);
      history.push({ guess, pattern });
      if (/^2+$/.test(pattern)) { counts.push(turn); break; }
    }
  }
  return counts;
}

test('parties simulées Wordle (EN, 5 lettres, mots courants) : ≥ 95 % résolues en 6 coups', () => {
  const dict = createDictionary(readFileSync(new URL('../../data/words-en.txt', import.meta.url), 'utf8'));
  const words = dict.words.slice(0, dict.commonCount).map(fold).filter((w) => /^[a-z]{5}$/.test(w));
  const answers = words.filter((_, i) => i % 97 === 0).slice(0, 30);
  const counts = simulate(words, answers);
  const solved = counts.filter((n) => n <= 6).length;
  assert.ok(solved / answers.length >= 0.95, `résolues en ≤ 6 : ${solved}/${answers.length}`);
});

test('parties simulées SUTOM (FR, 7 lettres, première lettre imposée) : résolues en 6 coups', () => {
  const dict = createDictionary(readFileSync(new URL('../../data/words-fr.txt', import.meta.url), 'utf8'));
  const words = dict.words.slice(0, dict.commonCount).map(fold).filter((w) => /^[a-z]{7}$/.test(w) && w[0] === 'p');
  const answers = words.filter((_, i) => i % 41 === 0).slice(0, 15);
  const counts = simulate(words, answers);
  assert.ok(counts.filter((n) => n <= 6).length / answers.length >= 0.9, `coups : ${counts.join(',')}`);
});
