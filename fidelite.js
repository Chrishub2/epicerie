// =====================================================================
// Registre des programmes de fidélité (étape 1 du chantier PC Optimum, demande de Chris du 2026-12-14).
// UNE seule source pour les règles d'un programme : valeur d'un point, seuil et tranches d'échange, points de base.
// Module PUR (aucune dépendance), testé par tests/fidelite.test.mjs.
//
// Une règle n'entre ici que si elle est VÉRIFIÉE (source officielle notée). Sinon : null, et l'app n'invente rien.
//  - PC Optimum : 1 000 pts = 1 $ ; échange à partir de 10 000 pts, par tranches de 10 000 (10 $) ; aucun point de base
//    à l'épicerie (tableau officiel des avantages, pcoptimum.ca, vérifié le 2026-12-14). Les événements « Dépensez vos
//    points » donnent plus : 0,001 $ est le plancher.
//  - Scène+ : 1 000 pts = 10 $, par blocs de 1 000 ; au plus 50 000 pts (500 $) par jour ; aucun point de base chez IGA,
//    seulement les offres (iga.ca, conditions Scène+ ; confirmé par un reçu de Chris : 2 000 pts = 20,00 $).
//  - Metro & moi : aucune règle approuvée → valeur inconnue.
// Non vérifié (rien ici) : maximum d'échange par transaction PC Optimum, activation requise des offres en circulaire.
// =====================================================================

export const PROGRAMMES_FIDELITE = {
  pc_optimum: {
    nom: 'PC Optimum', bannieres: ['maxi', 'provigo'],
    valeurPoint: 0.001, echange: { minimum: 10000, tranche: 10000, maxParJour: null }, pointsDeBase: 0,
    source: 'pcoptimum.ca — tableau officiel des avantages', verifieLe: '2026-12-14',
  },
  scene_plus: {
    nom: 'Scène+', bannieres: ['iga'],
    valeurPoint: 0.01, echange: { minimum: 1000, tranche: 1000, maxParJour: 50000 }, pointsDeBase: 0,
    source: 'iga.ca — conditions Scène+ ; reçu IGA de Chris', verifieLe: '2026-12-14',
  },
  metro_moi: {
    nom: 'Moi', bannieres: ['metro', 'super_c'],
    valeurPoint: null, echange: null, pointsDeBase: null,
    source: null, verifieLe: null,
  },
};

/** Règles d'un programme (clé) ; null s'il n'est pas au registre. */
export const programme = (cle) => PROGRAMMES_FIDELITE[cle] || null;

/** Programme dont la bannière fait partie ; null sinon. */
export function programmeDeBanniere(banniere) {
  for (const [cle, p] of Object.entries(PROGRAMMES_FIDELITE)) if (p.bannieres.includes(banniere)) return cle;
  return null;
}

/** Dollars par point VÉRIFIÉS ; null si aucune règle approuvée. */
export const valeurPoint = (cle) => programme(cle)?.valeurPoint ?? null;

/** Valeur en dollars de `pts` points au taux officiel (arrondie au cent) ; null si le taux est inconnu. */
export function valeurPoints(pts, cle) {
  const v = valeurPoint(cle);
  return v != null && Number(pts) >= 0 ? Math.round(Number(pts) * v * 100) / 100 : null;
}

/**
 * Ce qu'un solde permet d'échanger MAINTENANT, selon le seuil et les tranches du programme.
 * → { points, dollars } (0 sous le seuil) ; null si les règles d'échange sont inconnues.
 * Le maximum par jour est respecté ; le maximum par transaction n'est pas connu (non vérifié).
 */
export function echangeable(solde, cle) {
  const p = programme(cle);
  if (!p?.echange || p.valeurPoint == null) return null;
  const { minimum, tranche, maxParJour } = p.echange;
  let pts = Number(solde) >= minimum ? Math.floor(Number(solde) / tranche) * tranche : 0;
  if (maxParJour != null) pts = Math.min(pts, maxParJour);
  return { points: pts, dollars: Math.round(pts * p.valeurPoint * 100) / 100 };
}
