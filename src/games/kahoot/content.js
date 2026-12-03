// Content script (monde isolé) : relaie les métadonnées de la page au service worker,
// lit les tuiles affichées et surligne la bonne réponse. Aucun accès réseau ici.
(() => {
  const PAGE_TAG = 'kahoot-helper-page';
  // Sites où ce script est injecté (manifest) : partie en direct (kahoot.it) et mode solo (create.kahoot.it).
  // Point de fragilité n°1 : si Kahoot change son front, c'est ici qu'on corrige.
  const SELECTORS = {
    answer: '[data-functional-selector^="answer-"]',
    title: '[data-functional-selector="block-title"], [data-functional-selector="question-title"]',
    counter: '[data-functional-selector="question-index-counter"]',
    // Texte réel d'un choix. Les tuiles classic n'en ont pas : leur innerText est un libellé de forme
    // pour lecteurs d'écran (« Triangle rouge »…), qu'il ne faut surtout pas prendre pour une réponse.
    choiceText: '[data-functional-selector^="question-choice-text-"]',
  };
  const ANSWER_ID_RE = /^answer-\d+$/;
  // Pages d'accueil / saisie du PIN : y revenir = nouvelle partie, on oublie l'état de la précédente.
  const HOME_PATHS = new Set(['/', '/join', '/pin']);
  const DEBOUNCE_MS = 150;
  const MAX_WAIT_MS = 500;
  const RETRY_DELAY_MS = 2000;
  const MAX_RETRIES = 2;

  // Réglages d'affichage / auto-clic, lus ici (rien de sensible : les clés IA restent dans le service worker).
  const CLICK_DEFAULTS = { mode: 'hint', clickMinConfidence: 0.8, clickDelayMin: 800, clickDelayMax: 2500 };
  const SUBMIT_RE = /^(envoyer|submit|valider|soumettre)$/i;
  // Les tuiles apparaissent désactivées pendant l'intro de la question : on attend qu'elles s'activent.
  const ENABLE_POLL_MS = 150;
  const ENABLE_WAIT_MAX_MS = 15_000;
  const prefs = GameHelper.watchPrefs(CLICK_DEFAULTS);

  let lastWsQuestion = null; // dernier événement « question » du WebSocket (fusionné par index)
  // Question en cours d'affichage : null tant qu'aucune tuile n'est visible.
  let current = null; // { key, index, retries }
  let lastUrl = null;

  // --- Communication avec le service worker (file ordonnée : voir core/content/kit.js) ---

  const { send, rawSend } = GameHelper.createMessenger('kahoot');

  // --- Messages venant de interceptor.js (monde MAIN) ---

  window.addEventListener('message', (event) => {
    const fromKahoot = event.origin === 'https://kahoot.it' || event.origin === 'https://create.kahoot.it';
    if (!fromKahoot || event.source !== window || event.origin !== location.origin) return;
    const { source, type, payload } = event.data ?? {};
    if (source !== PAGE_TAG || !payload || typeof payload !== 'object') return;
    console.debug('[kahoot-helper] page →', type, payload);
    if (type === 'question') {
      lastWsQuestion = mergeWsQuestion(lastWsQuestion, payload);
      scheduleScan();
    } else if (type === 'quiz-id' || type === 'quiz-title' || type === 'game-options') {
      send(type, payload);
    }
  });

  /** Plusieurs messages pour la même question (get ready, start…) : on garde les champs déjà connus. */
  function mergeWsQuestion(previous, next) {
    if (!previous || previous.index !== next.index) return { ...next };
    return {
      index: next.index,
      text: next.text || previous.text,
      choices: next.choices?.some(Boolean) ? next.choices : previous.choices,
      multi: next.multi || previous.multi,
    };
  }

  // --- Détection dans l'URL (challenge / lien direct vers un quiz / retour à l'accueil) ---

  function inspectUrl() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    const url = new URL(location.href);
    if (HOME_PATHS.has(url.pathname.replace(/\/+$/, '') || '/')) {
      lastWsQuestion = null;
      send('reset');
    }
    const quizId = url.searchParams.get('quizId') ?? url.searchParams.get('quiz-id') ?? url.searchParams.get('kahootId');
    if (quizId) send('quiz-id', { quizId });
    const challenge = url.searchParams.get('challenge-id') ?? url.pathname.match(/\/challenge\/([\w-]+)/)?.[1];
    if (challenge) send('challenge', { ref: challenge });
  }

  // --- Lecture du DOM ---

  function readAnswerTiles() {
    return [...document.querySelectorAll(SELECTORS.answer)].filter((el) =>
      ANSWER_ID_RE.test(el.getAttribute('data-functional-selector')),
    );
  }

  function readCounterIndex() {
    const text = document.querySelector(SELECTORS.counter)?.textContent ?? '';
    const match = text.match(/(\d+)\s*(?:\/|of|sur|de)\s*\d+/i);
    return match ? Number(match[1]) - 1 : undefined;
  }

  function buildProbe(tiles) {
    const ws = lastWsQuestion ?? {};
    const domText = document.querySelector(SELECTORS.title)?.innerText?.trim();
    const domChoices = tiles.map((el) => el.querySelector(SELECTORS.choiceText)?.innerText.trim() ?? '');
    return {
      index: Number.isInteger(ws.index) ? ws.index : readCounterIndex(),
      text: domText || ws.text || '',
      choices: domChoices.some(Boolean) ? domChoices : ws.choices ?? domChoices,
      multi: ws.multi === true,
    };
  }

  // --- Affichage ---

  const HIGHLIGHT_CSS = '.kh-correct { outline: 6px solid #22c55e !important; outline-offset: -6px; box-shadow: 0 0 24px #22c55e !important; }';
  const showBadge = (text, level) => GameHelper.badge.show(text, level);

  function clearHighlights() {
    document.querySelectorAll('.kh-correct').forEach((el) => el.classList.remove('kh-correct'));
  }

  function render(result, tiles, note = '') {
    clearHighlights();
    if (!result || result.disabled) return GameHelper.badge.remove();
    if (!result.answers.length) return showBadge(`Pas de réponse — ${result.reason ?? 'inconnue'}`, 'none');
    GameHelper.addStyle('kahoot-style', HIGHLIGHT_CSS);
    result.answers.forEach((i) => tiles[i]?.classList.add('kh-correct'));
    const pct = Math.round(result.confidence * 100);
    showBadge(`✔ ${result.texts.join(' / ')} · ${result.sourceLabel} · ${pct} %${note}`, result.reliable ? 'high' : 'low');
  }

  // --- Auto-clic ---

  function randomDelay() {
    const min = Math.max(0, Number(prefs.clickDelayMin) || 0);
    return GameHelper.randomBetween(min, Math.max(min, Number(prefs.clickDelayMax) || min));
  }

  /** Centre d'un élément dans le viewport (coordonnées CSS attendues par Input.dispatchMouseEvent). */
  function centerOf(element) {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const rect = element.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  }

  /**
   * Vrai clic (isTrusted) via le service worker et le débogueur de Chrome : Kahoot rejette element.click().
   * Hors file d'envoi : un clic ne touche pas à l'état d'onglet et ne doit pas attendre une IA lente.
   */
  async function trustedClick(elements) {
    const result = await rawSend('trusted-click', { points: elements.map(centerOf) });
    if (!result?.clicked) console.warn('[kahoot-helper] auto-clic impossible', result);
    return Boolean(result?.clicked);
  }

  /** Sélection multiple : les tuiles cochées, il faut encore valider. */
  function submitIfNeeded() {
    const button = [...document.querySelectorAll('button')].find((b) => !b.disabled && SUBMIT_RE.test(b.innerText.trim()));
    if (button) trustedClick([button]).catch(() => {});
  }

  /**
   * Clique la (les) bonne(s) tuile(s) après un délai aléatoire, une seule fois par question, et seulement
   * au-dessus du seuil de confiance (par défaut 80 % : jamais une réponse devinée par l'IA).
   * @returns le délai choisi, ou 0 si aucun clic n'est prévu
   */
  function scheduleAutoClick(question, result) {
    if (prefs.mode !== 'click' || question.clickScheduled || !result?.answers?.length) return 0;
    if (result.confidence < Number(prefs.clickMinConfidence)) return 0;
    question.clickScheduled = true;
    // Attache le débogueur tout de suite : son bandeau décale la page, mieux vaut avant de viser.
    rawSend('prepare-click').catch(() => {});
    const delay = randomDelay();
    setTimeout(() => clickWhenEnabled(question, result.answers, Date.now() + ENABLE_WAIT_MAX_MS), delay);
    return delay;
  }

  function clickWhenEnabled(question, answers, deadline) {
    if (current !== question) return; // la question a changé entre-temps : surtout ne pas cliquer
    const targets = answers.map((i) => readAnswerTiles()[i]).filter(Boolean);
    if (targets.length !== answers.length) return;
    if (targets.some((tile) => tile.disabled)) {
      if (Date.now() < deadline) setTimeout(() => clickWhenEnabled(question, answers, deadline), ENABLE_POLL_MS);
      return;
    }
    console.debug('[kahoot-helper] auto-clic', answers);
    trustedClick(targets)
      .then((ok) => {
        if (ok) setTimeout(submitIfNeeded, 300);
        else showBadge('Auto-clic impossible (débogueur refusé ou indisponible) : clique toi-même', 'low');
      })
      .catch(() => {});
  }

  // --- Boucle principale ---

  /** Fin de question : l'événement WS de CETTE question est périmé, le badge aussi. */
  function onTilesGone() {
    if (current && lastWsQuestion?.index === current.index) lastWsQuestion = null;
    current = null;
    GameHelper.badge.remove();
  }

  /** Échec (réseau, SW redémarré, ID saisi entre-temps) : on retente la même question, sans boucle. */
  function scheduleRetry(question) {
    if (question.retries >= MAX_RETRIES) return;
    question.retries += 1;
    setTimeout(() => {
      if (current !== question) return;
      question.key = null; // force le renvoi au prochain scan
      scheduleScan();
    }, RETRY_DELAY_MS);
  }

  async function scan() {
    inspectUrl();
    const tiles = readAnswerTiles();
    if (!tiles.length) return onTilesGone();
    const probe = buildProbe(tiles);
    const key = JSON.stringify(probe);
    if (current?.key === key) return;
    // Même question renvoyée (relance) : on garde son compteur ; sinon nouvelle question.
    if (!current || current.index !== probe.index || current.key !== null) current = { key, index: probe.index, retries: 0 };
    current.key = key;
    const question = current;
    const result = await send('question', probe);
    if (current !== question || question.key !== key) return;
    const delay = scheduleAutoClick(question, result);
    render(result, readAnswerTiles(), delay ? ` · clic auto dans ${(delay / 1000).toFixed(1)} s` : '');
    if (!result?.disabled && (!result || result.source === 'none')) scheduleRetry(question);
  }

  // Debounce borné : des mutations continues ne repoussent pas le scan au-delà de MAX_WAIT_MS.
  let scanTimer = null;
  let firstRequestAt = 0;
  function scheduleScan() {
    const now = Date.now();
    if (!scanTimer) firstRequestAt = now;
    clearTimeout(scanTimer);
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, firstRequestAt + MAX_WAIT_MS - now));
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan().catch((err) => console.warn('[kahoot-helper]', err));
    }, wait);
  }

  // Nos propres ajouts (badge, style) ne doivent pas relancer de scan.
  new MutationObserver((records) => {
    if (!records.every(GameHelper.isOwnMutation)) scheduleScan();
  }).observe(document.documentElement, { childList: true, subtree: true });
  scheduleScan();
})();
