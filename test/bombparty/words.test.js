import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDictionary, findWord, fold, typingPlan } from '../../src/games/bombparty/lib/words.js';

const seq = (...values) => { let i = 0; return () => values[i++ % values.length]; };
const small = createDictionary(['été', 'étalon', 'sauter', 'tête', 'paquebot', 'jukebox', 'zébu'].join('\n'));

test('fold : sans accents ni casse, ligatures éclatées (forme a-z que le jeu retient)', () => {
  assert.equal(fold('ÉTÉ Çà'), 'ete ca');
  assert.equal(fold('Cœur Æther'), 'coeur aether');
});

test('findWord : contient la syllabe (accents ignorés), exclut les mots déjà joués', () => {
  const { word, candidates } = findWord(small, 'ET', { exclude: new Set(['ete', 'tete']), minLength: 1, random: () => 0 });
  assert.equal(candidates, 1);
  assert.equal(word, 'étalon');
  assert.equal(findWord(small, 'XYZ').word, null);
  assert.equal(findWord(small, '  ').word, null);
});

test('findWord : préfère les lettres bonus manquantes', () => {
  const { word } = findWord(small, 'b', { missing: ['j', 'k', 'x'], pool: 1, minLength: 1, random: () => 0 });
  assert.equal(word, 'jukebox');
});

test('findWord : tirage parmi les meilleurs, longueur humaine privilégiée', () => {
  const dict = createDictionary(['ab', 'abri', 'abricot', 'abracadabrantesquement'].join('\n'));
  const picks = new Set([0, 0.34, 0.67, 0.99].map((r) => findWord(dict, 'ab', { pool: 2, random: () => r }).word));
  assert.deepEqual([...picks].sort(), ['abri', 'abricot']);
});

test('typingPlan : frappe progressive, faute corrigée, rythme proche du WPM demandé', () => {
  const clean = typingPlan('sauter', { wpm: 60, random: () => 0.5 });
  assert.deepEqual(clean.map((s) => s.value), ['s', 'sa', 'sau', 'saut', 'saute', 'sauter']);
  assert.ok(clean.every((s) => s.delay === 200)); // 60 mots/min = 5 car./s ; aléa centré
  const typo = typingPlan('as', { wpm: 60, typoRate: 1, random: seq(0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5) });
  // a -> voisine « z », corrigée ; s -> voisine « d » (q|d sur la rangée AZERTY), corrigée.
  assert.deepEqual(typo.map((s) => s.value), ['z', '', 'a', 'ad', 'a', 'as']);
});

test('dictionnaires embarqués : syllabes courantes couvertes en FR et EN', () => {
  for (const [lang, syllables] of [['fr', ['ion', 'que', 'ar', 'ble']], ['en', ['ing', 'ter', 'ous', 'ght']]]) {
    const dict = createDictionary(readFileSync(new URL(`../../data/words-${lang}.txt`, import.meta.url), 'utf8'));
    assert.ok(dict.words.length > 200_000, `${lang} : dictionnaire trop petit`);
    for (const s of syllables) assert.ok(findWord(dict, s).word, `${lang} : rien pour « ${s} »`);
  }
});

test('fréquence : à score égal, le mot COURANT l’emporte (pas l’ordre alphabétique) ; les rares sont pénalisés', () => {
  const dict = createDictionary(['maison', 'raison', '#rare', 'aaraison', 'abaison'].join('\n'));
  assert.equal(dict.commonCount, 2);
  const picks = new Set([0, 0.5, 0.99].map((r) => findWord(dict, 'aison', { pool: 2, random: () => r }).word));
  assert.deepEqual([...picks].sort(), ['maison', 'raison']);
  assert.equal(findWord(createDictionary('zzaison\nabaison'), 'aison', { pool: 1 }).word, 'zzaison'); // sans marqueur : ordre du fichier
});
