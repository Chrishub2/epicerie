// =====================================================================
// Points de fidélité d'après les reçus (v190, tâche n° 86 — demande de Chris du 2026-12-14) :
// par carte de fidélité et par magasin, l'argent payé avec des points, les points gagnés et les achats.
// Module PUR, testé par tests/points.test.mjs.
//
// Ce qui est compté vient de ce qui est IMPRIMÉ sur le reçu, jamais d'une valeur supposée du point :
//  - « payé en points » = le montant en dollars écrit sur la ligne d'échange (« Points Scène+ échangés : 2000
//    (argent Scène+ 20,00 $) ») ; sans montant en dollars lisible, la ligne n'est pas comptée en argent ;
//  - la valeur d'un point n'est donnée que si elle est CONSTATÉE (dollars ÷ points échangés sur tes reçus).
// Limite : la ligne d'échange est lue dans les champs dédiés (v200), sinon dans les « autres informations » ou une ligne
// négative du reçu, dont le libellé varie. Une tournure inconnue n'est pas reconnue (rien n'est inventé).
// =====================================================================

/** Programme (clé de PROGRAMMES) à partir du texte imprimé sur le reçu ; null si inconnu. */
export function programmeDe(texte) {
  const t = String(texte || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/scene/.test(t)) return 'scene_plus';
  if (/optimum/.test(t)) return 'pc_optimum';
  if (/\bmoi\b/.test(t)) return 'metro_moi';
  if (/familiplus|familiprix/.test(t)) return 'familiplus';
  if (/triangle|argent\s*(?:ct|canadian)/.test(t)) return 'triangle';
  return null;
}

