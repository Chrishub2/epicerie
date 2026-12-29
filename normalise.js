// =====================================================================
// Moteur de normalisation des prix — Épicerie
// Ramène tout prix affiché (« 2/5 $ », « 1,99 $/lb », « 12 x 355 mL »…)
// à une unité de référence : $/kg, $/L ou $/unité.
// Fonctions pures, sans dépendance : utilisées par l'app ET par les tests.
// =====================================================================

const LB_EN_KG = 0.45359237;
const OZ_EN_G = 28.349523125;

// Facteurs vers l'unité de base (kg, l, unite).
const UNITES = {
  // masse → kg
  mg: ['kg', 1e-6], g: ['kg', 0.001], gr: ['kg', 0.001], kg: ['kg', 1],
  lb: ['kg', LB_EN_KG], lbs: ['kg', LB_EN_KG], livre: ['kg', LB_EN_KG], livres: ['kg', LB_EN_KG],
  oz: ['kg', OZ_EN_G / 1000],
  '100g': ['kg', 0.1], '100 g': ['kg', 0.1],
  // volume → l
  ml: ['l', 0.001], cl: ['l', 0.01], dl: ['l', 0.1], l: ['l', 1], litre: ['l', 1], litres: ['l', 1],
  '100ml': ['l', 0.1], '100 ml': ['l', 0.1],
  // comptes → unite
  un: ['unite', 1], unite: ['unite', 1], unité: ['unite', 1], unités: ['unite', 1], unites: ['unite', 1],
  ch: ['unite', 1], 'ch.': ['unite', 1], chacun: ['unite', 1], pqt: ['unite', 1], paquet: ['unite', 1],
  rouleau: ['unite', 1], rouleaux: ['unite', 1], brassée: ['unite', 1], brassées: ['unite', 1],
  sachet: ['unite', 1], sachets: ['unite', 1], capsule: ['unite', 1], capsules: ['unite', 1],
  oeuf: ['unite', 1], oeufs: ['unite', 1], œuf: ['unite', 1], œufs: ['unite', 1],
  douzaine: ['unite', 12], dz: ['unite', 12],
};

/** Convertit « 4,99 » ou « 4.99 » en nombre. */
export function nombre(txt) {
  if (txt == null) return NaN;
  return parseFloat(String(txt).replace(/\s/g, '').replace(',', '.'));
}

function cleUnite(u) {
  return String(u || '').trim().toLowerCase().replace(/\.$/, '').replace(/\s+/g, ' ');
}

/** Infos d'une unité : { base: 'kg'|'l'|'unite', facteur } ou null. */
export function infoUnite(u) {
  const k = cleUnite(u);
  const v = UNITES[k] ?? UNITES[k.replace(/\s/g, '')];
  return v ? { base: v[0], facteur: v[1] } : null;
}

/**
 * Analyse un format de produit.
 * « 454 g », « 4 L », « 12 x 355 mL », « 6 × 100 g », « 24 rouleaux », « 1,36 kg »
 * → { quantite, base, total (dans l'unité de base) }
 */
