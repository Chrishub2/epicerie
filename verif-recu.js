// =====================================================================
// Vérification d'un reçu (maquette verif-recu-v1, approuvée par Chris le 27 déc. 2026).
// Sans dépendance à l'app : testable avec node.
//
// Une erreur de caisse, c'est un prix payé plus haut que le prix affiché dans CE magasin, pour CE produit,
// avec une preuve forte. Le repère de tous les jours est le dernier prix payé au même magasin (même libellé),
// qui marche même sans fiche. « Moins cher ailleurs » n'est jamais une erreur.
// =====================================================================
import { modeRabais, prixParArticle, pesee, estPese, nbArticles, natureLigne, etatLigne, prixRegulierLigne, ecartVerdict, montantNet } from './lignes-recu.js';

const TOLERANCE = 0.02;      // $ : en deçà, c'est le même prix
const DEMESURE = 2.5;        // au-delà, on compare sûrement un paquet à une unité
const JOURS_INDICATIF = 14;  // un prix vu en ligne plus vieux ne dit rien sur la caisse
const JOURS_AILLEURS = 60;
const cent = (x) => Math.round(x * 100) / 100;
const sansAccent = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const jourRecu = (r) => r?.date || String(r?.cree || '').slice(0, 10);
export const cleLibelle = (l) => sansAccent(l?.libelle).replace(/\s+/g, ' ').trim();

/** Ligne qui compte comme un article acheté : ni consigne, ni coupon, ni rabais négatif, ni « aucun produit » choisi à la main. */
export const estArticle = (l) => natureLigne(l) === 'produit' && etatLigne(l) !== 'hors' && Number(l?.prix) > 0;

/** Prix d'une ligne pour la comparer : { prix, regulier, unite } — au kg si elle est pesée, sinon par article ; null si on ne peut pas. */
export function prixCompare(l, mode) {
  if (estPese(l)) {
    const p = pesee(l);
    if (!p?.qte) return null;
    const kg = p.unite === 'lb' ? p.qte * 0.45359237 : p.qte;
    const paye = montantNet(l, mode) / kg;
    return { prix: cent(paye), regulier: cent(mode === 'net' ? (Number(l.prix) + (Number(l.rabais) || 0)) / kg : Number(l.prix) / kg), unite: '/kg' };
  }
  const prix = cent(prixParArticle(l, mode));
  return { prix, regulier: prixRegulierLigne(l, mode) ?? prix, unite: '' };
}

/** Dernier achat du même libellé, à la même bannière, avant ce reçu : { date, prix, regulier, unite } ou null. */
export function dernierPrix(r, l, recus = []) {
  const jour = jourRecu(r), cle = cleLibelle(l);
  if (!r?.banniere || !jour || !cle) return null;
  let best = null;
  for (const x of recus) {
    const j = jourRecu(x);
    if (x === r || x.id === r.id || x.banniere !== r.banniere || !j || j >= jour || (best && j <= best.date)) continue;
    const y = (x.lignes || []).find((z) => estArticle(z) && cleLibelle(z) === cle);
    const p = y && prixCompare(y, modeRabais(x));
    if (p) best = { date: j, ...p };
  }
  return best;
}

/** Le prix trouvé parle-t-il de la même marque ? Sans marque lue ou sans nom de produit, on ne peut pas dire non. */
export function memeMarque(marque, produit) {
  const mots = sansAccent(marque).split(/[^a-z0-9]+/).filter((m) => m.length >= 2);
  return !mots.length || !produit || mots.some((m) => sansAccent(produit).split(/[^a-z0-9]+/).includes(m));
}

const autreFormat = (vd) => (vd.explication || []).some((x) => /^Aucun prix connu pour cette marque/.test(x));
const age = (date, src) => (date && src?.observeLe ? Math.round((Date.parse(date) - Date.parse(src.observeLe.slice(0, 10))) / 864e5) : Infinity);
const enVigueur = (date, src) => !!(src?.debut && src.fin && date && src.debut <= date && date <= src.fin);
export const cleDouble = (l, mode) => `${cleLibelle(l)}|${prixCompare(l, mode)?.prix}`;

