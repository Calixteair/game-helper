// Content script sudoku.com : surligne le prochain coup sur la grille (canvas) et, en mode auto, le joue
// (clic sur la case puis sur le chiffre du pavé : le jeu accepte les événements synthétiques).
(() => {
  const EVENT = 'gh-sudoku';
  const DEFAULTS = { sdEnabled: true, sdMode: 'hint', sdDelayMin: 1500, sdDelayMax: 4000 };
  const prefs = GameHelper.watchPrefs(DEFAULTS);
  const { rawSend } = GameHelper.createMessenger('sudoku');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let game = null; // { mission, values }
  let lastKey = null;
  let playing = null;
  let lastHint = null;

  const canvas = () => document.querySelector('#game canvas');

  /** Rectangle écran de la case i (la grille occupe tout le canvas). */
  function cellRect(i) {
    const rect = canvas()?.getBoundingClientRect();
    if (!rect?.width) return null;
    const size = rect.width / 9;
    return { left: rect.left + (i % 9) * size, top: rect.top + Math.floor(i / 9) * size, size };
  }

  function mark(id, i, color) {
    const r = cellRect(i);
    if (!r) return;
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border-radius:4px;';
      document.documentElement.append(el);
    }
    Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.size}px`, height: `${r.size}px`, boxShadow: `inset 0 0 0 4px ${color}` });
  }
  const unmark = () => ['gh-sudoku-next'].forEach((id) => document.getElementById(id)?.remove());

  async function play(i, digit, key) {
    if (playing === key) return;
    playing = key;
    await sleep(GameHelper.randomBetween(Number(prefs.sdDelayMin), Number(prefs.sdDelayMax)));
    if (lastKey !== key || prefs.sdMode !== 'type' || !prefs.sdEnabled) return;
    const r = cellRect(i);
    const pad = document.querySelector(`#numpad .numpad-item[data-value="${digit}"]`);
    if (!r || !pad) return;
    const at = { bubbles: true, clientX: r.left + r.size / 2, clientY: r.top + r.size / 2, button: 0 };
    canvas().dispatchEvent(new MouseEvent('mousedown', at));
    canvas().dispatchEvent(new MouseEvent('mouseup', at));
    await sleep(GameHelper.randomBetween(150, 400));
    pad.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    pad.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
  }

  async function refresh() {
    if (!game) return;
    const key = JSON.stringify(game);
    if (key === lastKey) return;
    lastKey = key;
    const hint = await rawSend('hint', game);
    if (lastKey !== key) return;
    if (!hint || hint.disabled) return (unmark(), GameHelper.badge.remove());
    const errors = hint.errorNames?.length ? ` · ⚠️ erreur(s) : ${hint.errorNames.join(', ')}` : '';
    if (hint.error) return (unmark(), GameHelper.badge.show(`🔢 ${hint.error}`, 'none'));
    if (hint.solved) return (unmark(), GameHelper.badge.show(`🔢 Grille complète${errors}`, errors ? 'low' : 'high'));
    lastHint = hint;
    mark('gh-sudoku-next', hint.cell, '#22c55e');
    GameHelper.badge.show(`🔢 ${hint.name} → ${hint.digit} (${hint.technique})${errors}`, errors ? 'low' : 'high');
    if (prefs.sdMode === 'type' && !errors) play(hint.cell, hint.digit, key).catch(() => {});
  }

  document.addEventListener(EVENT, (event) => {
    try {
      const data = JSON.parse(String(event.detail));
      if (!/^[0-9]{81}$/.test(String(data?.mission))) return;
      game = { mission: data.mission, values: Array.isArray(data.values) ? data.values.slice(0, 81).map((v) => Number(v) || 0) : [] };
      refresh().catch((err) => console.warn('[game-helper:sudoku]', err));
    } catch {
      // message illisible : ignoré
    }
  });
  // La grille peut bouger (défilement, redimensionnement) : on replace le marqueur sur la même case.
  const replace = () => {
    const el = document.getElementById('gh-sudoku-next');
    if (el && lastHint) mark('gh-sudoku-next', lastHint.cell, '#22c55e');
  };
  window.addEventListener('resize', replace);
  window.addEventListener('scroll', replace, { passive: true, capture: true });
})();
