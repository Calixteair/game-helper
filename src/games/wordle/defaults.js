// Réglages Wordle / SUTOM par défaut : source unique pour le service worker et le popup.
export const WD_DEFAULTS = Object.freeze({
  wdEnabled: true,
  wdMode: 'hint', // 'hint' : meilleur mot affiché ; 'type' : tapé et validé automatiquement
  wdDelayMin: 1500, // réflexion avant de taper (ms)
  wdDelayMax: 4000,
});
