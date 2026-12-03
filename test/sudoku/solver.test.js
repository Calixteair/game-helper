import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellName, nextHint, parseGrid, solve } from '../../src/games/sudoku/lib/solver.js';

// Grille de départ « classic_easy » (id 433) embarquée par sudoku.com — sa solution N'EST PAS utilisée ici.
const MISSION = '900508007080302905054000080070680032100004008500219060000906001726001040001470056';
// Grille difficile (« Arto Inkala »), sans singletons au départ.
const HARD = '800000000003600000070090200050007000000045700000100030001000068008500010090000400';

const isValidSolution = (g) => {
  const ok = (cells) => new Set(cells).size === 9 && cells.every((v) => v >= 1 && v <= 9);
  for (let k = 0; k < 9; k += 1) {
    const row = g.slice(k * 9, k * 9 + 9);
    const col = g.filter((_, i) => i % 9 === k);
    const box = g.filter((_, i) => Math.floor(Math.floor(i / 9) / 3) * 3 + Math.floor((i % 9) / 3) === k);
    if (!ok(row) || !ok(col) || !ok(box)) return false;
  }
  return true;
};

test('solve : grille facile et grille très difficile, en respectant les chiffres donnés', () => {
  for (const mission of [MISSION, HARD]) {
    const givens = parseGrid(mission);
    const solution = solve(givens);
    assert.ok(solution && isValidSolution(solution));
    assert.ok(givens.every((g, i) => !g || solution[i] === g));
  }
  assert.equal(solve(parseGrid('11' + '0'.repeat(79))), null); // deux 1 dans la même ligne
  assert.equal(parseGrid('123'), null);
});

test('nextHint : coup juste, technique expliquée, et la grille se termine en suivant les indices', () => {
  const givens = parseGrid(MISSION);
  const values = Array(81).fill(0);
  const solution = solve(givens);
  let steps = 0;
  for (;;) {
    const hint = nextHint(MISSION, values);
    if (hint.solved) break;
    assert.equal(hint.digit, solution[hint.cell], `coup ${cellName(hint.cell)}`);
    assert.ok(hint.technique.length > 0);
    values[hint.cell] = hint.digit;
    steps += 1;
  }
  assert.equal(steps, givens.filter((g) => !g).length);
});

test('nextHint : signale les chiffres saisis faux et raisonne sans eux', () => {
  const solution = solve(parseGrid(MISSION));
  const values = Array(81).fill(0);
  const empty = [...MISSION].findIndex((c) => c === '0');
  values[empty] = (solution[empty] % 9) + 1; // forcément faux
  const hint = nextHint(MISSION, values);
  assert.deepEqual(hint.errors, [empty]);
  assert.equal(hint.digit, solution[hint.cell]);
});

test('nextHint : grille difficile sans singleton → repli « déduit par le solveur », toujours juste', () => {
  const hint = nextHint(HARD, []);
  assert.equal(hint.digit, solve(parseGrid(HARD))[hint.cell]);
});

test('grille insoluble « à la Norvig » : abandon rapide au lieu de figer le service worker', () => {
  const impossible = '.....5.8....6.1.43..........1.5........1.6...3.......553.....61........4.........'.replace(/\./g, '0');
  const started = Date.now();
  const hint = nextHint(impossible, []);
  assert.match(hint.error, /sans solution/);
  assert.ok(Date.now() - started < 10_000, `${Date.now() - started} ms`);
});
