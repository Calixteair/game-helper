// Module Démineur (service worker) — INDICATION SEULE : minesweeper.online détecte et signale les clics simulés.

import { analyse } from './lib/solver.js';

const MAX_SIDE = 100;

async function onAnalyse(payload) {
  const { msEnabled = true } = await chrome.storage.local.get('msEnabled');
  if (!msEnabled) return { disabled: true };
  const rows = Array.isArray(payload.rows) ? payload.rows.slice(0, MAX_SIDE).map((r) => String(r).slice(0, MAX_SIDE)) : [];
  if (!rows.length || rows.some((r) => r.length !== rows[0].length || !/^[#F0-8]+$/.test(r))) return { error: 'grille illisible' };
  const minesLeft = Number.isInteger(payload.minesLeft) ? payload.minesLeft : NaN;
  return analyse(rows, minesLeft);
}

export function createMinesweeperModule() {
  return {
    id: 'minesweeper',
    frameUrl: /^https:\/\/minesweeper\.online\//,
    handlers: { analyse: onAnalyse },
    popupHandlers: {},
  };
}
