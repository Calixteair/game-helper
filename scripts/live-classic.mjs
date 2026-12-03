// Test en partie RÉELLE multijoueur (mode classic) : un onglet HÔTE (compte Kahoot requis, cf. live-login.mjs)
// et un onglet JOUEUR avec l'extension. Chaque surlignage est comparé à la bonne réponse de l'API.
// Usage : npm run live:classic [quizId]
//   KH_DEVICE_TEXT=1  questions et réponses affichées sur l'appareil du joueur
//   KH_MANUAL=1       ID du quiz « collé dans le popup » (le joueur classic ne peut pas le deviner)
//   KH_AUTOCLICK=1    l'extension répond seule (débogueur Chrome) ; Kahoot juge chaque clic
//   KH_HEADLESS=1     sans fenêtre (défaut : fenêtre visible)

import { chromium } from 'playwright';
import { appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { resolve } from 'node:path';
import { fetchQuiz } from '../src/games/kahoot/lib/kahoot-api.js';
import { findChromium } from './chromium.mjs';
import { PROFILE } from './live-login.mjs';
import {
  FIRST_TILE, answerWith, clickFirstVisible, debugCapture, debugScreen, isVisible, judge, logVerdict, report, waitForVerdict,
} from './live-common.mjs';

const EXT = resolve(import.meta.dirname, '..');
const quizId = process.argv[2] ?? 'fa88a233-1327-436a-9b45-d9b99378f807';
const deviceText = process.env.KH_DEVICE_TEXT === '1';
const GAME_TIMEOUT_MS = 420_000;
const IDLE_STOP_MS = 45_000;
// KH_MAX_Q=n : arrêter après n questions (diagnostic rapide).
const MAX_QUESTIONS = Number(process.env.KH_MAX_Q) || Infinity;
const sel = (name) => `[data-functional-selector="${name}"]`;

// --- Hôte ---

async function setToggle(host, name, wanted) {
  const toggle = host.locator(sel(`toggle-${name}`)).first();
  if (!(await isVisible(toggle))) await host.locator(sel('game-options-menu-button')).click({ timeout: 3000 }).catch(() => {});
  const state = await toggle.evaluate((el) => {
    const input = el.matches('input') ? el : el.querySelector('input');
    return input ? input.checked : el.getAttribute('aria-checked') === 'true';
  }).catch(() => null);
  if (state !== null && state !== wanted) await toggle.click({ timeout: 3000 }).catch(() => {});
  await host.locator(sel('close-game-options-menu')).first().click({ timeout: 2000 }).catch(() => {});
  return state === null ? 'introuvable' : wanted ? 'activé' : 'désactivé';
}

async function hostGame(host) {
  await host.goto(`https://play.kahoot.it/v2/?quizId=${quizId}`);
  await host.locator(sel('start-classic-mode-button')).waitFor({ timeout: 30_000 });
  console.log(`Option « questions sur l'appareil » : ${await setToggle(host, 'provideControllerExtensiveData', deviceText)}`);
  await host.locator(sel('start-classic-mode-button')).click();
  const pin = (await host.locator(sel('game-pin')).innerText({ timeout: 30_000 })).replace(/\D/g, '');
  console.log(`Partie hébergée, PIN ${pin}`);
  return pin;
}

/** Écrans de l'hôte entre les questions : « Suivant » (jamais « Passer », qui couperait la question). */
const hostAdvance = (host) => clickFirstVisible([
  host.locator(sel('next-button')),
  host.getByRole('button', { name: /^(suivant|next)$/i }),
]);

/** Texte de la question tel que l'hôte le projette (le joueur classic ne l'a pas). */
const hostQuestionText = (host) =>
  host.locator(`${sel('block-title')}, ${sel('question-title')}`).first().innerText({ timeout: 1000 }).catch(() => '');

// --- Joueur ---

/** KH_WS_DUMP=fichier : enregistre les trames WebSocket reçues par le joueur (diagnostic du protocole). */
function dumpWebSocket(player) {
  const file = process.env.KH_WS_DUMP;
  if (!file) return;
  player.on('websocket', (ws) => {
    ws.on('framereceived', ({ payload }) => appendFileSync(file, `${String(payload).slice(0, 4000)}\n`));
  });
}

async function joinAsPlayer(player, pin) {
  dumpWebSocket(player);
  if (process.env.KH_DEBUG === '1') {
    player.on('console', (msg) => { if (msg.text().includes('[kahoot-helper]')) console.log(`  [debug console] ${msg.text().slice(0, 200)}`); });
  }
  await player.goto(`https://kahoot.it/?pin=${pin}`);
  await clickFirstVisible([player.getByRole('button', { name: /tout refuser|reject all/i })]);
  const nickname = player.locator(sel('username-input'));
  await nickname.waitFor({ timeout: 20_000 });
  await nickname.fill(`kh-test-${Date.now() % 1000}`);
  await player.locator(sel('join-button-username')).click({ timeout: 5000 });
  // Inscrit quand l'écran du pseudo a disparu (page d'instructions / attente).
  await nickname.waitFor({ state: 'detached', timeout: 20_000 });
  console.log('Joueur inscrit dans la partie.');
}

// --- Partie ---

/** Verdict affiché par Kahoot sur l'écran du joueur classic après sa réponse. */
async function playerResult(player) {
  const result = player.locator(`${sel('correct-answer')}, ${sel('incorrect-answer')}`).first();
  const shown = await result.waitFor({ timeout: 12_000 }).then(() => true).catch(() => false);
  if (!shown) return 'none';
  return (await result.getAttribute('data-functional-selector')) === 'correct-answer';
}

async function playRound(host, player, quiz, results) {
  const index = results.size;
  const question = quiz.questions[index];
  const seen = await waitForVerdict(player);
  const projected = (await hostQuestionText(host)) || question?.text || `question ${index + 1}`;
  const verdict = judge(seen, question);
  logVerdict(`[${index + 1}] ${projected}`, seen, verdict);
  if (process.env.KH_AUTOCLICK === '1') {
    const kahoot = await playerResult(player);
    console.log(`    auto-clic → Kahoot : ${{ true: 'CORRECT', false: 'INCORRECT', none: 'aucun clic / temps écoulé' }[kahoot]}`);
    verdict.ok = kahoot === 'none' ? 'none' : kahoot;
  } else {
    await answerWith(player, seen);
  }
  results.set(index, verdict.ok);
}

async function playGame(host, player, quiz) {
  const results = new Map();
  const deadline = Date.now() + GAME_TIMEOUT_MS;
  let lastNewAt = Date.now();
  let tilesShown = false;
  const total = Math.min(quiz.questions.length, MAX_QUESTIONS);
  while (Date.now() < deadline && Date.now() - lastNewAt < IDLE_STOP_MS && results.size < total) {
    if (process.env.KH_PROBE_TITLE) {
      const t = await player.locator(sel('game-title')).first().innerText({ timeout: 300 }).catch(() => null);
      if (t) console.log(`  [probe] game-title = « ${t} »`);
    }
    await debugScreen(host, 'hôte');
    await debugScreen(player, 'joueur');
    const tiles = await isVisible(player.locator(FIRST_TILE));
    if (tiles && !tilesShown) {
      await playRound(host, player, quiz, results);
      lastNewAt = Date.now();
    } else if (!tiles) {
      await hostAdvance(host);
    }
    tilesShown = tiles;
    await player.waitForTimeout(600);
  }
  return results;
}

async function main() {
  const quiz = await fetchQuiz(quizId);
  console.log(`Partie classic réelle : « ${quiz.title} » (${quiz.questions.length} questions)`);
  // Le profil persistant (session Kahoot) garde en cache l'ANCIEN service worker de l'extension :
  // on purge ce cache pour tester le code du dépôt. Les cookies ne sont pas touchés.
  rmSync(join(PROFILE, 'Default', 'Service Worker'), { recursive: true, force: true });
  const context = await chromium.launchPersistentContext(PROFILE, {
    executablePath: findChromium(),
    headless: process.env.KH_HEADLESS === '1',
    viewport: { width: 1280, height: 860 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    if (process.env.KH_DEBUG === '1') worker.on('console', (msg) => console.log(`  [debug sw] ${msg.text().slice(0, 200)}`));
    const manualQuizId = process.env.KH_MANUAL === '1' ? quizId : null;
    const mode = process.env.KH_AUTOCLICK === '1' ? 'click' : 'hint';
    await worker.evaluate(([id, m]) => chrome.storage.local.set({ manualQuizId: id, enabled: true, mode: m, clickDelayMin: 400, clickDelayMax: 1200 }), [manualQuizId, mode]);
    console.log(`ID manuel dans le popup : ${manualQuizId ?? 'aucun'}`);
    const host = await context.newPage();
    const pin = await hostGame(host);
    const player = await context.newPage();
    await joinAsPlayer(player, pin);
    await host.bringToFront();
    await host.locator(sel('start-button')).click({ timeout: 30_000 });
    const results = await playGame(host, player, quiz);
    if (process.env.KH_DEBUG === '1') {
      const state = await worker.evaluate(() => chrome.storage.session.get(null));
      for (const [key, value] of Object.entries(state)) {
        if (key.startsWith('tab:')) console.log(`  [debug ctx] ${JSON.stringify({ ...value, last: value.last && { source: value.last.source, confidence: value.last.confidence, index: value.last.index } })}`);
      }
    }
    await debugCapture(player, 'kh-live-classic-joueur');
    await debugCapture(host, 'kh-live-classic-hote');
    process.exitCode = report(results, quiz.questions.length) ? 0 : 1;
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error('Échec du test classic :', err.message);
  process.exitCode = 1;
});
