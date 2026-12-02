// Ouvre une fenêtre VISIBLE pour se connecter une fois à Kahoot (nécessaire pour héberger une partie).
// La session est gardée dans un profil de test dédié, hors du dépôt : KH_PROFILE (défaut ~/.cache/kahoot-helper/profile).
// Le script ne lit ni ne saisit aucun identifiant : il attend seulement que la connexion soit faite.

import { chromium } from 'playwright';
import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { findChromium } from './chromium.mjs';

export const PROFILE = process.env.KH_PROFILE ?? join(homedir(), '.cache/kahoot-helper/profile');
const LOGIN_TIMEOUT_MS = 10 * 60_000;

/** Connecté : hors des pages /auth et la barre latérale du compte (user-name) est affichée. */
async function isLoggedIn(page) {
  if (/\/auth\//.test(page.url())) return false;
  return page.locator('[data-functional-selector="user-name"]').first().isVisible().catch(() => false);
}

async function main() {
  mkdirSync(PROFILE, { recursive: true });
  chmodSync(PROFILE, 0o700);
  const context = await chromium.launchPersistentContext(PROFILE, { executablePath: findChromium(), headless: false });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto('https://create.kahoot.it/auth/login');
  console.log('Fenêtre ouverte : connecte-toi à Kahoot. Elle se fermera toute seule une fois connecté.');
  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await page.waitForTimeout(3000);
    if (page.url().startsWith('https://create.kahoot.it/') && (await isLoggedIn(page).catch(() => false))) {
      console.log('Connecté : session enregistrée dans le profil de test.');
      await context.close();
      return;
    }
  }
  console.error('Délai dépassé sans connexion.');
  process.exitCode = 1;
  await context.close();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('Échec :', err.message);
    process.exitCode = 1;
  });
}
