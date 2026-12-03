// 2048 : mécanique des coups et choix du coup par expectimax. Logique pure, testée sous Node.
// Plateau : tableau 4×4 de valeurs (0 = vide), board[ligne][colonne].

export const MOVES = ['left', 'right', 'up', 'down'];

/** Tasse et fusionne une ligne vers la gauche (une fusion par tuile et par coup). */
function slideLine(line) {
  const tiles = line.filter(Boolean);
  const out = [];
  let score = 0;
  for (let i = 0; i < tiles.length; i += 1) {
    if (tiles[i] === tiles[i + 1]) {
      out.push(tiles[i] * 2);
      score += tiles[i] * 2;
      i += 1;
    } else {
      out.push(tiles[i]);
    }
  }
  while (out.length < line.length) out.push(0);
  return { line: out, score };
}

const transpose = (b) => b[0].map((_, c) => b.map((row) => row[c]));
const reverse = (b) => b.map((row) => [...row].reverse());

/** @returns { board, moved, score } */
export function move(board, dir) {
  const toLeft = { left: (b) => b, right: reverse, up: transpose, down: (b) => reverse(transpose(b)) }[dir];
  const fromLeft = { left: (b) => b, right: reverse, up: transpose, down: (b) => transpose(reverse(b)) }[dir];
  let score = 0;
  const slid = toLeft(board).map((row) => {
    const r = slideLine(row);
    score += r.score;
    return r.line;
  });
  const result = fromLeft(slid);
  const moved = result.some((row, y) => row.some((v, x) => v !== board[y][x]));
  return { board: result, moved, score };
}

const empties = (b) => b.flatMap((row, y) => row.flatMap((v, x) => (v ? [] : [[y, x]])));
const log2 = (v) => (v ? Math.log2(v) : 0);

/** Heuristique : cases vides, monotonie, régularité, grosse tuile dans un coin. */
export function evaluate(b) {
  const free = empties(b).length;
  let mono = 0;
  let smooth = 0;
  for (const lines of [b, transpose(b)]) {
    for (const line of lines) {
      let inc = 0;
      let dec = 0;
      for (let i = 0; i < 3; i += 1) {
        const d = log2(line[i]) - log2(line[i + 1]);
        if (d > 0) dec += d; else inc -= d;
        if (line[i] && line[i + 1]) smooth -= Math.abs(d);
      }
      mono -= Math.min(inc, dec);
    }
  }
  const max = Math.max(...b.flat());
  const corner = [b[0][0], b[0][3], b[3][0], b[3][3]].includes(max) ? log2(max) : 0;
  return free * 2.7 + mono * 1.0 + smooth * 0.1 + corner * 1.0;
}

function chance(b, depth) {
  const cells = empties(b);
  if (!cells.length) return evaluate(b);
  // Échantillonne au plus 6 cases (coût), apparition d'un 2 (90 %) ou d'un 4 (10 %).
  const sample = cells.length > 6 ? cells.filter((_, i) => i % Math.ceil(cells.length / 6) === 0) : cells;
  let total = 0;
  for (const [y, x] of sample) {
    for (const [value, p] of [[2, 0.9], [4, 0.1]]) {
      const next = b.map((row) => [...row]);
      next[y][x] = value;
      total += p * maxNode(next, depth - 1);
    }
  }
  return total / sample.length;
}

function maxNode(b, depth) {
  if (depth <= 0) return evaluate(b);
  let best = -Infinity;
  for (const dir of MOVES) {
    const { board, moved } = move(b, dir);
    if (moved) best = Math.max(best, chance(board, depth));
  }
  return best === -Infinity ? evaluate(b) - 1000 : best;
}

/** Meilleur coup, ou null si plus aucun coup possible. Profondeur adaptée au nombre de cases vides. */
export function bestMove(board, { depth } = {}) {
  const d = depth ?? (empties(board).length >= 6 ? 2 : 3);
  let best = null;
  let bestScore = -Infinity;
  for (const dir of MOVES) {
    const { board: next, moved } = move(board, dir);
    if (!moved) continue;
    const score = chance(next, d);
    if (score > bestScore) [best, bestScore] = [dir, score];
  }
  return best;
}
