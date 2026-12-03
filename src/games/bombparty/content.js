// Content script BombParty (iframe du jeu, monde isolé) : propose un mot à notre tour, et le tape à rythme humain
// en mode « frappe auto ». Le jeu n'exige pas d'événements isTrusted : remplir le champ + événement « input »
// + soumission du formulaire suffit (c'est exactement ce que fait le jeu lui-même).
(() => {
  const EVENT = 'gh-bombparty'; // émis par bridge.js (voir pourquoi pas postMessage là-bas)
  const DEFAULTS = { bpEnabled: true, bpMode: 'hint', bpReactionMin: 500, bpReactionMax: 1300 };
  // Mots refusés d'affilée avant d'abandonner le tour (évite une rafale suspecte).
  const MAX_ATTEMPTS = 4;
  const MAX_USED = 5000;
  const MAX_WORD = 40;

  const prefs = GameHelper.watchPrefs(DEFAULTS);
  const { rawSend } = GameHelper.createMessenger('bombparty');
  const usedWords = new Set();
  let turn = null; // tour en cours (le nôtre), ou null

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Une tentative (run) reste valide tant que c'est le même tour, la même tentative, et que l'auto est voulu.
  const isCurrent = (t, run) => turn === t && t.run === run;
  const mayType = (t, run) => isCurrent(t, run) && prefs.bpEnabled && prefs.bpMode === 'type';

  const remember = (word) => {
    if (typeof word === 'string' && word.length <= MAX_WORD && usedWords.size < MAX_USED) usedWords.add(word);
  };

  // --- Frappe ---

  function setValue(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true })); // le jeu diffuse la frappe aux autres joueurs
  }

  async function typeWord(t, run, word, plan) {
    const input = document.querySelector('.selfTurn input');
    const form = document.querySelector('.selfTurn form');
    if (!input || !form) return;
    await sleep(GameHelper.randomBetween(Number(prefs.bpReactionMin), Number(prefs.bpReactionMax)));
    for (const step of plan) {
      await sleep(step.delay);
      // Vérifié APRÈS l'attente : tour terminé, raccourci, module désactivé → plus une seule lettre.
      if (!mayType(t, run)) return;
      setValue(input, step.value);
    }
    if (!mayType(t, run)) return;
    remember(word); // exclu pour le reste de la partie, même si le serveur ne nous renvoie pas setPlayerWord
    form.requestSubmit();
  }

  // --- Proposition ---

  async function propose(t) {
    t.run += 1;
    const run = t.run;
    const result = await rawSend('find', {
      syllable: t.syllable, lang: t.lang, missing: t.missing, exclude: [...t.tried, ...usedWords],
    });
    if (!isCurrent(t, run)) return;
    if (!result || result.disabled) return GameHelper.badge.remove();
    const label = `💣 ${t.syllable.toUpperCase()}`;
    if (!result.word) return GameHelper.badge.show(`${label} — ${result.reason}`, 'none');
    t.tried.add(result.word);
    const auto = prefs.bpMode === 'type';
    GameHelper.badge.show(`${label} → ${result.word}  (${result.candidates} mots, ${result.lang})${auto ? ' · frappe auto' : ''}`);
    if (auto) await typeWord(t, run, result.word, result.plan);
  }

  // --- Événements relayés par bridge.js ---

  const asText = (value, max) => String(value ?? '').slice(0, max);

  const handlers = {
    turn: (p) => {
      if (!p.selfTurn) {
        turn = null;
        return GameHelper.badge.remove();
      }
      const missing = Array.isArray(p.missing) ? p.missing.slice(0, 30).map((l) => asText(l, 1)) : [];
      turn = { syllable: asText(p.syllable, 12), lang: asText(p.lang, 12), missing, tried: new Set(), run: 0 };
      propose(turn).catch((err) => console.warn('[game-helper:bombparty]', err));
    },
    used: (p) => remember(p.word),
    // Mot refusé (déjà joué, absent du dictionnaire du jeu) : un autre, dans la limite du raisonnable.
    fail: () => {
      const t = turn;
      if (t && t.tried.size < MAX_ATTEMPTS) propose(t).catch(() => {});
    },
    milestone: (p) => {
      if (p.name !== 'seating') return;
      usedWords.clear();
      turn = null;
      GameHelper.badge.remove();
    },
  };

  document.addEventListener(EVENT, (event) => {
    let message;
    try {
      message = JSON.parse(String(event.detail));
    } catch {
      return;
    }
    const { type, payload } = message ?? {};
    if (!payload || typeof payload !== 'object' || !Object.hasOwn(handlers, type)) return;
    handlers[type](payload);
  });
})();
