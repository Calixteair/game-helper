// Module BombParty (service worker) : charge le dictionnaire de la langue du salon et choisit un mot.

import { findWord, fold, typingPlan } from './lib/words.js';
import { loadList, pickLang } from '../../core/dictionaries.js';
import { BP_DEFAULTS } from './defaults.js';

const MAX_EXCLUDED = 5000;
const MAX_SYLLABLE = 12;

const sanitizeList = (list, max, size) =>
  Array.isArray(list) ? list.slice(0, max).map((x) => String(x).slice(0, size).toLowerCase()) : [];

async function onFind(payload) {
  const prefs = await chrome.storage.local.get(BP_DEFAULTS);
  if (!prefs.bpEnabled) return { disabled: true };
  const syllable = String(payload.syllable ?? '').slice(0, MAX_SYLLABLE);
  const lang = pickLang(payload.lang, prefs.bpLang);
  if (!lang) return { word: null, reason: `langue du salon « ${String(payload.lang).slice(0, 12)} » non prise en charge (fr, en)` };
  const dict = await loadList('words', lang);
  if (!dict) return { word: null, reason: `dictionnaire ${lang} indisponible` };
  const { word, candidates } = findWord(dict, syllable, {
    exclude: new Set(sanitizeList(payload.exclude, MAX_EXCLUDED, 40).map(fold)),
    missing: prefs.bpPreferBonus ? sanitizeList(payload.missing, 30, 1) : [],
    minLength: Number(prefs.bpMinLength),
    maxLength: Number(prefs.bpMaxLength),
  });
  if (!word) return { word: null, candidates, lang, syllable, reason: 'aucun mot du dictionnaire' };
  // Plan de frappe (lettres + délais) : le content script ne peut pas importer ce module, il l'exécute tel quel.
  // Tapé sous forme a-z (sans accents ni ligatures) : la forme que le jeu retient de toute façon.
  const plan = typingPlan(fold(word), { wpm: Number(prefs.bpWpm), typoRate: Number(prefs.bpTypoRate) });
  return { word, candidates, lang, syllable, plan };
}

export function createBombPartyModule() {
  return {
    id: 'bombparty',
    // phoenix aujourd'hui ; le site connaît aussi falcon comme serveur de jeu.
    frameUrl: /^https:\/\/(phoenix|falcon)\.jklm\.fun\/games\/bombparty\//,
    tabUrl: /^https:\/\/jklm\.fun\//,
    handlers: { find: onFind },
    popupHandlers: {},
    toggleMode: async () => {
      const { bpMode = 'hint' } = await chrome.storage.local.get('bpMode');
      await chrome.storage.local.set({ bpMode: bpMode === 'type' ? 'hint' : 'type' });
    },
  };
}
