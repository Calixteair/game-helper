// E2E Démineur, 100 % local : minesweeper.online est SIMULÉ (structure relevée dans son code :
// #CellsBlock > .cell#cell_x_y[data-x][data-y], classes <thème>_closed / _flag / _opened _typeN, compteur
// #top_area_mines_100/10/1). Le test exige que l'extension n'envoie AUCUN événement aux cases (indication seule).

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');

function page(rows, { skin = 'hd', mines = 0 } = {}) {
  const cls = (c) => (c === '#' ? `${skin}_closed` : c === 'F' ? `${skin}_closed ${skin}_flag` : `${skin}_opened ${skin}_type${c}`);
  const cells = rows.flatMap((row, y) => [...row].map((c, x) =>
    `<div id="cell_${x}_${y}" class="cell size24 ${cls(c)}" data-x="${x}" data-y="${y}" style="position:absolute;left:${x * 24}px;top:${y * 24}px;width:24px;height:24px"></div>`));
  const digits = String(mines).padStart(3, '0');
  const counter = ['100', '10', '1'].map((u, i) => `<div id="top_area_mines_${u}" class="${skin}_top-area-num${digits[i]}"></div>`).join('');
  return `<!doctype html><html><body>${counter}<div id="CellsBlock" style="position:relative;margin:40px">${cells.join('')}</div>
<script>
  window.__events = 0;
  for (const type of ['mousedown', 'mouseup', 'click', 'contextmenu', 'pointerdown'])
    document.getElementById('CellsBlock').addEventListener(type, () => { window.__events += 1; }, true);
</script></body></html>`;
}

/** Couleur du repère posé sur la case (x, y), ou null. */
const markerAt = (p, x, y) => p.evaluate(([cx, cy]) => {
  const r = document.getElementById(`cell_${cx}_${cy}`).getBoundingClientRect();
  const m = [...document.querySelectorAll('#gh-ms-layer > div')].find((d) => {
    const b = d.getBoundingClientRect();
    return Math.abs(b.left - r.left) < 1 && Math.abs(b.top - r.top) < 1;
  });
  return m ? { shadow: m.style.boxShadow, text: m.textContent } : null;
}, [x, y]);

const isColor = (m, rgb) => Boolean(m?.shadow.includes(rgb));
const GREEN = 'rgb(22, 163, 74)';
const RED = 'rgb(220, 38, 38)';
const YELLOW = 'rgb(234, 179, 8)';

const SCENARIOS = [
  {
    name: 'Motif 1-2-1 : 🟩 case du milieu sûre, 🟥 mines aux bords',
    html: page(['###', '121', '000'], { mines: 2 }),
    async check(p) {
      await p.waitForSelector('#gh-ms-layer > div', { timeout: 10_000 });
      const [mid, left, right] = await Promise.all([markerAt(p, 1, 0), markerAt(p, 0, 0), markerAt(p, 2, 0)]);
      return { ok: isColor(mid, GREEN) && isColor(left, RED) && isColor(right, RED), detail: await p.textContent('#gh-badge') };
    },
  },
  {
    name: 'Autre thème (al_) + vrai 50/50 : 🟨 case annoncée à 50 %',
    html: page(['##', '11', '00'], { skin: 'al', mines: 1 }),
    async check(p) {
      await p.waitForSelector('#gh-ms-layer > div', { timeout: 10_000 });
      const marks = await Promise.all([markerAt(p, 0, 0), markerAt(p, 1, 0)]);
      const yellow = marks.find((m) => isColor(m, YELLOW));
      return { ok: yellow?.text === '50%', detail: await p.textContent('#gh-badge') };
    },
  },
  {
    name: 'Nouvelle partie par changement de CLASSES seulement : anciens repères retirés',
    html: page(['###', '121', '000'], { mines: 2 }),
    async check(p) {
      await p.waitForSelector('#gh-ms-layer > div', { timeout: 10_000 });
      // Comme le vrai site : mêmes nœuds, classes remises à « fermée » (aucun nœud ajouté ni retiré).
      await p.evaluate(() => document.querySelectorAll('#CellsBlock .cell').forEach((c) => { c.className = 'cell size24 hd_closed'; }));
      await p.waitForFunction(() => /Premier clic/.test(document.querySelector('#gh-badge')?.textContent ?? ''), null, { timeout: 10_000 });
      const left = await p.evaluate(() => document.querySelectorAll('#gh-ms-layer > div').length);
      return { ok: left === 0, detail: `${await p.textContent('#gh-badge')} · repères restants : ${left}` };
    },
  },
  {
    name: 'Grille vierge : premier clic libre annoncé',
    html: page(['#####', '#####'], { mines: 3 }),
    async check(p) {
      await p.waitForSelector('#gh-badge', { timeout: 10_000 });
      const text = await p.textContent('#gh-badge');
      return { ok: /Premier clic/.test(text), detail: text };
    },
  },
];

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'gh-e2e-ms-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    await worker.evaluate(() => chrome.storage.local.set({ msEnabled: true }));
    let allOk = true;
    for (const sc of SCENARIOS) {
      await context.route('https://minesweeper.online/**', (route) => route.fulfill({ contentType: 'text/html', body: sc.html }));
      const p = await context.newPage();
      await p.goto('https://minesweeper.online/game/1');
      let { ok, detail } = await sc.check(p).catch((err) => ({ ok: false, detail: err.message }));
      const events = await p.evaluate(() => window.__events);
      if (events) [ok, detail] = [false, `${detail} · ${events} ÉVÉNEMENT(S) ENVOYÉ(S) AUX CASES`];
      await p.close();
      await context.unroute('https://minesweeper.online/**');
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
  console.error('Échec E2E Démineur :', err.message);
  process.exitCode = 1;
});
