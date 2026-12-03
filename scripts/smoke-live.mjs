// Smoke test contre la vraie API Kahoot (réseau requis) : `npm run smoke [quizId]`.
// Vérifie la source « ID » puis la source « recherche » sur un quiz public.

import { createSolver } from '../src/games/kahoot/lib/solver.js';
import { fetchQuiz } from '../src/games/kahoot/lib/kahoot-api.js';
import { QUIZ_ID } from '../test/helpers.js';

const quizId = process.argv[2] ?? QUIZ_ID;

async function main() {
  const quiz = await fetchQuiz(quizId);
  console.log(`Quiz « ${quiz.title} » : ${quiz.questions.length} questions`);
  const target = quiz.questions.find((q) => q.choices.some((c) => c.correct));
  const shuffled = target.choices.map((c) => c.text).reverse();
  const probe = { index: target.index, text: target.text, choices: shuffled };

  // La source ID doit toujours répondre ; la recherche est « au mieux » (dépend de l'index Kahoot).
  const runs = [
    ['ID auto', { autoQuizId: quizId }, true],
    ['recherche (texte)', {}, false],
    ['recherche (titre)', { quizTitle: quiz.title }, false],
  ];
  for (const [label, ctx, required] of runs) {
    const result = await createSolver().solve(ctx, probe);
    const shown = result.answers.map((i) => shuffled[i]);
    console.log(`[${label}] source=${result.source} confiance=${result.confidence} -> ${shown.join(', ') || result.reason}`);
    if (required && !result.answers.length) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Échec smoke test :', err.message);
  process.exitCode = 1;
});
