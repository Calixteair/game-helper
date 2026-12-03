// Content script Wordle (NYT) / SUTOM : lit les couleurs de la grille, demande le meilleur coup, l'affiche, et en
// mode auto le tape. Solveur honnête : ne lit JAMAIS le mot du jour (que les deux sites exposent côté client).
(() => {
  const DEFAULTS = { wdEnabled: true, wdMode: 'hint', wdDelayMin: 1500, wdDelayMax: 4000 };
  const prefs = GameHelper.watchPrefs(DEFAULTS);
  const { rawSend } = GameHelper.createMessenger('wordle');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // --- Adaptateurs : lire la grille, taper un mot ---

  const SUTOM_CLASSES = { 'bien-place': '2', 'mal-place': '1', 'non-trouve': '0' };
  const sutom = {
    site: 'sutom',
    read() {
      const rows = [...document.querySelectorAll('#grille table tr')];
      if (!rows.length) return null;
      const cells = (tr) => [...tr.querySelectorAll('td')];
      const length = cells(rows[0]).length;
      const history = [];
      let current = null;
      for (const tr of rows) {
        const tds = cells(tr);
        const colors = tds.map((td) => Object.keys(SUTOM_CLASSES).find((c) => td.classList.contains(c)));
        if (colors.every(Boolean)) {
          history.push({ guess: tds.map((td) => td.textContent.trim()).join('').toLowerCase(), pattern: colors.map((c) => SUTOM_CLASSES[c]).join('') });
        } else {
          current = tds;
          break;
        }
      }
      const first = cells(rows[0])[0]?.textContent.trim() ?? '';
      const revealing = Boolean(current?.some((td) => td.classList.contains('resultat')));
      return { length, first, history, busy: revealing || this.playerTyping(current, first, history), finished: !current };
    },
    /**
     * Ligne en cours « au repos » : première lettre, puis « . » ou les lettres bien placées que le jeu recopie.
     * Toute autre lettre = le joueur est en train de taper : on n'écrit pas par-dessus.
     */
    playerTyping(current, first, history) {
      if (!current) return false;
      const known = (i) => history.find((h) => h.pattern[i] === '2')?.guess[i]?.toUpperCase();
      return current.some((td, i) => {
        const text = td.textContent.trim().toUpperCase();
        return i === 0 ? text !== first.toUpperCase() : text !== '.' && text !== '' && text !== known(i);
      });
    },
    async type(word) {
      for (const letter of word.toUpperCase()) {
        document.dispatchEvent(new KeyboardEvent('keypress', { key: letter, bubbles: true }));
        await sleep(GameHelper.randomBetween(90, 220));
      }
      document.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true }));
    },
    async accepted(length, first) {
      if (this.cache?.key === `${length}.${first}`) return this.cache.words;
      const res = await fetch(`/js/mots/listeMotsProposables.${length}.${first.toUpperCase()}.js`).catch(() => null);
      const text = res?.ok ? await res.text() : '';
      const words = [...text.matchAll(/"([A-Z]+)"/g)].map((m) => m[1]);
      this.cache = { key: `${length}.${first}`, words };
      return words;
    },
  };

  const NYT_STATES = { correct: '2', present: '1', absent: '0' };
  const nyt = {
    site: 'nyt',
    read() {
      const rows = [...document.querySelectorAll('[role="group"][aria-label^="Row"]')];
      if (!rows.length) return null;
      const tiles = (row) => [...row.querySelectorAll('[data-testid="tile"]')];
      const history = [];
      let busy = false;
      let finished = true;
      for (const row of rows) {
        const ts = tiles(row);
        if (ts.some((t) => (t.dataset.animation ?? 'idle') !== 'idle' || t.dataset.state === 'tbd')) busy = true;
        if (ts.every((t) => Object.hasOwn(NYT_STATES, t.dataset.state))) {
          history.push({ guess: ts.map((t) => t.textContent.trim()).join('').toLowerCase(), pattern: ts.map((t) => NYT_STATES[t.dataset.state]).join('') });
        } else {
          finished = false;
          break;
        }
      }
      // Modale ouverte (accueil, cookies) : le jeu ignore la saisie, on attend.
      if (document.querySelector('[data-testid="game-wrapper"][inert], dialog[open], [aria-modal="true"]')) busy = true;
      return { length: tiles(rows[0]).length, first: '', history, busy, finished };
    },
    async type(word) {
      for (const letter of word) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: letter, bubbles: true }));
        await sleep(GameHelper.randomBetween(90, 220));
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    },
  };

  const adapter = location.hostname === 'sutom.nocle.fr' ? sutom : nyt;

  // --- Boucle ---

  let lastKey = null;
  let typingFor = null; // historique (clé) pour lequel une frappe est déjà prévue

  async function refresh() {
    const state = adapter.read();
    if (!state || state.busy) return;
    const solved = /^2+$/.test(state.history.at(-1)?.pattern ?? '');
    if (solved || state.finished) {
      lastKey = null;
      return GameHelper.badge.show(solved ? `🟩 Trouvé en ${state.history.length} coup(s)` : '🟥 Partie terminée', solved ? 'high' : 'none');
    }
    const key = JSON.stringify(state.history);
    if (key === lastKey) return;
    lastKey = key;
    const accepted = adapter === sutom ? await adapter.accepted(state.length, state.first) : undefined;
    const move = await rawSend('suggest', { site: adapter.site, length: state.length, first: state.first, history: state.history, accepted });
    if (lastKey !== key) return;
    if (!move || move.disabled) return GameHelper.badge.remove();
    if (!move.guess) return GameHelper.badge.show(`🟨 ${move.reason}`, 'none');
    const others = move.top.filter((w) => w !== move.guess).slice(0, 3);
    GameHelper.badge.show(`🟩 Essai ${state.history.length + 1} → ${move.guess.toUpperCase()}  (${move.remaining} mot(s) possible(s)${others.length ? ` : ${others.join(', ')}` : ''})`, move.remaining <= 3 ? 'high' : 'low');
    if (prefs.wdMode === 'type') autoType(key, move.guess).catch((err) => console.warn('[game-helper:wordle]', err));
  }

  async function autoType(key, guess) {
    if (typingFor === key) return;
    typingFor = key;
    await sleep(GameHelper.randomBetween(Number(prefs.wdDelayMin), Number(prefs.wdDelayMax)));
    const state = adapter.read();
    // Toujours la même grille, rien en cours, toujours en mode auto : sinon on ne tape rien (et on pourra retenter).
    if (!state || state.busy || JSON.stringify(state.history) !== key || prefs.wdMode !== 'type' || !prefs.wdEnabled) {
      typingFor = null;
      lastKey = null;
      return;
    }
    await adapter.type(guess);
  }

  let timer = null;
  new MutationObserver((records) => {
    if (records.every(GameHelper.isOwnMutation)) return;
    clearTimeout(timer);
    timer = setTimeout(() => refresh().catch((err) => console.warn('[game-helper:wordle]', err)), 300);
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-state', 'data-animation'] });
  setTimeout(() => refresh().catch(() => {}), 500);
})();
