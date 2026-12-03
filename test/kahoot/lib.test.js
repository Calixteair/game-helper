import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, extractUuid, similarity, strict, cleanApiText } from '../../src/core/lib/text.js';
import { parseQuiz, fetchQuiz, fetchChallenge, searchQuizzes, KahootApiError } from '../../src/games/kahoot/lib/kahoot-api.js';
import { choicesAgree, findQuestion, resolveAnswers } from '../../src/games/kahoot/lib/matcher.js';
import { inspectChallenge } from '../../src/games/kahoot/lib/challenge.js';
import { QUIZ_ID, quizJson, fakeFetch } from '../helpers.js';

const quiz = parseQuiz(quizJson);

test('normalize retire accents, casse et ponctuation, mais pas le texte entre < et >', () => {
  assert.equal(normalize('Où est   Prague ?'), 'ou est prague');
  assert.equal(normalize('a < b and c > d'), 'a b and c d');
  assert.equal(normalize(null), '');
});

test('cleanApiText : balises retirées puis entités décodées une seule fois', () => {
  assert.equal(cleanApiText('<b>x</b>&nbsp;&lt;&nbsp;y &amp;lt; &#233;&#x41;'), 'x < y &lt; éA');
  assert.equal(cleanApiText('a < b and c > d'), 'a < b and c > d');
  assert.equal(cleanApiText('&inconnu; &#0;'), '&inconnu; &#0;');
});

test('strict distingue les signes que normalize confond', () => {
  assert.notEqual(strict('k = -8'), strict('k = 8'));
  assert.equal(normalize('k = -8'), normalize('k = 8'));
  assert.equal(strict('  K =\u00a0-8 '), 'k = -8');
});

test('extractUuid lit un ID brut ou une URL', () => {
  assert.equal(extractUuid(`https://create.kahoot.it/details/x/${QUIZ_ID.toUpperCase()}`), QUIZ_ID);
  assert.equal(extractUuid('pas un id'), null);
});

test('similarity vaut 1 pour des textes identiques, 0 sans mot commun', () => {
  assert.equal(similarity('a b c', 'a b c'), 1);
  assert.equal(similarity('a b', 'c d'), 0);
});

test('parseQuiz accepte le quiz seul et le format carte {card, kahoot}', () => {
  assert.equal(quiz.questions.length, 4);
  assert.deepEqual(quiz.questions[0].choices.filter((c) => c.correct).map((c) => c.text), ['Czechia']);
  assert.equal(parseQuiz({ card: {}, kahoot: quizJson }).uuid, QUIZ_ID);
  assert.throws(() => parseQuiz({ error: 'forbidden' }), /sans questions/);
});

test('fetchQuiz remonte une KahootApiError avec le statut', async () => {
  await assert.rejects(fetchQuiz('x', fakeFetch({ '/kahoots/': 403 })), (err) => err instanceof KahootApiError && err.status === 403);
});

test('fetchChallenge choisit la route pin ou id', async () => {
  const fetchFn = fakeFetch({ '/challenges/': {} });
  await fetchChallenge('1234567', fetchFn);
  await fetchChallenge('abc_123', fetchFn);
  assert.match(fetchFn.calls[0], /\/challenges\/pin\/1234567$/);
  assert.match(fetchFn.calls[1], /\/challenges\/abc_123$/);
});

test('searchQuizzes extrait uuid et titre', async () => {
  const fetchFn = fakeFetch({ '?query=': { entities: [{ card: { uuid: QUIZ_ID, title: 'T' } }, { card: {} }] } });
  assert.deepEqual(await searchQuizzes('prague', fetchFn), [{ uuid: QUIZ_ID, title: 'T' }]);
});

test('findQuestion : texte exact, flou, puis index', () => {
  assert.equal(findQuestion(quiz, { text: 'In which country is Lisbon the capital?' }).question.index, 2);
  assert.equal(findQuestion(quiz, { text: 'which country is Lisbon the capital' }).matchedBy, 'text');
  assert.equal(findQuestion(quiz, { index: 3 }).matchedBy, 'index');
  assert.equal(findQuestion(quiz, { index: 3 }, { allowIndex: false }), null);
  assert.equal(findQuestion(quiz, { text: 'question sans rapport' }), null);
});

