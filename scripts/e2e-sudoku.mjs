// E2E Sudoku, 100 % local : sudoku.com est SIMULÉ (structure relevée dans son code : grille en canvas #game,
// pavé #numpad .numpad-item[data-value], sauvegarde localStorage « main_game » qui CONTIENT la solution,
// niveaux embarqués dans le bundle ref-game, API /api/v2/level/). Aucune connexion au site.
// Le test vérifie aussi que la solution du site ne transite JAMAIS par le pont de l'extension.

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';
import { cellName, parseGrid, solve } from '../src/games/sudoku/lib/solver.js';

const EXT = resolve(import.meta.dirname, '..');
const EMBEDDED = '900508007080302905054000080070680032100004008500219060000906001726001040001470056';
const API_LEVEL = '000260701680070090190004500820100040004602900050003028009300074040050036703018000';
const solutionOf = (m) => solve(parseGrid(m)).join('');

const page = ({ saved = null } = {}) => `<!doctype html><html><head>
<script src="/build/ref-game.test.js"></script></head><body>
<div id="game"><canvas width="2000" height="2000" style="width:450px;height:450px;display:block"></canvas></div>
<div id="numpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<div class="numpad-item" data-value="${d}">${d}</div>`).join('')}</div>
<script>
  window.gameData = { content_id: 433 };
  window.__leaked = false; // la solution est-elle passée par le pont ?
  document.addEventListener('gh-sudoku', (e) => { if (/solution|${solutionOf(EMBEDDED).slice(0, 20)}/.test(e.detail)) window.__leaked = true; });
  let game = ${saved ? JSON.stringify(saved) : 'null'};
  let selected = -1;
  const save = () => localStorage.setItem('main_game', JSON.stringify(game)); // comme le vrai jeu (solution incluse)
  if (game) save(); // partie en cours : déjà sauvegardée, comme sur le vrai site
  window.__load = (mission, solution) => {
    game = { id: 1, mission, solution, values: [...mission].map((c) => ({ val: +c, editable: c === '0' })) };
    save();
  };
  const canvas = document.querySelector('#game canvas');
  canvas.addEventListener('mousedown', (e) => {
    const r = canvas.getBoundingClientRect();
    selected = Math.floor((e.clientY - r.top) / (r.height / 9)) * 9 + Math.floor((e.clientX - r.left) / (r.width / 9));
  });
  document.querySelectorAll('.numpad-item').forEach((el) => el.addEventListener('mousedown', () => {
    if (!game) { window.__load(${JSON.stringify(EMBEDDED)}, ${JSON.stringify(solutionOf(EMBEDDED))}); }
    if (selected >= 0 && game.values[selected].editable) { game.values[selected].val = +el.dataset.value; save(); }
  }));
  window.__values = () => game?.values.map((v) => v.val).join('');
</script></body></html>`;

// Bundle simulé : table de niveaux embarqués (mission ET solution, comme le vrai).
const BUNDLE = `var ti={classic_easy:{id:433,mission:"${EMBEDDED}",solution:"${solutionOf(EMBEDDED)}"}};`;

const badge = (p) => p.evaluate(() => document.querySelector('#gh-badge')?.textContent ?? '');
const waitBadge = (p, re) => p.waitForFunction((src) => new RegExp(src).test(document.querySelector('#gh-badge')?.textContent ?? ''), re.source, { timeout: 30_000 });

function expectHint(text, mission) {
  const [, name, digit] = text.match(/(L\d+C\d+) → (\d)/) ?? [];
  if (!name) return false;
  const [r, c] = name.slice(1).split('C').map(Number);
  return solutionOf(mission)[(r - 1) * 9 + (c - 1)] === digit;
}

const SCENARIOS = [
  {
    name: 'Niveau embarqué (aucune sauvegarde) : indice juste, technique expliquée',
    html: page(), prefs: { sdMode: 'hint' },
    async check(p) {
      await waitBadge(p, /→ \d/);
      const text = await badge(p);
      return { ok: expectHint(text, EMBEDDED) && /\(.+\)/.test(text), detail: text };
    },
  },
  {
    name: 'Niveau chargé par l’API : indice sur la NOUVELLE grille',
    html: page(), prefs: { sdMode: 'hint' },
    async check(p) {
      await waitBadge(p, /→ \d/);
      await p.evaluate(() => fetch('/api/v2/level/easy'));
      await p.waitForFunction(() => document.querySelector('#gh-badge')?.dataset.api === undefined, null, { timeout: 1000 }).catch(() => {});
      await p.waitForTimeout(1500);
      const text = await badge(p);
      return { ok: expectHint(text, API_LEVEL), detail: text };
    },
  },
  {
    name: 'Chiffre saisi faux : signalé',
    html: page({
      saved: (() => {
        const values = [...EMBEDDED].map((c) => ({ val: +c, editable: c === '0' }));
        const i = [...EMBEDDED].indexOf('0');
        values[i].val = (Number(solutionOf(EMBEDDED)[i]) % 9) + 1;
        return { id: 433, mission: EMBEDDED, solution: solutionOf(EMBEDDED), values };
      })(),
    }),
    prefs: { sdMode: 'hint' },
    async check(p) {
      await waitBadge(p, /erreur/);
      const text = await badge(p);
      return { ok: text.includes(cellName([...EMBEDDED].indexOf('0'))), detail: text };
    },
  },
  {
    name: 'Auto : grille entière jouée, juste, sans jamais lire la solution du site',
    html: page(), prefs: { sdMode: 'type', sdDelayMin: 20, sdDelayMax: 60 },
    async check(p) {
      await waitBadge(p, /Grille complète/);
      const [values, leaked] = await p.evaluate(() => [window.__values(), window.__leaked]);
      return { ok: values === solutionOf(EMBEDDED) && !leaked, detail: `${await badge(p)} · solution passée par le pont : ${leaked}` };
    },
  },
];

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'gh-e2e-sd-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true, viewport: { width: 1000, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    let allOk = true;
    for (const sc of SCENARIOS) {
      await context.route('https://sudoku.com/**', (route) => {
        const url = route.request().url();
        if (url.includes('ref-game')) return route.fulfill({ contentType: 'application/javascript', body: BUNDLE });
        if (url.includes('/api/v2/level/')) return route.fulfill({ json: { mission: API_LEVEL, solution: solutionOf(API_LEVEL), id: 7 } });
        if (url.includes('/__reset')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>reset</title>' });
        return route.fulfill({ contentType: 'text/html', body: sc.html });
      });
      await worker.evaluate((prefs) => chrome.storage.local.set({ sdEnabled: true, ...prefs }), sc.prefs);
      const p = await context.newPage();
      // Chaque scénario part d'un stockage vierge (sinon une sauvegarde du scénario précédent est reprise).
      await p.goto('https://sudoku.com/__reset');
      await p.evaluate(() => localStorage.clear());
      await p.goto('https://sudoku.com/');
      const { ok, detail } = await sc.check(p).catch((err) => ({ ok: false, detail: err.message }));
      await p.close();
      await context.unroute('https://sudoku.com/**');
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
  console.error('Échec E2E Sudoku :', err.message);
  process.exitCode = 1;
});
