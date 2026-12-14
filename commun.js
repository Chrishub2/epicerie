// =====================================================================
// Catalogue commun (décision de Chris, 2026-12-14 ; db/catalogue-commun.sql)
//
// Les fiches approuvées par l'administrateur sont lisibles par tout compte connecté, sans auteur.
// Ce module est PUR (aucun réseau, aucun stockage) : sync.js lit la table et garde la copie locale.
//
//   chercher()   fiches communes qui correspondent au texte tapé et que le foyer n'a pas déjà
//   adopter()    fiche commune → fiche du foyer (elle garde son lien : communId)
//   aProposer()  cette fiche du foyer mérite-t-elle d'être proposée au catalogue commun ?
//   pourProposition()  ce qui part vers la base (la base refait elle-même le tri des champs permis)
//
// Jamais dans le catalogue commun : liste, habitudes, achats, prix, rabais de circulaires.
// =====================================================================
import { pertinenceNoms, pertinenceNomsApprox, marquesArticle, sansAccents } from './noms.js';
import { pertinenceApprox } from './recherche-floue.js';

// Partage des prix (étape 5, db/partage-prix.sql). Changer le texte = changer la version : elle est gardée avec chaque « oui ».
export const VERSION_CONSENTEMENT = '2026-12-14';
export const TEXTE_CONSENTEMENT = [
  'Quand le partage est activé, les prix de tes reçus et ceux que tu relèves en magasin sont ajoutés au catalogue commun, une fois par nuit.',
  'Ce qui est partagé : le produit, la bannière, le secteur du magasin (les 3 premiers caractères de son code postal), la semaine et le prix.',
  'Ce qui ne l\'est jamais : ton nom, ton foyer, ta liste, le reçu lui-même, le jour exact, ni les rabais lus dans tes circulaires.',
  'Limite à connaître : tant que peu de foyers participent, quelqu\'un qui te connaît pourrait deviner qu\'un prix vient de toi.',
  'Tu peux arrêter en tout temps : plus rien de nouveau n\'est partagé. Ce qui a déjà été partagé reste dans le catalogue, sans lien avec toi.',
];

/** Secteur d'un magasin : les 3 premiers caractères de son code postal (« J3H »), ou '' s'il est inconnu. */
export function secteurMagasin(m) {
  const s = String(m?.codePostal || '').replace(/\s/g, '').slice(0, 3).toUpperCase();
  return /^[A-Z]\d[A-Z]$/.test(s) ? s : '';
}
/** Secteurs où le foyer a un magasin : seuls leurs prix partagés sont demandés. */
export const secteursDuFoyer = (magasins) => [...new Set((magasins || []).map(secteurMagasin).filter(Boolean))].sort();

