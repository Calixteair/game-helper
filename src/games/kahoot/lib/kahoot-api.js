// Accès aux endpoints REST publics (non officiels) de Kahoot.
// Vérifié le 2026-12-02 : GET /rest/kahoots/{uuid} renvoie les questions avec choices[].correct
// pour un quiz public ; un quiz privé répond 403/404.

import { cleanApiText } from '../../../core/lib/text.js';

const CREATE_API = 'https://create.kahoot.it/rest';
const PLAYER_API = 'https://kahoot.it/rest';
// Un service worker MV3 est tué au-delà de ~30 s de traitement : aucune requête ne doit bloquer.
const REQUEST_TIMEOUT_MS = 5000;

export class KahootApiError extends Error {
  constructor(status, url) {
    super(`Kahoot API ${status} (${new URL(url).pathname})`);
    this.name = 'KahootApiError';
    this.status = status;
  }
}

async function getJson(url, fetchFn) {
  const res = await fetchFn(url, { credentials: 'omit', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new KahootApiError(res.status, url);
  return res.json();
}

function parseQuestion(raw, index) {
  return {
    index,
    type: raw.type ?? 'quiz',
    text: cleanApiText(raw.question ?? raw.title ?? ''),
    choices: (raw.choices ?? []).map((c) => ({ text: cleanApiText(c.answer ?? ''), correct: c.correct === true })),
  };
}

/** Transforme la réponse brute (quiz seul ou carte {card, kahoot}) en modèle interne. */
export function parseQuiz(json) {
  const kahoot = json?.kahoot ?? json;
  if (!Array.isArray(kahoot?.questions)) {
    throw new Error('Réponse sans questions (quiz privé ou format inattendu)');
  }
  return {
    uuid: kahoot.uuid ?? null,
    title: kahoot.title ?? '',
    questions: kahoot.questions.map(parseQuestion),
  };
}

export async function fetchQuiz(quizId, fetchFn = fetch) {
  return parseQuiz(await getJson(`${CREATE_API}/kahoots/${encodeURIComponent(quizId)}`, fetchFn));
}

/** Challenge (mode devoir) par PIN numérique ou par ID de challenge. Renvoie le JSON brut. */
export async function fetchChallenge(ref, fetchFn = fetch) {
  const path = /^\d+$/.test(ref) ? `pin/${ref}` : encodeURIComponent(ref);
  return getJson(`${PLAYER_API}/challenges/${path}`, fetchFn);
}

export async function searchQuizzes(query, fetchFn = fetch, limit = 5) {
  const url = `${CREATE_API}/kahoots/?query=${encodeURIComponent(query)}&limit=${limit}`;
  const json = await getJson(url, fetchFn);
  return (json.entities ?? [])
    .map((e) => ({ uuid: e.card?.uuid, title: e.card?.title ?? '' }))
    .filter((e) => e.uuid);
}
