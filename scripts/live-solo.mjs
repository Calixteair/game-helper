// Test en partie RÉELLE (mode solo Kahoot), headless : l'extension joue une partie complète.
// Pour chaque question : badge + tuile surlignée comparés à la bonne réponse de l'API, puis clic sur la tuile.
// Usage : npm run live [quizId] [host]   (host = kahoot.it par défaut, ou create.kahoot.it)

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fetchQuiz } from '../src/lib/kahoot-api.js';
import { findChromium } from './chromium.mjs';
import { debugCapture, playSelfPaced, report } from './live-common.mjs';

const EXT = resolve(import.meta.dirname, '..');
const quizId = process.argv[2] ?? '5033b812-cbe9-4599-a171-bb1eaab53b48';
const host = process.argv[3] ?? 'kahoot.it';

async function main() {
  const quiz = await fetchQuiz(quizId);
  console.log(`Partie solo réelle : « ${quiz.title} » (${quiz.questions.length} questions) sur ${host}`);
  const userDataDir = mkdtempSync(join(tmpdir(), 'kh-live-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: findChromium(),
    headless: true,
    viewport: { width: 1400, height: 1000 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const page = await context.newPage();
    await page.goto(`https://${host}/solo?quizId=${quizId}&gameMode=normal`);
    const results = await playSelfPaced(page, quiz);
    await debugCapture(page, 'kh-live-solo-final');
    process.exitCode = report(results, quiz.questions.length) ? 0 : 1;
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Échec du test live :', err.message);
  process.exitCode = 1;
});
