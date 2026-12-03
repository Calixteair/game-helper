// Popup : affiche l'état de l'onglet actif et gère les réglages. Uniquement textContent, jamais innerHTML.

import { extractUuid } from '../lib/text.js';
import { AI_DEFAULTS } from '../lib/llm.js';
import { BP_DEFAULTS } from '../../games/bombparty/defaults.js';
import { SK_DEFAULTS } from '../../games/skribbl/defaults.js';
import { WD_DEFAULTS } from '../../games/wordle/defaults.js';
import { SD_DEFAULTS } from '../../games/sudoku/defaults.js';

const CLICK_DEFAULTS = { mode: 'hint', clickMinConfidence: 0.8, clickDelayMin: 800, clickDelayMax: 2500 };
const AI_TEXT_FIELDS = ['openrouterModel', 'claudeModel', 'ollamaUrl', 'ollamaModel'];
const AI_KEY_FIELDS = ['openrouterKey', 'claudeKey'];

const $ = (id) => document.getElementById(id);

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function setText(id, text, className = '') {
  const el = $(id);
  el.textContent = text;
  el.className = className;
}

function renderQuiz(ctx) {
  const id = ctx.autoQuizId ?? ctx.foundQuizId;
  if (!id && !ctx.quizTitle) return setText('quiz', 'non détecté');
  setText('quiz', [ctx.quizTitle, id && `(${id.slice(0, 8)}…)`].filter(Boolean).join(' '));
}

function renderLast(last) {
  if (!last) {
    setText('question', '—');
    return setText('answer', '—');
  }
  setText('question', last.question || (Number.isInteger(last.index) ? `n° ${last.index + 1} (texte non visible)` : '—'));
  if (!last.answers?.length) return setText('answer', last.reason ?? 'aucune', 'low');
  const pct = Math.round(last.confidence * 100);
  setText('answer', `${last.texts.join(' / ')} — ${last.sourceLabel}, ${pct} %`, last.reliable ? 'ok' : 'low');
}

async function refreshStatus() {
  const tab = await activeTab();
  if (!/^https:\/\/(create\.)?kahoot\.it\//.test(tab?.url ?? '')) {
    $('hint').textContent = 'Ouvre une partie sur kahoot.it pour voir le statut.';
    return;
  }
  const response = await chrome.runtime.sendMessage({ type: 'kahoot:status', payload: { tabId: tab.id } });
  if (!response?.ok) {
    $('hint').textContent = `Erreur : ${response?.error ?? 'pas de réponse du service worker'}`;
    return;
  }
  $('hint').textContent = '';
  renderQuiz(response.result.ctx);
  renderLast(response.result.ctx.last);
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(null);
  $('enabled').checked = stored.enabled ?? true;
  $('manual-id').value = stored.manualQuizId ?? '';
  const prefs = { ...CLICK_DEFAULTS, ...stored };
  document.querySelector(`input[name="mode"][value="${prefs.mode}"]`).checked = true;
  for (const key of ['clickDelayMin', 'clickDelayMax', 'clickMinConfidence']) $(key).value = String(prefs[key]);
  $('aiProvider').value = stored.aiProvider ?? '';
  for (const key of AI_TEXT_FIELDS) {
    $(key).value = stored[key] ?? '';
    $(key).placeholder = AI_DEFAULTS[key];
  }
  // Une clé enregistrée n'est jamais réaffichée.
  for (const key of AI_KEY_FIELDS) $(key).placeholder = stored[key] ? 'clé enregistrée (vide = garder)' : 'colle ta clé ici';
  refreshVisibility();
}

function refreshVisibility() {
  const mode = document.querySelector('input[name="mode"]:checked')?.value;
  $('click-options').classList.toggle('off', mode !== 'click');
  document.querySelectorAll('.provider').forEach((el) => el.classList.toggle('active', el.dataset.provider === $('aiProvider').value));
}

const save = (values) => chrome.storage.local.set(values).catch(showError);

function bindSettings() {
  document.querySelectorAll('input[name="mode"]').forEach((radio) =>
    radio.addEventListener('change', () => { save({ mode: radio.value }); refreshVisibility(); }));
  for (const key of ['clickDelayMin', 'clickDelayMax', 'clickMinConfidence']) {
    $(key).addEventListener('change', () => save({ [key]: Number($(key).value) }));
  }
  $('aiProvider').addEventListener('change', () => { save({ aiProvider: $('aiProvider').value || null }); refreshVisibility(); });
  for (const key of AI_TEXT_FIELDS) $(key).addEventListener('change', () => save({ [key]: $(key).value.trim() || null }));
  for (const key of AI_KEY_FIELDS) {
    $(key).addEventListener('change', async () => {
      const value = $(key).value.trim();
      if (!value) return;
      await save({ [key]: value });
      $(key).value = '';
      $(key).placeholder = 'clé enregistrée (vide = garder)';
    });
  }
}

