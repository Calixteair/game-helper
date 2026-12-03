import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, constraints, deduce } from '../../src/games/minesweeper/lib/solver.js';

const sorted = (cells) => cells.map(String).sort();

test('grille vierge : premier clic libre', () => {
  assert.equal(analyse(['###', '###']).fresh, true);
});

test('règle de base : chiffre satisfait → voisines sûres ; chiffre = fermées → mines', () => {
  assert.deepEqual(sorted(analyse(['1F', '##']).safe), sorted([[0, 1], [1, 1]]));
  assert.deepEqual(analyse(['01#', '011', '000']).mines, [[2, 0]]);
});

test('motif 1-2-1 : mines aux bords, et la case du milieu sûre (déductions itérées)', () => {
  const { safe, mines } = deduce(constraints(['###', '121', '000']));
  assert.deepEqual(sorted(safe), ['1,0']);
  assert.deepEqual(sorted(mines), ['0,0', '2,0']);
});

test('vrai 50/50 annoncé comme tel', () => {
  const r = analyse(['##', '11', '00'], 1);
  assert.deepEqual([r.safe.length, r.mines.length], [0, 0]);
  assert.ok(Math.abs(r.best.p - 0.5) < 1e-9);
});

// --- Vérification exhaustive : probabilités exactes par énumération de TOUTES les dispositions de mines ---

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

/** Plateau aléatoire : mines placées, certaines cases non minées ouvertes (chiffre exact). */
function randomBoard(seed, w = 5, h = 4, m = 4) {
  const r = rng(seed);
  const mine = new Set();
  while (mine.size < m) mine.add(Math.floor(r() * w * h));
  const count = (x, y) => [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [x + dx, y + dy]))
    .filter(([nx, ny]) => (nx !== x || ny !== y) && nx >= 0 && ny >= 0 && nx < w && ny < h && mine.has(ny * w + nx)).length;
  const rows = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) =>
    (!mine.has(y * w + x) && r() < 0.5 ? String(count(x, y)) : '#')).join(''));
  return { rows, total: m };
}

/** Probabilité exacte (toutes dispositions de `total` mines compatibles avec les chiffres). */
function bruteForce(rows, total) {
  const h = rows.length;
  const w = rows[0].length;
  const closed = [];
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') closed.push([x, y]); }));
  const hits = new Array(closed.length).fill(0);
  let valid = 0;
  for (let mask = 0; mask < 1 << closed.length; mask += 1) {
    let bits = 0;
    for (let v = mask; v; v &= v - 1) bits += 1;
    if (bits !== total) continue;
    const isMine = new Set(closed.filter((_, i) => mask & (1 << i)).map(([x, y]) => `${x},${y}`));
    const ok = rows.every((row, y) => [...row].every((c, x) => !/[0-8]/.test(c) || Number(c) === [-1, 0, 1]
      .flatMap((dy) => [-1, 0, 1].map((dx) => [x + dx, y + dy]))
      .filter(([nx, ny]) => (nx !== x || ny !== y) && nx >= 0 && ny >= 0 && nx < w && ny < h && isMine.has(`${nx},${ny}`)).length));
    if (!ok) continue;
    valid += 1;
    closed.forEach((_, i) => { if (mask & (1 << i)) hits[i] += 1; });
  }
  return new Map(closed.map(([x, y], i) => [`${x},${y}`, hits[i] / valid]));
}

test('200 plateaux aléatoires : sûres = 0 %, mines = 100 %, meilleure case = risque minimal exact', () => {
  let checked = 0;
  for (let seed = 1; checked < 200; seed += 1) {
    const { rows, total } = randomBoard(seed);
    if (rows.every((r) => /^#*$/.test(r)) || [...rows.join('')].filter((c) => c === '#').length > 16) continue;
    const exact = bruteForce(rows, total);
    const r = analyse(rows, total);
    for (const cell of r.safe) assert.equal(exact.get(String(cell)), 0, `seed ${seed} : ${cell} annoncée sûre`);
    for (const cell of r.mines) assert.equal(exact.get(String(cell)), 1, `seed ${seed} : ${cell} annoncée mine`);
    if (r.best) {
      const min = Math.min(...[...exact.values()].filter((p) => p < 1));
      assert.ok(Math.abs(r.best.p - min) < 1e-9 && Math.abs(exact.get(String(r.best.cell)) - min) < 1e-9,
        `seed ${seed} : proposé ${r.best.cell} (${r.best.p}), minimum exact ${min}`);
    }
    checked += 1;
  }
});

/** Joue une partie expert (30×16, 99 mines) en ne révélant que des cases sûres ou la meilleure suggestion. */
function playExpert(seed) {
  const w = 30, h = 16, m = 99, r = rng(seed);
  const mine = new Set();
  while (mine.size < m) mine.add(Math.floor(r() * w * h));
  const open = new Set();
  const count = (x, y) => [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [x + dx, y + dy]))
    .filter(([nx, ny]) => (nx !== x || ny !== y) && nx >= 0 && ny >= 0 && nx < w && ny < h && mine.has(ny * w + nx)).length;
  const reveal = (x, y) => {
    const stack = [[x, y]];
    while (stack.length) {
      const [cx, cy] = stack.pop();
      if (open.has(cy * w + cx)) continue;
      open.add(cy * w + cx);
      if (!count(cx, cy)) [-1, 0, 1].forEach((dy) => [-1, 0, 1].forEach((dx) => {
        const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && !mine.has(ny * w + nx)) stack.push([nx, ny]);
      }));
    }
  };
  let start = 0;
  while (mine.has(start) || count(start % w, Math.floor(start / w))) start += 1;
  reveal(start % w, Math.floor(start / w));
  let guessesWithoutHint = 0, turns = 0;
  for (; turns < 400; turns += 1) {
    const rows = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) =>
      (open.has(y * w + x) ? String(count(x, y)) : '#')).join(''));
    const res = analyse(rows, m);
    const next = res.safe[0] ?? res.best?.cell;
    if (!next) { guessesWithoutHint += 1; break; }
    if (mine.has(next[1] * w + next[0])) break; // perdu sur une estimation : légitime
    reveal(next[0], next[1]);
    if (open.size === w * h - m) break;
  }
  return { guessesWithoutHint, turns };
}

test('expert 30×16 / 99 mines : une suggestion est TOUJOURS proposée (jamais « 0 sûre » sans case jaune)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    assert.equal(playExpert(seed).guessesWithoutHint, 0, `graine ${seed}`);
  }
});
