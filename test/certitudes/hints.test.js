import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cemantixGuesses, cemantixPrompt, frequentCandidates, pedantixPrompt, pedantixSkeleton } from '../../src/games/certitudes/lib/hints.js';
import { parseWordList } from '../../src/core/lib/llm.js';

test('cemantixGuesses : format du site, tri par température, entrées invalides ignorées', () => {
  const g = cemantixGuesses({ chat: [1, [12.5, null]], felin: [2, [48.2, 912]], x: [3, 'bad'] });
  assert.deepEqual(g.map((e) => e.word), ['felin', 'chat']);
  assert.equal(g[0].rank, 912);
  assert.deepEqual(cemantixGuesses(null), []);
});

test('cemantixPrompt : meilleurs essais avec température et rang', () => {
  const { user, maxTokens } = cemantixPrompt([{ word: 'felin', score: 48.2, rank: 912 }]);
  assert.match(user, /felin : 48\.20 °C \(rang 912\/1000\)/);
  assert.ok(maxTokens > 50);
});

test('pedantixSkeleton : mots révélés et trous de la bonne longueur', () => {
  const cells = [{ id: 0, length: 2, word: 'le' }, { id: 1, length: 5 }, { id: 2, length: 3, word: 'est' }];
  assert.equal(pedantixSkeleton(cells), 'le _____ est');
});

test('frequentCandidates : longueur d’une case encore masquée, jamais un mot déjà essayé', () => {
  const cells = [{ length: 2, word: 'le' }, { length: 3 }, { length: 5 }];
  assert.deepEqual(frequentCandidates(['le', 'les', 'des', 'dans', 'faire', 'été'], cells, new Set(['des'])), ['les', 'faire', 'été']);
});

test('pedantixPrompt + parseWordList : réponse libre de l’IA -> mots propres', () => {
  assert.match(pedantixPrompt('_____', 'le _____ est').user, /Titre/);
  assert.deepEqual(parseWordList('1. Volcan\n2. éruption, lave ; magma\n- 42\n• cratère'), ['volcan', 'éruption', 'lave', 'magma', 'cratère']);
});
