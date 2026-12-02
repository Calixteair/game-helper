// Service worker : seul composant qui parle au réseau (API Kahoot, plus tard LLM).
// Tout ce qui arrive du content script provient in fine de la page : on le valide et on le borne.

import { createSolver } from './lib/solver.js';
import { fetchChallenge, parseQuiz } from './lib/kahoot-api.js';
import { inspectChallenge } from './lib/challenge.js';
import { clip, extractUuid } from './lib/text.js';

const solver = createSolver();
const CHALLENGE_REF_RE = /^[\w-]{1,80}$/;
const MAX_CHOICES = 12;

// --- État par onglet (le SW peut être tué : on persiste dans storage.session) ---

const ctxKey = (tabId) => `tab:${tabId}`;
// Quiz embarqué d'un challenge : à part, car lourd, et relu seulement après un redémarrage du SW.
const primedKey = (tabId) => `primed:${tabId}`;
// Identité de la partie : si l'un de ces champs change de valeur, c'est une autre partie.
const GAME_KEYS = ['challengeRef', 'autoQuizId', 'quizTitle'];

const isNewGame = (ctx, patch) => GAME_KEYS.some((k) => ctx[k] && patch[k] && ctx[k] !== patch[k]);

async function getCtx(tabId) {
  const stored = await chrome.storage.session.get(ctxKey(tabId));
  return stored[ctxKey(tabId)] ?? {};
}

/**
 * Seul point d'écriture de l'état d'onglet. Nouvelle partie => contexte vierge (plus de quiz
 * « déjà trouvé » ni de dernière réponse d'une partie précédente). `ctx` évite une relecture.
 */
async function patchCtx(tabId, patch, ctx) {
  const current = ctx ?? (await getCtx(tabId));
  const next = { ...(isNewGame(current, patch) ? {} : current), ...patch };
  await chrome.storage.session.set({ [ctxKey(tabId)]: next });
  return next;
}

const clearTab = (tabId) => chrome.storage.session.remove([ctxKey(tabId), primedKey(tabId)]);

async function storePrimed(tabId, id, quiz) {
  solver.prime(id, quiz);
  await chrome.storage.session.set({ [primedKey(tabId)]: { id, quiz } });
}

async function restorePrimed(tabId, ctx) {
  if (!ctx.autoQuizId || solver.has(ctx.autoQuizId)) return;
  const stored = (await chrome.storage.session.get(primedKey(tabId)))[primedKey(tabId)];
  if (stored?.id === ctx.autoQuizId) solver.prime(stored.id, stored.quiz);
}

async function getSettings() {
  const { manualQuizId = null, enabled = true } = await chrome.storage.local.get(['manualQuizId', 'enabled']);
  return { manualQuizId, enabled };
}

// --- Validation des entrées venant de la page ---

function sanitizeQuestion(payload) {
  const index = Number.isInteger(payload.index) && payload.index >= 0 ? payload.index : undefined;
  const choices = Array.isArray(payload.choices)
    ? payload.choices.slice(0, MAX_CHOICES).map((c) => clip(c, 300))
    : [];
  return { index, text: clip(payload.text, 500), choices };
}

// --- Handlers ---

async function onChallenge({ ref }, tabId) {
  if (typeof ref !== 'string' || !CHALLENGE_REF_RE.test(ref)) return { ignored: true };
  const ctx = await getCtx(tabId);
  if (ctx.challengeRef === ref && ctx.autoQuizId) return { quizId: ctx.autoQuizId };
  const { quizId, quizJson } = inspectChallenge(await fetchChallenge(ref));
  const quiz = quizJson ? parseQuiz(quizJson) : null;
  const autoQuizId = quizId ?? (quiz ? `challenge-${ref}` : ctx.autoQuizId ?? null);
  if (quiz) await storePrimed(tabId, autoQuizId, quiz);
  const title = quiz?.title ? { quizTitle: quiz.title } : {};
  await patchCtx(tabId, { challengeRef: ref, autoQuizId, ...title }, ctx);
  return { quizId: autoQuizId };
}

async function onQuestion(payload, tabId) {
  const [settings, ctx] = await Promise.all([getSettings(), getCtx(tabId)]);
  if (!settings.enabled) return { disabled: true };
  // Mélange des réponses désactivé par l'hôte : l'ordre des tuiles est celui du quiz.
  const probe = { ...sanitizeQuestion(payload), orderFixed: ctx.answerOrderFixed === true };
  await restorePrimed(tabId, ctx);
  const result = await solver.solve({ ...ctx, manualQuizId: settings.manualQuizId }, probe);
  const patch = { last: { ...result, question: probe.text, index: probe.index, at: Date.now() } };
  if (result.source === 'search') patch.foundQuizId = result.quizId;
  if (result.quizTitle && !ctx.quizTitle) patch.quizTitle = result.quizTitle;
  await patchCtx(tabId, patch, ctx);
  return result;
}

async function onQuizId({ quizId }, tabId) {
  const id = extractUuid(quizId);
  if (!id) return { ignored: true };
  const ctx = await getCtx(tabId);
  // Un quiz embarqué de challenge prime : il marche même si le quiz est privé.
  if (ctx.autoQuizId === id || ctx.autoQuizId?.startsWith('challenge-')) return ctx;
  return patchCtx(tabId, { autoQuizId: id }, ctx);
}

async function onQuizTitle({ title }, tabId) {
  const quizTitle = clip(title, 200);
  const ctx = await getCtx(tabId);
  if (!quizTitle || ctx.quizTitle === quizTitle) return ctx;
  return patchCtx(tabId, { quizTitle }, ctx);
}

const handlers = {
  'game-options': ({ randomAnswers }, tabId) =>
    typeof randomAnswers === 'boolean' ? patchCtx(tabId, { answerOrderFixed: !randomAnswers }) : { ignored: true },
  'quiz-id': onQuizId,
  'quiz-title': onQuizTitle,
  challenge: onChallenge,
  question: onQuestion,
  reset: (_payload, tabId) => clearTab(tabId),
  status: async (_payload, tabId) => {
    const [ctx, settings] = await Promise.all([getCtx(tabId), getSettings()]);
    return { ctx, settings };
  },
};

// Le popup n'a pas d'onglet expéditeur : il fournit explicitement l'onglet visé.
function resolveTabId(message, sender) {
  if (sender.tab?.id !== undefined) return sender.tab.id;
  return Number.isInteger(message.payload?.tabId) ? message.payload.tabId : null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = Object.hasOwn(handlers, message?.type) ? handlers[message.type] : null;
  const tabId = resolveTabId(message, sender);
  if (sender.id !== chrome.runtime.id || !handler || tabId === null) {
    console.debug('[kahoot-helper] message ignoré', message?.type, { handler: Boolean(handler), tabId });
    return false;
  }
  Promise.resolve()
    .then(() => handler(message.payload ?? {}, tabId))
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));
  return true; // réponse asynchrone
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearTab(tabId).catch(() => {});
});
