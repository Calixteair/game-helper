// Contexte PAGE (world: MAIN, document_start) : seul endroit qui voit le WebSocket natif de Kahoot.
// On écoute sans rien modifier, et on ne transmet au content script que des métadonnées utiles.
(() => {
  const TAG = 'kahoot-helper-page';
  // Copies de src/core/lib/text.js (UUID_RE) et src/games/kahoot/lib/challenge.js (QUIZ_ID_KEYS) : script MAIN, pas d'import.
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const ID_KEYS = ['quizId', 'kahootId', 'quizUuid'];
  const TITLE_KEYS = ['quizTitle', 'quizName'];
  const INDEX_KEYS = ['questionIndex', 'gameBlockIndex'];
  // Préfiltre : une trame qui ne mentionne aucune de ces clés n'est même pas parsée (keepalive, compteurs…).
  const INTERESTING_RE = new RegExp([...ID_KEYS, ...TITLE_KEYS, ...INDEX_KEYS, 'randomAnswers'].join('|'));
  const REPOST_AFTER_MS = 5000;
  const MAX_DEPTH = 8;
  const MAX_FRAME = 500_000;
  // On ne lit que les sockets de Kahoot, pas ceux d'éventuels scripts tiers de la page.
  const KAHOOT_WS_ORIGIN = 'wss://kahoot.it';
  const isKahootSocket = (origin) => origin === KAHOOT_WS_ORIGIN || (origin.startsWith('wss://') && origin.endsWith('.kahoot.it'));

  const post = (type, payload) => window.postMessage({ source: TAG, type, payload }, location.origin);

  // quizId / titre reviennent dans beaucoup de trames : on ne renvoie une même valeur qu'après un délai.
  const lastPosted = new Map();
  function postOnce(type, value, payload) {
    const previous = lastPosted.get(type);
    if (previous?.value === value && Date.now() - previous.at < REPOST_AFTER_MS) return;
    lastPosted.set(type, { value, at: Date.now() });
    post(type, payload);
  }

  function parseMaybeJson(value) {
    if (typeof value !== 'string' || value.length > MAX_FRAME || !/^\s*[[{]/.test(value)) return null;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }

  function reportFields(node) {
    for (const key of ID_KEYS) {
      const match = typeof node[key] === 'string' && node[key].match(UUID_RE);
      if (match) postOnce('quiz-id', match[0].toLowerCase(), { quizId: match[0].toLowerCase() });
    }
    // Trame de démarrage : l'hôte a-t-il activé le mélange des réponses ?
    if (typeof node.gameOptions?.randomAnswers === 'boolean') {
      postOnce('game-options', String(node.gameOptions.randomAnswers), { randomAnswers: node.gameOptions.randomAnswers });
    }
    for (const key of TITLE_KEYS) {
      if (typeof node[key] === 'string' && node[key].trim()) postOnce('quiz-title', node[key], { title: node[key] });
    }
  }

  function reportQuestion(node) {
    const key = INDEX_KEYS.find((k) => Number.isInteger(node[k]));
    if (!key) return;
    const choices = Array.isArray(node.choices) ? node.choices.map((c) => c?.answer ?? '') : undefined;
    const multi = Number.isInteger(node.numberOfAnswersAllowed) && node.numberOfAnswersAllowed > 1;
    post('question', { index: node[key], text: node.question ?? node.title ?? '', choices, multi });
  }

  function scan(node, depth = 0) {
    if (depth > MAX_DEPTH) return;
    const parsed = parseMaybeJson(node);
    if (parsed) return scan(parsed, depth + 1);
    if (!node || typeof node !== 'object') return;
    reportFields(node);
    reportQuestion(node);
    for (const value of Object.values(node)) scan(value, depth + 1);
  }

  const safeScan = (data) => {
    if (typeof data === 'string' && !INTERESTING_RE.test(data)) return;
    try {
      scan(data);
    } catch {
      // Ne jamais casser la page Kahoot à cause de l'extension.
    }
  };

  // --- WebSocket (CometD) : messages de la partie en direct ---
  const NativeWebSocket = window.WebSocket;
  window.WebSocket = new Proxy(NativeWebSocket, {
    construct(target, args, newTarget) {
      // newTarget : préserve les sous-classes (class X extends WebSocket).
      const socket = Reflect.construct(target, args, newTarget);
      socket.addEventListener('message', (event) => {
        if (isKahootSocket(event.origin)) safeScan(event.data);
      });
      return socket;
    },
  });

  // --- fetch / XHR : réponses REST (challenge, détails du quiz…) ---
  const isRest = (url) => /\/rest\//.test(String(url));

  const nativeFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await nativeFetch.apply(this, args);
    const url = args[0] instanceof Request ? args[0].url : args[0];
    if (isRest(url)) response.clone().text().then(safeScan, () => {});
    return response;
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (isRest(url)) {
      this.addEventListener('load', () => {
        if (this.responseType === '' || this.responseType === 'text') safeScan(this.responseText);
      });
    }
    return nativeOpen.call(this, method, url, ...rest);
  };
})();
