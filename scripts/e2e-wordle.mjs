// E2E Wordle (NYT) / SUTOM, 100 % local : les deux jeux sont SIMULÉS (structure relevée dans leur code :
// SUTOM #grille table + classes bien-place/mal-place/non-trouve + keypress ; NYT tuiles data-state + keydown
// sur window). Les fausses pages calculent les couleurs comme le vrai jeu. Aucune connexion aux sites.

import { chromium } from 'playwright';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';
import { createDictionary, fold } from '../src/core/lib/dictionary.js';

const EXT = resolve(import.meta.dirname, '..');
const fr = createDictionary(readFileSync(resolve(EXT, 'data/words-fr.txt'), 'utf8'));
const SUTOM_ANSWER = 'PARFAIT';
// Dictionnaire « du jeu » simulé : nos mots en P de 7 lettres (accents retirés, majuscules).
const SUTOM_ACCEPTED = [...new Set(fr.words.map(fold).filter((w) => /^p[a-z]{6}$/.test(w)))].map((w) => w.toUpperCase());

// Couleurs, règle standard (identique au vrai jeu) — injectée dans les pages simulées.
const FEEDBACK = `function feedback(g, a) {
  const r = Array(g.length).fill(0), left = {};
  for (let i = 0; i < g.length; i++) { if (g[i] === a[i]) r[i] = 2; else left[a[i]] = (left[a[i]] || 0) + 1; }
  for (let i = 0; i < g.length; i++) if (r[i] !== 2 && left[g[i]] > 0) { r[i] = 1; left[g[i]]--; }
  return r;
}`;

const SUTOM_PAGE = `<!doctype html><html><body><div id="grille"></div><script>
${FEEDBACK}
const ANSWER = '${SUTOM_ANSWER}', ROWS = 6, CLASSES = ['non-trouve', 'mal-place', 'bien-place'];
let rows = [], typed = '';
window.__submitted = [];
function render() {
  const table = document.createElement('table');
  for (let r = 0; r < ROWS; r++) {
    const tr = table.insertRow();
    for (let c = 0; c < ANSWER.length; c++) {
      const td = tr.insertCell();
      const done = rows[r];
      if (done) { td.textContent = done.word[c]; td.classList.add(CLASSES[done.colors[c]], 'resultat'); }
      else if (r === rows.length) td.textContent = typed[c] ?? (c === 0 ? ANSWER[0] : '.');
      else td.textContent = '';
    }
  }
  document.getElementById('grille').innerHTML = '';
  document.getElementById('grille').append(table);
}
document.addEventListener('keypress', (e) => {
  if (rows.length >= ROWS || rows.at(-1)?.word === ANSWER) return;
  if (e.key === 'Enter') {
    window.__submitted.push(typed);
    if (typed.length === ANSWER.length && typed[0] === ANSWER[0]) rows.push({ word: typed, colors: feedback(typed, ANSWER) });
    typed = '';
  } else if (/^[A-Z]$/.test(e.key) && typed.length < ANSWER.length) {
    typed += (typed.length === 0 && e.key !== ANSWER[0] ? ANSWER[0] : '') + e.key; // comme saisirLettre()
  }
  render();
});
render();
</script></body></html>`;

const nytPage = (answer, { modal = false } = {}) => `<!doctype html><html><body>
<div data-testid="game-wrapper" ${modal ? 'inert=""' : ''}><div id="board"></div></div><script>
${FEEDBACK}
const ANSWER = '${answer}', STATES = ['absent', 'present', 'correct'];
let rows = [], typed = '';
window.__submitted = [];
// Tuiles PERSISTANTES (comme React sur le vrai site) : créées une fois, puis seuls attributs et texte changent.
const board = document.getElementById('board');
for (let r = 0; r < 6; r++) {
  const row = document.createElement('div');
  row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Row ' + (r + 1));
  for (let c = 0; c < 5; c++) { const t = document.createElement('div'); t.dataset.testid = 'tile'; t.dataset.animation = 'idle'; row.append(t); }
  board.append(row);
}
function render() {
  for (let r = 0; r < 6; r++) {
    const row = board.children[r];
    for (let c = 0; c < 5; c++) {
      const t = row.children[c];
      t.textContent = '';
      const done = rows[r];
      if (done) { t.textContent = done.word[c]; t.dataset.state = STATES[done.colors[c]]; }
      else if (r === rows.length && typed[c]) { t.textContent = typed[c]; t.dataset.state = 'tbd'; }
      else t.dataset.state = 'empty';
    }
  }
}
window.addEventListener('keydown', (e) => {
  if (document.querySelector('[inert]') || rows.length >= 6 || rows.at(-1)?.word === ANSWER) return;
  if (e.key === 'Enter') { window.__submitted.push(typed); if (typed.length === 5) rows.push({ word: typed, colors: feedback(typed, ANSWER) }); typed = ''; }
  else if (/^[a-z]$/.test(e.key) && typed.length < 5) typed += e.key;
  render();
});
render();
window.__typeByHand = (w) => { typed = w; render(); }; // simule le joueur en train de taper
</script></body></html>`;