const arr2 = (x) => Math.round(x * 100) / 100;
const nombre = (s) => { const n = Number(String(s).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')); return isFinite(n) ? n : null; };

/**
 * Points échangés à la caisse d'après un reçu → { points, argent } (chacun null s'il n'est pas lisible) ; null sans échange.
 * Champs lus : recu.pointsEchanges / recu.argentPoints s'ils existent, sinon la ligne d'échange dans recu.autres.
 */
export function echangePoints(recu) {
  if (!recu) return null;
  if (recu.pointsEchanges > 0 || recu.argentPoints > 0) return { points: recu.pointsEchanges > 0 ? recu.pointsEchanges : null, argent: recu.argentPoints > 0 ? recu.argentPoints : null };
  for (const x of recu.autres || []) {
    const lib = String(x?.libelle || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!/\bpoints?\b|\bpts\b/.test(lib) || !/echang|utilis|rachet|appliqu/.test(lib) || /confirm|gagn|accumul|obten|solde/.test(lib)) continue;
    const v = String(x.valeur || '');
    const mArgent = /(\d[\d\s\u00a0\u202f]*[.,]\d{2})\s*\$/.exec(v);
    const sansArgent = mArgent ? v.replace(mArgent[0], ' ') : v;
    const mPoints = /(\d[\d\s\u00a0\u202f]*)(?![\d.,])/.exec(sansArgent);
    const points = mPoints ? nombre(mPoints[1]) : null, argent = mArgent ? nombre(mArgent[1]) : null;
    if (points > 0 || argent > 0) return { points: points > 0 ? points : null, argent: argent > 0 ? argent : null };
  }
  // v200 (étape 6) : l'échange imprimé comme une LIGNE négative du reçu (« ARGENT SCENE+ (POINTS SCENE+ -2000) -20,00 »)
  for (const l of recu.lignes || []) {
    const prix = Number(l?.prix);
    if (!(prix < 0)) continue;
    const lib = String(l?.libelle || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!/\b(argent|points?|pts)\b/.test(lib) || !/scene|optimum|\bmoi\b|familiplus|triangle|\bct\b/.test(lib) || /rabais|coupon|gagn|bonus/.test(lib)) continue;
    const mPoints = /(\d[\d\s\u00a0\u202f]{2,})(?![\d.,])/.exec(lib.replace(/\$|\d+[.,]\d{2}/g, ' '));
    const points = mPoints ? nombre(mPoints[1]) : null;
    return { points: points > 0 ? points : null, argent: Math.round(-prix * 100) / 100 };
  }
  return null;
}

/**
 * v200 (étape 6, règle de Chris : « ne jamais comptabiliser deux fois une économie ») — les chiffres d'un reçu, séparés :
 * poche = payé de ta poche (total imprimé) ; points = payé avec des points (échange imprimé, en $) ;
 * achats = poche + points ; economise = rabais du magasin (« économisé ») ; ptsGagnes = points gagnés (en banque, pas une économie).
 */
export function decompositionRecu(recu) {
  const total = Number(recu?.total);
  const ech = echangePoints(recu);
  const points = ech?.argent > 0 ? ech.argent : 0;
  const poche = Number.isFinite(total) && recu?.total != null ? total : null;
  return {
    poche, points, ptsEchanges: ech?.points || null,
    achats: poche != null ? arr2(poche + points) : null,
    economise: recu?.economies != null && Number.isFinite(Number(recu.economies)) ? Number(recu.economies) : null,
    ptsGagnes: Number(recu?.pointsGagnes) > 0 ? Number(recu.pointsGagnes) : null,
  };
}


/**
 * Bilan par carte et par magasin, d'après les reçus où un programme de fidélité est imprimé.
 * → { lignes: [{ programme, banniere, carteId, nRecus, achats, pointsGagnes, pointsEchanges, argentEchange, nEchanges }],
 *     programmes: [{ programme, carteId, nRecus, achats, pointsGagnes, pointsEchanges, argentEchange, valeurPoint, solde: {date, solde} | null }],
 *     argentEchange (total), depuis, jusqua }
 * valeurPoint = dollars par point CONSTATÉS (échanges où points et dollars sont lisibles) ; null sinon.
 * `depuis` (« AAAA-MM-JJ », facultatif) borne les reçus comptés.
 */
export function bilanPoints(recus, cartes = [], depuis = '') {
  const lignes = new Map(), progs = new Map();
  let d0 = null, d1 = null;
  for (const r of recus || []) {
    const programme = programmeDe(r?.programmeFidelite);
    const date = String(r?.date || '').slice(0, 10);
    if (!programme || !r.banniere || (depuis && date < depuis)) continue;
    const carteId = (cartes || []).find((c) => c.programme === programme)?.id || null;
    const cle = `${programme}|${r.banniere}`;
    const l = lignes.get(cle) || lignes.set(cle, { programme, banniere: r.banniere, carteId, nRecus: 0, achats: 0, pointsGagnes: 0, pointsEchanges: 0, argentEchange: 0, nEchanges: 0 }).get(cle);
    const p = progs.get(programme) || progs.set(programme, { programme, carteId, nRecus: 0, achats: 0, pointsGagnes: 0, pointsEchanges: 0, argentEchange: 0, ptsVal: 0, argVal: 0, solde: null }).get(programme);
    const ech = echangePoints(r);
    for (const x of [l, p]) {
      x.nRecus++;
      x.achats += (Number(r.total) > 0 ? Number(r.total) : 0) + (ech?.argent || 0);   // v200 : achats = payé de ta poche + payé en points
      x.pointsGagnes += Number(r.pointsGagnes) > 0 ? Number(r.pointsGagnes) : 0;
      if (ech) { x.pointsEchanges += ech.points || 0; x.argentEchange += ech.argent || 0; }
    }
    if (ech) l.nEchanges++;
    if (ech?.points && ech?.argent) { p.ptsVal += ech.points; p.argVal += ech.argent; }
    if (r.soldePoints != null && date && (!p.solde || date >= p.solde.date)) p.solde = { date, solde: Number(r.soldePoints) };
    if (date) { if (!d0 || date < d0) d0 = date; if (!d1 || date > d1) d1 = date; }
  }
  const net = (x) => ({ ...x, achats: arr2(x.achats), argentEchange: arr2(x.argentEchange) });
  const programmes = [...progs.values()].map(({ ptsVal, argVal, ...x }) => ({ ...net(x), valeurPoint: ptsVal > 0 ? argVal / ptsVal : null }))
    .sort((a, b) => b.achats - a.achats || a.programme.localeCompare(b.programme));
  return { lignes: [...lignes.values()].map(net).sort((a, b) => a.programme.localeCompare(b.programme) || b.achats - a.achats || a.banniere.localeCompare(b.banniere)),
    programmes, argentEchange: arr2(programmes.reduce((s, x) => s + x.argentEchange, 0)), depuis: d0, jusqua: d1 };
}

// =====================================================================
// Points offerts par une circulaire (v191, demande de Chris du 2026-12-14) : « 200 pts Scène+ à l'achat de 2 ».
// Le texte est dans les conditions de l'offre ; on en tire le nombre de points, le minimum d'achat et la valeur en dollars.
// La valeur est celle ÉCRITE dans l'offre (« valeur 50 ¢ », « 2 $ remise en points ») ; sinon le taux officiel du programme :
//  - Scène+ : 1 000 points = 10 $ (iga.ca, conditions du programme ; confirmé par un reçu de Chris) ;
//  - PC Optimum : 1 000 points = 1 $ (règle déjà approuvée, agents/donnees_flipp.py) ;
//  - Moi (Metro, Super C, Jean Coutu) : 125 points = 1 $ (metro.ca, modalités du programme, lues le 2026-12-29).
// Un programme absent du registre : aucune valeur (rien de deviné).
// Ces points sont un crédit pour un achat futur : ils ne sont JAMAIS retirés du prix comparé.
// =====================================================================
import { PROGRAMME_DE_BANNIERE } from './normalise.js';
import { PROGRAMMES_FIDELITE, valeurPoint } from './fidelite.js';

/** Taux vérifiés, tirés du registre (app/fidelite.js) : { scene_plus: 0.01, pc_optimum: 0.001, metro_moi: 0.008… }. */
export const VALEUR_POINT_OFFICIELLE = Object.fromEntries(Object.entries(PROGRAMMES_FIDELITE)
  .filter(([, p]) => p.valeurPoint != null).map(([k, p]) => [k, p.valeurPoint]));
const NOM_COURT = Object.fromEntries(Object.entries(PROGRAMMES_FIDELITE).map(([k, p]) => [k, p.nom]));
const _N = '(\\d[\\d\\s\\u00a0\\u202f]*(?:[.,]\\d{1,2})?)';
const RE_PTS_OFFRE = /(?<![\d.,x×])(\d[\d\s\u00a0\u202f]*)\s*(?:sc[eè]ne\s*\+?\s*)?(?:pts|points)\b/i;
const RE_VALEURS = [new RegExp(`valeur\\s*(?:de\\s*)?${_N}\\s*(\\$|¢)`, 'i'), new RegExp(`${_N}\\s*(\\$|¢)\\s*(?:de\\s+)?remises?\\s+en\\s+points`, 'i'),
  new RegExp(`(?:pts|points)\\s*=\\s*${_N}\\s*(\\$|¢)`, 'i')];

/**
 * Étape 2 du chantier PC Optimum — offre de points STRUCTURÉE, lue dans les conditions d'une offre.
 * → null s'il n'y a pas de points clairs, sinon :
 * { type, portee, programme, pts, valeur, minimumQuantite, minimumDepense, parTranche, multiplicateur, perso }
 *  - type 'fixe'           : « 200 pts Scène+ à l'achat de 2 » → pts 200, minimumQuantite 2, valeur 2 $ ;
 *  - type 'par_dollar'     : « 10 pts par dollar », « 500 pts pour chaque 10 $ dépensés » → parTranche { pts, dollars } ;
 *                            valeur = dollars de points par dollar dépensé (null si le taux du programme est inconnu) ;
 *  - type 'multiplicateur' : « 5X les points » → multiplicateur 5 ; valeur null (aucun point de base à l'épicerie) ;
 *  - portee 'panier' si un montant de dépense est exigé (« avec un achat de 100 $ ») : minimumDepense 100.
 *    Une offre de panier ne s'affiche jamais sur le prix d'un produit (elle sera comptée dans le panier, étape 4) ;
 *  - perso : offre personnalisée (chargée sur la carte de ce foyer) ; vrai seulement si l'appelant le dit.
 * valeur (fixe) = celle ÉCRITE dans l'offre, sinon le taux du registre ; null si invraisemblable (plus de 5 ¢ le point).
 * Les points sont un crédit pour un achat futur : jamais retirés du prix payé.
 */
export function offrePoints(conditions, banniere = null, { perso = false } = {}) {
  const c = String(conditions || '').replace(/[\u00a0\u202f]/g, ' ');
  if (!c) return null;
  const programme = programmeDe(c) || (NOM_COURT[PROGRAMME_DE_BANNIERE[banniere]] ? PROGRAMME_DE_BANNIERE[banniere] : null);
  const vp = valeurPoint(programme);
  const depense = /(?:achat|d[ée]pens\w*)\s+(?:minimum\s+)?(?:de\s+)?(\d[\d\s]*(?:[.,]\d{1,2})?)\s*\$\s*(?:ou\s+plus)?/i.exec(c);
  const minimumDepense = depense && !/pour\s+chaque|par\s+tranche/i.test(c.slice(Math.max(0, depense.index - 15), depense.index)) ? nombre(depense[1]) : null;
  const base = { programme, minimumQuantite: 1, minimumDepense, portee: minimumDepense ? 'panier' : 'produit', perso: !!perso,
    pts: null, valeur: null, parTranche: null, multiplicateur: null };

  const mult = /(\d+)\s*[x×]\s*(?:les\s+|plus\s+de\s+)?(?:pts|points)\b/i.exec(c);
  if (mult) return { ...base, type: 'multiplicateur', multiplicateur: Number(mult[1]) };

  const tranche = new RegExp(`${_N}\\s*(?:sc[eè]ne\\s*\\+?\\s*)?(?:pts|points)\\b[^;]*?(?:pour\\s+chaque|par\\s+tranche\\s+de|par)\\s+(?:${_N}\\s*\\$|dollar)`, 'i').exec(c);
  if (tranche) {
    const pts = nombre(tranche[1]), dollars = tranche[2] != null ? nombre(tranche[2]) : 1;
    if (!(pts > 0) || !(dollars > 0)) return null;
    return { ...base, type: 'par_dollar', portee: 'panier', minimumDepense: null, parTranche: { pts, dollars },
      valeur: vp != null ? Math.round((pts * vp / dollars) * 10000) / 10000 : null };
  }

  const m = RE_PTS_OFFRE.exec(c);
  const pts = m ? nombre(m[1]) : null;
  if (!(pts > 0)) return null;
  const achat = /[àa]\s+l['’]achat\s+de\s+(\d+)(?!\s*(?:[.,]\d|\$|\d))/i.exec(c);
  let valeur = null;
  for (const re of RE_VALEURS) {
    const v = re.exec(c);
    if (v) { valeur = nombre(v[1]); if (valeur != null && v[2] === '¢') valeur /= 100; break; }
  }
  if (valeur == null && vp != null) valeur = pts * vp;
  if (valeur != null && (!(valeur > 0) || valeur > pts * 0.05)) valeur = null;
  return { ...base, type: 'fixe', pts, minimumQuantite: achat ? Number(achat[1]) : 1, valeur: valeur != null ? arr2(valeur) : null };
}

/**
 * Points d'un PRODUIT affichés sur son prix (v191) → { pts, minimum, programme, valeur } ; null sinon.
 * Seulement les offres fixes liées au produit : les offres de panier, par dollar et les multiplicateurs n'y vont pas.
 */
export function pointsOffre(conditions, banniere = null) {
  const o = offrePoints(conditions, banniere);
  if (!o || o.type !== 'fixe' || o.portee !== 'produit') return null;
  return { pts: o.pts, minimum: o.minimumQuantite, programme: o.programme, valeur: o.valeur };
}

/** « + 200 pts Scène+ (2,00 $) à l'achat de 2 » ; sans valeur connue : « + 500 pts Moi ». court = sans le nom du programme. */
export function textePointsOffre(p, { court = false } = {}) {
  if (!p) return '';
  const dollars = p.valeur != null ? ` (${p.valeur.toFixed(2).replace('.', ',')} $)` : '';
  const prog = !court && NOM_COURT[p.programme] ? ` ${NOM_COURT[p.programme]}` : '';
  return `+ ${p.pts.toLocaleString('fr-CA')} pts${prog}${p.perso ? ' perso' : ''}${dollars}${p.minimum > 1 ? ` à l'achat de ${p.minimum}` : ''}`;
}

// =====================================================================
// Coût après points (étape 3 du chantier PC Optimum, maquette cout-net-v1 approuvée par Chris le 2026-12-14).
// Le prix payé à la caisse n'est JAMAIS changé : le coût après points est une 2e information, affichée et classée
// seulement quand l'interrupteur « Compter les points » est ouvert (fermé par défaut, gardé sur ce téléphone).
// Sans valeur vérifiée du point (Metro & moi) : rien n'est calculé.
// =====================================================================

/** Coût d'UN article après points → dollars ; null si rien à calculer. « À l'achat de 2 » : la valeur est répartie sur les 2. */
export function coutNetArticle(prixArticle, p) {
  if (!p || p.valeur == null || !(p.valeur > 0) || prixArticle == null || !(prixArticle > 0)) return null;
  return arr2(Math.max(0, prixArticle - p.valeur / (p.minimum || 1)));
}

/** Points réellement gagnés pour une quantité : une fois par tranche complète du minimum. → { pts, valeur } (valeur null si inconnue). */
export function pointsPourQuantite(p, quantite) {
  if (!p || !(p.pts > 0)) return { pts: 0, valeur: 0 };
  const fois = Math.floor((Number(quantite) || 0) / (p.minimum || 1));
  return { pts: fois * p.pts, valeur: p.valeur != null ? arr2(fois * p.valeur) : null };
}

/** Avantage total en % du prix régulier (rabais + points) ; null si le régulier est inconnu ou sans avantage. */
export function avantagePct(regulier, net) {
  if (!(regulier > 0) || net == null || !(net < regulier)) return null;
  return Math.round(((regulier - net) / regulier) * 10000) / 100;
}

const PREF_COMPTER = 'points.compter';   // interrupteur « Compter les points » (ce téléphone)
export function compterPoints() { try { return localStorage.getItem(PREF_COMPTER) === '1'; } catch { return false; } }
export function reglerCompterPoints(oui) { try { localStorage.setItem(PREF_COMPTER, oui ? '1' : '0'); } catch { /* navigation privée */ } }

// =====================================================================
// Étape 4 du chantier PC Optimum — offres de PANIER dans « Ton plan » (accord de Chris du 2026-12-14 : « GO pour l'étape 4 »).
// Une offre de panier (« 500 pts Scène+ avec un achat de 100 $ », « 500 pts pour chaque 10 $ ») dépend du sous-total d'un
// arrêt, pas d'un produit. Règles du cahier des charges de Chris :
//  - jamais deux fois : une offre fixe compte UNE fois par arrêt ; deux arrêts de la même bannière ne la doublent pas ;
//  - les points ne sont jamais un rabais immédiat : le total payé ne change pas ; seul le « coût après points » en tient
//    compte, et seulement si l'interrupteur « Compter les points » est ouvert ;
//  - hypothèse : le seuil est comparé au sous-total AVANT taxes des articles du plan (les conditions exactes, ex. produits
//    exclus, ne sont pas connues) ; d'où « Il manque X $ », jamais « garanti ».
// Source des offres : e.offresPanier [{ id, banniere, conditions, debut, fin, perso }] (vide tant que l'étape 5 —
// offres perso par capture — ou la lecture des circulaires ne les remplit pas).
// =====================================================================

/** Offres de panier en cours (date du jour comprise) → [{ ...offrePoints(), banniere, id }]. */
export function offresPanierActives(brutes, auj) {
  const out = [];
  for (const x of brutes || []) {
    if (!x?.banniere || (x.debut && String(x.debut).slice(0, 10) > auj) || (x.fin && String(x.fin).slice(0, 10) < auj)) continue;
    const o = offrePoints(x.conditions, x.banniere, { perso: !!x.perso });
    if (o && o.portee === 'panier' && (o.type === 'fixe' || o.type === 'par_dollar')) out.push({ ...o, banniere: x.banniere, id: x.id || null });
  }
  return out;
}

/**
 * Ce que les offres de panier d'UNE bannière donnent pour un sous-total d'arrêt.
 * → { atteintes: [{ offre, pts, valeur }], valeur (somme connue), prochaine: { offre, manque } | null }
 * prochaine = le seuil non atteint le plus proche, seulement s'il manque au plus `maxManque` $.
 */
export function bonusPanier(sousTotal, offres, { maxManque = 25 } = {}) {
  const st = Number(sousTotal) || 0;
  const atteintes = [];
  let prochaine = null;
  for (const o of offres || []) {
    if (o.type === 'par_dollar') {
      const fois = Math.floor(st / o.parTranche.dollars + 1e-9);
      if (fois > 0) {
        const vp = valeurPoint(o.programme);
        atteintes.push({ offre: o, pts: fois * o.parTranche.pts, valeur: vp != null ? arr2(fois * o.parTranche.pts * vp) : null });
      }
      continue;
    }
    if (st + 1e-9 >= o.minimumDepense) atteintes.push({ offre: o, pts: o.pts, valeur: o.valeur });
    else {
      const manque = arr2(o.minimumDepense - st);
      if (manque <= maxManque && (!prochaine || manque < prochaine.manque)) prochaine = { offre: o, manque };
    }
  }
  return { atteintes, valeur: arr2(atteintes.reduce((t, a) => t + (a.valeur || 0), 0)), prochaine };
}

/**
 * Points d'un plan (résultat d'optimiser) : points des produits + offres de panier, par programme et par arrêt.
 * Chaque bannière n'est comptée qu'une fois pour ses offres de panier (sous-total de tous ses arrêts réunis).
 * → { parProg: { [programme]: { pts, valeur, inconnu } }, valeur, panier: [{ banniere, sousTotal, atteintes, prochaine }] }
 */
export function pointsDuPlan(r, offresPanier = [], opts = {}) {
  const parProg = {};
  const ajouter = (prog, pts, valeur) => {
    if (!(pts > 0)) return;
    const x = parProg[prog || ''] ||= { pts: 0, valeur: 0, inconnu: false };
    x.pts += pts;
    if (valeur == null) x.inconnu = true; else x.valeur = arr2(x.valeur + valeur);
  };
  const parBan = new Map();
  for (const x of r?.affect || []) {
    const o = x.choix.offre;
    const g = o?.pointsBonis ? pointsPourQuantite(o.pointsBonis, x.l.quantite) : null;
    if (g?.pts) ajouter(o.pointsBonis.programme, g.pts, g.valeur);
    const b = o?.banniere || x.choix.cle;
    parBan.set(b, (parBan.get(b) || 0) + (Number(x.choix.cout) || 0));
  }
  const panier = [];
  for (const [banniere, sousTotal] of parBan) {
    const offres = (offresPanier || []).filter((o) => o.banniere === banniere);
    if (!offres.length) continue;
    const b = bonusPanier(sousTotal, offres, opts);
    for (const a of b.atteintes) ajouter(a.offre.programme, a.pts, a.valeur);
    if (b.atteintes.length || b.prochaine) panier.push({ banniere, sousTotal: arr2(sousTotal), atteintes: b.atteintes, prochaine: b.prochaine });
  }
  const valeur = arr2(Object.values(parProg).reduce((t, x) => t + x.valeur, 0));
  return { parProg, valeur, panier };
}
