// Banc d'essai du fallback IA : latence et justesse par fournisseur/modèle, sur de vraies questions de quiz
// publics (choix mélangés). Utilise exactement askLlm() de l'extension.
// Usage : KH_OPENROUTER_KEY_FILE=~/.config/openrouter/api_key node scripts/ai-bench.mjs [openrouterModel ...]
//         (Ollama local testé s'il répond ; KH_CLAUDE_KEY_FILE pour Claude). Les clés ne sont jamais affichées.

import { readFileSync } from 'node:fs';
import { fetchQuiz } from '../src/games/kahoot/lib/kahoot-api.js';
import { askLlm } from '../src/core/lib/llm.js';

const QUIZZES = ['5033b812-cbe9-4599-a171-bb1eaab53b48', 'fa88a233-1327-436a-9b45-d9b99378f807', 'a4bcfee7-c296-41f5-bba0-db8df68ad82d'];
const MAX_QUESTIONS = Number(process.env.KH_BENCH_N) || 15;
const readKey = (file) => (file ? readFileSync(file.replace(/^~/, process.env.HOME), 'utf8').trim() : null);

/** Mélange déterministe (pour comparer les modèles sur les mêmes ordres). */
function shuffled(list, seed) {
  return list.map((v, i) => [Math.sin(seed * 97 + i * 13), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}

async function loadQuestions() {
  const questions = [];
  for (const id of QUIZZES) {
    const quiz = await fetchQuiz(id);
    for (const q of quiz.questions) {
      const textChoices = q.choices.filter((c) => c.text);
      if (q.type !== 'quiz' || textChoices.length < 2 || !textChoices.some((c) => c.correct)) continue;
      const shown = shuffled(textChoices, questions.length);
      questions.push({ text: q.text, choices: shown.map((c) => c.text), correct: shown.flatMap((c, i) => (c.correct ? [i] : [])) });
    }
  }
  return questions.slice(0, MAX_QUESTIONS);
}

async function bench(ai, questions) {
  const times = [];
  let right = 0;
  const errors = new Map();
  for (const q of questions) {
    try {
      const { answers, ms } = await askLlm(ai, q);
      times.push(ms);
      if (answers.length && answers.every((i) => q.correct.includes(i))) right += 1;
    } catch (err) {
      errors.set(err.message, (errors.get(err.message) ?? 0) + 1);
    }
  }
  times.sort((a, b) => a - b);
  const pct = (p) => (times.length ? times[Math.min(times.length - 1, Math.floor(p * times.length))] : NaN);
  return { right, total: questions.length, p50: pct(0.5), p90: pct(0.9), errors };
}

async function ollamaModels() {
  const res = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(2000) }).catch(() => null);
  return res?.ok ? (await res.json()).models.map((m) => m.name).filter((n) => !/embed|coder/.test(n)) : [];
}

async function main() {
  const questions = await loadQuestions();
  console.log(`${questions.length} questions réelles (FR + EN), choix mélangés\n`);
  const runs = [];
  const openrouterKey = readKey(process.env.KH_OPENROUTER_KEY_FILE);
  for (const model of process.argv.slice(2)) if (openrouterKey) runs.push({ provider: 'openrouter', openrouterKey, openrouterModel: model });
  const claudeKey = readKey(process.env.KH_CLAUDE_KEY_FILE);
  if (claudeKey) runs.push({ provider: 'claude', claudeKey });
  for (const model of await ollamaModels()) runs.push({ provider: 'ollama', ollamaModel: model });

  console.log('fournisseur  modèle                                          justes   p50      p90      erreurs');
  for (const ai of runs) {
    const model = ai.openrouterModel ?? ai.ollamaModel ?? 'claude-haiku-5-5';
    const r = await bench(ai, questions);
    const errs = [...r.errors].map(([m, n]) => `${n}× ${m}`).join(' ; ');
    console.log(`${ai.provider.padEnd(12)} ${model.padEnd(47)} ${`${r.right}/${r.total}`.padEnd(8)} ${`${r.p50} ms`.padEnd(8)} ${`${r.p90} ms`.padEnd(8)} ${errs}`);
  }
}

main().catch((err) => {
  console.error('Échec du banc :', err.message);
  process.exitCode = 1;
});
