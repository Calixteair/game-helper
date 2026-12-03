// Démineur : déductions sûres, puis probabilités exactes sur la frontière. Logique pure, testée sous Node.
// Grille : tableau de lignes de caractères — « # » fermée, « F » drapeau, « 0 »…« 8 » ouverte.

const MAX_COMPONENT = 24; // au-delà, énumération trop coûteuse : estimation locale (« ≈ »)

function neighbours(width, height, x, y) {
  const out = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx;
      const ny = y + dy;
      if ((dx || dy) && nx >= 0 && ny >= 0 && nx < width && ny < height) out.push([nx, ny]);
    }
  }
  return out;
}

const key = (x, y) => `${x},${y}`;
const unkey = (k) => k.split(',').map(Number);

/** Contraintes « parmi ces cases fermées, exactement n mines » issues des chiffres affichés. */
export function constraints(rows) {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const list = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const c = rows[y][x];
      if (!/[0-8]/.test(c)) continue; // un 0 aussi : ses voisines fermées sont sûres
      const around = neighbours(width, height, x, y);
      const flags = around.filter(([nx, ny]) => rows[ny][nx] === 'F').length;
      const cells = around.filter(([nx, ny]) => rows[ny][nx] === '#').map(([nx, ny]) => key(nx, ny));
      if (cells.length) list.push({ cells, mines: Number(c) - flags });
    }
  }
  return list;
}

/** Retire des contraintes les cases déjà tranchées (une mine connue décompte d'une mine). */
function reduce(list, safe, mines) {
  return list
    .map(({ cells, mines: n }) => ({
      cells: cells.filter((c) => !safe.has(c) && !mines.has(c)),
      mines: n - cells.filter((c) => mines.has(c)).length,
    }))
    .filter((c) => c.cells.length);
}

/** Une passe : règle de base, puis inclusion de contraintes (A ⊂ B). */
function deducePass(list, safe, mines) {
  for (const { cells, mines: n } of list) {
    if (n === 0) cells.forEach((c) => safe.add(c));
    if (n === cells.length) cells.forEach((c) => mines.add(c));
  }
  // Inclusion A ⊂ B : seules les contraintes qui partagent une case peuvent s'inclure (index case -> contraintes).
  const byCell = new Map();
  list.forEach((c) => c.cells.forEach((cell) => byCell.set(cell, [...(byCell.get(cell) ?? []), c])));
  for (const a of list) {
    for (const b of byCell.get(a.cells[0]) ?? []) {
      if (a === b || a.cells.length >= b.cells.length || !a.cells.every((c) => b.cells.includes(c))) continue;
      const rest = b.cells.filter((c) => !a.cells.includes(c));
      const diff = b.mines - a.mines;
      if (diff === 0) rest.forEach((c) => safe.add(c));
      if (diff === rest.length) rest.forEach((c) => mines.add(c));
    }
  }
}

/** Déductions certaines, répétées jusqu'à stabilité (chaque trouvaille simplifie les autres contraintes). */
export function deduce(list) {
  const safe = new Set();
  const mines = new Set();
  for (let size = -1; size !== safe.size + mines.size;) {
    size = safe.size + mines.size;
    deducePass(reduce(list, safe, mines), safe, mines);
  }
  return { safe: [...safe], mines: [...mines] };
}

/** Groupes de cases de frontière liées par des contraintes (énumérés séparément). */
function components(list) {
  const groups = [];
  for (const c of list) {
    const linked = groups.filter((g) => c.cells.some((cell) => g.cells.has(cell)));
    const merged = { cells: new Set(c.cells), list: [c] };
    for (const g of linked) {
      g.cells.forEach((cell) => merged.cells.add(cell));
      merged.list.push(...g.list);
      groups.splice(groups.indexOf(g), 1);
    }
    groups.push(merged);
  }
  return groups.map((g) => ({ cells: [...g.cells], list: g.list }));
}

/** Toutes les affectations valides d'un groupe : nombre de solutions par nombre de mines, et par case. */
function enumerate({ cells, list }) {
  const index = new Map(cells.map((c, i) => [c, i]));
  const cons = list.map((c) => ({ idx: c.cells.map((cell) => index.get(cell)), mines: c.mines }));
  const assign = new Array(cells.length).fill(-1);
  const byCount = new Map(); // nb de mines -> { total, perCell[] }
  const ok = () => cons.every(({ idx, mines }) => {
    let set = 0;
    let open = 0;
    for (const i of idx) if (assign[i] === 1) set += 1; else if (assign[i] === -1) open += 1;
    return set <= mines && set + open >= mines;
  });
  (function walk(i, used) {
    if (!ok()) return;
    if (i === cells.length) {
      const entry = byCount.get(used) ?? { total: 0, perCell: new Array(cells.length).fill(0) };
      entry.total += 1;
      assign.forEach((v, j) => { if (v === 1) entry.perCell[j] += 1; });
      byCount.set(used, entry);
      return;
    }
    for (const v of [0, 1]) {
      assign[i] = v;
      walk(i + 1, used + v);
    }
    assign[i] = -1;
  })(0, 0);
  return byCount;
}

/** log(n!) cumulés, pour des coefficients binomiaux sans dépassement (grilles jusqu'à 100×100). */
const logFact = [0];
function logBinomial(n, k) {
  if (k < 0 || k > n) return -Infinity;
  for (let i = logFact.length; i <= n; i += 1) logFact.push(logFact[i - 1] + Math.log(i));
  return logFact[n] - logFact[k] - logFact[n - k];
}

