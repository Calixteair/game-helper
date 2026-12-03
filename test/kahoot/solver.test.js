import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSolver } from '../../src/games/kahoot/lib/solver.js';
import { parseQuiz } from '../../src/games/kahoot/lib/kahoot-api.js';
import { QUIZ_ID, quizJson, fakeFetch } from '../helpers.js';

const PRAGUE = { index: 0, text: 'In which country is Prague the capital?', choices: ['Poland', 'Czechia', 'Austria', 'Serbia'] };

test('source auto : réponse exacte placée dans l’ordre affiché', async () => {
  const solver = createSolver({ fetchFn: fakeFetch({ [`/kahoots/${QUIZ_ID}`]: quizJson }) });
  const result = await solver.solve({ autoQuizId: QUIZ_ID }, PRAGUE);
  assert.equal(result.source, 'auto');
  assert.deepEqual(result.answers, [1]);
  assert.equal(result.confidence, 1);
});

test('auto en échec (403) : bascule sur l’ID manuel', async () => {
  const fetchFn = fakeFetch({ '/kahoots/private': 403, [`/kahoots/${QUIZ_ID}`]: quizJson });
  const result = await createSolver({ fetchFn }).solve({ autoQuizId: 'private', manualQuizId: QUIZ_ID }, PRAGUE);
  assert.equal(result.source, 'manual');
  assert.deepEqual(result.answers, [1]);
});

test('sans ID : la recherche publique trouve le quiz par le texte', async () => {
  const fetchFn = fakeFetch({
    '?query=': { entities: [{ card: { uuid: 'autre' } }, { card: { uuid: QUIZ_ID } }] },
    '/kahoots/autre': { questions: [{ question: 'Rien à voir', choices: [] }] },
    [`/kahoots/${QUIZ_ID}`]: quizJson,
  });
  const result = await createSolver({ fetchFn }).solve({}, PRAGUE);
  assert.equal(result.source, 'search');
  assert.equal(result.quizId, QUIZ_ID);
  assert.deepEqual(result.answers, [1]);
});

test('recherche : rejette un quiz dont les choix ne correspondent pas (faux positif)', async () => {
  const lookalike = { questions: [{ question: PRAGUE.text, choices: [{ answer: 'Rome', correct: true }, { answer: 'Oslo' }] }] };
  const fetchFn = fakeFetch({ '?query=': { entities: [{ card: { uuid: 'sosie' } }] }, '/kahoots/sosie': lookalike });
  const result = await createSolver({ fetchFn }).solve({}, PRAGUE);
  assert.equal(result.source, 'none');
});

test('recherche par titre puis index : seulement si le titre est identique', async () => {
  const entities = [{ card: { uuid: 'proche', title: 'Capitals in Europe 2' } }, { card: { uuid: QUIZ_ID, title: 'Capitals in Europe' } }];
  const fetchFn = fakeFetch({ '?query=': { entities }, [`/kahoots/${QUIZ_ID}`]: quizJson });
  const result = await createSolver({ fetchFn }).solve({ quizTitle: 'Capitals in Europe' }, { index: 2 });
  assert.equal(result.quizId, QUIZ_ID);
  assert.equal(result.texts[0], 'Portugal');
  assert.ok(!fetchFn.calls.some((url) => url.includes('/kahoots/proche')));
});

test('index seul (classic sans texte) : confiance réduite', async () => {
  const solver = createSolver({ fetchFn: fakeFetch({}) });
  solver.prime(QUIZ_ID, parseQuiz(quizJson));
  const result = await solver.solve({ autoQuizId: QUIZ_ID }, { index: 3 });
  assert.equal(result.texts[0], 'Austria');
  assert.equal(result.confidence, 0.5);
});

test('question « place le pin » : type non pris en charge, pas d’exception', async () => {
  const solver = createSolver({ fetchFn: fakeFetch({}) });
  solver.prime(QUIZ_ID, parseQuiz(quizJson));
  const result = await solver.solve({ autoQuizId: QUIZ_ID }, { index: 1 });
  assert.deepEqual(result.answers, []);
  assert.match(result.reason, /pin_it.*non pris en charge/);
});

test('#10 jumble : toutes les tuiles « correctes » mais rien n’est surligné', async () => {
  const jumble = { uuid: 'j', title: 'J', questions: [{ index: 0, type: 'jumble', text: 'Ordre ?', choices: [{ text: 'a', correct: true }, { text: 'b', correct: true }] }] };
  const solver = createSolver({ fetchFn: fakeFetch({}) });
  solver.prime('j', jumble);
  const result = await solver.solve({ autoQuizId: 'j' }, { index: 0 });
  assert.deepEqual(result.answers, []);
  assert.match(result.reason, /jumble/);
});

test('#5 quiz « déjà trouvé » d’une autre partie : pas de réponse par index sur un texte inconnu', async () => {
  const fetchFn = fakeFetch({ '?query=': { entities: [] } });
  const solver = createSolver({ fetchFn });
  solver.prime(QUIZ_ID, parseQuiz(quizJson));
  const result = await solver.solve({ foundQuizId: QUIZ_ID }, { index: 0, text: 'Question d’un autre quiz ?', choices: ['A', 'B'] });
  assert.equal(result.source, 'none');
});

test('#4 has()/prime() : un quiz amorcé est servi sans réseau', async () => {
  const fetchFn = fakeFetch({});
  const solver = createSolver({ fetchFn });
  assert.equal(solver.has('challenge-x'), false);
  solver.prime('challenge-x', parseQuiz(quizJson));
  assert.equal(solver.has('challenge-x'), true);
  const result = await solver.solve({ autoQuizId: 'challenge-x' }, PRAGUE);
  assert.deepEqual(result.answers, [1]);
  assert.equal(fetchFn.calls.length, 0);
});

