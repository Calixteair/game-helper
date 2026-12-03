// Réglages BombParty par défaut : source unique pour le service worker et le popup.
// (Le content script, qui ne peut pas importer de module, recopie les quelques clés qu'il lit.)
export const BP_DEFAULTS = Object.freeze({
  bpEnabled: true,
  bpMode: 'hint', // 'hint' : le mot s'affiche ; 'type' : frappe auto
  bpLang: 'auto', // 'auto' (langue du salon) | 'fr' | 'en'
  bpWpm: 80,
  bpTypoRate: 0.03,
  bpReactionMin: 500,
  bpReactionMax: 1300,
  bpMinLength: 4,
  bpMaxLength: 11,
  bpPreferBonus: true,
});
