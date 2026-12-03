// Content script play2048.co : indique le meilleur coup, et en mode auto le joue (le jeu lit e.code sur un
// keydown de window, et accepte les événements synthétiques).
(() => {
  const EVENT = 'gh-2048';
  const DEFAULTS = { g2Enabled: true, g2Mode: 'hint', g2DelayMin: 250, g2DelayMax: 700 };
  const ARROWS = { left: ['ArrowLeft', '⬅️ Gauche'], right: ['ArrowRight', '➡️ Droite'], up: ['ArrowUp', '⬆️ Haut'], down: ['ArrowDown', '⬇️ Bas'] };
  const prefs = GameHelper.watchPrefs(DEFAULTS);
  const { rawSend } = GameHelper.createMessenger('g2048');
  let lastKey = null;

  function press(code) {
    const key = code; // ArrowLeft…
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true }));
  }

  async function onState({ grid, over }) {
    const key = JSON.stringify(grid);
    if (key === lastKey) return;
    lastKey = key;
    if (over) return GameHelper.badge.show(`🔢 Partie terminée — tuile max ${Math.max(...grid.flat())}`, 'none');
    const result = await rawSend('move', { grid });
    if (lastKey !== key) return;
    if (!result || result.disabled) return GameHelper.badge.remove();
    if (!result.move) return GameHelper.badge.show(result.error ? `🔢 ${result.error}` : '🔢 Plus aucun coup possible', 'none');
    const [code, label] = ARROWS[result.move];
    GameHelper.badge.show(`🔢 ${label}${prefs.g2Mode === 'type' ? ' · auto' : ''}`);
    if (prefs.g2Mode !== 'type' || !prefs.g2Enabled) return;
    await new Promise((r) => setTimeout(r, GameHelper.randomBetween(Number(prefs.g2DelayMin), Number(prefs.g2DelayMax))));
    // Toujours le même plateau (le joueur n'a pas joué entre-temps), toujours en auto : on joue.
    if (lastKey === key && prefs.g2Mode === 'type' && !document.activeElement?.matches?.('input, textarea')) press(code);
  }

  document.addEventListener(EVENT, (event) => {
    try {
      const data = JSON.parse(String(event.detail));
      const valid = Array.isArray(data?.grid) && data.grid.length === 4 && data.grid.every((r) => Array.isArray(r) && r.length === 4);
      if (valid) onState({ grid: data.grid.map((r) => r.map((v) => Number(v) || 0)), over: data.over === true }).catch(() => {});
    } catch {
      // ignoré
    }
  });
})();
