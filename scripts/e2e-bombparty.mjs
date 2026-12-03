// E2E BombParty, 100 % local : la page du jeu (phoenix.jklm.fun) est SIMULÉE par interception réseau,
// avec l'interface relevée dans bombparty.js (globales socket / milestone / selfPeerId / rules, formulaire
// .selfTurn, émission de « setWord » sur input et submit). Aucune connexion à jklm.fun.

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');
const GAME_URL = 'https://phoenix.jklm.fun/games/bombparty/';

const MOCK_PAGE = `<!doctype html><html><body>
<div class="selfTurn"><form><input type="text"></form></div>
<script>
  // Comme le vrai game.js (ligne 8) : TOUT message reçu fait de son expéditeur la « fenêtre parente ».
  // Si l'extension postait ici, le jeu enverrait ses messages (focus, chat, déconnexion) au mauvais endroit.
  let parentWindow = window.parent;
  window.__hijacked = false;
  window.addEventListener('message', (event) => {
    parentWindow = event.source;
    if (event.source === window) window.__hijacked = true;
  });
  // Imitation minimale de bombparty.js / game.js.
  const listeners = {};
  window.__sent = [];
  const socket = { on: (name, fn) => (listeners[name] ??= []).push(fn), emit: (...args) => window.__sent.push(args) };
  let selfPeerId = 1;
  let rules = { dictionaryId: { value: new URLSearchParams(location.search).get('lang') ?? 'fr' } };
  let milestone = { name: 'round', playerStatesByPeerId: { 1: { word: '', bonusLetters: { a: 1, z: 1 } }, 2: { word: '' } } };
  const wordInput = document.querySelector('.selfTurn input');
  wordInput.addEventListener('input', () => socket.emit('setWord', wordInput.value.trim(), false));
  document.querySelector('.selfTurn form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (wordInput.value.trim()) socket.emit('setWord', wordInput.value.trim(), true);
    wordInput.value = '';
  });
  window.__server = (name, ...args) => (listeners[name] ?? []).forEach((fn) => fn(...args));
</script></body></html>`;

const SCENARIOS = [
  { name: 'Indication : le mot proposé contient la syllabe (FR)', prefs: { bpMode: 'hint' }, syllable: 'que', expect: 'badge' },
  { name: 'Pas notre tour : aucun badge', prefs: { bpMode: 'hint' }, syllable: 'que', otherTurn: true, expect: 'nothing' },
  { name: 'Frappe auto : lettre par lettre puis validation (FR)', prefs: { bpMode: 'type' }, syllable: 'ion', expect: 'typed' },
  { name: 'Frappe auto : salon anglais → dictionnaire EN', prefs: { bpMode: 'type' }, syllable: 'ght', lang: 'en', expect: 'typed' },
  { name: 'Mot refusé par le serveur → un AUTRE mot est tapé', prefs: { bpMode: 'type' }, syllable: 'ar', failFirst: true, expect: 'retyped' },
  { name: 'Premier tour de manche annoncé par setMilestone seul (sans nextTurn)', prefs: { bpMode: 'hint' }, syllable: 'tion', viaMilestone: true, expect: 'badge' },
  { name: 'Passage en mode indication PENDANT la frappe → rien n’est soumis', prefs: { bpMode: 'type', bpWpm: 25 }, syllable: 'ment', switchToHint: true, expect: 'aborted' },
];

const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function runScenario(context, worker, sc) {
  await worker.evaluate((p) => chrome.storage.local.set({ bpEnabled: true, bpTypoRate: 0, bpWpm: 400, bpReactionMin: 50, bpReactionMax: 100, ...p }), sc.prefs);
  const page = await context.newPage();
  await page.goto(`${GAME_URL}?lang=${sc.lang ?? 'fr'}`);
  await page.waitForTimeout(800); // bridge.js s'abonne (sondage toutes les 300 ms)
  await page.evaluate(([syllable, other, viaMilestone]) => {
    if (viaMilestone) window.__server('setMilestone', { name: 'round', currentPlayerPeerId: 1, syllable });
    else window.__server('nextTurn', other ? 2 : 1, syllable, 0);
  }, [sc.syllable, sc.otherTurn, sc.viaMilestone]);
  const outcome = sc.switchToHint ? await observeAbort(page, worker) : await observe(page, sc);
  const hijacked = await page.evaluate(() => window.__hijacked).catch(() => false);
  await page.close();
  if (hijacked) return { ok: false, detail: `${outcome.detail} · CANAL DU JEU DÉTOURNÉ (postMessage)` };
  return outcome;
}

