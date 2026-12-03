// Utilitaires texte purs : partagés par le service worker et les tests Node.

// Copie volontaire dans interceptor.js (script MAIN sans import) : garder les deux alignées.
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HTML_TAG_RE = /<\/?[a-z][^>]*>/gi;
const ENTITY_RE = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED_ENTITIES = { nbsp: ' ', lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeEntity(match, body) {
  if (body[0] !== '#') return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
}

/**
 * Texte brut de l'API Kahoot -> texte tel qu'affiché : retire les vraies balises (<b>, <sub>…),
 * PUIS décode les entités en une seule passe (« a &lt; b » reste « a < b »).
 */
export function cleanApiText(text) {
  return String(text ?? '').replace(HTML_TAG_RE, '').replace(ENTITY_RE, decodeEntity);
}

/** Forme stricte : seuls casse et espaces sont neutralisés. « k = -8 » ≠ « k = 8 ». */
export function strict(text) {
  return String(text ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

// L'API stocke « True / False », mais Kahoot les affiche dans la langue de l'interface.
const BOOLEAN_ALIASES = new Map([
  ...['true', 'vrai', 'verdadero', 'verdadeiro', 'wahr', 'vero', 'waar', 'prawda', 'sant'].map((w) => [w, 'true']),
  ...['false', 'faux', 'falso', 'falsch', 'onwaar', 'fałsz', 'usant'].map((w) => [w, 'false']),
]);

/** Forme stricte d'un CHOIX : comme strict(), avec Vrai/Faux ramenés à true/false. */
export function canonical(text) {
  const form = strict(text);
  return BOOLEAN_ALIASES.get(form) ?? form;
}

/**
 * Forme lâche (sans accents ni ponctuation) : utile pour retrouver une question,
 * mais ambiguë pour désigner une tuile (« -5 » et « 5 » se confondent).
 */
export function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Extrait le premier UUID d'une chaîne (ID brut ou URL Kahoot complète). */
export function extractUuid(input) {
  const match = String(input ?? '').match(UUID_RE);
  return match ? match[0].toLowerCase() : null;
}

/** Similarité de Jaccard sur les mots, entre 0 et 1, de deux textes déjà normalisés. */
export function similarity(a, b) {
  const wordsA = new Set(a.split(' ').filter(Boolean));
  const wordsB = new Set(b.split(' ').filter(Boolean));
  if (!wordsA.size || !wordsB.size) return 0;
  let shared = 0;
  for (const word of wordsA) if (wordsB.has(word)) shared += 1;
  return shared / (wordsA.size + wordsB.size - shared);
}

/** Nettoie (trim) puis tronque une chaîne non fiable venant de la page. */
export function clip(text, max = 500) {
  return String(text ?? '').trim().slice(0, max);
}
