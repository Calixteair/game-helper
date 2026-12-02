// Popup : affiche l'état de l'onglet actif et gère les réglages. Uniquement textContent, jamais innerHTML.

import { extractUuid } from './lib/text.js';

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
  const response = await chrome.runtime.sendMessage({ type: 'status', payload: { tabId: tab.id } });
  if (!response?.ok) {
    $('hint').textContent = `Erreur : ${response?.error ?? 'pas de réponse du service worker'}`;
    return;
  }
  $('hint').textContent = '';
  renderQuiz(response.result.ctx);
  renderLast(response.result.ctx.last);
}

async function loadSettings() {
  const { manualQuizId, enabled = true } = await chrome.storage.local.get(['manualQuizId', 'enabled']);
  $('enabled').checked = enabled;
  $('manual-id').value = manualQuizId ?? '';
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

function init() {
  $('enabled').addEventListener('change', (e) => chrome.storage.local.set({ enabled: e.target.checked }));
  $('manual-form').addEventListener('submit', (e) => {
    e.preventDefault();
    applyManualId($('manual-id').value.trim()).catch(showError);
  });
  $('manual-clear').addEventListener('click', () => applyManualId('').catch(showError));
  loadSettings().catch(showError);
  refreshStatus().catch(showError);
  // Rafraîchi quand l'état d'un onglet change (storage.session), pas par polling.
  chrome.storage.session.onChanged.addListener(() => refreshStatus().catch(showError));
}

function showError(err) {
  $('hint').textContent = `Erreur : ${err?.message ?? err}`;
}

init();