const lundi = (jour) => {
  const d = new Date(`${String(jour).slice(0, 10)}T12:00:00Z`);
  if (isNaN(d)) return '';
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

/**
 * Prix partagés (lignes de prix_communs) → prix affichables dans CE foyer, jamais enregistrés ni renvoyés à la base.
 * Un prix n'est gardé que si le foyer a la fiche (communId) et un magasin de la même bannière dans le même secteur.
 * Écarté : le prix que le foyer a déjà lui-même (même produit, même bannière, même prix, même semaine).
 */
export function prixPourFoyer(lignes, articles, magasins, prixFoyer = []) {
  const parCommun = new Map();
  for (const a of articles || []) if (a.communId && !parCommun.has(a.communId)) parCommun.set(a.communId, a);
  if (!parCommun.size || !(lignes || []).length) return [];
  const magasin = new Map();
  for (const m of magasins || []) { const k = `${m.banniere}|${secteurMagasin(m)}`; if (!magasin.has(k)) magasin.set(k, m); }
  const deja = new Set((prixFoyer || []).filter((p) => p.source !== 'commun' && p.observeLe)
    .map((p) => `${p.articleId}|${p.banniere}|${String(p.offre).trim()}|${lundi(p.observeLe)}`));
  const cle = (t) => sansAccents(t).replace(/\s+/g, ' ');
  const res = [];
  for (const l of lignes) {
    const a = parCommun.get(l.commun_id), m = magasin.get(`${l.banniere}|${l.secteur}`);
    if (!a || !m || !l.offre || !l.semaine) continue;
    if (deja.has(`${a.id}|${l.banniere}|${String(l.offre).trim()}|${l.semaine}`)) continue;
    // Le produit vendu du foyer qui correspond (même marque et même format), s'il y en a un
    const v = (a.variantes || []).find((x) => !x.retiree && cle(x.marque) === cle(l.marque) && cle(x.format) === cle(l.format));
    res.push({ id: `pc:${l.id}`, articleId: a.id, varianteId: v?.id, magasinId: m.id, banniere: l.banniere, type: l.type, offre: l.offre,
      prixNum: Number(l.prix_num) || undefined, format: l.format || v?.format || '', observeLe: l.semaine, fin: null, source: 'commun', partages: l.n || 1 });
  }
  return res;
}

/** Champs d'une fiche qui ont un sens pour tout le monde (même liste que catalogue_fiche_neutre, en base). */
export const CHAMPS_COMMUNS = ['nom', 'nomEn', 'nomsAlt', 'marque', 'format', 'uniteRef', 'codes', 'generique', 'sorte',
  'local', 'bio', 'nutriscore', 'allergenes', 'caracteristiques', 'plu', 'exclusif', 'liens', 'imageUrl',
  'sansMarque', 'sansCode'];   // marque / code-barres confirmés absents (viande du boucher, vrac)
const CHAMPS_VARIANTE = ['id', 'nom', 'marque', 'format', 'codes', 'alias', 'local', 'liens', 'imageUrl'];

const vide = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
const codesDe = (a) => [...new Set([...(a?.codes || []), ...(a?.variantes || []).flatMap((v) => v.codes || [])].map(String))];

/**
 * Applique des lignes de la table (id, data, statut) à la copie locale { id: data }. Une fiche retirée disparaît.
 * Retourne le nombre de fiches changées.
 */
export function appliquerLignes(fiches, lignes) {
  let n = 0;
  for (const l of lignes || []) {
    if (!l?.id) continue;
    if (l.statut !== 'approuvee' || !l.data?.nom) { if (fiches[l.id]) { delete fiches[l.id]; n++; } continue; }
    fiches[l.id] = l.data; n++;
  }
  return n;
}

/** Le foyer a-t-il déjà cette fiche commune ? (adoptée, ou même code-barres) */
function dejaAuFoyer(id, data, communIds, codesFoyer) {
  if (communIds.has(id)) return true;
  return codesDe(data).some((c) => codesFoyer.has(c));
}

/**
 * Fiches communes pour le texte tapé, absentes du foyer, les plus pertinentes d'abord.
 * Exact d'abord ; rien d'exact et au moins 4 lettres : « proche » (faute de frappe, mots dans le désordre).
 * @param fiches   copie locale { id: data }
 * @param articles fiches du foyer
 * @returns [{ id, data, pertinence, proche }]
 */
export function chercher(fiches, texte, articles = [], { max = 6 } = {}) {
  const q = sansAccents(texte);
  if (q.length < 2) return [];
  const communIds = new Set((articles || []).map((a) => a.communId).filter(Boolean));
  const codesFoyer = new Set((articles || []).flatMap(codesDe));
  const candidates = Object.entries(fiches || {}).filter(([id, d]) => !dejaAuFoyer(id, d, communIds, codesFoyer));
  const parMarque = (d) => marquesArticle(d).some((m) => sansAccents(m).includes(q)) ? 0.5 : 0;
  let res = candidates.map(([id, data]) => ({ id, data, pertinence: pertinenceNoms(data, texte) || parMarque(data), proche: false }))
    .filter((r) => r.pertinence > 0);
  if (!res.length && q.length >= 4) {
    res = candidates.map(([id, data]) => ({ id, data, proche: true,
      pertinence: pertinenceNomsApprox(data, texte) || (marquesArticle(data).some((m) => pertinenceApprox(m, texte)) ? 0.5 : 0) }))
      .filter((r) => r.pertinence > 0);
  }
  // À pertinence égale : la fiche la plus complète (photo, marque, format, code) passe devant, puis l'ordre alphabétique
  const complet = (d) => (d.imageUrl ? 1 : 0) + (d.marque ? 1 : 0) + (d.format ? 1 : 0) + (codesDe(d).length ? 1 : 0);
  res.sort((a, b) => b.pertinence - a.pertinence || complet(b.data) - complet(a.data) || String(a.data.nom).localeCompare(String(b.data.nom), 'fr'));
  return res.slice(0, max);
}

/**
 * Fiche commune → nouvelle fiche du foyer. Le rayon : celui du même nom s'il existe, sinon le rayon par défaut
 * (le rangement automatique par famille fera le reste). Aucun prix n'est copié : ils viennent d'épiceries.ca.
 * @param uid (prefixe) → identifiant neuf
 */
export function adopter(id, data, { uid, rayons = [], rayonDefaut }) {
  const cle = (t) => sansAccents(t).replace(/\s+/g, ' ');
  const rayon = data.rayonNom ? rayons.find((r) => cle(r.nom) === cle(data.rayonNom)) : null;
  const a = { id: uid('a'), communId: id, rayonId: rayon?.id || rayonDefaut, uniteRef: 'unite', format: '', local: false, codes: [] };
  for (const k of CHAMPS_COMMUNS) if (!vide(data[k])) a[k] = JSON.parse(JSON.stringify(data[k]));
  const variantes = (data.variantes || []).map((v) => {
    const x = { id: uid('v'), nom: '', alias: [], codes: [], liens: [] };
    for (const k of CHAMPS_VARIANTE) if (k !== 'id' && !vide(v[k])) x[k] = JSON.parse(JSON.stringify(v[k]));
    return x;
  });
  if (variantes.length) { a.variantes = variantes; a.variantePreferee = variantes[0].id; }
  return a;
}

/**
 * Une fiche du foyer est proposée au catalogue commun quand elle dit de quel produit il s'agit :
 * un nom, et au moins un code-barres, une marque, un format ou un lien épiceries.ca.
 * Jamais une fiche « générique » créée par la recherche (« Lait », « Lait 2 % ») : elle ne décrit pas un produit.
 */
export function aProposer(a) {
  if (!a?.id || !String(a.nom || '').trim() || a.estGenerique) return false;
  return codesDe(a).length > 0 || !!String(a.marque || '').trim() || !!String(a.format || '').trim() || (a.liens || []).length > 0
    || (a.variantes || []).some((v) => !v.retiree && (v.marque || v.format || (v.liens || []).length));
}

/** Ce qui est envoyé pour une proposition : les champs communs, les produits vendus, et le NOM du rayon. */
export function pourProposition(a, rayons = []) {
  const d = {};
  for (const k of CHAMPS_COMMUNS) if (!vide(a[k])) d[k] = a[k];
  const vs = (a.variantes || []).filter((v) => !v.retiree).map((v) => {
    const x = {};
    for (const k of CHAMPS_VARIANTE) if (!vide(v[k])) x[k] = v[k];
    return x;
  });
  if (vs.length) d.variantes = vs;
  const rayon = rayons.find((r) => r.id === a.rayonId)?.nom;
  if (rayon && sansAccents(rayon) !== 'divers') d.rayonNom = rayon;
  if (a.communId) d.communId = a.communId;   // fiche prise du catalogue : la base la garde reliée (complément, jamais un doublon)
  return d;
}
