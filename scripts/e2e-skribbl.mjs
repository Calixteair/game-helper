// E2E skribbl.io, 100 % local : la page de jeu est SIMULÉE par interception réseau, avec la structure relevée
// dans skribbl.io/js/game.js (#game-word .hints .container > .hint + .word-length, chat #game-chat form input).
// Aucune connexion à skribbl.io.

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');

const MOCK_PAGE = `<!doctype html><html><body>
<div id="game-word"><div class="description"></div><div class="word" style="display:none"></div>
  <div class="hints"><div class="container" style="display:none"></div></div></div>
<div id="game-chat"><div class="chat-content"></div><form><input type="text"></form></div>
<script>
  localStorage.setItem('lang', new URLSearchParams(location.search).get('lang') ?? 'French');
  window.__guesses = [];
  const form = document.querySelector('#game-chat form');
  form.addEventListener('submit', (e) => { e.preventDefault(); window.__guesses.push(form.querySelector('input').value); form.querySelector('input').value = ''; });
  const container = document.querySelector('#game-word .hints .container');
  // Comme pa()/ma() de game.js : une case .hint par caractère (« _ », lettre révélée, « » pour une espace).
  window.__showHints = (pattern) => {
    container.innerHTML = [...pattern].map((c) => '<div class="hint' + (c === '_' ? '' : ' uncover') + '">' + c + '</div>').join('')
      + '<div class="word-length">' + pattern.split(' ').map((w) => w.length).join(' ') + '</div>';
    container.style.display = '';
  };
  window.__hideHints = () => { container.style.display = 'none'; };
  window.__drawWord = (w) => { const el = document.querySelector('#game-word .word'); el.textContent = w; el.style.display = ''; };
  window.__chat = (text) => { const p = document.createElement('p'); p.textContent = text; document.querySelector('.chat-content').append(p); };
</script></body></html>`;

async function badge(page) {
  return page.waitForSelector('#gh-badge', { timeout: 10_000 }).then((el) => el.textContent());
}

const SCENARIOS = [
  {
    name: 'Indication FR : candidats conformes au motif (lettre révélée, longueur)',
    prefs: { skMode: 'hint' },
    async run(page) {
      await page.evaluate(() => window.__showHints('_a____'));
      const text = await badge(page);
      const words = text.split('→ ')[1]?.split(' · ') ?? [];
      const ok = words.length > 0 && words.every((w) => /^.a....$/.test(w.normalize('NFD').replace(/[̀-ͯ]/g, '')));
      return { ok, detail: text };
    },
  },
  {
    name: 'Expression en deux mots (espace révélée) : liste Pictionary',
    prefs: { skMode: 'hint' },
    async run(page) {
      await page.evaluate(() => window.__showHints('____ ______'));
      const text = await badge(page);
      return { ok: /→ .*\w+ \w+/.test(text), detail: text };
    },
  },
  {
    name: 'Mode mot caché (« ? ») : rien de deviné',
    prefs: { skMode: 'hint' },
    async run(page) {
      await page.evaluate(() => window.__showHints('???'));
      const text = await badge(page);
      return { ok: /mot caché/.test(text), detail: text };
    },
  },
  {
    name: 'Auto : propositions espacées, conformes, plafonnées, sans doublon',
    prefs: { skMode: 'type', skMaxGuesses: 2, skGuessMin: 300, skGuessMax: 500 },
    async run(page) {
      await page.evaluate(() => window.__showHints('ch___'));
      await page.waitForTimeout(3000);
      const guesses = await page.evaluate(() => window.__guesses);
      const ok = guesses.length === 2 && new Set(guesses).size === 2 && guesses.every((g) => /^ch...$/.test(g));
      return { ok, detail: `proposés : ${guesses.join(', ') || 'rien'}` };
    },
  },
  {
    name: 'Apprentissage : mot de fin de manche retenu, proposé en premier ensuite',
    prefs: { skMode: 'hint' },
    async run(page, worker) {
      await worker.evaluate(() => chrome.storage.local.remove('skLearned_fr'));
      await page.evaluate(() => window.__showHints('_______'));
      await badge(page);
      await page.evaluate(() => window.__chat("Le mot était 'zorglub'")); // invention : absente des listes
      await page.waitForTimeout(800);
      await page.evaluate(() => { window.__hideHints(); window.__showHints('z______'); });
      await page.waitForFunction(() => /^🎨 Z/.test(document.querySelector('#gh-badge')?.textContent ?? ''), null, { timeout: 10_000 });
      const text = await page.textContent('#gh-badge');
      const learned = await worker.evaluate(() => chrome.storage.local.get('skLearned_fr'));
      return { ok: text.includes('→ zorglub') && learned.skLearned_fr?.[0] === 'zorglub', detail: text };
    },
  },
  {
    name: 'Message de joueur qui ne colle pas au motif : ignoré',
    prefs: { skMode: 'hint' },
    async run(page, worker) {
      await worker.evaluate(() => chrome.storage.local.remove('skLearned_fr'));
      await page.evaluate(() => window.__showHints('____'));
      await badge(page);
      await page.evaluate(() => window.__chat("bob: c'est 'pipeau'"));
      await page.waitForTimeout(800);
      const learned = await worker.evaluate(() => chrome.storage.local.get('skLearned_fr'));
      return { ok: !learned.skLearned_fr?.length, detail: `appris : ${JSON.stringify(learned.skLearned_fr ?? [])}` };
    },
  },
];

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'gh-e2e-sk-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    await context.route('https://skribbl.io/**', (route) => route.fulfill({ contentType: 'text/html', body: MOCK_PAGE }));
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    let allOk = true;
    for (const sc of SCENARIOS) {
      await worker.evaluate((p) => chrome.storage.local.set({ skEnabled: true, skLang: 'auto', ...p }), sc.prefs);
      const page = await context.newPage();
      await page.goto('https://skribbl.io/?lang=French');
      await page.waitForTimeout(300);
      const { ok, detail } = await sc.run(page, worker).catch((err) => ({ ok: false, detail: err.message }));
      await page.close();
      allOk &&= ok;
      console.log(`${ok ? '✔' : '✘'} ${sc.name}\n    ${detail}`);
    }
    process.exitCode = allOk ? 0 : 1;
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Échec E2E skribbl :', err.message);
  process.exitCode = 1;
});
