// Service worker : seul composant qui parle au réseau (API Kahoot, plus tard LLM).
// Tout ce qui arrive du content script provient in fine de la page : on le valide et on le borne.

import { createSolver } from './lib/solver.js';
import { fetchChallenge, parseQuiz } from './lib/kahoot-api.js';
import { inspectChallenge } from './lib/challenge.js';
import { askLlm, warmUp } from './lib/llm.js';
import { clip, extractUuid } from './lib/text.js';

const solver = createSolver();
const KAHOOT_TAB_RE = /^https:\/\/(create\.)?kahoot\.it\//;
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

const AI_FIELDS = ['claudeKey', 'claudeModel', 'openrouterKey', 'openrouterModel', 'ollamaUrl', 'ollamaModel'];

async function getSettings() {
  const stored = await chrome.storage.local.get(['manualQuizId', 'enabled', 'aiProvider', ...AI_FIELDS]);
  const ai = stored.aiProvider
    ? { provider: stored.aiProvider, ...Object.fromEntries(AI_FIELDS.map((k) => [k, stored[k] || undefined])) }
    : null;
  return { manualQuizId: stored.manualQuizId ?? null, enabled: stored.enabled ?? true, ai };
}

/** Ce que le popup peut voir : jamais les clés. */
const publicSettings = ({ manualQuizId, enabled, ai }) => ({ manualQuizId, enabled, aiProvider: ai?.provider ?? null });

// --- Validation des entrées venant de la page ---

function sanitizeQuestion(payload) {
  const index = Number.isInteger(payload.index) && payload.index >= 0 ? payload.index : undefined;
  const choices = Array.isArray(payload.choices)
    ? payload.choices.slice(0, MAX_CHOICES).map((c) => clip(c, 300))
    : [];
  return { index, text: clip(payload.text, 500), choices, multi: payload.multi === true };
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
  const result = await solver.solve({ ...ctx, manualQuizId: settings.manualQuizId }, probe, settings.ai);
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

// --- Auto-clic : Kahoot n'accepte que des événements isTrusted (anti-bot). Seul le protocole de débogage
// de Chrome produit de tels clics ; Chrome l'annonce par un bandeau tant que le débogueur est attaché. ---

const attachedTabs = new Set();
// « Annuler » cliqué sur le bandeau de Chrome : on respecte ce choix et on ne se rattache plus à l'onglet.
const declinedTabs = new Set();
const MAX_POINTS = 12;
const MAX_COORD = 20_000;

async function ensureAttached(tabId) {
  if (attachedTabs.has(tabId)) return;
  if (declinedTabs.has(tabId)) throw new Error('débogueur refusé pour cet onglet (bandeau annulé)');
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (err) {
    // Service worker redémarré : nous sommes peut-être déjà attachés. Sinon (DevTools, autre extension) : erreur.
    if (!/already attached/i.test(err?.message ?? '')) throw err;
  }
  attachedTabs.add(tabId);
}

const validPoint = (p) =>
  Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.x >= 0 && p.y >= 0 && p.x < MAX_COORD && p.y < MAX_COORD;

async function mouseClick(tabId, { x, y }) {
  const send = (params) => chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', params);
  const press = { x, y, button: 'left', clickCount: 1 };
  await send({ type: 'mouseMoved', x, y });
  await send({ ...press, type: 'mousePressed' });
  await send({ ...press, type: 'mouseReleased' });
}

async function onTrustedClick({ points }, tabId) {
  if (!Array.isArray(points) || !points.length || points.length > MAX_POINTS || !points.every(validPoint)) {
    return { ignored: true };
  }
  await ensureAttached(tabId);
  for (const point of points) await mouseClick(tabId, point);
  return { clicked: points.length };
}

async function detachAll() {
  await Promise.all([...attachedTabs].map((tabId) => chrome.debugger.detach({ tabId }).catch(() => {})));
  attachedTabs.clear();
}

chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
  attachedTabs.delete(tabId);
  if (reason === 'canceled_by_user') declinedTabs.add(tabId);
});

// Retour au mode indication : plus aucune raison de rester attaché (le bandeau disparaît).
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.mode && changes.mode.newValue !== 'click') detachAll().catch(() => {});
  if (area === 'local' && changes.mode?.newValue === 'click') declinedTabs.clear();
});

// Question test du popup : vérifie clé, modèle et latence du fournisseur IA choisi.
const AI_TEST_PROBE = { text: 'Quelle est la capitale de l’Australie ?', choices: ['Sydney', 'Canberra', 'Melbourne', 'Perth'] };

async function onAiTest() {
  const { ai } = await getSettings();
  if (!ai) return { error: 'Aucun fournisseur IA choisi' };
  const { answers, model, ms } = await askLlm(ai, AI_TEST_PROBE);
  return { answer: AI_TEST_PROBE.choices[answers[0]], correct: answers[0] === 1, model, ms };
}

/** Début de partie (accueil / options de jeu) : précharge un modèle IA local, sans bloquer. */
async function warmAi() {
  const { ai } = await getSettings();
  warmUp(ai).catch(() => {});
}

async function toggleMode() {
  const { mode = 'hint' } = await chrome.storage.local.get('mode');
  await chrome.storage.local.set({ mode: mode === 'click' ? 'hint' : 'click' });
}

// Réservés aux onglets Kahoot (vérifié dans l'écouteur) : ils pilotent la souris dans l'onglet.
const KAHOOT_ONLY = new Set(['prepare-click', 'trusted-click']);

const handlers = {
  'prepare-click': (_payload, tabId) => ensureAttached(tabId).then(() => ({ attached: true })),
  'trusted-click': onTrustedClick,
  'game-options': async ({ randomAnswers }, tabId) => {
    await warmAi();
    return typeof randomAnswers === 'boolean' ? patchCtx(tabId, { answerOrderFixed: !randomAnswers }) : { ignored: true };
  },
  'quiz-id': onQuizId,
  'quiz-title': onQuizTitle,
  challenge: onChallenge,
  question: onQuestion,
  reset: async (_payload, tabId) => {
    await warmAi();
    return clearTab(tabId);
  },
  status: async (_payload, tabId) => {
    const [ctx, settings] = await Promise.all([getCtx(tabId), getSettings()]);
    return { ctx, settings: publicSettings(settings) };
  },
};

// Messages sans onglet (popup) : pas d'état d'onglet en jeu.
const tablessHandlers = { 'ai-test': onAiTest };

// Le popup n'a pas d'onglet expéditeur : il fournit explicitement l'onglet visé.
function resolveTabId(message, sender) {
  if (sender.tab?.id !== undefined) return sender.tab.id;
  return Number.isInteger(message.payload?.tabId) ? message.payload.tabId : null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id === chrome.runtime.id && Object.hasOwn(tablessHandlers, message?.type)) {
    tablessHandlers[message.type]()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));
    return true;
  }
  const handler = Object.hasOwn(handlers, message?.type) ? handlers[message.type] : null;
  const tabId = resolveTabId(message, sender);
  if (KAHOOT_ONLY.has(message?.type) && !KAHOOT_TAB_RE.test(sender.tab?.url ?? '')) return false;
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

// Raccourci clavier (manifest « commands ») : bascule indication <-> auto-clic.
chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-mode') toggleMode().catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId);
  declinedTabs.delete(tabId);
  clearTab(tabId).catch(() => {});
});
