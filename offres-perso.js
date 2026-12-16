// =====================================================================
// v199 — Étape 5 du chantier PC Optimum : offres de points lues sur des CAPTURES de l'app du magasin
// (maquette offres-perso-v1, accord de Chris du 2026-12-15 : « Oui, code la v1 », avec les 4 choix recommandés).
//  1. on lit « Vos offres activées » ET « Plus d'offres » ;
//  2. le solde lu sur la capture met à jour la carte s'il est plus récent ou différent ;
//  3. une offre qu'on ne relie pas avec certitude à une fiche reste « à voir » (jamais reliée dans le doute) ;
//  4. les offres restent dans le foyer (objet « offreperso »), jamais dans le catalogue commun.
// Règles du cahier des charges : les points ne sont jamais un rabais immédiat ; une économie n'est jamais comptée deux fois
// (offre de la circulaire et offre de l'app sur le même produit : la plus forte seulement, jamais l'addition).
// Module pur (aucun accès à l'état) : testé dans tests/offres-perso.test.mjs.
// =====================================================================
import { valeurPoint, programme as regleProgramme } from './fidelite.js';
import { scoresAssociation, decisionAssociation, indexBase, texteFiche } from './lignes-recu.js';

// Enseigne lue sur la capture → bannières de l'app où les offres sont valides
const BANNIERES_LUES = {
  iga: ['iga'], maxi: ['maxi'], provigo: ['provigo'], metro: ['metro'], super_c: ['super_c'],
  familiprix: ['familiprix_extra', 'familiprix_clinique'], canadian_tire: ['canadian_tire'], jean_coutu: ['jean_coutu'],
};
const PROGRAMMES_CONNUS = new Set(['scene_plus', 'pc_optimum', 'metro_moi', 'familiplus', 'triangle']);
// Offre sans date ni jours restants : comptée 7 jours après la capture (même règle que les rabais vus sans date de fin)
export const JOURS_SANS_FIN = 7;