/** Frappe lente commencée, puis passage en indication : plus une lettre, aucune soumission. */
async function observeAbort(page, worker) {
  await page.waitForFunction(() => window.__sent.some(([n, , f]) => n === 'setWord' && !f), null, { timeout: 10_000 });
  await worker.evaluate(() => chrome.storage.local.set({ bpMode: 'hint' }));
  const before = await page.evaluate(() => window.__sent.length);
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => window.__sent.length);
  const submitted = await page.evaluate(() => window.__sent.some(([n, , f]) => n === 'setWord' && f));
  // Au plus une lettre déjà en vol au moment du changement.
  return { ok: !submitted && after - before <= 1, detail: `${after - before} frappe(s) après l'arrêt, soumis : ${submitted}` };
}

async function observe(page, sc) {
  const submitted = () => page.evaluate(() => window.__sent.filter(([n, , final]) => n === 'setWord' && final).map(([, w]) => w));
  if (sc.expect === 'nothing') {
    await page.waitForTimeout(1500);
    const badge = await page.$('#gh-badge');
    return { ok: !badge, detail: badge ? 'badge affiché à tort' : 'rien (attendu)' };
  }
  if (sc.expect === 'badge') {
    const text = await page.waitForSelector('#gh-badge', { timeout: 10_000 }).then((el) => el.textContent());
    const word = text.split('→ ')[1]?.split(' ')[0] ?? '';
    return { ok: fold(word).includes(sc.syllable), detail: text };
  }
  await page.waitForFunction(() => window.__sent.some(([n, , f]) => n === 'setWord' && f), null, { timeout: 15_000 });
  let words = await submitted();
  if (sc.failFirst) {
    await page.evaluate(() => window.__server('failWord', 1, 'notInDictionary'));
    await page.waitForFunction(() => window.__sent.filter(([n, , f]) => n === 'setWord' && f).length >= 2, null, { timeout: 15_000 });
    words = await submitted();
  }
  const progressive = await page.evaluate(() => window.__sent.filter(([n, , f]) => n === 'setWord' && !f).length);
  const allContain = words.every((w) => fold(w).includes(sc.syllable));
  const ok = allContain && progressive >= words[0].length && (!sc.failFirst || words[0] !== words[1]);
  return { ok, detail: `validés : ${words.join(' puis ')} · ${progressive} frappes diffusées` };
}

/** Onglet BombParty du popup : un réglage choisi est enregistré pour le service worker et le content script. */
async function checkPopupTab(context, worker) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/src/core/popup/popup.html`);
  await page.click('[data-tab="bombparty"]');
  await page.check('input[data-pref="bpMode"][value="type"]');
  await page.fill('input[data-pref="bpTypoRate"]', '7');
  await page.dispatchEvent('input[data-pref="bpTypoRate"]', 'change');
  await page.waitForTimeout(300);
  const stored = await worker.evaluate(() => chrome.storage.local.get(['bpMode', 'bpTypoRate']));
  await page.close();
  const ok = !errors.length && stored.bpMode === 'type' && stored.bpTypoRate === 0.07;
  return { ok, detail: `enregistré : ${JSON.stringify(stored)}${errors.length ? ` · erreurs : ${errors.join(' | ')}` : ''}` };
}

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'gh-e2e-bp-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    await context.route('https://phoenix.jklm.fun/**', (route) => route.fulfill({ contentType: 'text/html', body: MOCK_PAGE }));
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    let allOk = true;
    for (const sc of SCENARIOS) {
      const { ok, detail } = await runScenario(context, worker, sc).catch((err) => ({ ok: false, detail: err.message }));
      allOk &&= ok;
      console.log(`${ok ? '✔' : '✘'} ${sc.name}\n    ${detail}`);
    }
    const popup = await checkPopupTab(context, worker).catch((err) => ({ ok: false, detail: err.message }));
    allOk &&= popup.ok;
    console.log(`${popup.ok ? '✔' : '✘'} Popup : onglet BombParty, réglages enregistrés\n    ${popup.detail}`);
    process.exitCode = allOk ? 0 : 1;
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Échec E2E BombParty :', err.message);
  process.exitCode = 1;
});
