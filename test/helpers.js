import { readFileSync } from 'node:fs';

export const QUIZ_ID = 'a4bcfee7-c296-41f5-bba0-db8df68ad82d';
export const quizJson = JSON.parse(readFileSync(new URL('./kahoot/fixtures/quiz-capitals.json', import.meta.url), 'utf8'));

/** Faux fetch : routes = { 'fragment-d-url': objetJson | numéroDeStatut }. */
export function fakeFetch(routes) {
  const calls = [];
  const requests = [];
  const fn = async (url, options = {}) => {
    calls.push(url);
    requests.push({ url, options, body: options.body ? JSON.parse(options.body) : null });
    const key = Object.keys(routes).find((fragment) => url.includes(fragment));
    const body = key === undefined ? 404 : routes[key];
    if (typeof body === 'number') return { ok: false, status: body, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => body };
  };
  fn.calls = calls;
  fn.requests = requests;
  return fn;
}
