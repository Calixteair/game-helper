// Construit data/words-<lang>.txt à partir de listes libres (MIT), de façon reproductible.
// Usage : node scripts/build-dictionaries.mjs
// Format de sortie : un mot par ligne, minuscules, accents conservés ; d'abord les mots COURANTS par fréquence
// d'usage décroissante, puis une ligne « #rare », puis les autres (alphabétique). Un mot courant passe pour
// humain et a plus de chances d'être dans le dictionnaire du jeu.

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(import.meta.dirname, '..', 'data');
// Commits figés : un rebuild donne exactement les mêmes listes.
// Fréquences : hermitdave/FrequencyWords (sous-titres OpenSubtitles 2018), contenu CC BY-SA 4.0.
const FREQUENCY = { repo: 'hermitdave/FrequencyWords', ref: '525f9b560de45753a5ea01069454e72e9aa541c6' };
const SOURCES = {
  fr: { repo: 'words/an-array-of-french-words', ref: '24a6b29562cd0f8c4090262dbe303413f68aafe9' },
  en: { repo: 'words/an-array-of-english-words', ref: 'b96df7dc26aeb6366c7adad42cb98e6933bddd89' },
};
// Lettres seulement (accents compris), 2 à 30 caractères : ni tiret ni apostrophe (« a-t-il »), risqués à la saisie.
const WORD_RE = /^\p{L}{2,30}$/u;

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function fetchFrequencyRanks(lang) {
  const url = `https://raw.githubusercontent.com/${FREQUENCY.repo}/${FREQUENCY.ref}/content/2018/${lang}/${lang}_50k.txt`;
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const ranks = new Map();
  for (const line of (await res.text()).split('\n')) {
    const word = line.split(' ')[0]?.trim().toLowerCase();
    if (word && !ranks.has(word)) ranks.set(word, ranks.size);
  }
  return ranks;
}

async function build(lang, { repo, ref }) {
  const [words, ranks] = await Promise.all([fetchJson(`https://raw.githubusercontent.com/${repo}/${ref}/index.json`), fetchFrequencyRanks(lang)]);
  const clean = [...new Set(words.map((w) => String(w).trim().toLowerCase()).filter((w) => WORD_RE.test(w)))];
  // Seuls les mots du dictionnaire MIT sont gardés : la liste de fréquences contient noms propres et fautes.
  const common = clean.filter((w) => ranks.has(w)).sort((a, b) => ranks.get(a) - ranks.get(b));
  const rare = clean.filter((w) => !ranks.has(w)).sort();
  writeFileSync(resolve(OUT, `words-${lang}.txt`), `${[...common, '#rare', ...rare].join('\n')}\n`);
  console.log(`${lang} : ${clean.length} mots dont ${common.length} courants (${repo}@${ref.slice(0, 7)})`);
}

mkdirSync(OUT, { recursive: true });
for (const [lang, source] of Object.entries(SOURCES)) await build(lang, source);
