// Cascade de sources : ID auto -> ID manuel -> quiz déjà trouvé par recherche -> recherche publique.
// Le fallback IA (Claude / OpenRouter / Ollama) se branchera dans solve(), à la place de noAnswer() (jalon 3).

import { fetchQuiz, searchQuizzes } from './kahoot-api.js';
import { choicesAgree, findQuestion, resolveAnswers } from './matcher.js';
import { clip, normalize } from './text.js';

const SEARCH_HITS_TRIED = 5;
const SEARCH_LIMIT = 25;
// Un quiz privé (403) ou une recherche vaine ne sont pas retentés à chaque question.
const MEMO_TTL_MS = 60_000;
const RELIABLE_FROM = 0.8;
// Types où « correct » désigne LA tuile à choisir. Ailleurs (jumble = ordre, sondage, pin…) on ne surligne pas.
const SUPPORTED_TYPES = new Set(['quiz', 'multiple_select_quiz', 'true_false']);

/** Libellés affichés (content + popup) : une seule table, portée par le résultat. */
export const SOURCE_LABELS = { auto: 'ID auto', manual: 'ID manuel', search: 'recherche', none: 'aucune source' };

// Garde-fou de tout quiz qui ne vient pas d'un ID explicite.
const searchOpts = (probe) => ({ allowIndex: !probe.text, verifyChoices: true });

/** 1 = question trouvée par texte ET tuiles placées par texte ; 0.5 = tout repose sur l'ordre. */
function confidenceOf(matchedBy, byText) {
  return (matchedBy === 'text' ? 0.5 : 0.3) + (byText ? 0.5 : 0.2);
}

function outcome(fields) {
  const confidence = fields.confidence ?? 0;
  return { ...fields, confidence, reliable: confidence >= RELIABLE_FROM, sourceLabel: SOURCE_LABELS[fields.source] };
}

function buildResult(quiz, match, probe, source) {
  const { question, matchedBy } = match;
  const { answers, texts, byText } = resolveAnswers(question, probe.choices);
  const base = { source, quizId: quiz.uuid, quizTitle: quiz.title, questionType: question.type, matchedBy };
  if (!SUPPORTED_TYPES.has(question.type)) {
    return outcome({ ...base, answers: [], texts: [], reason: `Type « ${question.type} » non pris en charge` });
  }
  if (!answers.length) {
    return outcome({ ...base, answers: [], texts, reason: `Type « ${question.type} » sans bonne réponse exploitable` });
  }
  // Ordre garanti (hôte sans mélange des réponses) : placer par l'ordre est aussi sûr que par le texte.
  return outcome({ ...base, answers, texts, confidence: confidenceOf(matchedBy, byText || probe.orderFixed === true) });
}

function noAnswer(errors) {
  const reason = errors.length ? errors.join(' · ') : 'Aucun ID de quiz ni texte de question exploitable';
  return outcome({ source: 'none', answers: [], texts: [], reason });
}

function matchIn(quiz, probe, source, opts = {}) {
  const match = findQuestion(quiz, probe, opts);
  if (!match || (opts.verifyChoices && !choicesAgree(match.question, probe.choices))) return null;
  return buildResult(quiz, match, probe, source);
}

/**
 * Titres identiques à celui de la partie en premier. En mode « index seul », eux seuls sont admis :
 * l'index d'une question n'a de sens que dans le bon quiz.
 */
function selectHits(hits, ctx, { allowIndex }) {
  const title = normalize(ctx.quizTitle);
  const sameTitle = title ? hits.filter((h) => normalize(h.title) === title) : [];
  const pool = allowIndex ? sameTitle : [...new Set([...sameTitle, ...hits])];
  return pool.slice(0, SEARCH_HITS_TRIED);
}

function candidates(ctx, opts) {
  const seen = new Set();
  return [
    ['auto', ctx.autoQuizId, {}],
    ['manual', ctx.manualQuizId, {}],
    ['search', ctx.foundQuizId, opts],
  ].filter(([, id]) => id && !seen.has(id) && seen.add(id));
}

// L'index de recherche Kahoot porte sur titre + description : le titre du quiz est la meilleure requête.
function searchQueries(ctx, probe) {
  return [...new Set([clip(ctx.quizTitle, 120), clip(probe.text, 120)].filter(Boolean))];
}

/** Mémo à durée de vie : succès ET échecs, pour ne pas reposer la même question au réseau. */
function memo(now, ttl, load) {
  const entries = new Map();
  return {
    get(key) {
      const hit = entries.get(key);
      if (hit && (hit.until === Infinity || hit.until > now())) return hit.value;
      const value = load(key).catch((err) => {
        if (entries.get(key)?.value === value) entries.set(key, { value, until: now() + ttl });
        throw err;
      });
      entries.set(key, { value, until: Infinity });
      return value;
    },
    set: (key, data) => entries.set(key, { value: Promise.resolve(data), until: Infinity }),
    has: (key) => entries.has(key),
  };
}

export function createSolver({ fetchFn = fetch, now = Date.now } = {}) {
  const quizzes = memo(now, MEMO_TTL_MS, (id) => fetchQuiz(id, fetchFn));
  const searches = memo(now, MEMO_TTL_MS, (query) => searchQuizzes(query, fetchFn, SEARCH_LIMIT));

  async function fromSearch(ctx, probe, opts) {
    // Un autre quiz peut contenir la même question générique : on exige le texte ET les mêmes choix.
    const hitLists = await Promise.all(searchQueries(ctx, probe).map((q) => searches.get(q).catch(() => [])));
    for (const hits of hitLists) {
      // Préchargement parallèle, mais on garde l'ordre de pertinence pour choisir.
      const loaded = await Promise.all(selectHits(hits, ctx, opts).map((h) => quizzes.get(h.uuid).catch(() => null)));
      for (const quiz of loaded) {
        const result = quiz && matchIn(quiz, probe, 'search', opts);
        if (result) return result;
      }
    }
    return null;
  }

  /**
   * @param ctx   {autoQuizId?, manualQuizId?, foundQuizId?, quizTitle?}
   * @param probe {index?, text?, choices?: string[], orderFixed?: boolean}
   */
  async function solve(ctx, probe) {
    const errors = [];
    const opts = searchOpts(probe);
    for (const [source, id, sourceOpts] of candidates(ctx, opts)) {
      try {
        const result = matchIn(await quizzes.get(id), probe, source, sourceOpts);
        if (result) return result;
        errors.push(`${source} : question introuvable dans le quiz`);
      } catch (err) {
        errors.push(`${source} : ${err.message}`);
      }
    }
    const result = await fromSearch(ctx, probe, opts);
    if (result) return result;
    if (searchQueries(ctx, probe).length) errors.push('recherche : aucun quiz public correspondant');
    return noAnswer(errors);
  }

  return {
    solve,
    /** Injecte un quiz déjà connu (ex. embarqué dans la réponse d'un challenge). */
    prime: (id, quiz) => quizzes.set(id, quiz),
    has: (id) => quizzes.has(id),
  };
}
