// Réglages Sudoku par défaut : source unique pour le service worker et le popup.
export const SD_DEFAULTS = Object.freeze({
  sdEnabled: true,
  sdMode: 'hint', // 'hint' : prochain coup surligné ; 'type' : joué automatiquement
  sdDelayMin: 1500,
  sdDelayMax: 4000,
});
