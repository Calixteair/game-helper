import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { candidates, matchesPattern, parseHints, revealedWord } from '../../src/games/skribbl/lib/pattern.js';

test('parseHints : cases cachées, lettres révélées (accents ignorés), espace entre deux mots', () => {
  assert.deepEqual(parseHints(['_', '_', '_', ' ', '_', 'O', '_', '_']), { pattern: '___ _o__', known: 1 });
  assert.deepEqual(parseHints(['_', 'É', '_']), { pattern: '_e_', known: 1 });
  assert.equal(parseHints(['?', '?', '?']), null); // mode « mot caché »
  assert.equal(parseHints([]), null);
});

test('matchesPattern : longueur, lettres, et jamais d’espace sous une case cachée', () => {
  assert.equal(matchesPattern('new york', '___ _o__'), true);
  assert.equal(matchesPattern('newyorks', '___ _o__'), false);
  assert.equal(matchesPattern('maison', '_a____'), true);
  assert.equal(matchesPattern('ma son', '______'), false);
  assert.equal(matchesPattern('ma-son', '______'), false);
});

test('candidates : priorité des sources, sans doublon, propositions déjà faites exclues', () => {
  const learned = { words: ['raison'] };
  const pictionary = { words: ['maison', 'raison'] };
  const common = { words: ['saison', 'maison', 'poison'] };
  assert.deepEqual(candidates([learned, pictionary, common], '_aison'), ['raison', 'maison', 'saison']);
  assert.deepEqual(candidates([learned, pictionary, common], '_aison', { exclude: new Set(['raison']), limit: 1 }), ['maison']);
});

test('revealedWord : mot de fin de manche retenu seulement s’il colle au motif joué', () => {
  assert.equal(revealedWord("The word was 'fire truck'", '____ _____'), 'fire truck');
  assert.equal(revealedWord("Le mot était 'Éléphant'", '________'), 'éléphant');
  assert.equal(revealedWord("Das Wort war 'Haus'!", '____'), 'haus');
  assert.equal(revealedWord("bob: c'est 'chien'", '____'), null); // ne colle pas au motif (5 lettres)
  assert.equal(revealedWord("Bob: 'azerty'", '______'), null); // message de joueur, même s'il colle au motif
  assert.equal(revealedWord("The word was 'evil.tld/x'", '__________'), null); // pas une forme de mot
  assert.equal(revealedWord('rien à voir', '____'), null);
  assert.equal(revealedWord("The word was 'x'", null), null);
});

test('liste Pictionary FR embarquée : des expressions sont trouvables par motif', () => {
  const words = readFileSync(new URL('../../data/pictionary-fr.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
  const multi = words.find((w) => w.includes(' '));
  const pattern = [...multi].map((c) => (c === ' ' ? ' ' : '_')).join('');
  assert.ok(candidates([{ words }], pattern, { limit: 50 }).includes(multi));
});
