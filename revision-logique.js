// =====================================================================
// Révision du catalogue commun : ce qui mérite un coup d'œil avant d'approuver (module pur, testé).
// Une alerte n'empêche rien : elle trie la file pour que l'administrateur aille vite sur les fiches nettes.
// =====================================================================

import { lireFormat, uniteInconnue } from './format-standard.js';

const codesDe = (d) => [...new Set([...(d?.codes || []), ...(d?.variantes || []).flatMap((v) => v.codes || [])].map(String))];
const marqueDe = (d) => d?.marque || (d?.variantes || []).find((v) => v.marque)?.marque || '';
const formatDe = (d) => d?.format || (d?.variantes || []).find((v) => v.format)?.format || '';

/**
 * Alertes d'une fiche proposée.
 * @param doublons fiches communes qui lui ressemblent (rendues par la base)
 * @param note     remarque du contrôle automatique (modèle local), s'il y en a une
 * @param unites   unités de format ajoutées à la liste commune ({ id, pl })
 * @param imagesMortes liens d'image que le navigateur n'a pas pu afficher (Set), relevés par la page
 */
export function alertesFiche(d, doublons = [], note = '', unites = [], imagesMortes = null) {
  const a = [];
  const nom = String(d?.nom || '').trim();
  if (nom.length < 3) a.push('nom très court');
  else if (nom.length > 60) a.push('nom très long');
  if (/^(de|du|des|d'|le|la|les|l'|un|une|et|ou|au|aux|à)(\s|$)/i.test(nom)) a.push('nom incomplet');
  if (nom.length >= 4 && nom === nom.toUpperCase() && /[A-ZÀ-Ý]/.test(nom)) a.push('nom tout en majuscules');
  // sansMarque / sansCode : l'administrateur a confirmé qu'il n'y en a pas (viande du boucher, vrac) — plus une alerte.
  if (!marqueDe(d) && !d?.sansMarque) a.push('sans marque');
  const format = formatDe(d);
  if (!format) a.push('sans format');
  else if (!/\d/.test(format)) a.push('format sans chiffre');
  // v187 : format hors standard (« 430 », « 6 à 10 unités »). Une unité nouvelle (« 12 capsules ») est signalée à part, dans la page.
  else if (!lireFormat(format, unites) && !uniteInconnue(format, unites)) a.push('format à vérifier');
  if (!codesDe(d).length && !d?.sansCode) a.push('sans code-barres');
  if (!d?.imageUrl) a.push('sans image');
  // Le lien existe mais l'image ne s'affiche plus (ex. retirée du serveur d'épiceries.ca) : la fiche montrerait un cadre vide.
  else if (imagesMortes?.has(d.imageUrl)) a.push('image introuvable');
  if (!d?.generique) a.push('famille inconnue');
  if ((doublons || []).length) a.push('doublon possible');
  if (note) a.push(`à vérifier : ${note}`);
  return a;
}

/** Ce qu'un complément ajouterait à la fiche commune (les valeurs déjà présentes ne sont jamais remplacées). */
export function ajoutsComplement(commun, d) {
  if (!commun || !d) return [];
  const a = [];
  const noms = { marque: 'marque', format: 'format', nomEn: 'nom anglais', generique: 'famille', sorte: 'sorte', nutriscore: 'Nutri-Score',
    uniteRef: 'unité', rayonNom: 'rayon', plu: 'code PLU', exclusif: 'exclusivité', bio: 'bio', local: 'local', caracteristiques: 'caractéristiques' };
  for (const [k, libelle] of Object.entries(noms)) {
    if (d[k] != null && d[k] !== '' && commun[k] == null) a.push(`${libelle} « ${typeof d[k] === 'object' ? '…' : d[k]} »`);
  }
  const nouveaux = (cle) => (d[cle] || []).filter((x) => !(commun[cle] || []).some((y) => JSON.stringify(y) === JSON.stringify(x)));
  const nc = nouveaux('codes'); if (nc.length) a.push(`${nc.length} code${nc.length > 1 ? 's' : ''}-barres`);
  const na = nouveaux('nomsAlt'); if (na.length) a.push(`nom${na.length > 1 ? 's' : ''} alternatif${na.length > 1 ? 's' : ''} : ${na.join(', ')}`);
  const liens = (d.liens || []).filter((l) => !(commun.liens || []).some((x) => x.id === l.id));
  if (liens.length) a.push(`${liens.length} lien${liens.length > 1 ? 's' : ''} épiceries.ca`);
  const cleV = (v) => `${String(v.marque || '').toLowerCase()}|${String(v.format || '').toLowerCase()}`;
  const vs = (d.variantes || []).filter((v) => !(commun.variantes || []).some((x) => cleV(x) === cleV(v)));
  if (vs.length) a.push(`${vs.length} produit${vs.length > 1 ? 's' : ''} vendu${vs.length > 1 ? 's' : ''}`);
  if (d.imageUrl && (!commun.imageUrl || (commun.imageSource !== 'epiceries_ca' && d.imageSource === 'epiceries_ca'))) a.push('image');
  return a;
}
