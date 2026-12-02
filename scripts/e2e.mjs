// Test E2E headless : charge la vraie extension dans Chromium, sert une fausse page de jeu
// sous https://kahoot.it/e2e (interception réseau), et laisse le service worker interroger la VRAIE API Kahoot.
// Usage : npm run e2e   (variable CHROMIUM=/chemin/vers/chrome pour forcer un binaire)

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { QUIZ_ID } from '../test/helpers.js';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');

// Scénarios : ce que « Kahoot » envoie (WS / REST) et ce qu'affiche le DOM.
const SCENARIOS = [
  {
    name: 'ID capté dans le WebSocket, texte visible, réponses mélangées',
    ws: { questionIndex: 0, quizId: QUIZ_ID },
    title: 'In which country is Prague the capital?',
    tiles: ['Serbia', 'Czechia', 'Poland', 'Austria'],
    expect: { tiles: ['Czechia'], badge: /ID auto · 100 %/ },
  },
  {
    name: 'Aucun ID, titre du quiz capté en REST : recherche publique',
    rest: { quizTitle: 'Capitals in Europe' },
    title: 'In which country is Lisbon the capital?',
    tiles: ['Spain', 'San Marino', 'Portugal', 'Gibraltar'],
    expect: { tiles: ['Portugal'], badge: /recherche · 100 %/ },
  },
  {
    name: 'Garde-fou : même question, mais choix absents du quiz trouvé → aucune réponse',
    rest: { quizTitle: 'Capitals in Europe' },
    title: 'In which country is Lisbon the capital?',
    tiles: ['Spain', 'Italy', 'Portugal', 'Greece'],
    expect: { tiles: [], badge: /^Pas de réponse/ },
  },
  {
    name: 'Classic sans mélange (gameOptions.randomAnswers=false) : ordre fiable, 80 %',
    wsStart: { gameOptions: { randomAnswers: false } },
    ws: { questionIndex: 3, quizId: QUIZ_ID },
    title: '',
    tiles: ['', '', '', ''],
    expect: { tileIndexFromQuiz: 3, badge: /ID auto · 80 %/ },
  },
  {
    name: 'Classic : ID connu mais tuiles sans texte (index seul)',
    ws: { questionIndex: 3, quizId: QUIZ_ID },
    title: '',
    tiles: ['', '', '', ''],
    expect: { tileIndexFromQuiz: 3, badge: /ID auto · 50 %/ },
  },
];

function mockPage(scenario) {
  const tiles = scenario.tiles
    // Structure réelle : libellé de forme caché + texte du choix dans question-choice-text-N (absent en classic).
    .map((text, i) => `<button data-functional-selector="answer-${i}"><span class="sr">Forme ${i}</span>${
      text ? `<span data-functional-selector="question-choice-text-${i}">${text}</span>` : ''}</button>`)
    .join('');
  return `<!doctype html><html><body>
  <script>
    const sc = ${JSON.stringify({ ws: scenario.ws, wsStart: scenario.wsStart, rest: scenario.rest })};
    if (sc.rest) fetch('/rest/e2e-info');
    if (sc.ws) {
      const socket = new WebSocket('wss://127.0.0.1:9/cometd');
      const emit = (id, content, delay) => setTimeout(() => socket.dispatchEvent(new MessageEvent('message', {
        data: JSON.stringify([{ channel: '/service/player', data: { id, content: JSON.stringify(content) } }]),
        origin: 'wss://kahoot.it',
      })), delay);
      if (sc.wsStart) emit(9, sc.wsStart, 100);
      emit(2, sc.ws, 250);
    }
    setTimeout(() => {
      document.body.insertAdjacentHTML('beforeend',
        '<h1 data-functional-selector="block-title">${scenario.title}</h1>' + ${JSON.stringify(tiles)});
    }, 600);
  </script></body></html>`;
}

async function runScenario(context, scenario, expectedQuiz) {
  await context.route('https://kahoot.it/**', (route) => {
    const url = route.request().url();
    if (url.includes('/rest/e2e-info')) return route.fulfill({ json: scenario.rest ?? {} });
    return route.fulfill({ contentType: 'text/html', body: mockPage(scenario) });
  });
  const page = await context.newPage();
  await page.goto('https://kahoot.it/e2e');
  // Le surlignage attendu (ou, si on n'en attend aucun, le badge) ; laisse le temps aux relances de
  // l'extension si l'API Kahoot (réelle) répond lentement.
  const expectsHighlight = scenario.expect.tiles ? scenario.expect.tiles.length > 0 : true;
  await page.waitForSelector(expectsHighlight ? '.kh-correct' : '#kh-badge', { timeout: 20_000 }).catch(() => {});
  await page.waitForSelector('#kh-badge', { timeout: 5_000 });
  const badge = await page.textContent('#kh-badge');
  const highlighted = await page.$$eval('.kh-correct', (els) => els.map((el) => el.getAttribute('data-functional-selector')));
  await page.close();
  await context.unroute('https://kahoot.it/**');
  return check(scenario, badge, highlighted, expectedQuiz);
}

function check(scenario, badge, highlighted, quiz) {
  const { expect } = scenario;
  const expectedIds = expect.tiles
    ? expect.tiles.map((t) => `answer-${scenario.tiles.indexOf(t)}`)
    : quiz.questions[expect.tileIndexFromQuiz].choices.flatMap((c, i) => (c.correct ? [`answer-${i}`] : []));
  const ok = expect.badge.test(badge) && JSON.stringify(highlighted) === JSON.stringify(expectedIds);
  console.log(`${ok ? '✔' : '✘'} ${scenario.name}\n    badge: ${badge}\n    surligné: ${highlighted.join(', ') || 'rien'} (attendu: ${expectedIds.join(', ')})`);
  return ok;
}

/** Le popup (module ES) se charge sans erreur et affiche son état hors de kahoot.it. */
async function checkPopup(context, extensionId) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await page.waitForFunction(() => document.getElementById('hint')?.textContent, null, { timeout: 5000 });
  const hint = await page.textContent('#hint');
  await page.close();
  const ok = !errors.length && /kahoot\.it/.test(hint);
  console.log(`${ok ? '✔' : '✘'} Popup chargé sans erreur\n    hint: ${hint}${errors.length ? `\n    erreurs: ${errors.join(' | ')}` : ''}`);
  return ok;
}

async function main() {
  const { fetchQuiz } = await import('../src/lib/kahoot-api.js');
  const quiz = await fetchQuiz(QUIZ_ID);
  const userDataDir = mkdtempSync(join(tmpdir(), 'kh-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: findChromium(),
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    console.log(`Extension chargée : ${worker.url()}`);
    const results = [];
    for (const scenario of SCENARIOS) results.push(await runScenario(context, scenario, quiz));
    results.push(await checkPopup(context, new URL(worker.url()).host));
    process.exitCode = results.every(Boolean) ? 0 : 1;
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Échec E2E :', err.message);
  process.exitCode = 1;
});