const badgeText = (page) => page.evaluate(() => document.querySelector('#gh-badge')?.textContent ?? '');

const SCENARIOS = [
  {
    name: 'SUTOM, indication : premier mot en P, 7 lettres, du dictionnaire du jeu',
    url: 'https://sutom.nocle.fr/', page: SUTOM_PAGE, prefs: { wdMode: 'hint' },
    async check(page) {
      await page.waitForFunction(() => /Essai 1 →/.test(document.querySelector('#gh-badge')?.textContent ?? ''), null, { timeout: 15_000 });
      const text = await badgeText(page);
      const word = text.match(/→ ([A-Z]+)/)?.[1] ?? '';
      return { ok: /^P[A-Z]{6}$/.test(word), detail: text };
    },
  },
  {
    name: 'SUTOM, auto : partie gagnée en 6 essais au plus',
    url: 'https://sutom.nocle.fr/', page: SUTOM_PAGE, prefs: { wdMode: 'type', wdDelayMin: 100, wdDelayMax: 200 },
    async check(page) {
      await page.waitForFunction(() => /Trouvé|terminée/.test(document.querySelector('#gh-badge')?.textContent ?? ''), null, { timeout: 60_000 });
      const submitted = await page.evaluate(() => window.__submitted);
      return { ok: /Trouvé/.test(await badgeText(page)) && submitted.length <= 6, detail: `${await badgeText(page)} — ${submitted.join(' ')}` };
    },
  },
  {
    name: 'SUTOM : le joueur a commencé à taper → l’extension n’écrit pas par-dessus',
    url: 'https://sutom.nocle.fr/', page: SUTOM_PAGE, prefs: { wdMode: 'type', wdDelayMin: 600, wdDelayMax: 700 },
    async check(page) {
      await page.evaluate(() => { for (const k of 'PO') document.dispatchEvent(new KeyboardEvent('keypress', { key: k, bubbles: true })); });
      await page.waitForTimeout(2500);
      const submitted = await page.evaluate(() => window.__submitted);
      return { ok: submitted.length === 0, detail: `proposés : ${submitted.length}` };
    },
  },
  {
    name: 'Wordle NYT, auto : partie gagnée en 6 essais au plus',
    url: 'https://www.nytimes.com/games/wordle/index.html', page: nytPage('house'), prefs: { wdMode: 'type', wdDelayMin: 100, wdDelayMax: 200 },
    async check(page) {
      await page.waitForFunction(() => /Trouvé|terminée/.test(document.querySelector('#gh-badge')?.textContent ?? ''), null, { timeout: 60_000 });
      const submitted = await page.evaluate(() => window.__submitted);
      return { ok: /Trouvé/.test(await badgeText(page)) && submitted.length <= 6, detail: `${await badgeText(page)} — ${submitted.join(' ')}` };
    },
  },
  {
    name: 'Wordle NYT : fenêtre modale ouverte → rien n’est tapé',
    url: 'https://www.nytimes.com/games/wordle/index.html', page: nytPage('house', { modal: true }), prefs: { wdMode: 'type', wdDelayMin: 100, wdDelayMax: 200 },
    async check(page) {
      await page.waitForTimeout(2500);
      const submitted = await page.evaluate(() => window.__submitted);
      return { ok: submitted.length === 0, detail: `proposés : ${submitted.length}` };
    },
  },
  {
    name: 'Wordle NYT : le joueur est en train de taper → l’extension n’écrit pas par-dessus',
    url: 'https://www.nytimes.com/games/wordle/index.html', page: nytPage('house'), prefs: { wdMode: 'type', wdDelayMin: 600, wdDelayMax: 700 },
    async check(page) {
      await page.evaluate(() => window.__typeByHand('ho'));
      await page.waitForTimeout(2500);
      const submitted = await page.evaluate(() => window.__submitted);
      return { ok: submitted.length === 0, detail: `proposés : ${submitted.length}` };
    },
  },
];

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'gh-e2e-wd-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    let allOk = true;
    for (const sc of SCENARIOS) {
      await context.route(/sutom\.nocle\.fr|nytimes\.com/, (route) => {
        const url = route.request().url();
        if (url.includes('/js/mots/listeMotsProposables.7.P.js')) {
          return route.fulfill({ contentType: 'application/javascript', body: `ListeMotsProposables.Dictionnaire = ${JSON.stringify(SUTOM_ACCEPTED)};` });
        }
        return route.fulfill({ contentType: 'text/html', body: sc.page });
      });
      await worker.evaluate((p) => chrome.storage.local.set({ wdEnabled: true, ...p }), sc.prefs);
      const page = await context.newPage();
      await page.goto(sc.url);
      const { ok, detail } = await sc.check(page).catch((err) => ({ ok: false, detail: err.message }));
      await page.close();
      await context.unroute(/sutom\.nocle\.fr|nytimes\.com/);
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
  console.error('Échec E2E Wordle :', err.message);
  process.exitCode = 1;
});
