// Service worker : routeur commun à tous les jeux. Chaque message est « jeu:type ».
// Un message venant d'une page n'est accepté que si la frame émettrice appartient au site de ce jeu
// (une iframe BombParty ne peut pas piloter le module Kahoot, et inversement).

import { askLlm } from './core/lib/llm.js';
import { getAiSettings } from './core/settings.js';
import { createTrustedInput } from './core/trusted-input.js';
import { createKahootModule } from './games/kahoot/background.js';
import { createBombPartyModule } from './games/bombparty/background.js';
import { createSkribblModule } from './games/skribbl/background.js';
import { createWordleModule } from './games/wordle/background.js';
import { createSudokuModule } from './games/sudoku/background.js';
import { createMinesweeperModule } from './games/minesweeper/background.js';
import { createG2048Module } from './games/g2048/background.js';
import { createCertitudesModule } from './games/certitudes/background.js';

const trusted = createTrustedInput();
const MODULES = [createKahootModule(trusted), createBombPartyModule(), createSkribblModule(), createWordleModule(), createSudokuModule(), createMinesweeperModule(), createG2048Module(), createCertitudesModule()];
const byId = new Map(MODULES.map((m) => [m.id, m]));

// --- Gestionnaires communs (popup) ---

// Question test du popup : vérifie clé, modèle et latence du fournisseur IA choisi.
const AI_TEST_PROBE = { text: 'Quelle est la capitale de l’Australie ?', choices: ['Sydney', 'Canberra', 'Melbourne', 'Perth'] };

async function onAiTest() {
  const ai = await getAiSettings();
  if (!ai) return { error: 'Aucun fournisseur IA choisi' };
  const { answers, model, ms } = await askLlm(ai, AI_TEST_PROBE);
  return { answer: AI_TEST_PROBE.choices[answers[0]], correct: answers[0] === 1, model, ms };
}

const coreModule = { id: 'core', handlers: {}, popupHandlers: { 'ai-test': onAiTest } };
byId.set('core', coreModule);

// --- Routage ---

/** @returns {{handler, tabId}|null} — null si l'expéditeur n'a pas le droit d'appeler ce type. */
function route(message, sender) {
  const [game, type] = String(message?.type ?? '').split(':');
  const module = byId.get(game);
  if (!module || !type || sender.id !== chrome.runtime.id) return null;
  if (sender.tab) {
    // Depuis une page : seulement les frames du site du jeu, et l'onglet expéditeur.
    if (!module.frameUrl?.test(sender.url ?? '') || !Object.hasOwn(module.handlers, type)) return null;
    return { handler: module.handlers[type], tabId: sender.tab.id };
  }
  // Depuis le popup : il désigne l'onglet visé (ou aucun).
  if (!Object.hasOwn(module.popupHandlers ?? {}, type)) return null;
  const tabId = Number.isInteger(message.payload?.tabId) ? message.payload.tabId : null;
  return { handler: module.popupHandlers[type], tabId };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const target = route(message, sender);
  if (!target) {
    console.debug('[game-helper] message ignoré', message?.type);
    return false;
  }
  Promise.resolve()
    .then(() => target.handler(message.payload ?? {}, target.tabId))
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));
  return true; // réponse asynchrone
});

// Raccourci clavier (manifest « commands ») : bascule le mode du jeu de l'onglet actif.
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-mode') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const module = MODULES.find((m) => (m.tabUrl ?? m.frameUrl).test(tab?.url ?? ''));
  await module?.toggleMode?.().catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const module of MODULES) module.onTabRemoved?.(tabId);
});
