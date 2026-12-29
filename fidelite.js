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
//  - Familiplus (Familiprix) : 1 point par dollar dépensé (produits admissibles) ; 1 000 pts = 10 $ ; « sans minimum
//    d'échange » (familiprix.com/fr/familiplus, vérifié le 2026-12-14). Aucune tranche publiée : le point est la plus
//    petite unité échangeable.
//  - Récompenses Triangle (Canadian Tire) : on gagne de l'Argent CT, déjà en dollars (« 1 $ en Argent CT équivaut à 1 $ ») ;
//    prime de base 0,4 % avec la carte Triangle (sans carte de crédit) ; « échangez le montant de votre choix »
//    (triangle.canadiantire.ca, page d'accueil et conditions du programme, vérifiées le 2026-12-14). Canadian Tire peut
//    limiter l'échange par achat ou par période : aucune limite publiée, donc aucune ici.
// Non vérifié (rien ici) : maximum d'échange par transaction PC Optimum et Familiplus, activation requise des offres.
//
// Champs : valeurPoint = dollars par unité gagnée ; unite = 'pts' (points) ou 'argent' (le solde est déjà en dollars) ;
// pointsDeBase = unités gagnées par dollar dépensé sans offre (0 = aucune, null = inconnu).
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
    nom: 'Moi', bannieres: ['metro', 'super_c', 'jean_coutu'],   // v217 : bannières vérifiées le 2026-12-29
    // 125 points = 1 $, dès 500 points, par tranches de 125 ; au plus 500 $ par jour (62 500 points) et 200 $ par transaction.
    // Points de base : 1 par dollar chez Metro et Jean Coutu, aucun chez Super C → null (varie selon la bannière).
    valeurPoint: 0.008, echange: { minimum: 500, tranche: 125, maxParJour: 62500 }, pointsDeBase: null,
    source: 'metro.ca/modalites-programme (articles 15 et 16) ; programmemoi.ca/modalites-programme/accumulation', verifieLe: '2026-12-29',
  },
  familiplus: {
    nom: 'Familiplus', bannieres: ['familiprix_extra', 'familiprix_clinique'], unite: 'pts',
    valeurPoint: 0.01, echange: { minimum: 0, tranche: 1, maxParJour: null }, pointsDeBase: 1,
    source: 'familiprix.com/fr/familiplus', verifieLe: '2026-12-14',
  },
  triangle: {
    nom: 'Triangle', bannieres: ['canadian_tire'], unite: 'argent',
    valeurPoint: 1, echange: { minimum: 0, tranche: 0.01, maxParJour: null }, pointsDeBase: 0.004,
    source: 'triangle.canadiantire.ca — accueil et conditions du programme', verifieLe: '2026-12-14',
  },
};

/** 'argent' si le solde du programme est déjà en dollars (Argent CT) ; 'pts' sinon. */
export const unite = (cle) => programme(cle)?.unite || 'pts';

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
  let pts = Number(solde) >= minimum && Number(solde) > 0 ? Math.floor(Number(solde) / tranche + 1e-9) * tranche : 0;
  if (maxParJour != null) pts = Math.min(pts, maxParJour);
  pts = Math.round(pts * 100) / 100;
  return { points: pts, dollars: Math.round(pts * p.valeurPoint * 100) / 100 };
}

/**
 * Numéro de carte lu par la caméra ou tapé → ses chiffres seuls (6 à 30), ou null.
 * v216 : sert au formulaire « Ajouter une carte » et au lecteur de code-barres de la carte.
 */
export function numeroCarte(texte) {
  const n = String(texte ?? '').replace(/[\s-]/g, '');
  return /^\d{6,30}$/.test(n) ? n : null;
}
