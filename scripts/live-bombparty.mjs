// Test en partie RÉELLE BombParty (jklm.fun) : salle PRIVÉE, joueur A avec l'extension, joueur B sans
// (il ne joue pas et perd ses vies, ce qui laisse plusieurs tours à A). Le juge est le serveur du jeu :
// on écoute ses événements correctWord / failWord pour A.
// Usage : npm run live:bombparty [type|hint]   (KH_HEADLESS=0 pour voir les fenêtres)

import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');
const MODE = process.argv[2] === 'hint' ? 'hint' : 'type';
// jklm refuse l'agent utilisateur « HeadlessChrome » (liste des jeux en erreur 400).
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const GAME_TIMEOUT_MS = 180_000;
const headless = process.env.KH_HEADLESS !== '0';
// Diagnostic : captures périodiques des deux joueurs (le dossier est affiché au démarrage).
const SHOTS_DIR = join(tmpdir(), 'gh-bombparty-shots');
const started = Date.now();
const log = (msg) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(5)} s] ${msg}`);
// Événements du jeu journalisés tels quels (les autres sont trop fréquents).
const LOGGED_EVENTS = new Set(['setup', 'setMilestone', 'nextTurn', 'correctWord', 'failWord', 'livesLost']);

function watchPage(page, name) {
  page.on('close', () => log(`${name} : page FERMÉE`));
  page.on('crash', () => log(`${name} : page PLANTÉE`));
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) log(`${name} : navigation -> ${f.url()}`); });
  page.on('console', (m) => { if (/game-helper|error/i.test(m.text())) log(`${name} console : ${m.text().slice(0, 160)}`); });
}

async function snapshot(pages) {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const t = Math.round((Date.now() - started) / 1000);
  for (const [name, page] of pages) {
    if (!page.isClosed()) await page.screenshot({ path: join(SHOTS_DIR, `${name}-${String(t).padStart(3, '0')}s.png`) }).catch(() => {});
  }
}

/** Événements socket.io (« 42[...] ») reçus par une page, frames comprises. */
function watchSocket(page, onEvent) {
  page.on('websocket', (ws) => ws.on('framereceived', ({ payload }) => {
    const text = String(payload);
    if (!text.startsWith('42')) return;
    try {
      const [name, ...args] = JSON.parse(text.slice(2));
      onEvent(name, args);
    } catch { /* trame non JSON */ }
  }));
}

async function createPrivateRoom(page) {
  await page.goto('https://jklm.fun/');
  await page.getByText('BombParty', { exact: true }).first().click();
  await page.getByText('Privé').first().click();
  await page.getByRole('button', { name: /^jouer$/i }).click();
  await page.waitForURL(/jklm\.fun\/[A-Z]{4}$/, { timeout: 20_000 });
  return page.url();
}

async function enterRoom(page, nickname) {
  const field = page.locator('input.styled.nickname, .setNickname input').first();
  await field.waitFor({ timeout: 20_000 });
  await field.fill(nickname);
  await page.getByRole('button', { name: /^ok$/i }).click();
  const frame = await waitForGameFrame(page);
  await frame.getByRole('button', { name: /rejoindre la partie|join game/i }).click({ timeout: 20_000 });
  return frame;
}

async function waitForGameFrame(page) {
  for (let i = 0; i < 60; i += 1) {
    const frame = page.frames().find((f) => /phoenix\.jklm\.fun\/games\/bombparty/.test(f.url()));
    if (frame) return frame;
    await page.waitForTimeout(500);
  }
  throw new Error('iframe BombParty introuvable');
}

function scoreboard() {
  const state = { selfPeerId: null, turns: 0, correct: 0, failed: [], words: [], lastWord: '', over: false };
  return {
    state,
    onEvent(name, args) {
      if (LOGGED_EVENTS.has(name)) log(`A reçoit ${name} ${JSON.stringify(name === 'setup' ? { selfPeerId: args[0]?.selfPeerId } : args).slice(0, 140)}`);
      if (name === 'setup') state.selfPeerId = args[0]?.selfPeerId ?? state.selfPeerId;
      if (name === 'nextTurn' && args[0] === state.selfPeerId) state.turns += 1;
      if (name === 'setPlayerWord' && args[0] === state.selfPeerId) state.lastWord = args[1];
      if (name === 'correctWord' && args[0]?.playerPeerId === state.selfPeerId) {
        state.correct += 1;
        state.words.push(state.lastWord);
      }
      if (name === 'failWord' && args[0] === state.selfPeerId) state.failed.push(`${state.lastWord} (${args[1]})`);
      if (name === 'setMilestone' && args[0]?.name === 'seating' && state.turns > 0) state.over = true;
    },
  };
}

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'gh-bp-'));
  const withExtension = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless, userAgent: UA, viewport: { width: 1280, height: 860 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const plain = await chromium.launch({ executablePath: findChromium(), headless });
  try {
    const worker = withExtension.serviceWorkers()[0] ?? (await withExtension.waitForEvent('serviceworker'));
    await worker.evaluate((mode) => chrome.storage.local.set({ bpMode: mode, bpReactionMin: 300, bpReactionMax: 800 }), MODE);
    const a = await withExtension.newPage();
    watchPage(a, 'A');
    console.log(`Captures : ${SHOTS_DIR}`);
    const board = scoreboard();
    watchSocket(a, board.onEvent);
    const room = await createPrivateRoom(a);
    console.log(`Salle privée ${room} — mode ${MODE}`);
    await enterRoom(a, 'gh-bot');
    const b = await (await plain.newContext({ userAgent: UA })).newPage();
    watchPage(b, 'B');
    await b.goto(room);
    await enterRoom(b, 'gh-figurant');
    console.log('Deux joueurs inscrits, attente du début de la manche…');
    const deadline = Date.now() + GAME_TIMEOUT_MS;
    let tick = 0;
    while (Date.now() < deadline && !board.state.over && !a.isClosed()) {
      await new Promise((r) => setTimeout(r, 1000));
      if (++tick % 10 === 0) await snapshot([['A', a], ['B', b]]);
    }
    if (a.isClosed()) log('Arrêt : la page du joueur A est fermée.');
    report(board.state);
  } finally {
    await withExtension.close();
    await plain.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

function report(s) {
  console.log(`Tours de A : ${s.turns} · mots acceptés par le serveur : ${s.correct} · refusés : ${s.failed.length}`);
  if (s.words.length) console.log(`  acceptés : ${s.words.join(', ')}`);
  if (s.failed.length) console.log(`  refusés  : ${s.failed.join(', ')}`);
  process.exitCode = MODE === 'type' ? (s.turns > 0 && s.correct === s.turns ? 0 : 1) : 0;
}

main().catch((err) => {
  console.error('Échec du test BombParty :', err.message);
  process.exitCode = 1;
});
