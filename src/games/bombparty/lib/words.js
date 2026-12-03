// BombParty : choisir un mot du dictionnaire qui contient la syllabe demandée.
// Logique pure (aucune API navigateur) : testée sous Node, utilisée par le service worker.

/**
 * Forme de comparaison ET de frappe : minuscules, sans accents, ligatures éclatées (« Cœur » -> « coeur »).
 * Le jeu ramène lui-même tout mot à a-z : c'est la forme canonique, la plus sûre à taper.
 */
export function fold(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const RARE_MARKER = '#rare';
// Un mot rare se remarque et risque d'être absent du dictionnaire du jeu : fortement pénalisé.
const RARE_PENALTY = 4;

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

/** Nombre de lettres encore manquantes (alphabet bonus) que ce mot apporterait. */
function bonusScore(foldedWord, missing) {
  if (!missing.size) return 0;
  let score = 0;
  for (const letter of new Set(foldedWord)) if (missing.has(letter)) score += 1;
  return score;
}

/** Longueur « humaine » : ni mot de 2 lettres à chaque tour, ni mot de 20 lettres tapé en 2 s. */
const lengthPenalty = (length, { minLength, maxLength }) =>
  length < minLength ? minLength - length : length > maxLength ? length - maxLength : 0;

/**
 * @param dict     résultat de createDictionary
 * @param syllable syllabe affichée par le jeu
 * @param options  { exclude: Set<string> (mots déjà joués/refusés, forme fold), missing: string[] (lettres bonus),
 *                   minLength, maxLength, pool (tirage parmi les N meilleurs), random: () => [0,1) }
 * @returns { word, candidates } ; word = null si aucun mot ne convient
 */
export function findWord(dict, syllable, options = {}) {
  const { exclude = new Set(), missing = [], minLength = 4, maxLength = 11, pool = 25, random = Math.random } = options;
  const target = fold(syllable).trim();
  if (!target) return { word: null, candidates: 0 };
  const missingSet = new Set(missing.map(fold));
  const scored = [];
  for (let i = 0; i < dict.words.length; i += 1) {
    const folded = dict.folded[i];
    if (!folded.includes(target) || exclude.has(folded)) continue;
    const rarity = i >= dict.commonCount ? RARE_PENALTY : 0;
    const score = bonusScore(folded, missingSet) * 3 - lengthPenalty(folded.length, { minLength, maxLength }) - rarity;
    scored.push({ word: dict.words[i], score, rank: i });
  }
  if (!scored.length) return { word: null, candidates: 0 };
  // À score égal, le mot le plus courant d'abord (et non l'ordre alphabétique : tous les mots en « a… »).
  scored.sort((a, b) => b.score - a.score || a.rank - b.rank);
  const best = scored.slice(0, Math.min(pool, scored.length));
  return { word: best[Math.floor(random() * best.length)].word, candidates: scored.length };
}

/**
 * Plan de frappe humaine : pour chaque étape, le texte du champ et le délai avant de l'afficher.
 * Faute de frappe occasionnelle (lettre voisine), corrigée aussitôt par un retour arrière.
 * @param options { wpm, typoRate, random }
 */
export function typingPlan(word, { wpm = 70, typoRate = 0, random = Math.random } = {}) {
  const perChar = 60_000 / (Math.max(10, wpm) * 5); // 1 mot = 5 caractères
  const jitter = () => perChar * (0.6 + random() * 0.8);
  const steps = [];
  let typed = '';
  for (const char of word) {
    if (random() < typoRate) {
      steps.push({ value: typed + neighbour(char, random), delay: jitter() });
      steps.push({ value: typed, delay: jitter() * 1.5 }); // retour arrière
    }
    typed += char;
    steps.push({ value: typed, delay: jitter() });
  }
  return steps.map((s) => ({ ...s, delay: Math.round(s.delay) }));
}

const KEY_ROWS = ['azertyuiop', 'qsdfghjklm', 'wxcvbn'];

/** Lettre voisine sur un clavier AZERTY (faute de frappe plausible). */
function neighbour(char, random) {
  const lower = fold(char);
  for (const row of KEY_ROWS) {
    const i = row.indexOf(lower);
    if (i < 0) continue;
    const options = [row[i - 1], row[i + 1]].filter(Boolean);
    return options[Math.floor(random() * options.length)];
  }
  return 'e';
}
