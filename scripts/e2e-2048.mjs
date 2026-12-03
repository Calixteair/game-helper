// E2E 2048, 100 % local : play2048.co est SIMULÉ — état dans localStorage encodé EXACTEMENT comme le site
// (XOR avec une chaîne fixe, btoa, padding transformé : fonction Dm de son bundle), clé hachée, keydown sur window
// lu par e.code (pas e.key). Aucune connexion au site.

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');

const PAGE = `<!doctype html><html><body><div data-touch-input><canvas width="576" height="576"></canvas></div><script>
  const XOR = new TextEncoder().encode('dGhlIGJyb3duIGZveCBqdW1wcyBvdmVyIHRoZSBsYXp5IGRvZw==');
  const PADS = ['', '=', '=='];
  // Dm() du site : JSON -> octets XOR -> btoa -> padding remplacé par PADS[(n + 2) % 3].
  function encode(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj)).map((b, i) => b ^ XOR[i % XOR.length]);
    const b64 = btoa(String.fromCharCode(...bytes));
    const n = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    return b64.slice(0, b64.length - n) + PADS[(n + 2) % 3];
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  let grid = [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]];
  window.__moves = 0;
  function spawn() {
    const cells = grid.flatMap((r, y) => r.flatMap((v, x) => (v ? [] : [[y, x]])));
    if (!cells.length) return;
    const [y, x] = cells[Math.floor(rnd() * cells.length)];
    grid[y][x] = rnd() < 0.9 ? 2 : 4;
  }
  function slide(line) {
    const t = line.filter(Boolean), out = [];
    for (let i = 0; i < t.length; i++) { if (t[i] === t[i + 1]) { out.push(t[i] * 2); i++; } else out.push(t[i]); }
    while (out.length < 4) out.push(0);
    return out;
  }
  const T = (b) => b[0].map((_, c) => b.map((r) => r[c]));
  const R = (b) => b.map((r) => [...r].reverse());
  const MOVES = { ArrowLeft: [(b) => b, (b) => b], ArrowRight: [R, R], ArrowUp: [T, T], ArrowDown: [(b) => R(T(b)), (b) => T(R(b))] };
  function canMove() { return Object.values(MOVES).some(([a, b]) => JSON.stringify(b(a(grid).map(slide))) !== JSON.stringify(grid)); }
  function save() {
    const board = grid.map((r, y) => r.map((v, x) => (v ? { id: 't' + x + y, value: v, position: { x, y } } : null)));
    localStorage.setItem('k3h9x', encode({ state: canMove() ? 'running' : 'over', board, id: 'g1' }));
    localStorage.setItem('k8bst', encode(Math.max(...grid.flat()))); // autre clé encodée (meilleur score) : à ignorer
  }
  window.addEventListener('keydown', (e) => {
    const m = MOVES[e.code]; // comme le site : e.code, pas e.key
    if (!m) return;
    e.preventDefault();
    const next = m[1](m[0](grid).map(slide));
    if (JSON.stringify(next) === JSON.stringify(grid)) return;
    grid = next; window.__moves++; spawn(); save();
  }, true);
  window.__max = () => Math.max(...grid.flat());
  spawn(); spawn(); save();
</script></body></html>`;

const SCENARIOS = [
  {
    name: 'Indication : meilleure flèche affichée à partir de l’état décodé',
    prefs: { g2Mode: 'hint' },
    async check(p) {
      const text = await p.waitForSelector('#gh-badge', { timeout: 10_000 }).then((el) => el.textContent());
      const moves = await p.evaluate(() => window.__moves);
      return { ok: /(Gauche|Droite|Haut|Bas)/.test(text) && moves === 0, detail: `${text} · coups joués : ${moves}` };
    },
  },
  {
    name: 'Auto : partie jouée seule (e.code), au moins 256 atteint',
    prefs: { g2Mode: 'type', g2DelayMin: 5, g2DelayMax: 15 },
    async check(p) {
      await p.waitForFunction(() => window.__max() >= 256, null, { timeout: 120_000 });
      const [moves, max] = await p.evaluate(() => [window.__moves, window.__max()]);
      return { ok: max >= 256, detail: `${moves} coups, tuile max ${max}` };
    },
  },
];

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'gh-e2e-2048-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    await context.route('https://play2048.co/**', (route) => route.fulfill({ contentType: 'text/html', body: PAGE }));
    let allOk = true;
    for (const sc of SCENARIOS) {
      await worker.evaluate((prefs) => chrome.storage.local.set({ g2Enabled: true, ...prefs }), sc.prefs);
      const p = await context.newPage();
      await p.goto('https://play2048.co/__reset');
      await p.evaluate(() => localStorage.clear());
      await p.goto('https://play2048.co/');
      const { ok, detail } = await sc.check(p).catch((err) => ({ ok: false, detail: err.message }));
      await p.close();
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
  console.error('Échec E2E 2048 :', err.message);
  process.exitCode = 1;
});