/** Produit de convolution de deux distributions « nb de mines -> nombre de façons », renormalisé (évite l'infini). */
function convolve(a, b) {
  const out = new Map();
  for (const [i, x] of a) for (const [j, y] of b) out.set(i + j, (out.get(i + j) ?? 0) + x * y);
  const max = Math.max(...out.values());
  for (const [k, v] of out) out.set(k, v / max);
  return out;
}

const ways = (byCount) => new Map([...byCount].map(([k, e]) => [k, e.total]));

/**
 * Probabilités exactes. Le total de mines restantes contraint TOUS les groupes ensemble : une configuration de la
 * frontière à k mines pèse C(cases isolées, restantes - k). Chaque groupe est pondéré par les autres (convolution).
 */
export function probabilities(rows, list, minesLeft) {
  const frontier = new Set(list.flatMap((c) => c.cells));
  const isolatedCells = rows.flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' && !frontier.has(key(x, y)) ? [key(x, y)] : [])));
  const all = components(list);
  const groups = all.filter((g) => g.cells.length <= MAX_COMPONENT).map((g) => ({ ...g, byCount: enumerate(g) }));
  const big = all.filter((g) => g.cells.length > MAX_COMPONENT);
  const known = Number.isFinite(minesLeft) && !big.length;
  const U = isolatedCells.length;
  const logW = (k) => (known ? logBinomial(U, minesLeft - k) : 0);
  const probs = new Map();
  for (const g of groups) {
    const rest = groups.filter((o) => o !== g).reduce((acc, o) => convolve(acc, ways(o.byCount)), new Map([[0, 1]]));
    weighGroup(g, rest, logW, probs);
  }
  big.forEach((g) => localEstimate(g, probs));
  return { probs, isolated: known && U ? isolatedProbability(groups, logW, minesLeft, U) : null, isolatedCells, approx: big.length > 0 };
}

/** Grand groupe : pour chaque case, la contrainte la plus « chargée » qui la touche (mines restantes / cases). */
function localEstimate(group, probs) {
  for (const cell of group.cells) {
    const ratios = group.list.filter((c) => c.cells.includes(cell)).map((c) => c.mines / c.cells.length);
    probs.set(cell, Math.max(...ratios));
  }
}

/** Pondère chaque nombre de mines j du groupe par Σ_k rest(k) · C(U, restantes - j - k). */
function weighGroup(g, rest, logW, probs) {
  const terms = [...g.byCount].flatMap(([j, entry]) => [...rest].map(([k, r]) => ({ entry, log: Math.log(r) + logW(j + k) })));
  const top = Math.max(...terms.map((t) => t.log));
  if (!Number.isFinite(top)) return;
  let z = 0;
  const per = new Array(g.cells.length).fill(0);
  for (const { entry, log } of terms) {
    const w = Math.exp(log - top);
    z += entry.total * w;
    entry.perCell.forEach((n, i) => { per[i] += n * w; });
  }
  g.cells.forEach((cell, i) => probs.set(cell, per[i] / z));
}

/** Risque d'une case isolée : espérance des mines hors frontière, répartie uniformément. */
function isolatedProbability(groups, logW, minesLeft, U) {
  const all = groups.reduce((acc, o) => convolve(acc, ways(o.byCount)), new Map([[0, 1]]));
  const terms = [...all].map(([k, v]) => ({ k, log: Math.log(v) + logW(k) }));
  const top = Math.max(...terms.map((t) => t.log));
  if (!Number.isFinite(top)) return null;
  let z = 0;
  let expected = 0;
  for (const { k, log } of terms) {
    const w = Math.exp(log - top);
    z += w;
    expected += w * (minesLeft - k);
  }
  return expected / z / U;
}

/**
 * Analyse complète.
 * @param rows       grille (voir en-tête)
 * @param minesLeft  mines restantes (compteur du jeu), ou NaN si inconnu
 * @returns { safe, mines, best: { cell, p } | null, fresh } — cases au format [x, y]
 */
export function analyse(rows, minesLeft = NaN) {
  if (!rows.length || rows.every((r) => /^[#F]*$/.test(r))) return { safe: [], mines: [], best: null, fresh: true };
  const list = constraints(rows);
  const { safe, mines } = deduce(list);
  if (safe.length) return { safe: safe.map(unkey), mines: mines.map(unkey), best: null, fresh: false };
  // Les mines déjà déduites deviennent des drapeaux : groupes plus petits, compteur juste.
  const flagged = rows.map((row, y) => [...row].map((c, x) => (mines.includes(key(x, y)) ? 'F' : c)).join(''));
  const left = Number.isFinite(minesLeft) ? minesLeft - mines.length : NaN;
  const { probs, isolated, isolatedCells, approx } = probabilities(flagged, constraints(flagged), left);
  let best = null;
  for (const [cell, p] of probs) if (!mines.includes(cell) && (!best || p < best.p)) best = { cell, p };
  if (isolated !== null && isolatedCells.length && (!best || isolated < best.p)) best = { cell: isolatedCells[0], p: isolated };
  // Une probabilité nulle EST une case sûre (déduite par l'énumération) ; idem pour les cases isolées.
  const zero = (p) => !approx && p < 1e-12;
  const certain = [...[...probs].filter(([, p]) => zero(p)).map(([c]) => c), ...(isolated !== null && zero(isolated) ? isolatedCells : [])].map(unkey);
  const sure = approx ? [] : [...probs].filter(([, p]) => p > 1 - 1e-12).map(([c]) => c);
  return {
    safe: certain,
    mines: [...new Set([...mines, ...sure])].map(unkey),
    best: certain.length || !best ? null : { cell: unkey(best.cell), p: best.p },
    approx: Boolean(approx),
    fresh: false,
  };
}
