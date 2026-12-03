// Content script minesweeper.online — INDICATION SEULE. Le site détecte les clics simulés (isTrusted) et les signale
// à son serveur : l'extension ne clique ni ne modifie RIEN dans le jeu ; elle pose des repères par-dessus la grille.
(() => {
  const MAX_MARKERS = 400;
  const prefs = GameHelper.watchPrefs({ msEnabled: true });
  const { rawSend } = GameHelper.createMessenger('minesweeper');
  let lastKey = null;
  let lastResult = null;

  /** Le préfixe des classes dépend du thème (hd_, al_…) : on teste les suffixes. */
  function cellChar(el) {
    const classes = [...el.classList];
    if (classes.some((c) => c.endsWith('flag'))) return 'F';
    if (classes.some((c) => c.endsWith('closed'))) return '#';
    const type = classes.map((c) => c.match(/type(\d+)$/)).find(Boolean);
    if (!type) return null;
    return Number(type[1]) <= 8 ? type[1] : 'X'; // type10+ : mine révélée, partie finie
  }

  function readBoard() {
    const cells = document.querySelectorAll('#CellsBlock .cell[data-x][data-y]');
    if (!cells.length) return null;
    let width = 0;
    let height = 0;
    for (const el of cells) {
      width = Math.max(width, Number(el.dataset.x) + 1);
      height = Math.max(height, Number(el.dataset.y) + 1);
    }
    if (!(width > 0 && height > 0 && width <= 100 && height <= 100)) return null; // jamais d'allocation démesurée
    const grid = Array.from({ length: height }, () => new Array(width).fill('#'));
    for (const el of cells) grid[Number(el.dataset.y)][Number(el.dataset.x)] = cellChar(el) ?? '#';
    const rows = grid.map((r) => r.join(''));
    return { rows, over: rows.some((r) => r.includes('X')) };
  }

  function minesLeft() {
    const digits = ['100', '10', '1'].map((u) => {
      const el = document.getElementById(`top_area_mines_${u}`);
      const m = el && [...el.classList].map((c) => c.match(/top-area-num(\d)$/)).find(Boolean);
      return m ? Number(m[1]) : null;
    });
    return digits.every((d) => d !== null) ? digits[0] * 100 + digits[1] * 10 + digits[2] : null;
  }

  // --- Repères par-dessus la grille (jamais dans le DOM du jeu) ---

  function layer() {
    let el = document.getElementById('gh-ms-layer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'gh-ms-layer';
      el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
      document.documentElement.append(el);
    }
    return el;
  }

  function marker([x, y], color, label = '') {
    const cell = document.getElementById(`cell_${x}_${y}`);
    const r = cell?.getBoundingClientRect();
    if (!r?.width) return null;
    const m = document.createElement('div');
    m.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`
      + `box-shadow:inset 0 0 0 3px ${color};background:${color}33;font:700 10px/1 system-ui;color:#111;`
      + 'display:flex;align-items:center;justify-content:center;border-radius:3px;';
    m.textContent = label;
    return m;
  }

  function draw(result) {
    const el = layer();
    el.replaceChildren();
    if (!result || result.disabled || result.error || result.fresh) return;
    const marks = [
      ...result.safe.map((c) => marker(c, '#16a34a')),
      ...result.mines.map((c) => marker(c, '#dc2626')),
      ...(result.best ? [marker(result.best.cell, '#eab308', `${Math.round(result.best.p * 100)}%`)] : []),
    ].filter(Boolean).slice(0, MAX_MARKERS);
    el.append(...marks);
  }

  function describe(result) {
    if (!result || result.disabled) return GameHelper.badge.remove();
    if (result.error) return GameHelper.badge.show(`💣 ${result.error}`, 'none');
    if (result.fresh) return GameHelper.badge.show('💣 Premier clic : où tu veux (il est toujours sûr)');
    const parts = [`🟩 ${result.safe.length} sûre(s)`, `🟥 ${result.mines.length} mine(s)`];
    if (result.best) parts.push(`🟨 sinon (${result.best.cell.join(', ')}) : ${result.approx ? '≈ ' : ''}${Math.round(result.best.p * 100)} % de risque`);
    GameHelper.badge.show(parts.join(' · '), result.safe.length ? 'high' : 'low');
  }

  async function refresh() {
    const board = prefs.msEnabled ? readBoard() : null;
    if (!board || board.over) {
      lastKey = null;
      layer().replaceChildren();
      return board?.over ? GameHelper.badge.show('💣 Partie terminée', 'none') : GameHelper.badge.remove();
    }
    const payload = { rows: board.rows, minesLeft: minesLeft() };
    const key = JSON.stringify(payload);
    if (key === lastKey) return draw(lastResult); // la grille a pu défiler : on replace les repères
    lastKey = key;
    const result = await rawSend('analyse', payload);
    if (lastKey !== key) return;
    lastResult = result;
    draw(result);
    describe(result);
  }

  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => refresh().catch((err) => console.warn('[game-helper:minesweeper]', err)), 250);
  };
  new MutationObserver((records) => {
    if (!records.every(GameHelper.isOwnMutation) && !records.every((r) => r.target.closest?.('#gh-ms-layer'))) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  window.addEventListener('scroll', schedule, { passive: true, capture: true });
  window.addEventListener('resize', schedule);
  schedule();
})();
