// Content script skribbl.io : lit l'indice (#game-word), affiche les mots possibles, et en mode auto les propose
// dans le chat — espacés et plafonnés, le chat étant visible de tous. Pas de contrôle isTrusted côté jeu.
(() => {
  const DEFAULTS = { skEnabled: true, skMode: 'hint', skMaxGuesses: 4, skGuessMin: 3000, skGuessMax: 7000 };
  const SELECTORS = {
    hints: '#game-word .hints .container',
    drawWord: '#game-word .word',
    chatForm: '#game-chat form',
    chatInput: '#game-chat form input',
    chatLines: '#game-chat .chat-content',
  };
  const prefs = GameHelper.watchPrefs(DEFAULTS);
  const { rawSend } = GameHelper.createMessenger('skribbl');
  let round = null; // { key, hintsKey, tried, guesses, pattern, candidates, timer }
  let lastDrawn = '';

  const roomLang = () => {
    try {
      return localStorage.getItem('lang') ?? '';
    } catch {
      return '';
    }
  };
  const isShown = (el) => Boolean(el) && el.style.display !== 'none' && el.offsetParent !== null;

  function readHints() {
    const container = document.querySelector(SELECTORS.hints);
    if (!isShown(container)) return null;
    const hints = [...container.querySelectorAll('.hint')].map((h) => h.textContent);
    if (!hints.length) return null;
    return { hints, lengths: container.querySelector('.word-length')?.textContent ?? '' };
  }

  // --- Propositions automatiques ---

  function guess(word) {
    const input = document.querySelector(SELECTORS.chatInput);
    const form = document.querySelector(SELECTORS.chatForm);
    if (!input || !form || input.disabled) return false;
    input.value = word;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    form.requestSubmit();
    return true;
  }

  function scheduleGuess(r) {
    if (r.timer || prefs.skMode !== 'type' || r.guesses >= Number(prefs.skMaxGuesses)) return;
    r.timer = setTimeout(() => {
      r.timer = null;
      if (round !== r || prefs.skMode !== 'type' || !prefs.skEnabled || !r.pattern?.includes('_')) return;
      // Relu au dernier moment : la manche a pu se terminer pendant l'attente.
      const now = readHints();
      if (!now || `${now.lengths}|${now.hints.length}` !== r.key) return;
      const word = r.candidates.find((w) => !r.tried.has(w));
      if (!word || !guess(word)) return;
      r.tried.add(word);
      r.guesses += 1;
      r.hintsKey = null; // redemander des candidats sans ce mot
      refresh().catch(() => {});
    }, GameHelper.randomBetween(Number(prefs.skGuessMin), Number(prefs.skGuessMax)));
  }

  // --- Indice -> candidats ---

  function showResult(r, result) {
    if (!result || result.disabled) return GameHelper.badge.remove();
    if (!result.pattern) return GameHelper.badge.show(`🎨 ${result.reason}`, 'none');
    const shown = result.pattern.replace(/_/g, '·').toUpperCase();
    if (!result.pattern.includes('_')) return GameHelper.badge.show(`🎨 ${shown} ✔`);
    if (!result.candidates.length) return GameHelper.badge.show(`🎨 ${shown} — aucun mot connu`, 'none');
    const auto = prefs.skMode === 'type' ? ` · auto ${r.guesses}/${prefs.skMaxGuesses}` : '';
    GameHelper.badge.show(`🎨 ${shown} → ${result.candidates.join(' · ')}${auto}`, result.candidates.length <= 3 ? 'high' : 'low');
  }

  async function refresh() {
    const state = readHints();
    if (!state) {
      // Fin de manche : rien ne doit partir dans le chat ; la manche suivante repart de zéro.
      clearTimeout(round?.timer);
      if (round) round = { ...round, ended: true, timer: null };
      return GameHelper.badge.remove();
    }
    const key = `${state.lengths}|${state.hints.length}`;
    if (!round || round.ended || round.key !== key) round = { key, tried: new Set(), guesses: 0, candidates: [] };
    const r = round;
    const hintsKey = state.hints.join('|');
    if (r.hintsKey === hintsKey) return;
    r.hintsKey = hintsKey;
    const result = await rawSend('candidates', { hints: state.hints, lang: roomLang(), exclude: [...r.tried] });
    if (round !== r || r.hintsKey !== hintsKey) return;
    r.pattern = result?.pattern ?? null;
    r.candidates = result?.candidates ?? [];
    showResult(r, result);
    if (r.candidates.length) scheduleGuess(r);
  }

  // --- Apprentissage ---

  function learnDrawn() {
    const el = document.querySelector(SELECTORS.drawWord);
    const word = isShown(el) ? el.textContent.trim() : '';
    if (word && word !== lastDrawn) {
      lastDrawn = word;
      rawSend('learn-drawn', { word, lang: roomLang() }).catch(() => {});
    }
  }

  function learnFromChat(records) {
    if (!round?.pattern) return;
    for (const record of records) {
      for (const node of record.addedNodes) {
        const text = node.textContent ?? '';
        if (/['’»"]\s*!?\s*$/.test(text)) rawSend('learn-chat', { text, pattern: round.pattern, lang: roomLang() }).catch(() => {});
      }
    }
  }

  let timer = null;
  new MutationObserver((records) => {
    if (records.every(GameHelper.isOwnMutation)) return;
    learnFromChat(records.filter((r) => r.target.closest?.(SELECTORS.chatLines)));
    clearTimeout(timer);
    timer = setTimeout(() => {
      learnDrawn();
      refresh().catch((err) => console.warn('[game-helper:skribbl]', err));
    }, 150);
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();
