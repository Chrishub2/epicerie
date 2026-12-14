// =====================================================================
// Cycles de rabais (v190, tâche n° 86) : « ce produit tombe en rabais environ toutes les N semaines chez X ».
// Module PUR, testé par tests/cycles.test.mjs. Aucune dépendance au DOM ni au store.
//
// Règles du projet :
//  - toute prédiction est une HYPOTHÈSE avec n ; jamais avant 3 rabais observés (MIN_RABAIS) ;
//  - un rabais déjà annoncé (circulaire à venir) est un FAIT, pas une hypothèse : il passe devant ;
//  - la fiabilité n'est jamais « forte » : « faible » ou « moyenne ».
//
// Limite connue : on ne voit un rabais que si la circulaire de la semaine a été lue. Une semaine non lue
// allonge l'écart mesuré. C'est une des raisons pour lesquelles le résultat reste une hypothèse.
//
// Une période de rabais : { debut: 'AAAA-MM-JJ', fin: 'AAAA-MM-JJ' }. Deux rabais qui se suivent sans jour
// de pause (circulaire du jeudi au mercredi, puis la suivante) forment UNE seule période.
// =====================================================================
import { estRabaisPrix, finRabais } from './rabais.js';

export const MIN_RABAIS = 3;          // règle du projet : jamais de cycle avant 3 rabais observés
export const RABAIS_SOLIDE = 5;       // en dessous : fiabilité « faible »
export const JOURS_SOLIDE = 84;       // moins de 12 semaines entre le 1er et le dernier rabais : « faible »

