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