const arr2 = (x) => Math.round(x * 100) / 100;
const sansAcc = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const plusJours = (auj, n) => { const d = new Date(`${auj}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const entier = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Math.round(Number(x)));

/** Clé d'une offre : la même offre vue sur deux captures (ou relue la semaine suivante) garde la même clé. */
export function cleOffre(o) {
  return [o.programme, o.portee, sansAcc(o.nom), sansAcc(o.marque), sansAcc(o.format), o.pts ?? '', o.minimum ?? '', o.depense ?? ''].join('|');
}

/**
 * Lecture de l'IA (type « offres ») → { banniere, programme, solde, offres: [...], ecartees: [{ texte, raison }] }.
 * Contrôles de la lecture (c'est l'app qui vérifie, jamais une question à Chris) :
 *  - points entiers de 1 à 100 000, sinon l'offre est écartée ;
 *  - jours restants de 0 à 120 ; date de fin AAAA-MM-JJ entre aujourd'hui et 120 jours ; sinon 7 jours (JOURS_SANS_FIN) ;
 *  - « pour chaque X $ d'un produit » : gardée à titre d'info, jamais comptée (portee 'non_compte') ;
 *  - offre de panier sans montant : écartée.
 * programmeCarte : programme de la carte d'où vient la lecture (prime sur celui lu, s'il est connu).
 */
export function lireOffres(data, { programmeCarte = null, auj } = {}) {
  const prog = PROGRAMMES_CONNUS.has(programmeCarte) ? programmeCarte : PROGRAMMES_CONNUS.has(data?.programme) ? data.programme : null;
  const bannieres = BANNIERES_LUES[data?.banniere] || regleProgramme(prog)?.bannieres || [];
  const vp = valeurPoint(prog);
  const offres = [], ecartees = [], vues = new Set();
  for (const x of data?.offres || []) {
    const texte = String(x?.texte || '').trim();
    const pts = entier(x?.pts);
    if (!(pts >= 1 && pts <= 100000)) { ecartees.push({ texte, raison: 'points illisibles' }); continue; }
    const j = entier(x?.jours_restants);
    const dateLue = /^\d{4}-\d{2}-\d{2}$/.test(x?.date_fin || '') && x.date_fin >= auj && x.date_fin <= plusJours(auj, 120) ? x.date_fin : null;
    const fin = j != null && j >= 0 && j <= 120 ? plusJours(auj, j) : dateLue || plusJours(auj, JOURS_SANS_FIN);
    const genre = x?.genre;
    const depense = Number(x?.depense) > 0 ? arr2(Number(x.depense)) : null;
    let portee = genre === 'panier' ? 'panier' : genre === 'produit_par_dollar' ? 'non_compte' : 'produit';
    if (portee === 'panier' && !depense) { ecartees.push({ texte, raison: 'montant du panier illisible' }); continue; }
    if (portee === 'produit' && !String(x?.nom || '').trim()) { ecartees.push({ texte, raison: 'produit illisible' }); continue; }
    const minimum = portee === 'produit' ? Math.max(1, Math.min(24, entier(x?.quantite) || 1)) : 1;
    const o = {
      programme: prog, bannieres, portee, section: x?.section === 'activees' ? 'activees' : x?.section === 'publiques' ? 'publiques' : 'autre',
      nom: portee === 'panier' ? '' : String(x?.nom || '').trim(), marque: String(x?.marque || '').trim(), format: String(x?.format || '').trim(),
      texte, coupe: !!x?.texte_coupe, pts, minimum, depense: portee === 'produit' ? null : depense,
      valeur: vp != null ? arr2(pts * vp) : null, debut: auj, fin, lueLe: auj,
      utilisations: entier(x?.utilisations_restantes) > 0 ? entier(x.utilisations_restantes) : null,
      prix: Number(x?.prix) > 0 ? arr2(Number(x.prix)) : null, prixRegulier: Number(x?.prix_regulier) > 0 ? arr2(Number(x.prix_regulier)) : null,
      articleId: null,
    };
    const k = cleOffre(o);
    if (vues.has(k)) continue;   // même offre sur deux captures
    vues.add(k);
    offres.push(o);
  }
  const sp = Number(data?.solde_points);
  const sd = Number(data?.solde_dollars);
  const solde = regleProgramme(prog)?.unite === 'argent' ? (Number.isFinite(sd) && sd >= 0 ? arr2(sd) : null)
    : Number.isFinite(sp) && sp >= 0 && data?.solde_points != null ? Math.round(sp) : null;
  return { banniere: data?.banniere || null, programme: prog, bannieres, solde, offres, ecartees };
}

/**
 * Relie chaque offre de produit à une fiche du catalogue, seulement si c'est sûr (même décision que les lignes de reçu :
 * ≥ 70 % et 30 points d'avance sur la 2e fiche). Dans le doute, articleId reste null (« Pas dans ton catalogue »).
 * articles = e.articles ; prixConnus = Map(articleId → [montants connus chez la bannière]).
 */
export function lierOffres(offres, articles = [], prixConnus = new Map()) {
  const base = indexBase(articles.map((a) => ({ id: a.id, nom: a.nom, texte: texteFiche(a) })));
  return offres.map((o) => {
    if (o.portee !== 'produit' || o.coupe && !o.nom) return o;
    // Nom et marque seulement : « Achetez 2 » et le format diluent le score calibré sur les reçus
    const ligne = { nomClair: o.nom, libelle: '', marque: o.marque, prix: o.prix };
    const d = decisionAssociation(scoresAssociation(ligne, base, articles, prixConnus, 3, { banniere: o.bannieres[0] || null }));
    const a = d.auto && articles.find((x) => x.id === d.auto.id);
    return { ...o, articleId: a && formatCompatible(o.format, a) ? a.id : null };
  });
}

// Format de l'offre comparé aux formats connus de la fiche : un format connu et différent (Nutella 1 L ≠ 725 g) = doute,
// donc pas reliée. Offre ou fiche sans format : on ne peut pas trancher, le nom et la marque suffisent.
const fmt = (s) => sansAcc(s).replace(/\s+/g, '').replace(',', '.');
export function formatCompatible(format, a) {
  const f = fmt(format);
  const connus = [a?.format, ...(a?.variantes || []).filter((v) => !v.retiree).map((v) => v.format)].map(fmt).filter(Boolean);
  return !f || !connus.length || connus.includes(f);
}

/**
 * Nouvelle lecture fusionnée aux offres déjà gardées : une offre relue (même clé) est mise à jour (nouvelle fin,
 * même id, fiche liée gardée si la nouvelle lecture n'en trouve pas) ; les autres offres encore en cours restent ;
 * les offres finies sont retirées. → liste complète.
 */
export function fusionnerOffres(existantes = [], nouvelles = [], { auj, uid }) {
  const parCle = new Map(existantes.filter((o) => !o.fin || o.fin >= auj).map((o) => [cleOffre(o), o]));
  for (const n of nouvelles) {
    const k = cleOffre(n);
    const vieille = parCle.get(k);
    parCle.set(k, { ...n, id: vieille?.id || uid(), articleId: n.articleId || vieille?.articleId || null });
  }
  return [...parCle.values()];
}

/** Offres en cours (aujourd'hui compris). */
export const offresEnCours = (offres = [], auj) => offres.filter((o) => (!o.debut || o.debut <= auj) && (!o.fin || o.fin >= auj));

/**
 * Points d'une offre perso pour un produit à une bannière → { pts, minimum, programme, valeur, perso: true } ; null sinon.
 * Plusieurs offres sur la même fiche : la plus forte (valeur, sinon points).
 */
export function pointsPersoArticle(offres, articleId, banniere, auj) {
  let mieux = null;
  for (const o of offresEnCours(offres, auj)) {
    if (o.portee !== 'produit' || !o.articleId || o.articleId !== articleId || !(o.bannieres || []).includes(banniere)) continue;
    const p = { pts: o.pts, minimum: o.minimum || 1, programme: o.programme, valeur: o.valeur, perso: true };
    if (!mieux || (p.valeur ?? 0) / p.minimum > (mieux.valeur ?? 0) / mieux.minimum
      || (p.valeur == null && mieux.valeur == null && p.pts / p.minimum > mieux.pts / mieux.minimum)) mieux = p;
  }
  return mieux;
}

/**
 * Points de la circulaire et points de l'app sur le même produit : JAMAIS additionnés (souvent la même offre publique,
 * vue aux deux endroits). On garde la plus forte par article ; égalité : la circulaire (déjà affichée telle quelle).
 */
export function meilleursPoints(circulaire, perso) {
  if (!perso) return circulaire || null;
  if (!circulaire) return perso;
  const v = (p) => (p.valeur != null ? p.valeur / (p.minimum || 1) : -1);
  if (v(perso) > v(circulaire)) return perso;
  if (v(perso) === -1 && v(circulaire) === -1 && perso.pts / perso.minimum > circulaire.pts / (circulaire.minimum || 1)) return perso;
  return circulaire;
}

/**
 * Offres de panier des captures, au format de e.offresPanier (étape 4) : { id, banniere, conditions, debut, fin, perso }.
 * Une seule bannière par offre (la 1re) : deux arrêts de bannières sœurs ne doublent jamais une offre.
 */
export function offresPanierPerso(offres = [], auj) {
  const NOM = { scene_plus: 'Scène+', pc_optimum: 'PC Optimum', metro_moi: 'Moi', familiplus: 'Familiplus', triangle: 'Triangle' };
  return offresEnCours(offres, auj).filter((o) => o.portee === 'panier' && o.depense > 0 && o.bannieres?.length)
    .map((o) => ({ id: o.id, banniere: o.bannieres[0], perso: o.section === 'activees', debut: o.debut, fin: o.fin,
      conditions: `${o.pts} pts${NOM[o.programme] ? ` ${NOM[o.programme]}` : ''} avec un achat de ${String(o.depense).replace('.', ',')} $` }));
}

/** Résumé d'une lecture pour l'écran : nombres par groupe. */
export function resumeLecture(offres = []) {
  const produits = offres.filter((o) => o.portee === 'produit');
  return {
    total: offres.length, perso: offres.filter((o) => o.section === 'activees').length,
    liees: produits.filter((o) => o.articleId).length, aVoir: produits.filter((o) => !o.articleId).length,
    panier: offres.filter((o) => o.portee === 'panier').length, nonComptees: offres.filter((o) => o.portee === 'non_compte').length,
  };
}
