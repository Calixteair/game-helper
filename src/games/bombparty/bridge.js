// Monde PAGE de l'iframe BombParty (phoenix.jklm.fun) : s'abonne au socket du jeu et relaie au content
// script ce qu'il faut savoir. Lecture seule : n'émet jamais rien sur le socket.
// Variables globales du jeu utilisées : socket, milestone, selfPeerId, rules.
(() => {
  const EVENT = 'gh-bombparty';
  const WAIT_MS = 300;
  // Surtout PAS window.postMessage : game.js fait « parentWindow = event.source » sur tout message reçu, ce qui
  // détournerait vers l'iframe tous les messages du jeu à sa page (focus, chat, « déconnecté »).
  // Un événement DOM traverse les deux mondes (page / content script) sans toucher à ce canal.
  const post = (type, payload) =>
    document.dispatchEvent(new CustomEvent(EVENT, { detail: JSON.stringify({ type, payload }) }));

  // Les « let/const » de premier niveau des scripts du jeu sont des liaisons globales, pas des propriétés de window.
  const game = () => {
    try {
      // eslint-disable-next-line no-undef
      return { socket, milestone, selfPeerId, rules };
    } catch {
      return null; // pas encore déclarées
    }
  };

  function missingBonusLetters(state) {
    const self = state.milestone?.playerStatesByPeerId?.[state.selfPeerId];
    return Object.entries(self?.bonusLetters ?? {}).filter(([, n]) => n > 0).map(([letter]) => letter);
  }

  function postTurn(state, playerPeerId, syllable) {
    post('turn', {
      selfTurn: playerPeerId === state.selfPeerId,
      syllable: String(syllable ?? ''),
      lang: String(state.rules?.dictionaryId?.value ?? ''),
      missing: missingBonusLetters(state),
    });
  }

  function subscribe(state) {
    const { socket } = state;
    socket.on('nextTurn', (playerPeerId, syllable) => postTurn(game() ?? state, playerPeerId, syllable));
    socket.on('correctWord', ({ playerPeerId }) => {
      const current = game() ?? state;
      const word = current.milestone?.playerStatesByPeerId?.[playerPeerId]?.word;
      if (word) post('used', { word: String(word), self: playerPeerId === current.selfPeerId });
    });
    socket.on('failWord', (playerPeerId, reason) => {
      if (playerPeerId === (game() ?? state).selfPeerId) post('fail', { reason: String(reason) });
    });
    socket.on('setMilestone', (milestone) => {
      post('milestone', { name: String(milestone?.name ?? '') });
      // Début de manche : le premier tour n'arrive que par ce jalon (pas de nextTurn), il peut être le nôtre.
      if (milestone?.name === 'round' && milestone.currentPlayerPeerId != null) {
        postTurn(game() ?? state, milestone.currentPlayerPeerId, milestone.syllable);
      }
    });
    // Arrivée en cours de partie : c'est peut-être déjà notre tour.
    const m = state.milestone;
    if (m?.name === 'round' && m.currentPlayerPeerId != null) postTurn(state, m.currentPlayerPeerId, m.syllable);
  }

  const timer = setInterval(() => {
    const state = game();
    if (!state?.socket?.on || state.selfPeerId == null) return;
    clearInterval(timer);
    subscribe(state);
  }, WAIT_MS);
})();
