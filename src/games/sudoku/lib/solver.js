// Sudoku : solveur (propagation + retour arrière) et prochain coup « pédagogique ».
// Honnête : part de la grille de départ affichée et des chiffres saisis, jamais de la solution fournie par le site.

const ALL = 0x3fe; // bits 1..9
const bit = (d) => 1 << d;
const popcount = (m) => { let n = 0; while (m) { m &= m - 1; n += 1; } return n; };
const digitsOf = (m) => [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => m & bit(d));

const ROW = (i) => Math.floor(i / 9);
const COL = (i) => i % 9;
const BOX = (i) => Math.floor(ROW(i) / 3) * 3 + Math.floor(COL(i) / 3);
// Les 27 unités (lignes, colonnes, régions) et, pour chaque case, ses 20 voisines.
const UNITS = [
  ...Array.from({ length: 9 }, (_, r) => Array.from({ length: 9 }, (_, c) => r * 9 + c)),
  ...Array.from({ length: 9 }, (_, c) => Array.from({ length: 9 }, (_, r) => r * 9 + c)),
  ...Array.from({ length: 9 }, (_, b) => Array.from({ length: 81 }, (_, i) => i).filter((i) => BOX(i) === b)),
];
const PEERS = Array.from({ length: 81 }, (_, i) =>
  [...new Set(UNITS.filter((u) => u.includes(i)).flat())].filter((j) => j !== i));

/** « 0050… » (81 caractères, 0 = vide) -> tableau de 81 chiffres ; null si invalide. */
export function parseGrid(text) {
  const s = String(text ?? '');
  return /^[0-9]{81}$/.test(s) ? [...s].map(Number) : null;
}

/** Candidats de chaque case vide d'une grille (chiffres déjà posés exclus de leurs voisines). */
export function candidates(grid) {
  return grid.map((v, i) => (v ? 0 : PEERS[i].reduce((m, j) => (grid[j] ? m & ~bit(grid[j]) : m), ALL)));
}

// Budget de nœuds : une grille forgée (ou insoluble à la Norvig) ne doit jamais figer le service worker.
const MAX_NODES = 200_000;

/** Résolution complète : null si contradictoire, sans solution, ou au-delà du budget de calcul. */
export function solve(grid) {
  const g = [...grid];
  for (let i = 0; i < 81; i += 1) if (g[i] && PEERS[i].some((j) => g[j] === g[i])) return null;
  const budget = { left: MAX_NODES };
  return search(g, budget) ? g : null;
}

function search(g, budget) {
  budget.left -= 1;
  if (budget.left < 0) return false;
  const cand = candidates(g);
  let best = -1;
  for (let i = 0; i < 81; i += 1) {
    if (g[i]) continue;
    if (!cand[i]) return false;
    if (best < 0 || popcount(cand[i]) < popcount(cand[best])) best = i;
  }
  if (best < 0) return true;
  for (const d of digitsOf(cand[best])) {
    g[best] = d;
    if (search(g, budget)) return true;
  }
  g[best] = 0;
  return false;
}

const UNIT_NAMES = ['la ligne', 'la colonne', 'la région'];

/** Seul endroit possible pour un chiffre dans une unité (« singleton caché »). */
function hiddenSingle(grid, cand) {
  for (let u = 0; u < UNITS.length; u += 1) {
    for (let d = 1; d <= 9; d += 1) {
      if (UNITS[u].some((i) => grid[i] === d)) continue;
      const spots = UNITS[u].filter((i) => cand[i] & bit(d));
      if (spots.length === 1) return { cell: spots[0], digit: d, technique: `seule place pour ${d} dans ${UNIT_NAMES[Math.floor(u / 9)]}` };
    }
  }
  return null;
}

/**
 * Prochain coup à partir de la grille de départ (`mission`) et des chiffres saisis (`values`, 0 = vide).
 * @returns { cell, digit, technique, errors: cases saisies fausses, solved } ou { error }
 */
// Une grille de départ ne change pas pendant la partie : sa solution est calculée une fois.
const solved = new Map();
function solutionOf(mission, givens) {
  if (!solved.has(mission)) {
    if (solved.size > 20) solved.delete(solved.keys().next().value);
    solved.set(mission, solve(givens));
  }
  return solved.get(mission);
}

export function nextHint(mission, values) {
  const givens = parseGrid(mission);
  if (!givens) return { error: 'grille de départ illisible' };
  const solution = solutionOf(mission, givens);
  if (!solution) return { error: 'grille sans solution (ou trop difficile à résoudre ici)' };
  const current = givens.map((g, i) => g || Number(values?.[i]) || 0);
  const errors = current.flatMap((v, i) => (v && !givens[i] && v !== solution[i] ? [i] : []));
  // On raisonne sur les seules cases justes (une erreur fausserait les déductions).
  const grid = current.map((v, i) => (errors.includes(i) ? 0 : v));
  if (grid.every(Boolean)) return { solved: true, errors };
  const cand = candidates(grid);
  const naked = grid.findIndex((v, i) => !v && popcount(cand[i]) === 1);
  if (naked >= 0) return { cell: naked, digit: solution[naked], technique: 'seul chiffre possible dans cette case', errors };
  const hidden = hiddenSingle(grid, cand);
  if (hidden) return { ...hidden, errors };
  const empty = grid.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  const cell = empty.reduce((a, b) => (popcount(cand[b]) < popcount(cand[a]) ? b : a));
  return { cell, digit: solution[cell], technique: `déduit par le solveur (${popcount(cand[cell])} candidats ici)`, errors };
}

export const cellName = (i) => `L${ROW(i) + 1}C${COL(i) + 1}`;
