import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestMove, move } from '../../src/games/g2048/lib/ai.js';

test('move : fusion unique par tuile, sens et score', () => {
  const r = move([[2, 2, 2, 2], [4, 0, 4, 8], [0, 0, 0, 0], [2, 0, 0, 2]], 'left');
  assert.deepEqual(r.board, [[4, 4, 0, 0], [8, 8, 0, 0], [0, 0, 0, 0], [4, 0, 0, 0]]);
  assert.equal(r.score, 4 + 4 + 8 + 4);
  assert.deepEqual(move([[2, 0, 0, 2], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], 'right').board[0], [0, 0, 0, 4]);
  assert.deepEqual(move([[2, 0, 0, 0], [2, 0, 0, 0], [4, 0, 0, 0], [0, 0, 0, 0]], 'up').board.map((r) => r[0]), [4, 4, 0, 0]);
  assert.deepEqual(move([[2, 0, 0, 0], [2, 0, 0, 0], [4, 0, 0, 0], [0, 0, 0, 0]], 'down').board.map((r) => r[0]), [0, 0, 4, 4]);
  assert.equal(move([[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 2]], 'left').moved, false);
});

test('bestMove : null quand la partie est bloquée', () => {
  assert.equal(bestMove([[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 2]]), null);
});

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

/** Partie complète avec apparitions aléatoires (graine fixe) : plus grosse tuile atteinte. */
function play(seed, maxMoves = 3000) {
  const r = rng(seed);
  const spawn = (b) => {
    const cells = b.flatMap((row, y) => row.flatMap((v, x) => (v ? [] : [[y, x]])));
    const [y, x] = cells[Math.floor(r() * cells.length)];
    b[y][x] = r() < 0.9 ? 2 : 4;
  };
  let board = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  spawn(board);
  spawn(board);
  for (let i = 0; i < maxMoves; i += 1) {
    const dir = bestMove(board, { depth: 2 });
    if (!dir) break;
    board = move(board, dir).board;
    spawn(board);
  }
  return Math.max(...board.flat());
}

test('parties simulées : l’IA atteint au moins 1024 sur chaque partie (graines fixes)', () => {
  const results = [1, 2, 3].map((seed) => play(seed));
  assert.ok(results.every((t) => t >= 1024), `tuiles max : ${results.join(', ')}`);
});