async function testAi() {
  $('ai-status').textContent = 'Test en cours…';
  const response = await chrome.runtime.sendMessage({ type: 'core:ai-test' });
  if (!response?.ok) return void ($('ai-status').textContent = `Échec : ${response?.error ?? 'pas de réponse'}`);
  const r = response.result;
  $('ai-status').textContent = r.error ?? `${r.correct ? '✔' : '✘'} « ${r.answer} » en ${r.ms} ms (${r.model})`;
}

async function applyManualId(raw) {
  const manualQuizId = extractUuid(raw);
  if (raw && !manualQuizId) {
    $('manual-status').textContent = 'Aucun UUID trouvé dans ce texte.';
    return;
  }
  await chrome.storage.local.set({ manualQuizId });
  $('manual-id').value = manualQuizId ?? '';
  $('manual-status').textContent = manualQuizId ? 'Enregistré : pris en compte à la prochaine question.' : 'Effacé.';
}

// --- Onglets : ouvert sur le jeu de l'onglet actif ---

function selectTab(name) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== name; });
}

async function initTabs() {
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.tab)));
  const tab = await activeTab();
  const url = tab?.url ?? '';
  const TAB_BY_URL = [[/^https:\/\/jklm\.fun\//, 'bombparty'], [/^https:\/\/skribbl\.io\//, 'skribbl'],
    [/^https:\/\/(sutom\.nocle\.fr|www\.nytimes\.com\/games\/wordle)\//, 'wordle'], [/^https:\/\/sudoku\.com\//, 'sudoku'],
    [/^https:\/\/minesweeper\.online\//, 'minesweeper'], [/^https:\/\/play2048\.co\//, 'g2048'],
    [/^https:\/\/(cemantix|pedantix)\.certitudes\.org\//, 'certitudes']];
  selectTab(TAB_BY_URL.find(([re]) => re.test(url))?.[1] ?? 'kahoot');
}

// --- Réglages génériques : <… data-pref="clé"> (data-scale : affiché ×N, stocké ÷N) ---

function readControl(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.type === 'number') return Number(el.value) / Number(el.dataset.scale ?? 1);
  return el.value;
}

function writeControl(el, value) {
  if (el.type === 'checkbox') el.checked = Boolean(value);
  else if (el.type === 'radio') el.checked = el.value === value;
  else if (el.type === 'number') el.value = String(Math.round(Number(value) * Number(el.dataset.scale ?? 1) * 100) / 100);
  else el.value = value;
}

async function bindPrefs(defaults) {
  const stored = await chrome.storage.local.get(defaults);
  document.querySelectorAll('[data-pref]').forEach((el) => {
    const key = el.dataset.pref;
    if (!(key in defaults)) return;
    writeControl(el, stored[key]);
    el.addEventListener('change', () => {
      if (el.type !== 'radio' || el.checked) save({ [key]: readControl(el) });
    });
  });
}

// --- skribbl : mots appris ---

async function showLearned() {
  const { skLearned_fr: fr = [], skLearned_en: en = [] } = await chrome.storage.local.get(['skLearned_fr', 'skLearned_en']);
  $('sk-learned').textContent = `${fr.length} en français, ${en.length} en anglais`;
}

async function initLearned() {
  $('sk-forget').addEventListener('click', async () => {
    await chrome.storage.local.remove(['skLearned_fr', 'skLearned_en']);
    await showLearned();
  });
  await showLearned();
}

function init() {
  $('enabled').addEventListener('change', (e) => chrome.storage.local.set({ enabled: e.target.checked }));
  $('manual-form').addEventListener('submit', (e) => {
    e.preventDefault();
    applyManualId($('manual-id').value.trim()).catch(showError);
  });
  $('manual-clear').addEventListener('click', () => applyManualId('').catch(showError));
  $('ai-test').addEventListener('click', () => testAi().catch(showError));
  bindSettings();
  initTabs().catch(showError);
  bindPrefs({
    ...BP_DEFAULTS, ...SK_DEFAULTS, ...WD_DEFAULTS, ...SD_DEFAULTS, msEnabled: true,
    g2Enabled: true, g2Mode: 'hint', g2DelayMin: 250, g2DelayMax: 700, ceEnabled: true,
  }).catch(showError);
  initLearned().catch(showError);
  loadSettings().catch(showError);
  refreshStatus().catch(showError);
  // Rafraîchi quand l'état d'un onglet change (storage.session), pas par polling.
  chrome.storage.session.onChanged.addListener(() => refreshStatus().catch(showError));
}

function showError(err) {
  $('popup-error').textContent = `Erreur : ${err?.message ?? err}`;
}

init();