export function analyserFormat(txt) {
  if (!txt) return null;
  const brut = String(txt).toLowerCase().replace(/×/g, 'x').replace(/,/g, '.').replace(/\s+/g, ' ').trim();
  // v147 : « paquet de 6 », « caisse de 24 » → 6, 24 unités (avant : lu comme 1 unité, sans erreur)
  const paquet = brut.match(/^(?:paquet|pqt|caisse|boîte|boite|bte|sac|emballage|format)\s+de\s+(\d+)$/);
  if (paquet) return { quantite: +paquet[1], unite: 'un', base: 'unite', total: +paquet[1] };
  const direct = analyserFormatSimple(brut);
  if (direct) return direct;
  // « 12/355 ml », « 6/113 g » : multipack écrit avec une barre (trouvé en simulant les circulaires réelles) → 12 × 355 ml
  const barre = brut.match(/^(\d+)\s*\/\s*(\d+(?:\.\d+)?\s*[a-zéèœ.]+)$/);
  if (barre) return analyserFormatSimple(`${barre[1]} x ${barre[2]}`);
  // v150 : consigne collée au format : « 2l.cons.0.10$/emb. », « 2 L + dépôt » → 2 L
  const sansConsigne = brut.replace(/\s*\+?\s*\.?\s*(?:cons(?:igne)?|dépôt|depot).*$/, '').replace(/\.$/, '').trim();
  if (sansConsigne && sansConsigne !== brut) { const f = analyserFormat(sansConsigne); if (f) return f; }
  // v150 : nombre d'unités + poids total : « 18un.630g », « 18 un. 630 g » → 630 g en 18 unités (pas 18 × 630 g)
  const unitesPoids = brut.match(/^(\d+)\s*(?:un|unités?|mcx|morceaux)\.?\s*(\d+(?:\.\d+)?\s*[a-zéèœ]+\.?)$/);
  if (unitesPoids) { const f = analyserFormatSimple(unitesPoids[2].replace(/\.$/, '')); if (f && f.base !== 'unite') return { ...f, nbUnites: +unitesPoids[1] }; }
  // v147 : double affichage et mots devant : « 454 g (1 lb) », « 907 g / 2 lb », « bte 284 ml » → la 1re mesure lisible
  const sans = brut.replace(/\(.*?\)/g, ' ').replace(/^[a-zéèêàç.]+\s+(?=\d)/, '').replace(/\s+/g, ' ').trim();
  for (const morceau of [sans, ...sans.split('/')]) {
    const f = analyserFormatSimple(morceau.trim());
    if (f) return f;
  }
  return null;
}

function analyserFormatSimple(s) {
  if (!s) return null;
  // Multipack : « 12 x 355 ml »
  let m = s.match(/^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*([a-zéèœ.]+)$/i);
  if (m) {
    const n = +m[1], q = +m[2], info = infoUnite(m[3]);
    if (!info) return null;
    return { quantite: n * q, unite: m[3], base: info.base, total: n * q * info.facteur, nbUnites: n };
  }
  m = s.match(/^(\d+(?:\.\d+)?)\s*([a-zéèœ. ]+)$/i);
  if (m) {
    const q = +m[1], info = infoUnite(m[2]);
    if (!info) return null;
    return { quantite: q, unite: m[2].trim(), base: info.base, total: q * info.facteur };
  }
  return null;
}

/**
 * Analyse le texte d'une offre.
 * « 2/5 $ », « 2 pour 5,00 $ », « 3 / 10$ », « 4,99 $ », « 4,99 $ ch. »,
 * « 1,99 $/lb », « 4,39 $ / kg », « 0,99 $/100 g »
 * → { prix, quantite, parUnite?: { base, facteur } }
 *   prix = montant payé pour `quantite` articles, ou par unité de poids/volume si parUnite.
 */
