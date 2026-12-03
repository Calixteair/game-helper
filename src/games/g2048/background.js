// Module 2048 (service worker) : coup suivant par expectimax.

import { bestMove } from './lib/ai.js';

async function onMove(payload) {
  const { g2Enabled = true } = await chrome.storage.local.get('g2Enabled');
  if (!g2Enabled) return { disabled: true };
  const grid = payload.grid;
  const valid = Array.isArray(grid) && grid.length === 4 && grid.every((row) =>
    Array.isArray(row) && row.length === 4 && row.every((v) => Number.isInteger(v) && v >= 0 && v <= 2 ** 20));
  if (!valid) return { error: 'plateau illisible' };
  return { move: bestMove(grid) };
}

export function createG2048Module() {
  return {
    id: 'g2048',
    frameUrl: /^https:\/\/play2048\.co\//,
    handlers: { move: onMove },
    popupHandlers: {},
    toggleMode: async () => {
      const { g2Mode = 'hint' } = await chrome.storage.local.get('g2Mode');
      await chrome.storage.local.set({ g2Mode: g2Mode === 'type' ? 'hint' : 'type' });
    },
  };
}