const T = (j) => Date.parse(`${j}T12:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const plus = (j, n) => iso(T(j) + n * 864e5);
const ecart = (de, a) => Math.round((T(a) - T(de)) / 864e5);
const estJour = (j) => /^\d{4}-\d{2}-\d{2}$/.test(j);

/** Rabais observé à partir d'un prix gardé dans l'app : { banniere, debut, fin } ; null si ce n'en est pas un. */
export function rabaisObserve(p) {
  if (!p || p.annule || p.source === 'demo' || !p.banniere || !estRabaisPrix(p)) return null;
  const debut = String(p.debut || p.observeLe || '').slice(0, 10);
  if (!estJour(debut)) return null;
  let fin = String(finRabais(p) || '').slice(0, 10);
  if (!estJour(fin) || fin < debut) fin = plus(debut, 6);
  return { banniere: p.banniere, debut, fin };
}

/** Périodes de rabais distinctes, de la plus ancienne à la plus récente (les rabais qui se touchent sont réunis). */
export function periodesRabais(observations) {
  const obs = (observations || []).filter((o) => o && estJour(o.debut)).map((o) => ({ debut: o.debut, fin: estJour(o.fin) && o.fin >= o.debut ? o.fin : plus(o.debut, 6) }))
    .sort((a, b) => a.debut.localeCompare(b.debut) || a.fin.localeCompare(b.fin));
  const out = [];
  for (const o of obs) {
    const der = out[out.length - 1];
    if (der && o.debut <= plus(der.fin, 1)) { if (o.fin > der.fin) der.fin = o.fin; } else out.push({ ...o });
  }
  return out;
}

const mediane = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * Cycle d'un produit dans UN magasin, à partir de ses périodes de rabais. null avant MIN_RABAIS périodes commencées.
 * → { n, intervalle (jours entre deux débuts, médiane), semaines, regulier, etendue (jours), fiabilite,
 *     dernier: {debut, fin}, enCours, annonce: {debut, fin} | null, prochain, retard (jours, 0 si à l'heure) }
 *  - annonce : un rabais déjà connu qui commence après aujourd'hui (fait, pas hypothèse) ;
 *  - prochain : date probable du prochain début = dernier début + intervalle (hypothèse) ; null si un rabais est en cours ;
 *  - retard : jours écoulés depuis `prochain` quand le rabais attendu n'a pas été vu.
 */
export function cycleRabais(periodes, auj) {
  const toutes = periodesRabais(periodes);
  const passees = toutes.filter((p) => p.debut <= auj);
  const annonce = toutes.find((p) => p.debut > auj) || null;
  if (passees.length < MIN_RABAIS) return null;
  const ecarts = passees.slice(1).map((p, i) => ecart(passees[i].debut, p.debut));
  let intervalle = Math.round(mediane(ecarts));
  const sem = Math.max(1, Math.round(intervalle / 7));
  if (Math.abs(intervalle - sem * 7) <= 2) intervalle = sem * 7;   // les circulaires vont par semaines entières
  const regulier = Math.max(...ecarts) - Math.min(...ecarts) <= Math.max(7, intervalle / 2);
  const dernier = passees[passees.length - 1];
  const etendue = ecart(passees[0].debut, dernier.debut);
  const enCours = dernier.fin >= auj;
  const prochain = enCours ? null : plus(dernier.debut, intervalle);
  const fiabilite = passees.length >= RABAIS_SOLIDE && etendue >= JOURS_SOLIDE && regulier ? 'moyenne' : 'faible';
  return { n: passees.length, intervalle, semaines: sem, regulier, etendue, fiabilite, dernier, enCours, annonce,
    prochain, retard: prochain && prochain < auj ? ecart(prochain, auj) : 0 };
}

/**
 * Cycles d'un produit, magasin par magasin, à partir de rabais observés ({ banniere, debut, fin }).
 * → [{ banniere, ...cycle }] : rabais en cours d'abord, puis annoncés, puis par date probable.
 */
export function cyclesParBanniere(observations, auj) {
  const par = new Map();
  for (const o of observations || []) {
    if (!o?.banniere) continue;
    (par.get(o.banniere) || par.set(o.banniere, []).get(o.banniere)).push(o);
  }
  const rang = (c) => (c.enCours ? `0${c.dernier.fin}` : c.annonce ? `1${c.annonce.debut}` : `2${c.prochain}`);
  return [...par.entries()].map(([banniere, obs]) => { const c = cycleRabais(obs, auj); return c ? { banniere, ...c } : null; })
    .filter(Boolean).sort((a, b) => rang(a).localeCompare(rang(b)) || a.banniere.localeCompare(b.banniere));
}

/** Rabais observés d'un produit parmi les prix gardés dans l'app. `bannieres` (facultatif) = magasins suivis seulement. */
export function rabaisDeLArticle(prix, articleId, bannieres = null) {
  const out = [];
  for (const p of prix || []) {
    if (p?.articleId !== articleId || (bannieres && !bannieres.has(p.banniere))) continue;
    const o = rabaisObserve(p);
    if (o) out.push(o);
  }
  return out;
}

/**
 * Le repère à montrer pour un produit, aujourd'hui : le rabais le plus proche, tous magasins confondus.
 *  - { type: 'annonce', banniere, date, fin }                      rabais déjà annoncé (fait) ;
 *  - { type: 'probable', banniere, date, jours, n, semaines, fiabilite }   hypothèse, dans `horizon` jours au plus.
 * null si un rabais est en cours quelque part (rien à attendre), ou si rien n'est prévu dans l'horizon.
 * Un rabais attendu et pas vu depuis plus de 3 jours n'est plus annoncé comme « probable ».
 */
export function repereRabais(cycles, auj, horizon = 10) {
  if (!cycles?.length || cycles.some((c) => c.enCours)) return null;
  const an = cycles.filter((c) => c.annonce).sort((a, b) => a.annonce.debut.localeCompare(b.annonce.debut))[0];
  if (an) return { type: 'annonce', banniere: an.banniere, date: an.annonce.debut, fin: an.annonce.fin };
  const pr = cycles.filter((c) => c.prochain && c.retard <= 3 && ecart(auj, c.prochain) <= horizon)
    .sort((a, b) => a.prochain.localeCompare(b.prochain) || b.n - a.n)[0];
  if (!pr) return null;
  return { type: 'probable', banniere: pr.banniere, date: pr.prochain, jours: Math.max(0, ecart(auj, pr.prochain)), n: pr.n, semaines: pr.semaines, fiabilite: pr.fiabilite };
}

/**
 * Pour l'écran Suivi : les produits dont un rabais est annoncé ou probable dans `horizon` jours.
 * → [{ articleId, nom, repere, cycles }], les plus proches d'abord. `garder(article)` filtre les produits.
 */
export function rabaisAVenir(articles, prix, auj, { horizon = 14, bannieres = null, garder = null } = {}) {
  const parArticle = new Map();
  for (const p of prix || []) {
    if (!p?.articleId || (bannieres && !bannieres.has(p.banniere))) continue;
    const o = rabaisObserve(p);
    if (o) (parArticle.get(p.articleId) || parArticle.set(p.articleId, []).get(p.articleId)).push(o);
  }
  const out = [];
  for (const a of articles || []) {
    if (garder && !garder(a)) continue;
    const cycles = cyclesParBanniere(parArticle.get(a.id), auj);
    const repere = repereRabais(cycles, auj, horizon);
    if (repere) out.push({ articleId: a.id, nom: a.nom, repere, cycles });
  }
  return out.sort((x, y) => x.repere.date.localeCompare(y.repere.date) || String(x.nom).localeCompare(String(y.nom)));
}

const jourCourt = (j) => new Date(`${j}T12:00:00Z`).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * Les trois morceaux de phrase d'un cycle, pour l'affichage : { rythme, etat, preuve }.
 *  rythme : « environ toutes les 3 semaines » ; etat : ce qui se passe maintenant ; preuve : hypothèse, n et période observée.
 */
export function textesCycle(c) {
  const rythme = c.semaines > 1 ? `environ toutes les ${c.semaines} semaines` : 'environ chaque semaine';
  const etat = c.enCours ? `en rabais jusqu'au ${jourCourt(c.dernier.fin)}`
    : c.annonce ? `rabais annoncé du ${jourCourt(c.annonce.debut)} au ${jourCourt(c.annonce.fin)}`
    : c.retard > 3 ? `attendu vers le ${jourCourt(c.prochain)}, pas encore vu`
    : `prochain probable vers le ${jourCourt(c.prochain)}`;
  const sem = Math.max(1, Math.round(c.etendue / 7));
  const preuve = `hypothèse ${c.fiabilite} · n = ${c.n} rabais sur ${sem} semaine${sem > 1 ? 's' : ''}${c.regulier ? '' : ' · écarts irréguliers'}`;
  return { rythme, etat, preuve };
}

/** Texte court du repère d'une rangée de liste : « Rabais annoncé 17 déc. · Metro » ou « Rabais probable ~17 déc. · Metro · n = 3 ». */
export function texteRepere(r, nomBanniere = (b) => b) {
  return r.type === 'annonce' ? `Rabais annoncé ${jourCourt(r.date)} · ${nomBanniere(r.banniere)}`
    : `Rabais probable ~${jourCourt(r.date)} · ${nomBanniere(r.banniere)} · n = ${r.n}`;
}
