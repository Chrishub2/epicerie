// =====================================================================
// Historique des prix (v179, demande de Chris du 2026-12-13) : à partir des relevés datés d'un produit,
// repérer les hausses et les baisses du prix RÉGULIER, et les changements de format (dont la « réduflation » :
// format plus petit, prix au kilo plus haut).
//
// Module pur : testé par tests/historique-prix.test.mjs. Les relevés sont préparés par epiceries.js.
//
// Un relevé : { date: 'AAAA-MM-JJ', cle, banniere, pu, regulierPu, rabais, format, aff, source }
//   cle        = série comparable : même magasin, même produit, même famille de source (magasin ou en ligne) ;
//   pu         = prix comparable (au kg, au L ou à l'unité) tel que relevé ;
//   regulierPu = prix régulier comparable quand le relevé est un rabais (null s'il n'est pas connu).
// =====================================================================
import { analyserFormat, normaliser } from './normalise.js';

export const SEUIL_CHANGEMENT = 2;   // % : en dessous, c'est un arrondi, pas un changement

const formatDe = (f) => { const a = analyserFormat(f); return a && a.total > 0 ? { base: a.base, total: a.total } : null; };
const arr1 = (x) => Math.round(x * 10) / 10;

/** Famille de la source d'un prix : « en ligne » (site, épiceries.ca) ou « magasin » (reçu, photo, saisie, circulaire). */
export const familleSource = (source) => (source === 'site_banniere' || source === 'epiceries_ca' ? 'enligne' : 'magasin');

/**
 * Relevé daté à partir d'un prix gardé dans l'app (reçu, photo, saisie, circulaire, site) ; null si le prix est annulé,
 * sans date, ou impossible à ramener à l'unité de la fiche.
 */
export function releveDePrix(p, article) {
  const date = String(p?.observeLe || p?.debut || '').slice(0, 10);
  if (!p || p.annule || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const n = normaliser(p.offre, p.format || article?.format, article?.uniteRef);
  if (n.prixUnitaire == null) return null;
  const rabais = !!p.type && p.type !== 'regulier';
  return { date, banniere: p.banniere, cle: `${p.banniere}|${p.varianteId || ''}|${familleSource(p.source)}`,
    pu: n.prixUnitaire, rabais, regulierPu: rabais && p.prixRegulier > 0 && p.prixNum > 0 ? n.prixUnitaire * (p.prixRegulier / p.prixNum) : null,
    format: p.format || article?.format || null, aff: typeof p.offre === 'number' ? `${p.offre.toFixed(2).replace('.', ',')} $` : String(p.offre ?? ''), source: p.source };
}

/**
 * Changements repérés dans les relevés, du plus récent au plus ancien. Dans chaque série (cle), on suit le prix
 * RÉGULIER comparable : un rabais qui commence ou finit n'est pas une hausse. Un rabais sans régulier connu est ignoré.
 *  - { type: 'hausse' | 'baisse', banniere, de, a, avant, apres, pct }
 *  - { type: 'format', banniere, de, a, formatAvant, formatApres, pctFormat, avant, apres, pct, reduflation }
 * de / a = dates des deux relevés comparés ; avant / apres = prix comparables ; pct = variation du prix comparable.
 */
export function changementsPrix(releves, { seuil = SEUIL_CHANGEMENT } = {}) {
  const series = new Map();
  for (const r of releves || []) {
    if (!r?.date || !r.cle) continue;
    if (!series.has(r.cle)) series.set(r.cle, []);
    series.get(r.cle).push(r);
  }
  const out = [];
  for (const rs of series.values()) {
    rs.sort((x, y) => x.date.localeCompare(y.date));
    let avant = null;
    for (const r of rs) {
      const reg = r.rabais ? r.regulierPu : r.pu;
      if (!(reg > 0)) continue;
      const cur = { date: r.date, reg, format: r.format || null, f: formatDe(r.format), banniere: r.banniere };
      if (avant && cur.date !== avant.date) {
        const pct = ((cur.reg - avant.reg) / avant.reg) * 100;
        const base = { banniere: r.banniere, de: avant.date, a: cur.date, avant: avant.reg, apres: cur.reg, pct: arr1(pct) };
        const pctFormat = avant.f && cur.f && avant.f.base === cur.f.base ? ((cur.f.total - avant.f.total) / avant.f.total) * 100 : 0;
        if (Math.abs(pctFormat) > seuil) {
          out.push({ type: 'format', ...base, formatAvant: avant.format, formatApres: cur.format, pctFormat: arr1(pctFormat),
            reduflation: pctFormat < 0 && pct > seuil });
        } else if (Math.abs(pct) >= seuil) out.push({ type: pct > 0 ? 'hausse' : 'baisse', ...base });
      }
      if (!avant || cur.date !== avant.date) avant = cur;
    }
  }
  return out.sort((x, y) => y.a.localeCompare(x.a) || x.banniere.localeCompare(y.banniere));
}

/** Relevés du plus récent au plus ancien, sans doublon exact (même jour, même série, même prix). */
export function relevesTries(releves) {
  const vus = new Set();
  return [...(releves || [])].filter((r) => r?.date)
    .sort((x, y) => y.date.localeCompare(x.date) || String(x.banniere).localeCompare(String(y.banniere)))
    .filter((r) => { const k = `${r.date}|${r.cle}|${r.pu}`; if (vus.has(k)) return false; vus.add(k); return true; });
}
