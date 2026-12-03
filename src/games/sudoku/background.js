// Module Sudoku (service worker) : prochain coup « pédagogique » calculé par notre solveur.

import { cellName, nextHint } from './lib/solver.js';
import { SD_DEFAULTS } from './defaults.js';

async function onHint(payload) {
  const prefs = await chrome.storage.local.get(SD_DEFAULTS);
  if (!prefs.sdEnabled) return { disabled: true };
  const mission = String(payload.mission ?? '');
  const values = Array.isArray(payload.values) ? payload.values.slice(0, 81).map((v) => Number(v) || 0) : [];
  const hint = nextHint(mission, values);
  return { ...hint, name: hint.cell == null ? undefined : cellName(hint.cell), errorNames: (hint.errors ?? []).map(cellName) };
}

export function createSudokuModule() {
  return {
    id: 'sudoku',
    frameUrl: /^https:\/\/sudoku\.com\//,
    handlers: { hint: onHint },
    popupHandlers: {},
    toggleMode: async () => {
      const { sdMode = 'hint' } = await chrome.storage.local.get('sdMode');
      await chrome.storage.local.set({ sdMode: sdMode === 'type' ? 'hint' : 'type' });
    },
  };
}
