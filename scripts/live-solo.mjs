// Test en partie RÉELLE (mode solo Kahoot), headless : l'extension joue une partie complète.
// Pour chaque question : badge + tuile surlignée comparés à la bonne réponse de l'API, puis clic sur la tuile.
// Usage : npm run live [quizId] [host]   (host = kahoot.it par défaut, ou create.kahoot.it)

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fetchQuiz } from '../src/lib/kahoot-api.js';
import { canonical, strict } from '../src/lib/text.js';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');
const quizId = process.argv[2] ?? '5033b812-cbe9-4599-a171-bb1eaab53b48';
const host = process.argv[3] ?? 'kahoot.it';
const GAME_TIMEOUT_MS = 240_000;
// Fin de partie (podium) ou question sans tuiles classiques : plus rien de neuf depuis ce délai.
const IDLE_STOP_MS = 25_000;
const TILE = '[data-functional-selector^="answer-"]';
// KH_DEBUG=1 : journalise chaque nouvel écran et capture l'écran final dans KH_DEBUG_DIR (défaut : tmpdir).
const DEBUG = process.env.KH_DEBUG === '1';
let lastScreen = '';

async function debugScreen(page) {
  if (!DEBUG) return;
  const screen = await page.evaluate(() => {
    const noise = /^(item|base-type|face|avatar|edit-avatar)/;
    const sel = [...new Set([...document.querySelectorAll('[data-functional-selector]')].map((e) => e.dataset.functionalSelector))];
    const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent)
      .map((b) => `${(b.innerText || b.getAttribute('aria-label') || '?').trim().slice(0, 30)}${b.disabled ? '[off]' : ''}`);
    return `sel=${sel.filter((s) => !noise.test(s)).join(',')} | boutons=${buttons.join(',')}`;
  }).catch((err) => `illisible: ${err.message}`);
  if (screen !== lastScreen) console.log(`  [debug] ${screen.slice(0, 600)}`);
  lastScreen = screen;
}

/** Avance dans les écrans hors question : cookies, « Commencer », rejoindre, « Suivant ». */
async function advance(page) {
  const candidates = [
    page.getByRole('button', { name: /tout refuser|reject all/i }),
    page.locator('[data-functional-selector="join-button"]'),
    page.getByRole('button', { name: /^(commencer|start|continuer|continue|suivant|next|ok)$/i }),
    // Jumble / sélection multiple : on soumet tel quel.
    page.getByRole('button', { name: /^(envoyer|submit)$/i }),
    // Question sans tuiles classiques (jumble, curseur…) : on la passe.
    page.locator('[data-functional-selector="nano-next-button"]'),
  ];
  for (const locator of candidates) {
    const target = locator.first();
    if (await target.isVisible().catch(() => false)) return target.click({ timeout: 2000 }).catch(() => {});
  }
}

async function readQuestion(page) {
  return page.evaluate((tileSelector) => {
    const tiles = [...document.querySelectorAll(tileSelector)].filter((el) => /^answer-\d+$/.test(el.dataset.functionalSelector));
    return {
      title: document.querySelector('[data-functional-selector="block-title"]')?.innerText.trim() ?? '',
      tiles: tiles.map((el) => el.innerText.trim()),
      highlighted: tiles.flatMap((el, i) => (el.classList.contains('kh-correct') ? [i] : [])),
      badge: document.getElementById('kh-badge')?.textContent ?? null,
    };
  }, TILE);
}

/** Attend que l'extension ait traité CETTE question (surlignage ou « pas de réponse »). */
async function waitForVerdict(page) {
  await page
    .waitForFunction(() => document.querySelector('.kh-correct') || /^Pas de/.test(document.getElementById('kh-badge')?.textContent ?? ''), null, { timeout: 8000 })
    .catch(() => {});
  return readQuestion(page);
}

const SUPPORTED = new Set(['quiz', 'multiple_select_quiz', 'true_false']);

/** ok : true (juste), false (faux), null (type volontairement non pris en charge et signalé comme tel). */
function judge(seen, quiz) {
  const question = quiz.questions.find((q) => strict(q.text) === strict(seen.title));
  const expectedTexts = question?.choices.filter((c) => c.correct).map((c) => c.text) ?? ['(question inconnue)'];
  if (question && !SUPPORTED.has(question.type)) {
    return { ok: /non pris en charge/.test(seen.badge ?? '') ? null : false, expected: [`(type ${question.type})`] };
  }
  const expected = expectedTexts.map(canonical);
  const shown = seen.highlighted.map((i) => canonical(seen.tiles[i]));
  const ok = shown.length > 0 && shown.every((t) => expected.includes(t));
  return { ok, expected: expectedTexts };
}

async function playGame(page, quiz) {
  const results = new Map();
  const deadline = Date.now() + GAME_TIMEOUT_MS;
  let lastNewAt = Date.now();
  while (Date.now() < deadline && Date.now() - lastNewAt < IDLE_STOP_MS && results.size < quiz.questions.length) {
    await debugScreen(page);
    if (!(await page.locator(TILE).first().isVisible().catch(() => false))) {
      await advance(page);
      await page.waitForTimeout(700);
      continue;
    }
    const seen = await waitForVerdict(page);
    if (!seen.title || results.has(seen.title)) {
      // Solo : après réponse, les tuiles restent (désactivées) ; « Question suivante » fait avancer.
      await page.locator('[data-functional-selector="nano-next-button"]').first().click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(700);
      continue;
    }
    const verdict = judge(seen, quiz);
    results.set(seen.title, verdict.ok);
    lastNewAt = Date.now();
    console.log(`${{ true: '✔', false: '✘', null: '–' }[verdict.ok]} ${seen.title}\n    badge: ${seen.badge}\n    attendu: ${verdict.expected.join(' / ')}`);
    // Sélection multiple : on coche toutes les tuiles surlignées, puis « Envoyer » si présent.
    for (const index of seen.highlighted.length ? seen.highlighted : [0]) {
      await page.locator(`[data-functional-selector="answer-${index}"]`).click({ timeout: 3000 }).catch(() => {});
    }
    await page.getByRole('button', { name: /^(envoyer|submit)$/i }).first().click({ timeout: 1500 }).catch(() => {});
  }
  return results;
}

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
    const results = await playGame(page, quiz);
    if (DEBUG) {
      const shot = join(process.env.KH_DEBUG_DIR ?? tmpdir(), 'kh-live-final.png');
      await page.screenshot({ path: shot });
      console.log(`  [debug] capture finale : ${shot}`);
    }
    const verdicts = [...results.values()];
    const okCount = verdicts.filter((v) => v === true).length;
    const scored = verdicts.filter((v) => v !== null).length;
    console.log(`\nRésultat : ${okCount}/${scored} questions justes, ${verdicts.length - scored} ignorée(s) (type non pris en charge), ${results.size}/${quiz.questions.length} vues`);
    process.exitCode = scored && okCount === scored ? 0 : 1;
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Échec du test live :', err.message);
  process.exitCode = 1;
});
