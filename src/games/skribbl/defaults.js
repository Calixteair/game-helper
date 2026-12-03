// Réglages skribbl.io par défaut : source unique pour le service worker et le popup.
// (Le content script, qui ne peut pas importer de module, recopie les quelques clés qu'il lit.)
export const SK_DEFAULTS = Object.freeze({
  skEnabled: true,
  skMode: 'hint', // 'hint' : candidats affichés ; 'type' : propositions automatiques dans le chat
  skLang: 'auto', // 'auto' (langue du salon) | 'fr' | 'en'
  skMaxGuesses: 4, // par manche : le chat est visible de tous
  skGuessMin: 3000,
  skGuessMax: 7000,
});
