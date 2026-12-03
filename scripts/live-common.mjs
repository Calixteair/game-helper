// Briques communes aux tests en partie réelle (solo, classic) : lecture des tuiles, verdict, journal.

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, strict } from '../src/core/lib/text.js';

export const TILE = '[data-functional-selector^="answer-"]';
// Présence des tuiles : « answer-0 » existe toujours ; ne pas confondre avec answer-streak-* (bonus de série).
export const FIRST_TILE = '[data-functional-selector="answer-0"]';
// KH_DEBUG=1 : journalise chaque nouvel écran et capture l'écran final dans KH_DEBUG_DIR (défaut : tmpdir).
export const DEBUG = process.env.KH_DEBUG === '1';
const SUPPORTED = new Set(['quiz', 'multiple_select_quiz', 'true_false']);
const lastScreens = new Map();

export async function debugScreen(page, label = 'page') {
  if (!DEBUG) return;
  const screen = await page.evaluate(() => {
    const noise = /^(item|base-type|face|avatar|edit-avatar)/;
    const sel = [...new Set([...document.querySelectorAll('[data-functional-selector]')].map((e) => e.dataset.functionalSelector))];
    const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent)
      .map((b) => `${(b.innerText || b.getAttribute('aria-label') || '?').replace(/\s+/g, ' ').trim().slice(0, 30)}${b.disabled ? '[off]' : ''}`);
    return `sel=${sel.filter((s) => !noise.test(s)).join(',')} | boutons=${buttons.join(',')}`;
  }).catch((err) => `illisible: ${err.message}`);
  if (screen !== lastScreens.get(label)) console.log(`  [debug ${label}] ${screen.slice(0, 700)}`);
  lastScreens.set(label, screen);
}

export async function debugCapture(page, name) {
  if (!DEBUG) return;
  const shot = join(process.env.KH_DEBUG_DIR ?? tmpdir(), `${name}.png`);
  await page.screenshot({ path: shot }).catch(() => {});
  console.log(`  [debug] capture : ${shot}`);
}

/** Clique le premier élément visible parmi les candidats. Renvoie true si un clic a eu lieu. */
export async function clickFirstVisible(locators) {
  for (const locator of locators) {
    const target = locator.first();
    if (await target.isVisible().catch(() => false)) {
      await target.click({ timeout: 2000 }).catch(() => {});
      return true;
    }
  }
  return false;
}

export const isVisible = (locator) => locator.first().isVisible().catch(() => false);

/** Tuiles affichées côté joueur + verdict de l'extension (surlignage, badge). */
export async function readTiles(page) {
  return page.evaluate((tileSelector) => {
    const tiles = [...document.querySelectorAll(tileSelector)].filter((el) => /^answer-\d+$/.test(el.dataset.functionalSelector));
    return {
      title: document.querySelector('[data-functional-selector="block-title"]')?.innerText.trim() ?? '',
      tiles: tiles.map((el) => el.querySelector('[data-functional-selector^="question-choice-text-"]')?.innerText.trim() ?? ''),
      highlighted: tiles.flatMap((el, i) => (el.classList.contains('kh-correct') ? [i] : [])),
      badge: document.getElementById('gh-badge')?.textContent ?? null,
    };
  }, TILE);
}

/** Attend que l'extension ait traité la question affichée (surlignage ou « pas de réponse »). */
export async function waitForVerdict(page) {
  await page
    .waitForFunction(() => document.querySelector('.kh-correct') || /^Pas de/.test(document.getElementById('gh-badge')?.textContent ?? ''), null, { timeout: 8000 })
    .catch(() => {});
  return readTiles(page);
}

/**
 * Compare le surlignage à la bonne réponse de l'API.
 * Les tuiles sans texte (classic) sont jugées par position dans l'ordre du quiz : valable seulement sans mélange.
 * ok : true (juste), false (FAUX : mauvaise tuile affirmée), 'none' (abstention honnête : « Pas de réponse »),
 *      null (type volontairement non pris en charge et signalé comme tel).
 */
export function judge(seen, question) {
  if (!question) return { ok: false, expected: ['(question inconnue)'] };
  if (!seen.highlighted.length && /^Pas de/.test(seen.badge ?? '') && SUPPORTED.has(question.type)) {
    return { ok: 'none', expected: question.choices.filter((c) => c.correct).map((c) => c.text) };
  }
  if (!SUPPORTED.has(question.type)) {
    return { ok: /non pris en charge/.test(seen.badge ?? '') ? null : false, expected: [`(type ${question.type})`] };
  }
  const expectedTexts = question.choices.filter((c) => c.correct).map((c) => c.text);
  const byText = seen.tiles.some(Boolean);
  const expected = byText
    ? expectedTexts.map(canonical)
    : question.choices.flatMap((c, i) => (c.correct ? [String(i)] : []));
  const shown = seen.highlighted.map((i) => (byText ? canonical(seen.tiles[i]) : String(i)));
  const ok = shown.length > 0 && shown.every((t) => expected.includes(t));
  return { ok, expected: expectedTexts };
}

/** Question du quiz affichée : même titre, et mêmes choix si plusieurs questions partagent ce titre. */
export function findByText(quiz, title, tiles = []) {
  const sameTitle = quiz.questions.filter((q) => strict(q.text) === strict(title));
  const shown = tiles.filter(Boolean).map(canonical).sort().join('|');
  return sameTitle.find((q) => q.choices.map((c) => canonical(c.text)).sort().join('|') === shown) ?? sameTitle[0];
}

