// Fait correspondre la question affichée à une question du quiz, puis les bonnes réponses
// aux tuiles affichées. L'hôte peut mélanger l'ordre des réponses : on préfère toujours le texte,
// mais on n'affirme jamais une tuile sur une correspondance ambiguë.

import { canonical, normalize, similarity, strict } from '../../../core/lib/text.js';

const FUZZY_THRESHOLD = 0.75;

// --- Question ---

function bestFuzzy(questions, target) {
  let best = null;
  let bestScore = 0;
  for (const question of questions) {
    const score = similarity(normalize(question.text), target);
    if (score > bestScore) [best, bestScore] = [question, score];
  }
  return bestScore >= FUZZY_THRESHOLD ? [best] : [];
}

function textMatches(questions, text) {
  const exact = questions.filter((q) => strict(q.text) === strict(text));
  if (exact.length) return exact;
  const target = normalize(text);
  if (!target) return [];
  const loose = questions.filter((q) => normalize(q.text) === target);
  return loose.length ? loose : bestFuzzy(questions, target);
}

/** Plusieurs questions au même texte (« Translate the math… ») : on départage par index puis par choix. */
function disambiguate(matches, probe) {
  if (matches.length <= 1) return matches[0] ?? null;
  return (
    matches.find((q) => q.index === probe.index) ??
    matches.find((q) => choicesAgree(q, probe.choices)) ??
    matches[0]
  );
}

/**
 * @param quiz   modèle issu de parseQuiz
 * @param probe  {index?: number, text?: string, choices?: string[]}
 * @param opts   {allowIndex: boolean} : false quand l'index ne vaut rien (quiz trouvé par recherche de texte)
 */
export function findQuestion(quiz, probe, { allowIndex = true } = {}) {
  const byText = probe.text ? disambiguate(textMatches(quiz.questions, probe.text), probe) : null;
  if (byText) return { question: byText, matchedBy: 'text' };
  if (!allowIndex || !Number.isInteger(probe.index)) return null;
  const byIndex = quiz.questions[probe.index];
  return byIndex ? { question: byIndex, matchedBy: 'index' } : null;
}

/**
 * Garde-fou pour les quiz trouvés par recherche : chaque choix affiché (non vide) doit exister
 * dans la question candidate. Sans texte visible, on ne peut rien vérifier : on accepte.
 */
export function choicesAgree(question, visibleChoices = []) {
  const visible = visibleChoices.filter((text) => strict(text));
  if (!visible.length) return true;
  const strictSet = new Set(question.choices.map((c) => canonical(c.text)));
  const looseSet = new Set(question.choices.map((c) => normalize(c.text)).filter(Boolean));
  return visible.every((text) => strictSet.has(canonical(text)) || looseSet.has(normalize(text)));
}

// --- Tuiles ---

/** Indice de la tuile qui affiche ce choix, ou -1 si absent OU ambigu. */
function placeChoice(choiceText, question, visible) {
  const exact = indexesWhere(visible, (v) => canonical(v) === canonical(choiceText));
  if (exact.length === 1) return exact[0];
  const loose = normalize(choiceText);
  if (!loose || exact.length > 1) return -1;
  const twins = question.choices.filter((c) => normalize(c.text) === loose).length;
  const tiles = indexesWhere(visible, (v) => normalize(v) === loose);
  return twins === 1 && tiles.length === 1 ? tiles[0] : -1;
}

function indexesWhere(list, predicate) {
  return list.flatMap((item, i) => (predicate(item) ? [i] : []));
}

/**
 * Indices (dans l'ordre affiché) des tuiles correctes.
 * byText = true seulement si CHAQUE bonne réponse a été placée sans ambiguïté ;
 * sinon on suppose l'ordre d'origine du quiz (faux si l'hôte mélange : la confiance le dit).
 */
export function resolveAnswers(question, visibleChoices = []) {
  const correct = question.choices
    .map((choice, i) => ({ ...choice, i }))
    .filter((choice) => choice.correct);
  const texts = correct.map((c) => c.text);
  if (!correct.length) return { answers: [], texts, byText: false };

  if (visibleChoices.some((v) => strict(v))) {
    const placed = correct.map((c) => placeChoice(c.text, question, visibleChoices));
    if (placed.every((i) => i >= 0)) return { answers: placed, texts, byText: true };
  }
  return { answers: correct.map((c) => c.i), texts, byText: false };
}
