// Monde PAGE de play2048.co (document_start) : l'état de partie est dans localStorage, obfusqué
// (clé hachée ; valeur = XOR avec une chaîne fixe, puis base64 au padding tronqué — relevé dans le code du site).
// On décode chaque écriture (et l'existant au chargement) et on relaie le plateau au content script.
(() => {
  const EVENT = 'gh-2048';
  const XOR = new TextEncoder().encode('dGhlIGJyb3duIGZveCBqdW1wcyBvdmVyIHRoZSBsYXp5IGRvZw==');
  const PADS = ['', '=', '=='];

  /** Inverse de l'encodage du site (voir Cm / om dans son bundle). Lève une erreur si ce n'est pas son format. */
  function decode(value) {
    const s = String(value);
    const strip = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
    const binary = atob(s.slice(0, s.length - strip) + PADS[(strip + 1) % 3]);
    const bytes = Uint8Array.from(binary, (c, i) => c.charCodeAt(0) ^ XOR[i % XOR.length]);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  /** board[ligne][colonne] = { value, position:{x,y} } | null  ->  grille 4×4 de valeurs. */
  function toGrid(state) {
    const board = state?.board;
    if (!Array.isArray(board) || board.length !== 4) return null;
    const tiles = board.flat().filter((t) => t && typeof t === 'object');
    // On parcourt les 16 positions FIXES et on y cherche la tuile : aucune donnée du stockage ne sert d'index.
    return [0, 1, 2, 3].map((y) => [0, 1, 2, 3].map((x) => {
      const tile = tiles.find((t) => t.position?.x === x && t.position?.y === y);
      return tile ? Number(tile.value) || 0 : 0;
    }));
  }

  function relay(value) {
    try {
      const state = decode(value);
      const grid = toGrid(state);
      if (grid) document.dispatchEvent(new CustomEvent(EVENT, { detail: JSON.stringify({ grid, over: state.state === 'over' }) }));
    } catch {
      // autre clé (scores, réglages…) ou format différent : ignorée
    }
  }

  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const result = setItem.apply(this, arguments); // mêmes erreurs que l'original (ex. argument manquant)
    if (this === window.localStorage) relay(value);
    return result;
  };
  window.addEventListener('load', () => {
    for (let i = 0; i < localStorage.length; i += 1) relay(localStorage.getItem(localStorage.key(i)));
  });
})();
