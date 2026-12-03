// Dictionnaires de mots partagés par les jeux (BombParty, skribbl…). Logique pure, testée sous Node.

/**
 * Forme de comparaison ET de frappe : minuscules, sans accents, ligatures éclatées (« Cœur » -> « coeur »).
 * Les jeux de mots ramènent eux-mêmes tout mot à a-z : c'est la forme canonique, la plus sûre à taper.
 */
export function fold(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

const RARE_MARKER = '#rare';

/**
 * Dictionnaire (fichiers data/words-<langue>.txt) : mots courants par fréquence décroissante, une ligne « #rare »,
 * puis les autres. Sans marqueur, tous les mots sont considérés courants. L'index d'un mot = sa rareté.
 */
export function createDictionary(text) {
  const lines = String(text).split('\n').map((w) => w.trim()).filter(Boolean);
  const marker = lines.indexOf(RARE_MARKER);
  const words = marker < 0 ? lines : [...lines.slice(0, marker), ...lines.slice(marker + 1)];
  return { words, folded: words.map(fold), commonCount: marker < 0 ? words.length : marker };
}