export function analyserOffre(txt) {
  if (txt == null) return null;
  const s = String(txt).toLowerCase().replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

  // « N pour X $ » ou « N/X $ »
  let m = s.match(/^(\d+)\s*(?:pour|\/)\s*(\d+(?:[.,]\d+)?)\s*\$?$/);
  if (m) return { prix: nombre(m[2]), quantite: +m[1] };

  // « X $/lb », « X $ / 100 g », « X$/kg »
  m = s.match(/^(\d+(?:[.,]\d+)?)\s*\$\s*\/\s*([0-9]*\s*[a-zéèœ.]+)$/);
  if (m) {
    const info = infoUnite(m[2]);
    if (info) return { prix: nombre(m[1]), quantite: 1, parUnite: info };
    return null;
  }

  // « X $ », « X $ ch. », « X $ chacun »
  m = s.match(/^(\d+(?:[.,]\d+)?)\s*\$\s*(ch\.?|chacun|l'unité|unité)?$/);
  if (m) return { prix: nombre(m[1]), quantite: 1 };

  // « $X » (format anglais)
  m = s.match(/^\$\s*(\d+(?:[.,]\d+)?)$/);
  if (m) return { prix: nombre(m[1]), quantite: 1 };

  // v147 : « $1.29/100g », « $4.99/lb » (sites en anglais)
  m = s.match(/^\$\s*(\d+(?:[.,]\d+)?)\s*\/\s*([0-9]*\s*[a-zéèœ.]+)$/);
  if (m) {
    const info = infoUnite(m[2]);
    return info ? { prix: nombre(m[1]), quantite: 1, parUnite: info } : null;
  }

  // v147 : nombre seul « 4.99 » / « 4,99 »
  m = s.match(/^(\d+(?:[.,]\d+)?)$/);
  if (m) return { prix: nombre(m[1]), quantite: 1 };

  return null;
}

/**
 * Prix normalisé.
 * @param {string} offre  texte de l'offre (ou nombre)
 * @param {string} format format du produit (« 454 g »), optionnel si l'offre est au poids
 * @param {string} uniteRef 'kg' | 'l' | 'unite' (celle de l'article)
 * @returns {{ prixUnitaire, uniteRef, prixArticle } | { erreur }}
 */
export function normaliser(offre, format, uniteRef) {
  const o = typeof offre === 'number' ? { prix: offre, quantite: 1 } : analyserOffre(offre);
  if (!o || !isFinite(o.prix)) return { erreur: `Offre illisible : « ${offre} »` };

  // Offre au poids / volume : « 1,99 $/lb »
  if (o.parUnite) {
    const base = o.parUnite.base;
    if (uniteRef && uniteRef !== base) {
      // ex. bananes à 0,79 $/lb mais comparées à l'unité → besoin du poids moyen
      const f = analyserFormat(format);
      if (uniteRef === 'unite' && f && f.base === base) {
        const prixUnite = (o.prix / o.parUnite.facteur) * f.total;
        return { prixUnitaire: arrondi(prixUnite), uniteRef: 'unite', prixArticle: arrondi(prixUnite) };
      }
      return { erreur: `Unités incompatibles : offre en ${base}, article en ${uniteRef}` };
    }
    const pu = o.prix / o.parUnite.facteur;
    const f = analyserFormat(format);
    const prixArticle = f && f.base === base ? pu * f.total : null;
    return { prixUnitaire: arrondi(pu), uniteRef: base, prixArticle: prixArticle == null ? null : arrondi(prixArticle) };
  }

  const prixArticle = o.prix / o.quantite; // « 2/5 $ » → 2,50 $ l'article
  const f = analyserFormat(format);
  const ref = uniteRef || (f ? f.base : 'unite');

  if (ref === 'unite') {
    // Format compté (« 12 œufs », « 24 rouleaux ») → prix par unité ; sinon prix par article.
    const n = f && f.base === 'unite' ? f.total : (f && f.nbUnites) || 1;
    return { prixUnitaire: arrondi(prixArticle / n), uniteRef: 'unite', prixArticle: arrondi(prixArticle) };
  }
  if (!f) return { erreur: `Format manquant pour calculer le prix au ${ref}` };
  if (f.base !== ref) return { erreur: `Format en ${f.base}, article comparé en ${ref}` };
  return { prixUnitaire: arrondi(prixArticle / f.total), uniteRef: ref, prixArticle: arrondi(prixArticle) };
}

function arrondi(x) { return Math.round(x * 10000) / 10000; }

/**
 * v147 (règle de Chris) — Offre « N pour X $ » : le prix réduit vaut aussi pour 1 article, SAUF si les
 * conditions l'interdisent. Lit les conditions de la circulaire :
 *  - « ou 4 $ l'unité », « ou 7,49 $ ch. », « sinon 25,99 $ ch. », « ou 3,67 $ l'un. » → minimum N, prixSeul = ce prix ;
 *  - « min. 2 », « minimum 2 », « à l'achat de 2 » (pas des points bonis) → minimum N, prixSeul = régulier connu ou null ;
 *  - rien de tout ça → null (aucun minimum).
 * Rend { minimum, prixSeul } ou null. prixSeul = prix d'UN article quand on en prend moins que le minimum.
 */
export function minimumOffre(offre, conditions, prixRegulier = null) {
  const o = typeof offre === 'number' ? null : analyserOffre(offre);
  const n = o && !o.parUnite && o.quantite > 1 ? o.quantite : null;
  const c = String(conditions || '').toLowerCase().replace(/ /g, ' ');
  if (!c && !n) return null;
  const achatDe = c.match(/(?:min(?:imum)?\.?|à l['’]achat de)\s*(\d+)/);
  const seul = c.match(/(?:\bou\b|\bsinon\b)\s*(\d+(?:[.,]\d+)?)\s*\$\s*(?:l['’]un(?:ité|\.)?|ch\b\.?|chacun|l['’]unité|ea)/)
    || c.match(/(?:\bou\b|\bsinon\b)\s*(\d+(?:[.,]\d+)?)\s*\$/);
  if (seul) return { minimum: achatDe ? +achatDe[1] : n || 2, prixSeul: nombre(seul[1]) };
  if (achatDe && !/\b(?:pts|points|milles|miles)\b/.test(c)) {
    return { minimum: +achatDe[1], prixSeul: prixRegulier > 0 ? prixRegulier : null };
  }
  return null;
}

/**
 * Format lisible : « 54000 g » → « 54 kg », « 1500 mL » → « 1,5 L », « 0.5 kg » → « 500 g ».
 * Multipack : « 4 x 454 g » → « 4 × 454 g (1,82 kg) ». Non reconnu → tel quel.
 */
export function formatLisible(txt) {
  const f = analyserFormat(txt);
  if (!f) return txt ? String(txt).trim() : '';
  const n = (x, d = 2) => Number(x.toFixed(d)).toLocaleString('fr-CA', { maximumFractionDigits: d });
  const mesure = (total, base) => {
    if (base === 'kg') return total >= 1 ? `${n(total)} kg` : `${n(total * 1000, 0)} g`;
    if (base === 'l') return total >= 1 ? `${n(total)} L` : `${n(total * 1000, 0)} mL`;
    return `${n(total, 0)} unités`;
  };
  if (f.nbUnites) {
    const unitaire = analyserFormat(`${f.quantite / f.nbUnites} ${f.unite}`);
    return `${f.nbUnites} × ${mesure(unitaire.total, f.base)} (${mesure(f.total, f.base)})`;
  }
  if (f.base === 'unite') return String(txt).trim();
  return mesure(f.total, f.base);
}

// ---------------------------------------------------------------------
// Codes-barres (GTIN)
// ---------------------------------------------------------------------
/** Chiffre de contrôle GTIN pour les chiffres sans le dernier. */
export function chiffreControle(sansControle) {
  let s = 0;
  const d = sansControle.split('').reverse();
  d.forEach((c, i) => { s += Number(c) * (i % 2 === 0 ? 3 : 1); });
  return String((10 - (s % 10)) % 10);
}

export function gtinValide(code) {
  if (/^\d{8}$/.test(code) && upceVersUpca(code)) return true;   // UPC-E : contrôle calculé sur le code long
  return /^\d{8}$|^\d{12,14}$/.test(code) && chiffreControle(code.slice(0, -1)) === code.slice(-1);
}

/**
 * Variantes à essayer pour un code lu :
 * - UPC-A 12 ⇄ EAN-13 avec un 0 devant ;
 * - ITF-14 / GTIN-14 (caisses Costco) → code du produit à l'unité :
 *   on retire l'indicateur (1er chiffre) et on recalcule le contrôle.
 */
/**
 * UPC-E (code court de 8 chiffres des petits emballages, ex. Kraft Singles « 0 683601 4 ») → UPC-A de 12 chiffres
 * (« 068100003604 »). null si ce n'est pas un UPC-E valide (système 0 ou 1, chiffre de contrôle exact).
 */
export function upceVersUpca(code) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 8 || !/^[01]/.test(c)) return null;
  const [ns, d1, d2, d3, d4, d5, d6, ck] = c;
  const corps = d6 <= '2' ? `${d1}${d2}${d6}0000${d3}${d4}${d5}`
    : d6 === '3' ? `${d1}${d2}${d3}00000${d4}${d5}`
    : d6 === '4' ? `${d1}${d2}${d3}${d4}00000${d5}`
    : `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  const base = ns + corps;
  return chiffreControle(base) === ck ? base + ck : null;
}

/** UPC-A de 12 chiffres → sa forme courte UPC-E de 8 chiffres, si elle existe (sinon null). */
export function upcaVersUpce(code) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 12 || !/^[01]/.test(c)) return null;
  const ns = c[0], m = c.slice(1, 6), p = c.slice(6, 11), ck = c[11];
  let e = null;
  if (m.slice(3) === '00' && m[2] <= '2' && p.startsWith('00')) e = `${m[0]}${m[1]}${p.slice(2)}${m[2]}`;
  else if (m.slice(3) === '00' && p.startsWith('000')) e = `${m.slice(0, 3)}${p.slice(3)}3`;
  else if (m[4] === '0' && p.startsWith('0000')) e = `${m.slice(0, 4)}${p[4]}4`;
  else if (p.startsWith('0000') && p[4] >= '5') e = `${m}${p[4]}`;
  return e && upceVersUpca(ns + e + ck) === c ? ns + e + ck : null;
}

export function gtinVariantes(code) {
  const c = String(code).replace(/\D/g, '');
  const v = [c];
  // UPC-E ↔ UPC-A : le même produit, imprimé court ou long selon l'emballage ou le site
  const long = upceVersUpca(c);
  if (long) v.push(long, '0' + long);
  const court = c.length === 12 ? upcaVersUpce(c) : c.length === 13 && c.startsWith('0') ? upcaVersUpce(c.slice(1)) : null;
  if (court) v.push(court);
  if (c.length === 12) v.push('0' + c);
  if (c.length === 13 && c.startsWith('0')) v.push(c.slice(1));
  if (c.length === 14) {
    const base = c.slice(1, 13);
    const ean13 = base + chiffreControle(base);
    v.push(ean13);
    if (ean13.startsWith('0')) v.push(ean13.slice(1));
    if (c.startsWith('0')) v.push(c.slice(1));
  }
  return [...new Set(v)];
}

/** Libellé lisible : « 9,98 $/kg (0,998 $/100 g) » */
export function libelleUnitaire(pu, uniteRef) {
  if (pu == null || !isFinite(pu)) return '—';
  const f = (x, d = 2) => x.toLocaleString('fr-CA', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (uniteRef === 'kg') return `${f(pu)} $/kg · ${f(pu / 10, 3)} $/100 g`;
  if (uniteRef === 'l') return `${f(pu)} $/L · ${f(pu / 10, 3)} $/100 mL`;
  return `${f(pu, pu < 1 ? 3 : 2)} $/unité`;
}

/**
 * Rabais personnel en pourcentage avec plafond d'achat.
 * Ex. 10 % sur les premiers 150 $ : panier de 200 $ → 15 $ de rabais.
 */
export function rabaisPerso(totalPanier, pct, plafond) {
  const base = plafond ? Math.min(totalPanier, plafond) : totalPanier;
  return Math.round(base * pct) / 100;
}

/**
 * Quantité voulue pour une ligne de liste, dans l'unité de comparaison de la fiche : format de la fiche, sinon de sa
 * variante préférée, sinon le format vendu de l'offre la mieux classée (v147, v150). null si rien n'est lisible.
 * v150 (validation du 2026-11-24) : fiche comptée à l'unité, sans format, dont les contenants de poids différents sont
 * comparés au kg (pc) → besoin en poids { poids, base } : 3 × « fromage 340 g » ne se compare plus à 3 × « 250 g ».
 */
export function besoinPour({ format, formatPref, uniteRef }, offres, quantite) {
  const ref = offres.find((o) => o.pu != null && !o.douteux);
  for (const fmt of [format, formatPref, ref?.formatVendu || ref?.format]) {
    const f = analyserFormat(fmt);
    if (f && f.base === uniteRef) return f.total * quantite;
  }
  if (uniteRef === 'unite') {
    const refPoids = offres.find((o) => o.pc != null && !o.douteux && o.contenu?.total > 0);
    if (refPoids) {
      const base = refPoids.pcUnite;
      for (const fmt of [format, formatPref]) {
        const f = analyserFormat(fmt);
        if (f && f.base === base) return { poids: f.total * quantite, base };
      }
      return { poids: refPoids.contenu.total * quantite, base };
    }
  }
  return null;
}

/**
 * Coût d'une offre pour une quantité. v147 (règle de Chris) : « N pour X $ » vaut à l'unité, sauf condition « min. » /
 * « ou X $ l'unité » : sous le minimum, prix d'un seul article (ou offre inaccessible si on ne le connaît pas).
 * Besoin en poids (v150) : prix au kg/L × poids voulu ; une offre sans poids connu n'est pas chiffrée (null).
 */
export function coutOffreQuantite(o, quantite, besoin) {
  if (o.minimum && quantite < o.minimum) return o.prixSeul != null ? o.prixSeul * quantite : null;
  // Besoin en poids : une offre dont le poids est inconnu n'est pas comparable (boîte de 18,79 $ contre paquets de 4 × 90 g)
  let c;
  if (besoin && typeof besoin === 'object') c = o.pc != null ? o.pc * besoin.poids : null;
  else c = besoin != null ? o.pu * besoin : (o.prixArticle != null ? o.prixArticle * quantite : null);
  if (c == null) return null;
  const pn = o.prixNum > 0 ? o.prixNum : null;
  // v178 — carte requise que le foyer n'a pas : le prix « sans carte » imprimé remplace le prix membre
  if (o.sansCarte && o.prixSansCarte > 0 && pn) return c * (o.prixSansCarte / pn);
  // v178 — limite par client : au-delà de la limite, les articles en plus sont au prix régulier (s'il est connu)
  if (o.limite && quantite > o.limite && pn && o.prixRegulier > pn) {
    c *= (o.limite + (quantite - o.limite) * (o.prixRegulier / pn)) / quantite;
  }
  return c;
}

/**
 * v178 — Ce qu'il faut pour obtenir le prix, lu dans les conditions de la circulaire :
 *  - limite : « limite de 4 », « limite 3 par client », « max. 2 » → nombre d'articles au prix réduit ;
 *  - carte : « prix membre », « avec carte Scène+ », « membres seulement » → carte de fidélité requise
 *    (pas les points bonis, ni « produits admissibles à la carte… ») ;
 *  - prixSansCarte : « (non-membre 4,99 $) », « (2,47 $ sans carte) » → prix d'un article sans la carte.
 */
export function conditionsOffre(conditions) {
  const c = String(conditions || '').toLowerCase().replace(/\u00a0/g, ' ');
  if (!c) return { limite: null, carte: false, prixSansCarte: null };
  const l = c.match(/(?:max(?:imum)?\.?|limite(?:\s+de)?)\D{0,12}(\d{1,2})\b/);
  const carte = /\bprix\s+membres?\b|\bavec\s+(?:la\s+|votre\s+)?carte\b|\bmembres?\s+seulement\b|\br[ée]serv[ée]e?s?\s+aux\s+membres\b/.test(c);
  const s = c.match(/(?:non[- ]membres?|sans\s+(?:la\s+)?carte)\s*:?\s*(\d+(?:[.,]\d+)?)/) || c.match(/(\d+(?:[.,]\d+)?)\s*\$?\s*sans\s+(?:la\s+)?carte/);
  return { limite: l ? Number(l[1]) : null, carte, prixSansCarte: carte && s ? nombre(s[1]) : null };
}

/** v178 — Programme de fidélité d'une bannière (clés de PROGRAMMES) ; null si elle n'en a pas dans l'app. */
export const PROGRAMME_DE_BANNIERE = { maxi: 'pc_optimum', provigo: 'pc_optimum', metro: 'metro_moi', super_c: 'metro_moi',
  iga: 'scene_plus', jean_coutu: 'metro_moi', costco: 'costco',   // v217 : Jean Coutu fait partie du programme Moi
  familiprix_extra: 'familiplus', familiprix_clinique: 'familiplus', canadian_tire: 'triangle' };

/** v178 — Conditions d'une offre pour CE foyer : sansCarte = la carte est requise et aucune carte de ce programme n'est dans l'app. */
export function conditionsPourFoyer(conditions, banniere, cartes = []) {
  const k = conditionsOffre(conditions);
  const prog = PROGRAMME_DE_BANNIERE[banniere] || null;
  const sansCarte = k.carte && !!prog && !(cartes || []).some((x) => x.programme === prog);
  return { ...(k.limite ? { limite: k.limite } : {}), ...(k.carte ? { carte: true, sansCarte, prixSansCarte: k.prixSansCarte } : {}) };
}

/**
 * v149 (audit R4) : plafond d'un rabais perso dans un total déjà réduit (« 10 % sur les premiers 150 $ »).
 * somme = total des articles de l'arrêt, chacun déjà réduit de pct. Au-delà du plafond, la réduction ne vaut plus :
 * retourne ce qui a été retiré en trop (0 si le plafond n'est pas atteint).
 */
export function surplusPlafond(somme, pct, plafond) {
  if (!plafond || !pct || pct >= 100 || !(somme > 0)) return 0;
  const k = pct / 100, base = somme / (1 - k);
  return base > plafond ? (base - plafond) * k : 0;
}

/**
 * Contenants « à l'unité » de poids différents (casseau de tomates cerises 255 g, 341 g, 680 g…) :
 * le prix reste affiché à l'unité (pu), mais la comparaison se fait au kg (ou au L) — pc / pcUnite.
 * lignes : offres d'un produit compté à l'unité, chacune avec contenu = { base: 'kg'|'l', total } ou null.
 * Actif dès que 2 offres ont un contenu de même base ; une offre sans poids connu n'est alors plus comparable (pc = null).
 * Rend la base utilisée ('kg' | 'l') ou null (rien changé).
 */
export function comparerParPoids(lignes) {
  const n = { kg: 0, l: 0 };
  for (const l of lignes) if (l.pu != null && l.contenu && l.contenu.base in n) n[l.contenu.base]++;
  const base = n.kg >= 2 && n.kg >= n.l ? 'kg' : n.l >= 2 ? 'l' : null;
  if (!base) return null;
  for (const l of lignes) {
    const ok = l.pu != null && l.prixArticle != null && l.contenu?.base === base && l.contenu.total > 0;
    l.pc = ok ? arrondi(l.prixArticle / l.contenu.total) : null;
    l.pcUnite = base;
  }
  return base;
}

/** Valeur qui classe une offre : prix au kg/L si la comparaison au poids est active (pc), sinon le prix unitaire. */
export const prixComparable = (o) => (o && o.pc !== undefined ? o.pc : o?.pu ?? null);

/** Couleur de comparaison : 'meilleur' | 'proche' (≤ seuil %) | 'autre'. */
export function classer(prix, meilleur, seuilPct = 5) {
  if (prix == null || meilleur == null) return 'autre';
  if (Math.abs(prix - meilleur) < 1e-9) return 'meilleur';
  return (prix - meilleur) / meilleur * 100 <= seuilPct ? 'proche' : 'autre';
}

/**
 * v141 (règle de Chris) — Prix démesuré : 2,5 fois plus cher, ou 2,5 fois moins cher, que la médiane des autres offres
 * (au moins 3 prix comparables) → « douteux » : affiché avec ⚠ « à vérifier », jamais retenu comme le moins cher.
 * Cause la plus fréquente trouvée : un format lu dans le prix unitaire (« $1.29/100g » pris pour « 100 g »).
 */
export const SEUIL_ECART = 2.5;
export function marquerDouteux(lignes) {
  for (const l of lignes) delete l.douteux;
  const vals = lignes.filter((l) => !l.perso).map(prixComparable).filter((v) => v != null).sort((a, b) => a - b);
  if (vals.length < 3) return lignes;
  const n = vals.length, med = n % 2 ? vals[(n - 1) / 2] : (vals[n / 2 - 1] + vals[n / 2]) / 2;
  if (!(med > 0)) return lignes;
  for (const l of lignes) {
    const c = prixComparable(l);
    if (c == null) continue;
    const r = c / med;
    if (r > SEUIL_ECART || r < 1 / SEUIL_ECART) l.douteux = Math.round(r * 10) / 10;
  }
  return lignes;
}

// ---------------------------------------------------------------------
// v187 : unités ajoutées par Chris ou par un foyer (« tranches », « dosettes ») — elles comptent des morceaux.
// Placé à la fin du fichier : le début est recopié tel quel dans la fonction recolte-rabais.
// ---------------------------------------------------------------------
/** Déclare des unités de compte ({ id, pl }). Une unité déjà connue n'est jamais remplacée. */
export function declarerUnitesCompte(unites) {
  for (const u of unites || []) for (const m of [u?.id, u?.pl]) {
    const k = cleUnite(m);
    if (k && !UNITES[k]) UNITES[k] = ['unite', 1];
  }
}

/**
 * v214 — Format d'un prix d'épiceries.ca. La source donne parfois le format d'UNE unité d'un paquet (« 90g » pour
 * 20 × 90 g, « 222ml » pour 6 × 222 mL, parfois décalé de 100 : « 2.22ml ») ou le poids d'un paquet compté (« 53g »
 * pour 10 capsules). Rend alors le format de la fiche, seulement avec une preuve ; dans le doute, celui de la source.
 * { source, fiche, uniteRef, prix (nombre), uniteSource ({ pu, unite } de la source), freres (formats du même produit ailleurs) }
 */
export function formatDuPaquet({ source, fiche, uniteRef, prix, uniteSource, freres = [] }) {
  if (!source) return null;
  const F = analyserFormat(fiche), S = analyserFormat(source);
  if (!F || !S) return source;
  const proche = (a, b, tol = 0.05) => a > 0 && b > 0 && Math.abs(a / b - 1) <= tol;
  if (S.base === F.base) {
    if (proche(S.total, F.total)) return source;
    // Paquet de N : la source donne une unité (ou cette unité décalée de 100)
    if (F.nbUnites > 1 && !S.nbUnites) { const u = F.total / F.nbUnites; if (proche(S.total, u) || proche(S.total * 100, u)) return fiche; }
    // Le prix unitaire de la source correspond au format de la fiche, et pas au format qu'elle annonce (450 g n'est pas 500 g)
    const q = prix > 0 && uniteSource?.pu > 0 && uniteSource.unite === F.base ? prix / uniteSource.pu : 0;
    if (proche(q, F.total) && !proche(q, S.total, 0.25)) return fiche;
    // Fiche au poids total : un autre magasin du même produit donne le paquet complet, fait de cette unité
    if (!S.nbUnites && freres.some((x) => { const M = analyserFormat(x); return M?.nbUnites > 1 && M.base === F.base && proche(M.total, F.total) && proche(M.total / M.nbUnites, S.total); })) return fiche;
    return source;
  }
  // Fiche comptée (10 capsules), source au poids du paquet (« 53g ») : seulement si le même produit est compté pareil ailleurs,
  // ou si le prix à l'unité de la source donne ce compte
  if (uniteRef === 'unite' && F.base === 'unite' && F.total > 1 && S.base !== 'unite' && !S.nbUnites) {
    if (freres.some((x) => { const M = analyserFormat(x); return M?.base === 'unite' && M.total === F.total; })) return fiche;
    if (prix > 0 && uniteSource?.pu > 0 && uniteSource.unite === 'unite' && proche(prix / uniteSource.pu, F.total)) return fiche;
  }
  return source;
}
