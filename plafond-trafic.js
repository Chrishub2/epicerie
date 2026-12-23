// =====================================================================
// Plafond quotidien de téléchargement depuis Supabase, par appareil (téléphone ou console).
// Pourquoi : le forfait gratuit permet 5 Go de trafic sortant par mois ; une lecture répétée l'a fait
// dépasser (corrigée le 2026-12-03). Ce plafond arrête toute future boucle avant qu'elle coûte cher.
// - Chaque réponse reçue par le client Supabase est comptée (localStorage, jour local).
// - Au-delà du plafond, les lectures (GET) sont refusées jusqu'au lendemain : l'app continue avec ce
//   qu'elle a déjà. Les écritures passent toujours : rien de ce que tu fais n'est perdu.
// Même règle sur le PC : mcp/plafond_trafic.py (80 Mo par jour).
// =====================================================================
export const PLAFOND = 40 * 1024 * 1024;   // 40 Mo par jour et par appareil
const CLE = 'epicerie.trafic';

const jourLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function lire(stockage, jour) {
  try {
    const v = JSON.parse(stockage.getItem(CLE) || 'null');
    return v && v.jour === jour ? v : { jour, octets: 0, averti: false };
  } catch { return { jour, octets: 0, averti: false }; }
}
function ecrire(stockage, v) { try { stockage.setItem(CLE, JSON.stringify(v)); } catch { /* stockage indisponible */ } }

/** Octets reçus aujourd'hui sur cet appareil. */
export function totalDuJour(stockage = globalThis.localStorage, maintenant = new Date()) {
  return lire(stockage, jourLocal(maintenant)).octets;
}

/** v204 — Vrai si les lectures sont refusées aujourd'hui sur cet appareil (l'app le dit au lieu de paraître déconnectée). */
export function plafondAtteint(stockage = globalThis.localStorage, maintenant = new Date(), plafond = PLAFOND) {
  return lire(stockage, jourLocal(maintenant)).octets >= plafond;
}

/**
 * fetch qui compte et plafonne, à donner à createClient(url, cle, { global: { fetch } }).
 * surPlafond() est appelé une fois par jour, au premier refus.
 */
export function fetchPlafonne({ fetchOrig = globalThis.fetch, stockage = globalThis.localStorage, plafond = PLAFOND,
  surPlafond = () => {}, maintenant = () => new Date() } = {}) {
  return async (entree, init = {}) => {
    const methode = String(init.method || entree?.method || 'GET').toUpperCase();
    const jour = jourLocal(maintenant());
    if ((methode === 'GET' || methode === 'HEAD') && lire(stockage, jour).octets >= plafond) {
      const v = lire(stockage, jour);
      if (!v.averti) { ecrire(stockage, { ...v, averti: true }); try { surPlafond(); } catch { /* sans effet */ } }
      throw new TypeError('Plafond de téléchargement du jour atteint : les lectures reprennent demain.');
    }
    const r = await fetchOrig(entree, init);
    const annonce = Number(r.headers?.get?.('content-length'));
    const compter = (n) => { const v = lire(stockage, jour); ecrire(stockage, { ...v, octets: v.octets + (n || 0) }); };
    if (Number.isFinite(annonce) && annonce > 0) compter(annonce);
    else if (r.clone) r.clone().arrayBuffer().then((b) => compter(b.byteLength)).catch(() => {});   // taille non annoncée : mesurée
    return r;
  };
}
