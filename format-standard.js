// =====================================================================
// Format standard d'un produit (v187) — module PUR, utilisé par l'app, la page de révision et les tests.
//
// Standard : nombre, espace, unité ; virgule pour les décimales.
//   « 2,4 kg » · « 355 mL » · « 12 × 355 mL » (paquet) · « 24 rouleaux » · « 6 unités (375 g) » (poids connu)
//
//   lireFormat()      texte libre → { paquet, qte, unite, poids } ou null (non lu : rien n'est deviné)
//   ecrireFormat()    → le texte standard
//   standardiser()    texte → { texte, etat : 'conforme' | 'corrige' | 'nonlu' }
//   uniteInconnue()   « 12 capsules » → l'unité « capsule » si elle n'est pas dans la liste
//   unitesDesFormats() unités hors liste trouvées dans des formats (celles qu'un foyer a ajoutées)
// =====================================================================

/** Unités de départ. mesure = poids ou volume (comparable au kg ou au L) ; les autres comptent des morceaux. */
export const UNITES_BASE = [
  { id: 'g', mesure: true }, { id: 'kg', mesure: true }, { id: 'mL', mesure: true }, { id: 'L', mesure: true },
  { id: 'lb', mesure: true }, { id: 'oz', mesure: true },
  { id: 'unité', pl: 'unités' }, { id: 'rouleau', pl: 'rouleaux' }, { id: 'sachet', pl: 'sachets' }, { id: 'œuf', pl: 'œufs' },
  { id: 'feuille', pl: 'feuilles' }, { id: 'barre', pl: 'barres' },
];

// Écritures courantes → unité standard (clé : minuscules, sans accent, « œ » écrit « oe »)
const SYNONYMES = { g: 'g', gr: 'g', gramme: 'g', grammes: 'g', kg: 'kg', kilo: 'kg', kilos: 'kg', ml: 'mL', l: 'L', litre: 'L', litres: 'L',
  lb: 'lb', lbs: 'lb', livre: 'lb', livres: 'lb', oz: 'oz', un: 'unité', u: 'unité', ea: 'unité', unit: 'unité', unite: 'unité', unites: 'unité',
  ch: 'unité', oeuf: 'œuf', oeufs: 'œuf' };

const cle = (t) => String(t || '').trim().toLowerCase().replace(/\.$/, '').replace(/œ/g, 'oe').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Liste complète : unités de départ + unités ajoutées ({ id, pl }), sans doublon. */
export function listeUnites(enPlus = []) {
  const vues = new Set(UNITES_BASE.flatMap((u) => [cle(u.id), cle(u.pl)]));
  const res = [...UNITES_BASE];
  for (const u of enPlus || []) {
    const id = String(u?.id || '').trim().toLowerCase();
    if (!id || vues.has(cle(id)) || SYNONYMES[cle(id)]) continue;
    const pl = String(u.pl || '').trim().toLowerCase() || pluriel(id);
    vues.add(cle(id)); vues.add(cle(pl));
    res.push({ id, pl });
  }
  return res;
}

/** « capsules » → { id: 'capsule', pl: 'capsules' } ; « rouleau » → { id: 'rouleau', pl: 'rouleaux' }. */
export function nouvelleUnite(mot) {
  const m = String(mot || '').trim().toLowerCase().replace(/\.$/, '');
  if (!/^[a-zà-ÿœ]{2,20}$/.test(m)) return null;
  if (/eaux$/.test(m)) return { id: m.slice(0, -1), pl: m };
  if (/s$/.test(m) && m.length > 3) return { id: m.slice(0, -1), pl: m };
  return { id: m, pl: pluriel(m) };
}
const pluriel = (id) => (/(s|x|z)$/.test(id) ? id : /eau$/.test(id) ? `${id}x` : `${id}s`);

function trouver(mot, unites) {
  const k = cle(mot);
  if (!k) return null;
  if (SYNONYMES[k]) return unites.find((u) => u.id === SYNONYMES[k]) || null;
  return unites.find((u) => cle(u.id) === k || cle(u.pl) === k) || null;
}

const nombre = (t) => Number(String(t).replace(',', '.'));
const ecrireNombre = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',');
const FORME = /^(?:(\d+)\s*[×xX]\s*)?(\d+(?:[.,]\d+)?)\s*([A-Za-zÀ-ÿœŒ]+)\.?\s*(?:\((.+)\))?$/;

/**
 * Texte libre → { paquet, qte, unite, poids } ; null si le texte n'est pas un format reconnu.
 * @param enPlus unités ajoutées ({ id, pl })
 */
export function lireFormat(texte, enPlus = []) {
  const unites = listeUnites(enPlus);
  const m = String(texte || '').trim().replace(/\s+/g, ' ').match(FORME);
  if (!m) return null;
  const u = trouver(m[3], unites);
  const qte = nombre(m[2]);
  if (!u || !(qte > 0)) return null;
  const f = { paquet: m[1] && +m[1] > 1 ? +m[1] : null, qte, unite: u.id, poids: null };
  if (m[4]) {
    if (u.mesure) return null;                       // un poids entre parenthèses n'a de sens qu'après un compte
    const p = lireFormat(m[4], enPlus);
    if (!p || p.paquet || p.poids || !trouver(p.unite, unites)?.mesure) return null;
    f.poids = { qte: p.qte, unite: p.unite };
  }
  return f;
}

function libelle(qte, id, unites) {
  const u = unites.find((x) => x.id === id);
  return `${ecrireNombre(qte)} ${u && !u.mesure && qte >= 2 ? u.pl : id}`;
}

/** { paquet, qte, unite, poids } → « 12 × 355 mL » ; '' si la quantité ou l'unité manque. */
export function ecrireFormat(f, enPlus = []) {
  const unites = listeUnites(enPlus);
  if (!f || !(f.qte > 0) || !unites.some((u) => u.id === f.unite)) return '';
  let t = (f.paquet > 1 ? `${f.paquet} × ` : '') + libelle(f.qte, f.unite, unites);
  const mesure = unites.find((u) => u.id === f.unite)?.mesure;
  if (!mesure && f.poids?.qte > 0 && unites.find((u) => u.id === f.poids.unite)?.mesure) t += ` (${libelle(f.poids.qte, f.poids.unite, unites)})`;
  return t;
}

/** Texte → son écriture standard. nonlu : le texte est rendu tel quel. */
export function standardiser(texte, enPlus = []) {
  const brut = String(texte || '').trim();
  const f = lireFormat(brut, enPlus);
  if (!f) return { texte: brut, etat: 'nonlu' };
  const t = ecrireFormat(f, enPlus);
  return { texte: t, etat: t === brut ? 'conforme' : 'corrige' };
}

/** Format bien formé dont l'unité n'est pas dans la liste (« 12 capsules ») → { id, pl } ; sinon null. */
export function uniteInconnue(texte, enPlus = []) {
  const m = String(texte || '').trim().replace(/\s+/g, ' ').match(FORME);
  if (!m || !(nombre(m[2]) > 0) || trouver(m[3], listeUnites(enPlus))) return null;
  return nouvelleUnite(m[3]);
}

/** Unités hors liste trouvées dans une série de formats (les unités qu'un foyer a ajoutées vivent dans ses fiches). */
export function unitesDesFormats(textes, enPlus = []) {
  const res = [];
  for (const t of textes || []) {
    const u = uniteInconnue(t, [...enPlus, ...res]);
    if (u) res.push(u);
  }
  return res;
}
