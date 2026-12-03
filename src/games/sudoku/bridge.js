// Monde PAGE de sudoku.com (document_start) : récupère la grille de DÉPART (« mission ») et les chiffres saisis,
// et les transmet au content script. Ne lit et ne transmet JAMAIS la « solution » que le site envoie aussi.
// Sources : réponse de l'API de niveau, sauvegarde localStorage « main_game », niveaux embarqués dans le bundle.
(() => {
  const EVENT = 'gh-sudoku';
  const MISSION_RE = /^[0-9]{81}$/;
  const post = (payload) => document.dispatchEvent(new CustomEvent(EVENT, { detail: JSON.stringify(payload) }));

  /** Ne garde que la grille de départ et les chiffres saisis — jamais la solution. */
  function relayGame(game) {
    if (!game || !MISSION_RE.test(String(game.mission ?? ''))) return;
    const values = Array.isArray(game.values) ? game.values.map((v) => Number(v?.val) || 0) : [];
    post({ mission: String(game.mission), values, id: game.id ?? null });
  }

  const safe = (fn) => (...args) => {
    try {
      fn(...args);
    } catch {
      // ne jamais casser la page
    }
  };

  // Sauvegarde de partie : écrite par le jeu à chaque coup.
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const result = setItem.apply(this, arguments); // mêmes erreurs que l'original (ex. argument manquant)
    if (key === 'main_game') safe(() => relayGame(JSON.parse(value)))();
    return result;
  };

  // Nouveau niveau : réponse de /api/v2/level/... ou /api/level/...
  const isLevelUrl = (url) => /\/api\/(v2\/)?level\//.test(String(url));
  const onLevel = safe((text) => {
    const json = JSON.parse(text);
    relayGame(json?.mission ? json : json?.data);
  });
  const nativeFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await nativeFetch.apply(this, args);
    safe(() => {
      const url = args[0] instanceof Request ? args[0].url : args[0];
      if (isLevelUrl(url)) response.clone().text().then(onLevel, () => {});
    })();
    return response;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    // responseText lu À L'INTÉRIEUR de safe : il lève une exception si responseType n'est pas texte.
    if (isLevelUrl(url)) this.addEventListener('load', safe(() => onLevel(this.responseText)));
    return open.call(this, method, url, ...rest);
  };

  /** Premier niveau d'un visiteur : embarqué dans le bundle (table id -> mission), aucune requête. */
  async function embeddedLevel() {
    const id = window.gameData?.content_id;
    const script = document.querySelector('script[src*="ref-game"]');
    if (!id || !script) return;
    const code = await nativeFetch(script.src).then((r) => r.text());
    const match = code.match(new RegExp(`id:${Number(id)},mission:"([0-9]{81})"`));
    if (match) post({ mission: match[1], values: [], id });
  }

  window.addEventListener('load', safe(() => {
    const saved = localStorage.getItem('main_game');
    if (saved) relayGame(JSON.parse(saved));
    else embeddedLevel().catch(() => {});
  }));
})();
