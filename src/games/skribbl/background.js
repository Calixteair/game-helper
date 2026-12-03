// Module skribbl.io (service worker) : candidats pour l'indice affiché, et mots appris au fil des parties.

import { candidates, parseHints, revealedWord } from './lib/pattern.js';
import { fold } from '../../core/lib/dictionary.js';
import { loadList, pickLang } from '../../core/dictionaries.js';
import { SK_DEFAULTS } from './defaults.js';

const MAX_LEARNED = 3000;
const MAX_HINTS = 40;
const MAX_EXCLUDED = 50;
const learnedKey = (lang) => `skLearned_${lang}`;

// Découpage courants / rares, calculé une fois par dictionnaire chargé.
const splits = new WeakMap();
function split(dict) {
  if (!dict) return [{ words: [] }, { words: [] }];
  if (!splits.has(dict)) {
    splits.set(dict, [{ words: dict.words.slice(0, dict.commonCount) }, { words: dict.words.slice(dict.commonCount) }]);
  }
  return splits.get(dict);
}

/** Sources par priorité : mots appris > liste Pictionary > mots courants > mots rares. */
async function sources(lang) {
  const [stored, pictionary, words] = await Promise.all([
    chrome.storage.local.get(learnedKey(lang)), loadList('pictionary', lang), loadList('words', lang),
  ]);
  return [{ words: stored[learnedKey(lang)] ?? [] }, pictionary ?? { words: [] }, ...split(words)];
}

const asHints = (hints) =>
  Array.isArray(hints) && hints.length <= MAX_HINTS ? hints.map((h) => String(h ?? '').slice(0, 2)) : null;

async function settings(roomLang) {
  const prefs = await chrome.storage.local.get(SK_DEFAULTS);
  return { prefs, lang: pickLang(roomLang, prefs.skLang) ?? 'en' };
}

async function onCandidates(payload) {
  const { prefs, lang } = await settings(payload.lang);
  if (!prefs.skEnabled) return { disabled: true };
  const parsed = parseHints(asHints(payload.hints));
  if (!parsed) return { pattern: null, candidates: [], lang, reason: 'mot caché ou indice illisible' };
  const exclude = Array.isArray(payload.exclude) ? payload.exclude.slice(0, MAX_EXCLUDED).map((w) => fold(String(w).slice(0, 40))) : [];
  const found = candidates(await sources(lang), parsed.pattern, { exclude: new Set(exclude), limit: 8 });
  return { pattern: parsed.pattern, known: parsed.known, candidates: found, lang };
}

async function remember(word, lang) {
  const key = learnedKey(lang);
  const learned = (await chrome.storage.local.get(key))[key] ?? [];
  if (learned.includes(word)) return { learned: false };
  // Le plus récent en tête : un mot déjà tombé a de bonnes chances de retomber dans la même salle.
  await chrome.storage.local.set({ [key]: [word, ...learned].slice(0, MAX_LEARNED) });
  return { learned: true, word };
}

/** Fin de manche : « The word was 'x' » dans le chat, retenu seulement s'il colle au motif joué. */
async function onLearnFromChat(payload) {
  const { lang } = await settings(payload.lang);
  const word = revealedWord(String(payload.text ?? '').slice(0, 200), String(payload.pattern ?? '').slice(0, MAX_HINTS) || null);
  return word ? remember(word, lang) : { learned: false };
}

/** Notre tour de dessiner : le mot nous est affiché, on le retient. */
async function onLearnDrawn(payload) {
  const { lang } = await settings(payload.lang);
  const word = String(payload.word ?? '').trim().toLowerCase();
  return /^[\p{L}][\p{L} '’-]{0,38}[\p{L}]$/u.test(word) ? remember(word, lang) : { learned: false };
}

export function createSkribblModule() {
  return {
    id: 'skribbl',
    frameUrl: /^https:\/\/skribbl\.io\//,
    handlers: { candidates: onCandidates, 'learn-chat': onLearnFromChat, 'learn-drawn': onLearnDrawn },
    popupHandlers: {},
    toggleMode: async () => {
      const { skMode = 'hint' } = await chrome.storage.local.get('skMode');
      await chrome.storage.local.set({ skMode: skMode === 'type' ? 'hint' : 'type' });
    },
  };
}
