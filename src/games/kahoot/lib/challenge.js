// Le format JSON d'un challenge n'est pas documenté : on cherche en profondeur
// soit un ID de quiz, soit directement un objet portant les questions.

import { extractUuid } from '../../../core/lib/text.js';

// Même liste que ID_KEYS dans interceptor.js (script MAIN sans import) : garder les deux alignées.
export const QUIZ_ID_KEYS = ['quizId', 'kahootId', 'quizUuid'];
const MAX_DEPTH = 6;

function walk(node, visit, depth = 0) {
  if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
  visit(node);
  for (const value of Object.values(node)) walk(value, visit, depth + 1);
}

/** @returns {{quizId: string|null, quizJson: object|null}} */
export function inspectChallenge(json) {
  let quizId = null;
  let quizJson = null;
  walk(json, (node) => {
    if (!quizJson && Array.isArray(node.questions) && node.questions.some((q) => q?.choices)) quizJson = node;
    for (const key of QUIZ_ID_KEYS) {
      if (!quizId && typeof node[key] === 'string') quizId = extractUuid(node[key]);
    }
  });
  return { quizId: quizId ?? extractUuid(quizJson?.uuid), quizJson };
}
