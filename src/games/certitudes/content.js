// Content script Cémantix / Pédantix — SUGGESTIONS SEULEMENT. Les deux jeux détectent les soumissions scriptées
// (pile d'appels, en-tête Origin) et renvoient alors de faux scores : l'extension ne saisit ni ne soumet RIEN.
// Elle lit l'historique de tes propres essais (localStorage du site) et le squelette de l'article (Pédantix).
(() => {
  const SITE = location.hostname.startsWith('pedantix') ? 'pedantix' : 'cemantix';
  const STORE_KEY = SITE === 'pedantix' ? 'p/guesses' : 'guesses';
  const POLL_MS = 1500;
  const { rawSend } = GameHelper.createMessenger('certitudes');
  let lastKey = null;

  function storedGuesses() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  }

  /**
   * Pédantix : cases de l'article (id = ordre des .w, comme le jeu). Historique { essai: [n°, { id: valeur }] } :
   * valeur texte = mot trouvé ; valeur nombre = l'essai est PROCHE du mot de cette case (score, on garde le meilleur).
   */
  function pedantixCells(stored) {
    const revealed = new Map();
    const near = new Map();
    for (const [guess, entry] of Object.entries(stored)) {
      for (const [id, value] of Object.entries(entry?.[1] ?? {})) {
        if (typeof value === 'string') revealed.set(id, value);
        else if (Number.isFinite(value) && !(near.get(id)?.score >= value)) near.set(id, { word: guess, score: value });
      }
    }
    return [...document.querySelectorAll('.w')].map((el, i) => ({
      length: Math.max(1, (el.wordLen ?? el.textContent.length - 2)), // case masquée : longueur du mot + 2 espaces
      word: revealed.get(String(i)),
      near: revealed.has(String(i)) ? undefined : near.get(String(i)),
      title: el.classList.contains('h'),
    }));
  }

  async function cemantix(stored, key) {
    const result = await rawSend('cemantix', { guesses: stored });
    if (key !== lastKey || result?.stale) return; // réponse d'un état dépassé : on ne l'affiche pas
    if (!result || result.disabled) return GameHelper.badge.remove();
    if (!result.best) return GameHelper.badge.show(`🌡️ ${result.reason}`, 'none');
    const tip = result.suggestions.length ? ` → essaie : ${result.suggestions.slice(0, 8).join(' · ')}` : ` — ${result.reason ?? 'aucune suggestion'}`;
    GameHelper.badge.show(`🌡️ Meilleur : ${result.best.word} (${result.best.score.toFixed(1)} °C)${tip}`, result.suggestions.length ? 'high' : 'low');
  }

  async function pedantix(stored, key) {
    const result = await rawSend('pedantix', { cells: pedantixCells(stored), tried: Object.keys(stored) });
    if (key !== lastKey || result?.stale) return;
    if (!result || result.disabled) return GameHelper.badge.remove();
    const parts = [];
    if (result.frequent.length) parts.push(`fréquents : ${result.frequent.join(' · ')}`);
    if (result.ai.length) parts.push(`IA : ${result.ai.join(' · ')}`);
    else if (result.reason) parts.push(result.reason);
    GameHelper.badge.show(`📖 ${parts.join(' — ') || 'aucune suggestion'}`, result.ai.length ? 'high' : 'low');
  }

  async function refresh() {
    const stored = storedGuesses();
    const key = JSON.stringify(stored);
    if (key === lastKey) return;
    lastKey = key;
    await (SITE === 'pedantix' ? pedantix(stored, key) : cemantix(stored, key));
  }

  // L'historique change dans localStorage (aucun événement dans le même onglet) : sondage léger.
  setInterval(() => refresh().catch((err) => console.warn('[game-helper:certitudes]', err)), POLL_MS);
  refresh().catch(() => {});
})();