/**
 * Range chaque ligne d'article du reçu dans UN groupe :
 *  reclamer  payé plus que le prix affiché ici, preuve forte        regarder  payé plus qu'un prix d'ici vu en ligne il y a peu
 *  meme / moins / fini (rabais terminé) / hausse                    par rapport au dernier achat ici
 *  affiche   au prix vu ici                                         sans      rien à comparer
 * et, en plus : ailleurs (moins cher ailleurs), doubles (passés plus d'une fois), hors (consignes, coupons…).
 * sourceDe(l) → d'où vient le prix prévu ; forceDe(source) → 'forte' | 'indicative'.
 */
export function verifierPrix(r, recus = [], { sourceDe = (l) => l.verdict?.preuve || null, forceDe = () => 'indicative' } = {}) {
  const L = r?.lignes || [], mode = modeRabais(r), date = jourRecu(r);
  const G = { reclamer: [], regarder: [], meme: [], affiche: [], moins: [], fini: [], hausse: [], sans: [], ailleurs: [], hors: [] };
  const avant = {};
  const doubles = new Map();
  let articles = 0, compares = 0;
  L.forEach((l, i) => {
    if (!estArticle(l)) { G.hors.push(i); return; }
    const n = nbArticles(l);
    articles += n;
    const p = prixCompare(l, mode);
    if (!estPese(l)) {
      const k = cleDouble(l, mode), d = doubles.get(k) || { cle: k, lignes: [], n: 0, prix: p.prix };
      d.lignes.push(i); d.n += n; doubles.set(k, d);
    }
    // Prix prévu : seulement un lien sûr, la même marque et un écart plausible
    const vd = l.verdict, src = vd?.attendu != null && vd.paye != null ? sourceDe(l) : null;
    const ratio = src ? Math.max(vd.paye / vd.attendu, vd.attendu / vd.paye) : 0;
    const fiable = src && etatLigne(l) === 'ok' && memeMarque(l.marque, src.produit) && ratio < DEMESURE;
    const ici = fiable && src.banniere === r.banniere && !autreFormat(vd);
    if (fiable && src.banniere && src.banniere !== r.banniere && vd.statut === 'plus' && (!autreFormat(vd) || l.marque)
      && (enVigueur(date, src) || (src.type !== 'circulaire' && age(date, src) <= JOURS_AILLEURS))) G.ailleurs.push(i);
    const h = dernierPrix(r, l, recus);
    if (h && h.unite === p?.unite) avant[i] = h;
    let g = 'sans';
    if (ici && vd.statut === 'plus' && forceDe(src) === 'forte') g = 'reclamer';
    else if (ici && vd.statut === 'plus' && age(date, src) <= JOURS_INDICATIF) g = 'regarder';
    else if (avant[i]) {
      const e = p.prix - h.prix;
      g = Math.abs(e) <= TOLERANCE ? 'meme' : e < 0 ? 'moins' : p.regulier <= h.regulier + TOLERANCE ? 'fini' : 'hausse';
    } else if (ici && vd.statut === 'ok') g = 'affiche';
    else if (ici && vd.statut === 'moins') g = 'moins';
    G[g].push(i);
    if (g !== 'sans') compares += n;
  });
  const marques = new Set(r?.deTrop || []);
  const multi = [...doubles.values()].filter((d) => d.n > 1).map((d) => ({ ...d, deTrop: marques.has(d.cle) })).sort((a, b) => b.n * b.prix - a.n * a.prix);
  const total = G.reclamer.reduce((s, i) => s + ecartVerdict(L[i]), 0) + multi.reduce((s, d) => s + (d.deTrop ? d.prix : 0), 0);
  return { groupes: G, avant, doubles: multi, articles, compares, mode, aReclamer: cent(total) };
}

/** Lignes identiques (même libellé, même prix) d'un groupe, réunies : [{ i, lignes, n }]. */
export function reunir(L, ids, mode) {
  const m = new Map();
  for (const i of ids) {
    const k = estPese(L[i]) ? `#${i}` : cleDouble(L[i], mode), x = m.get(k) || { i, lignes: [], n: 0 };
    x.lignes.push(i); x.n += nbArticles(L[i]); m.set(k, x);
  }
  return [...m.values()];
}