export function logVerdict(title, seen, verdict) {
  const mark = { true: '✔', false: '✘', null: '–', none: '∅' }[verdict.ok];
  console.log(`${mark} ${title}\n    badge: ${seen.badge}\n    attendu: ${verdict.expected.join(' / ')}`);
  if (DEBUG) console.log(`    [debug] tuiles=${JSON.stringify(seen.tiles)} surlignées=${JSON.stringify(seen.highlighted)}`);
}

/** Clique les tuiles surlignées (toutes, pour la sélection multiple), puis « Envoyer » si présent. */
export async function answerWith(page, seen) {
  for (const index of seen.highlighted.length ? seen.highlighted : [0]) {
    await page.locator(`[data-functional-selector="answer-${index}"]`).click({ timeout: 3000 }).catch(() => {});
  }
  await page.getByRole('button', { name: /^(envoyer|submit)$/i }).first().click({ timeout: 1500 }).catch(() => {});
}

/**
 * Succès = aucune réponse FAUSSE et au moins une juste. S'abstenir (« Pas de réponse ») est un
 * comportement voulu quand le quiz ne peut pas être identifié : compté à part, pas comme une erreur.
 */
export function report(results, total) {
  const verdicts = [...results.values()];
  const count = (value) => verdicts.filter((v) => v === value).length;
  const [right, wrong, abstained, ignored] = [count(true), count(false), count('none'), count(null)];
  console.log(`\nRésultat : ${right} justes, ${wrong} FAUSSES, ${abstained} sans réponse, ${ignored} ignorée(s) (type non pris en charge), ${results.size}/${total} vues`);
  return right > 0 && wrong === 0;
}

const SELF_PACED_TIMEOUT_MS = 300_000;
// Fin de partie (podium) ou question sans tuiles classiques : plus rien de neuf depuis ce délai.
const SELF_PACED_IDLE_MS = 25_000;

/** Écran du pseudo (challenge) : pseudo de test puis validation. */
async function fillNickname(page) {
  const input = page.locator('[data-functional-selector="username-input"]').first();
  if (!(await isVisible(input))) return false;
  await input.fill(`kh-test-${Date.now() % 1000}`);
  // Partie en direct : join-button-username ; challenge : bouton « OK, c'est parti ! » sans sélecteur dédié.
  const clicked = await clickFirstVisible([
    page.locator('[data-functional-selector="join-button-username"]'),
    page.getByRole('button', { name: /c.est parti|let.s go/i }),
  ]);
  if (!clicked) await input.press('Enter', { timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(1500);
  return true;
}

/** Écrans hors question : cookies, pseudo, « Commencer », rejoindre, « Envoyer » (jumble), « Question suivante ». */
const advance = async (page) => (await fillNickname(page)) || clickFirstVisible([
  page.getByRole('button', { name: /tout refuser|reject all/i }),
  page.locator('[data-functional-selector="join-button"]'),
  page.getByRole('button', { name: /^(commencer|start|continuer|continue|suivant|next|ok)$/i }),
  page.getByRole('button', { name: /^(envoyer|submit)$/i }),
  page.locator('[data-functional-selector="nano-next-button"]'),
]);

/**
 * Auto-clic : c'est l'EXTENSION qui répond. On attend le verdict de Kahoot lui-même (bandeau de résultat).
 * @returns true (Kahoot dit correct), false (incorrect), 'none' (rien cliqué dans le délai)
 */
async function waitForKahootVerdict(page) {
  const banner = page.locator('[data-functional-selector^="nano-result-banner-"]').first();
  const shown = await banner.waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
  if (!shown) return 'none';
  return (await banner.getAttribute('data-functional-selector')) === 'nano-result-banner-correct';
}

/** Partie « à son rythme » (solo, challenge) : le texte des questions est affiché sur l'appareil. */
export async function playSelfPaced(page, quiz, { autoClick = false } = {}) {
  const results = new Map();
  const deadline = Date.now() + SELF_PACED_TIMEOUT_MS;
  let lastNewAt = Date.now();
  while (Date.now() < deadline && Date.now() - lastNewAt < SELF_PACED_IDLE_MS && results.size < quiz.questions.length) {
    await debugScreen(page);
    if (!(await isVisible(page.locator(FIRST_TILE)))) {
      await advance(page);
      await page.waitForTimeout(700);
      continue;
    }
    const seen = await waitForVerdict(page);
    // Clé = titre + choix : plusieurs questions peuvent partager un titre (« Name this country »).
    const key = `${seen.title}|${seen.tiles.join('|')}`;
    if (!seen.title || results.has(key)) {
      // Solo : après réponse, les tuiles restent (désactivées) ; « Question suivante » fait avancer.
      await page.locator('[data-functional-selector="nano-next-button"]').first().click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(700);
      continue;
    }
    const verdict = judge(seen, findByText(quiz, seen.title, seen.tiles));
    lastNewAt = Date.now();
    logVerdict(seen.title, seen, verdict);
    if (autoClick && verdict.ok !== null) {
      const kahoot = await waitForKahootVerdict(page);
      console.log(`    auto-clic → Kahoot : ${{ true: 'CORRECT', false: 'INCORRECT', none: 'aucun clic' }[kahoot]}`);
      // Le surlignage peut être juste sans clic (seuil non atteint) : ici on juge le CLIC.
      verdict.ok = kahoot === 'none' ? 'none' : kahoot;
    } else {
      await answerWith(page, seen);
    }
    results.set(key, verdict.ok);
  }
  return results;
}