test('rien du tout : source none avec les erreurs accumulées', async () => {
  const result = await createSolver({ fetchFn: fakeFetch({ '/kahoots/': 404 }) }).solve({ manualQuizId: 'x' }, { index: 0 });
  assert.equal(result.source, 'none');
  assert.match(result.reason, /manual : Kahoot API 404/);
});

test('le quiz est mis en cache entre deux questions', async () => {
  const fetchFn = fakeFetch({ [`/kahoots/${QUIZ_ID}`]: quizJson });
  const solver = createSolver({ fetchFn });
  await solver.solve({ autoQuizId: QUIZ_ID }, PRAGUE);
  await solver.solve({ autoQuizId: QUIZ_ID }, { index: 2 });
  assert.equal(fetchFn.calls.length, 1);
});

test('quiz privé (403) mémorisé 60 s : pas une requête par question, puis nouvel essai', async () => {
  let clock = 0;
  const fetchFn = fakeFetch({ '/kahoots/private': 403 });
  const solver = createSolver({ fetchFn, now: () => clock });
  await solver.solve({ autoQuizId: 'private' }, { index: 0 });
  await solver.solve({ autoQuizId: 'private' }, { index: 1 });
  assert.equal(fetchFn.calls.filter((u) => u.includes('/kahoots/private')).length, 1);
  clock = 61_000;
  await solver.solve({ autoQuizId: 'private' }, { index: 2 });
  assert.equal(fetchFn.calls.filter((u) => u.includes('/kahoots/private')).length, 2);
});

test('résultat : fiabilité et libellé portés par le solver (pas recalculés par l’UI)', async () => {
  const solver = createSolver({ fetchFn: fakeFetch({}) });
  solver.prime(QUIZ_ID, parseQuiz(quizJson));
  const sure = await solver.solve({ autoQuizId: QUIZ_ID }, PRAGUE);
  const weak = await solver.solve({ autoQuizId: QUIZ_ID }, { index: 3 });
  assert.deepEqual([sure.reliable, sure.sourceLabel], [true, 'ID auto']);
  assert.equal(weak.reliable, false);
  assert.equal((await createSolver({ fetchFn: fakeFetch({}) }).solve({}, {})).sourceLabel, 'aucune source');
});

test('classic sans mélange des réponses (orderFixed) : placement par l’ordre jugé fiable', async () => {
  const solver = createSolver({ fetchFn: fakeFetch({}) });
  solver.prime(QUIZ_ID, parseQuiz(quizJson));
  const shuffledUnknown = await solver.solve({ manualQuizId: QUIZ_ID }, { index: 3 });
  const fixed = await solver.solve({ manualQuizId: QUIZ_ID }, { index: 3, orderFixed: true });
  assert.deepEqual([shuffledUnknown.confidence, shuffledUnknown.reliable], [0.5, false]);
  assert.deepEqual([fixed.confidence, fixed.reliable, fixed.texts[0]], [0.8, true, 'Austria']);
});

const AI = { provider: 'openrouter', openrouterKey: 'k' };
const UNKNOWN_QUESTION = { text: 'Capitale de l’Australie ?', choices: ['Sydney', 'Canberra', 'Melbourne', 'Perth'] };

test('IA en dernier recours : quiz introuvable -> réponse devinée, jamais « fiable »', async () => {
  const ask = async () => ({ answers: [1], model: 'm', ms: 5 });
  const solver = createSolver({ fetchFn: fakeFetch({ '?query=': { entities: [] } }), ask });
  const result = await solver.solve({}, UNKNOWN_QUESTION, AI);
  assert.deepEqual([result.source, result.texts, result.reliable], ['ai', ['Canberra'], false]);
  assert.match(result.sourceLabel, /IA OpenRouter \(devinée\)/);
});

test('IA jamais appelée si une source exacte répond, ni sans texte à lui donner', async () => {
  let calls = 0;
  const ask = async () => { calls += 1; return { answers: [0], model: 'm', ms: 1 }; };
  const solver = createSolver({ fetchFn: fakeFetch({ '?query=': { entities: [] } }), ask });
  solver.prime(QUIZ_ID, parseQuiz(quizJson));
  assert.equal((await solver.solve({ autoQuizId: QUIZ_ID }, PRAGUE, AI)).source, 'auto');
  const blind = await solver.solve({}, { index: 0, text: '', choices: ['', '', '', ''] }, AI);
  assert.match(blind.reason, /IA : ni texte/);
  assert.equal(calls, 0);
});

test('IA : même question revue = un seul appel ; erreur IA = abstention avec la raison', async () => {
  let calls = 0;
  const ask = async () => { calls += 1; return { answers: [1], model: 'm', ms: 1 }; };
  const solver = createSolver({ fetchFn: fakeFetch({ '?query=': { entities: [] } }), ask });
  await solver.solve({}, UNKNOWN_QUESTION, AI);
  await solver.solve({}, UNKNOWN_QUESTION, AI);
  assert.equal(calls, 1);
  const failing = createSolver({ fetchFn: fakeFetch({ '?query=': { entities: [] } }), ask: async () => { throw new Error('OpenRouter : clé API refusée'); } });
  const result = await failing.solve({}, UNKNOWN_QUESTION, AI);
  assert.deepEqual([result.source, result.answers], ['none', []]);
  assert.match(result.reason, /clé API refusée/);
});
