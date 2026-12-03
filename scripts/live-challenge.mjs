// Test en partie RÉELLE (challenge / activité attribuée) : un joueur avec l'extension rejoint par le PIN.
// Créer le challenge : page du quiz > « Envoyer » > « Créer une story attribuée » (compte gratuit : 10 participants).
// Usage : npm run live:challenge <pin> [quizId]   (KH_HEADLESS=0 pour voir la fenêtre)

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fetchQuiz } from '../src/games/kahoot/lib/kahoot-api.js';
import { findChromium } from './chromium.mjs';
import { debugCapture, playSelfPaced, report } from './live-common.mjs';

const EXT = resolve(import.meta.dirname, '..');
const [pin, quizId = 'fa88a233-1327-436a-9b45-d9b99378f807'] = process.argv.slice(2);

async function main() {
  if (!/^\d{6,8}$/.test(pin ?? '')) throw new Error('PIN de challenge requis : npm run live:challenge <pin> [quizId]');
  const quiz = await fetchQuiz(quizId);
  console.log(`Challenge réel ${pin} : « ${quiz.title} » (${quiz.questions.length} questions)`);
  // Le joueur n'a pas besoin de compte : profil neuf (et donc service worker de l'extension à jour).
  const userDataDir = mkdtempSync(join(tmpdir(), 'kh-challenge-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: findChromium(),
    headless: process.env.KH_HEADLESS !== '0',
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const page = await context.newPage();
    await page.goto(`https://kahoot.it/challenge/${pin}`);
    const results = await playSelfPaced(page, quiz);
    console.log(`URL de jeu : ${page.url().replace(/\?.*/, '')}`);
    await debugCapture(page, 'kh-live-challenge-final');
    process.exitCode = report(results, quiz.questions.length) ? 0 : 1;
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Échec du test challenge :', err.message);
  process.exitCode = 1;
});
