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

  let lastWsQuestion = null; // dernier événement « question » du WebSocket (fusionné par index)
  // Question en cours d'affichage : null tant qu'aucune tuile n'est visible.
  let current = null; // { key, index, retries }
  let lastUrl = null;
  let alive = true;

  // --- Communication avec le service worker ---

  // File d'envoi : le SW fait du lire-modifier-écrire sur l'état de l'onglet, l'ordre doit être garanti.
  let queue = Promise.resolve();
  function send(type, payload = {}) {
    const next = queue.then(() => rawSend(type, payload));
    queue = next.catch(() => null);
    return next;
  }

  async function rawSend(type, payload) {
    if (!alive) return null;
    try {
      const response = await chrome.runtime.sendMessage({ type, payload });
      if (!response?.ok) console.warn('[kahoot-helper]', type, response?.error);
      return response?.ok ? response.result : null;
    } catch (err) {
      // Seule une extension rechargée/désinstallée est définitive ; un SW tué en route ne l'est pas.
      if (!chrome.runtime?.id) {
        alive = false;
        console.warn('[kahoot-helper] extension rechargée : rechargez la page.');
      } else {
        console.warn('[kahoot-helper] échec transitoire :', err?.message);
      }
      return null;
    }
  }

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
    };
  }

  // --- Affichage ---

  function ensureStyle() {
    if (document.getElementById('kh-style')) return;
    const style = document.createElement('style');
    style.id = 'kh-style';
    style.textContent = `
      .kh-correct { outline: 6px solid #22c55e !important; outline-offset: -6px; box-shadow: 0 0 24px #22c55e !important; }
      #kh-badge { position: fixed; right: 12px; bottom: 12px; z-index: 2147483647; max-width: 320px;
        padding: 8px 12px; border-radius: 10px; font: 600 13px/1.4 system-ui, sans-serif;
        color: #fff; background: rgba(15, 23, 42, .88); pointer-events: none; }
      #kh-badge[data-level="low"] { background: rgba(180, 83, 9, .92); }
      #kh-badge[data-level="none"] { background: rgba(71, 85, 105, .9); }`;
    document.documentElement.append(style);
  }

  function showBadge(text, level) {
    ensureStyle();
    let badge = document.getElementById('kh-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'kh-badge';
      document.documentElement.append(badge);
    }
    badge.textContent = text;
    badge.dataset.level = level;
  }

  function clearHighlights() {
    document.querySelectorAll('.kh-correct').forEach((el) => el.classList.remove('kh-correct'));
  }

  function render(result, tiles) {
    clearHighlights();
    if (!result || result.disabled) return document.getElementById('kh-badge')?.remove();
    if (!result.answers.length) return showBadge(`Pas de réponse — ${result.reason ?? 'inconnue'}`, 'none');
    ensureStyle();
    result.answers.forEach((i) => tiles[i]?.classList.add('kh-correct'));
    const pct = Math.round(result.confidence * 100);
    showBadge(`✔ ${result.texts.join(' / ')} · ${result.sourceLabel} · ${pct} %`, result.reliable ? 'high' : 'low');
  }

  // --- Boucle principale ---

  /** Fin de question : l'événement WS de CETTE question est périmé, le badge aussi. */
  function onTilesGone() {
    if (current && lastWsQuestion?.index === current.index) lastWsQuestion = null;
    current = null;
    document.getElementById('kh-badge')?.remove();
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
    render(result, readAnswerTiles());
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
  const isOwnNode = (node) => typeof node?.id === 'string' && node.id.startsWith('kh-');
  const isOwnMutation = (r) => isOwnNode(r.target) || [...r.addedNodes, ...r.removedNodes].every(isOwnNode);
  new MutationObserver((records) => {
    if (!records.every(isOwnMutation)) scheduleScan();
  }).observe(document.documentElement, { childList: true, subtree: true });
  scheduleScan();
})();
