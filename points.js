// =====================================================================
// Points de fidélité d'après les reçus (v190, tâche n° 86 — demande de Chris du 2026-12-14) :
// par carte de fidélité et par magasin, l'argent payé avec des points, les points gagnés et les achats.
// Module PUR, testé par tests/points.test.mjs.
//
// Ce qui est compté vient de ce qui est IMPRIMÉ sur le reçu, jamais d'une valeur supposée du point :
//  - « payé en points » = le montant en dollars écrit sur la ligne d'échange (« Points Scène+ échangés : 2000
//    (argent Scène+ 20,00 $) ») ; sans montant en dollars lisible, la ligne n'est pas comptée en argent ;
//  - la valeur d'un point n'est donnée que si elle est CONSTATÉE (dollars ÷ points échangés sur tes reçus).
// Limite : la ligne d'échange est lue dans les « autres informations » du reçu, dont le libellé varie d'un reçu
// à l'autre. Une tournure inconnue n'est pas reconnue (rien n'est inventé).
// =====================================================================

/** Programme (clé de PROGRAMMES) à partir du texte imprimé sur le reçu ; null si inconnu. */
export function programmeDe(texte) {
  const t = String(texte || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/scene/.test(t)) return 'scene_plus';
  if (/optimum/.test(t)) return 'pc_optimum';
  if (/\bmoi\b/.test(t)) return 'metro_moi';
  return null;
}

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
  return null;
}

const arr2 = (x) => Math.round(x * 100) / 100;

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
      x.achats += Number(r.total) > 0 ? Number(r.total) : 0;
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
//  - PC Optimum : 1 000 points = 1 $ (règle déjà approuvée, agents/donnees_flipp.py).
// Metro & moi et les autres : aucune valeur tant qu'aucune règle n'est approuvée (rien de deviné).
// Ces points sont un crédit pour un achat futur : ils ne sont JAMAIS retirés du prix comparé.
// =====================================================================
import { PROGRAMME_DE_BANNIERE } from './normalise.js';

export const VALEUR_POINT_OFFICIELLE = { scene_plus: 0.01, pc_optimum: 0.001 };
const NOM_COURT = { scene_plus: 'Scène+', pc_optimum: 'PC Optimum', metro_moi: 'Moi' };
const _N = '(\\d[\\d\\s\\u00a0\\u202f]*(?:[.,]\\d{1,2})?)';
const RE_PTS_OFFRE = /(?<![\d.,x×])(\d[\d\s\u00a0\u202f]*)\s*(?:sc[eè]ne\s*\+?\s*)?(?:pts|points)\b/i;
const RE_VALEURS = [new RegExp(`valeur\\s*(?:de\\s*)?${_N}\\s*(\\$|¢)`, 'i'), new RegExp(`${_N}\\s*(\\$|¢)\\s*(?:de\\s+)?remises?\\s+en\\s+points`, 'i'),
  new RegExp(`(?:pts|points)\\s*=\\s*${_N}\\s*(\\$|¢)`, 'i')];

/**
 * Points offerts par une offre → { pts, minimum, programme, valeur } ; null s'il n'y en a pas de clairs.
 *  - minimum : « à l'achat de 2 » → 2 (les points sont pour l'ensemble, pas par article) ; sinon 1 ;
 *  - valeur : dollars pour ces points (null si aucune valeur écrite ni taux officiel, ou valeur invraisemblable : plus de 5 ¢ le point) ;
 *  - jamais lus : les multiplicateurs (« 5X les points », « 20x pts ») et les points par tranche (« pour chaque 10 $ dépensés »).
 */
export function pointsOffre(conditions, banniere = null) {
  const c = String(conditions || '').replace(/[\u00a0\u202f]/g, ' ');
  if (!c || /pour\s+chaque|par\s+tranche|\bchaque\s+\d/i.test(c)) return null;
  const m = RE_PTS_OFFRE.exec(c);
  const pts = m ? nombre(m[1]) : null;
  if (!(pts > 0)) return null;
  const programme = programmeDe(c) || (NOM_COURT[PROGRAMME_DE_BANNIERE[banniere]] ? PROGRAMME_DE_BANNIERE[banniere] : null);
  const achat = /[àa]\s+l['’]achat\s+de\s+(\d+)/i.exec(c);
  let valeur = null;
  for (const re of RE_VALEURS) {
    const v = re.exec(c);
    if (v) { valeur = nombre(v[1]); if (valeur != null && v[2] === '¢') valeur /= 100; break; }
  }
  if (valeur == null && VALEUR_POINT_OFFICIELLE[programme]) valeur = pts * VALEUR_POINT_OFFICIELLE[programme];
  if (valeur != null && (!(valeur > 0) || valeur > pts * 0.05)) valeur = null;
  return { pts, minimum: achat ? Number(achat[1]) : 1, programme, valeur: valeur != null ? arr2(valeur) : null };
}

/** « + 200 pts Scène+ (2,00 $) à l'achat de 2 » ; sans valeur connue : « + 500 pts Moi ». court = sans le nom du programme. */
export function textePointsOffre(p, { court = false } = {}) {
  if (!p) return '';
  const dollars = p.valeur != null ? ` (${p.valeur.toFixed(2).replace('.', ',')} $)` : '';
  const prog = !court && NOM_COURT[p.programme] ? ` ${NOM_COURT[p.programme]}` : '';
  return `+ ${p.pts.toLocaleString('fr-CA')} pts${prog}${dollars}${p.minimum > 1 ? ` à l'achat de ${p.minimum}` : ''}`;
}
