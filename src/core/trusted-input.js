// Clics « réels » (isTrusted) via le protocole de débogage de Chrome, pour les jeux qui rejettent les
// événements synthétiques (Kahoot). Chrome affiche un bandeau tant que le débogueur est attaché.

const MAX_POINTS = 12;
const MAX_COORD = 20_000;

const validPoint = (p) =>
  Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.x >= 0 && p.y >= 0 && p.x < MAX_COORD && p.y < MAX_COORD;

export function createTrustedInput() {
  const attachedTabs = new Set();
  // « Annuler » cliqué sur le bandeau de Chrome : on respecte ce choix et on ne se rattache plus à l'onglet.
  const declinedTabs = new Set();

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

  async function mouseClick(tabId, { x, y }) {
    const send = (params) => chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', params);
    const press = { x, y, button: 'left', clickCount: 1 };
    await send({ type: 'mouseMoved', x, y });
    await send({ ...press, type: 'mousePressed' });
    await send({ ...press, type: 'mouseReleased' });
  }

  async function click({ points }, tabId) {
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

  return {
    prepare: (_payload, tabId) => ensureAttached(tabId).then(() => ({ attached: true })),
    click,
    detachAll,
    allowAgain: () => declinedTabs.clear(),
    forgetTab: (tabId) => {
      attachedTabs.delete(tabId);
      declinedTabs.delete(tabId);
    },
  };
}