test('resolveAnswers suit l’ordre affiché même mélangé', () => {
  const lisbon = quiz.questions[2];
  const shuffled = [...lisbon.choices].reverse().map((c) => c.text);
  const result = resolveAnswers(lisbon, shuffled);
  assert.equal(result.byText, true);
  assert.equal(shuffled[result.answers[0]], 'Portugal');
});

test('resolveAnswers retombe sur l’ordre du quiz sans texte visible', () => {
  const result = resolveAnswers(quiz.questions[2], ['', '', '', '']);
  assert.equal(result.byText, false);
  assert.equal(quiz.questions[2].choices[result.answers[0]].text, 'Portugal');
});

test('inspectChallenge trouve un quizId ou un quiz embarqué', () => {
  assert.equal(inspectChallenge({ challenge: { quizId: QUIZ_ID } }).quizId, QUIZ_ID);
  const embedded = inspectChallenge({ kahoot: quizJson });
  assert.equal(embedded.quizId, QUIZ_ID);
  assert.equal(embedded.quizJson.questions.length, 4);
  assert.deepEqual(inspectChallenge(null), { quizId: null, quizJson: null });
});

// --- Non-régression : relecture du 2026-12-02 ---

const q = (text, choices, index = 0) => ({ index, type: 'quiz', text, choices: choices.map(([t, correct]) => ({ text: t, correct: !!correct })) });

test('#1 signes : « k = -8 » ne désigne jamais la tuile « k = 8 »', () => {
  const question = q('Solve', [['k = 5'], ['k = 8'], ['k = -5'], ['k = -8', true]]);
  const visible = ['k = 8', 'k = -8', 'k = 5', 'k = -5'];
  const result = resolveAnswers(question, visible);
  assert.equal(visible[result.answers[0]], 'k = -8');
  assert.equal(result.byText, true);
});

test('#1 forme lâche ambiguë : pas de placement par texte affirmé', () => {
  // Le DOM rend « −8 » (signe moins Unicode) : la forme stricte échoue, la lâche est ambiguë.
  const question = q('Solve', [['k = 8'], ['k = -8', true]]);
  const result = resolveAnswers(question, ['k = \u22128', 'k = 8']);
  assert.equal(result.byText, false);
});

test('#1 bonne réponse en emoji : jamais placée sur une tuile image vide', () => {
  const question = q('Animal ?', [['🐱', true], ['🐶']]);
  const result = resolveAnswers(question, ['', '🐶']);
  assert.equal(result.byText, false);
});

test('#2 entités de l’API : quiz parsé = texte affiché, garde-fou accepté', () => {
  const quiz = parseQuiz({ questions: [{ question: 'x&nbsp;&lt;&nbsp;3 ?', choices: [{ answer: '[2,&nbsp;4]', correct: true }, { answer: '(2,&nbsp;4)' }] }] });
  assert.equal(quiz.questions[0].text, 'x < 3 ?');
  assert.equal(findQuestion(quiz, { text: 'x < 3 ?' }).matchedBy, 'text');
  assert.ok(choicesAgree(quiz.questions[0], ['(2, 4)', '[2, 4]']));
  assert.deepEqual(resolveAnswers(quiz.questions[0], ['(2, 4)', '[2, 4]']).answers, [1]);
});

test('#3 même texte répété : départage par index puis par choix', () => {
  const quiz = { questions: [
    q('Translate the math to words.', [['plus', true], ['minus']], 0),
    q('Translate the math to words.', [['times', true], ['over']], 1),
    q('Translate the math to words.', [['equals', true], ['less']], 2),
  ] };
  assert.equal(findQuestion(quiz, { text: 'Translate the math to words.', index: 2 }).question.index, 2);
  assert.equal(findQuestion(quiz, { text: 'Translate the math to words.', choices: ['over', 'times'] }).question.index, 1);
});

test('vrai/faux localisé : « Vrai » désigne la tuile de « True », confiance pleine', () => {
  const question = { index: 0, type: 'quiz', text: 'Q', choices: [{ text: 'True', correct: true }, { text: 'False', correct: false }] };
  const result = resolveAnswers(question, ['Faux', 'Vrai']);
  assert.deepEqual(result, { answers: [1], texts: ['True'], byText: true });
  assert.ok(choicesAgree(question, ['Vrai', 'Faux']));
});
