// =====================================================================
// Suivi (v180, lot 6 — critères B et D de Chris) : fraîcheur des prix par bannière, contrôle de 5 prix par semaine,
// économies mois par mois, produits dont le prix a bougé.
// Module pur : testé par tests/suivi.test.mjs. L'écran est dans vue-suivi.js.
// =====================================================================
import { dateDuPrix, etatPrix, finRabais } from './rabais.js';
import { economiesMois } from './bilan.js';
import { changementsPrix, releveDePrix } from './historique-prix.js';

export const FRAICHEUR_MAX_JOURS = 8;   // critère B : chaque bannière à jour depuis 8 jours au plus
export const CONTROLE_PAR_SEMAINE = 5;  // critère B : 5 prix au hasard par semaine
export const CIBLE_CONTROLE = 95;       // % de prix exacts visé

const T = (j) => Date.parse(`${j}T12:00:00Z`);
const jours = (de, a) => Math.round((T(a) - T(de)) / 864e5);
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/** Lundi (« AAAA-MM-JJ ») de la semaine d'un jour. */
export function semaineDe(jour) {
  const d = new Date(T(jour));
  return iso(T(jour) - ((d.getUTCDay() + 6) % 7) * 864e5);
}

/**
 * Fraîcheur des prix par bannière : date du relevé le plus récent (prix annulés, de démonstration ou datés dans
 * le futur exclus). → [{ banniere, dernier, age, recents, enRetard }], les bannières en retard d'abord.
 * recents = nombre de prix relevés depuis `max` jours.
 */
export function fraicheurBannieres(prix, auj, max = FRAICHEUR_MAX_JOURS) {
  const par = new Map();
  for (const p of prix || []) {
    if (!p?.banniere || p.annule || p.source === 'demo') continue;
    const d = dateDuPrix(p);
    if (!d || d > auj) continue;
    const x = par.get(p.banniere) || par.set(p.banniere, { banniere: p.banniere, dernier: d, recents: 0 }).get(p.banniere);
    if (d > x.dernier) x.dernier = d;
    if (jours(d, auj) <= max) x.recents++;
  }
  return [...par.values()].map((x) => { const age = jours(x.dernier, auj); return { ...x, age, enRetard: age > max }; })
    .sort((a, b) => b.age - a.age || a.banniere.localeCompare(b.banniere));
}

// Tirage qui ne change pas pendant la semaine : ordre d'un hachage de (semaine, identifiant du prix).
function hachage(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * Prix à contrôler cette semaine : ceux déjà contrôlés (controles de la semaine), complétés par un tirage parmi les
 * prix courants des produits du catalogue, un seul prix par produit. → { faits: [controle], aFaire: [prix] }
 */
export function controleSemaine(prix, articles, controles, auj, n = CONTROLE_PAR_SEMAINE) {
  const semaine = semaineDe(auj);
  const faits = (controles || []).filter((c) => c.semaine === semaine);
  const pris = new Set(faits.map((c) => c.articleId));
  const connus = new Set((articles || []).map((a) => a.id));
  // v215 (Chris, 29 déc. 2026 : « ça dit Jambon ! format ? marque ? ») : un prix sans le nom du produit du magasin ou sans
  // format ne peut pas être vérifié en magasin ; il passe après tous les autres. Un prix « à vérifier » ou un rabais déjà fini n'est jamais tiré.
  const verifiable = (p) => (String(p.nomProduit || '').trim() && String(p.format || '').trim() ? 0 : 1);
  // Un rabais sans date de fin dure 7 jours (finRabais, même règle que la liste) ; un prix remplacé par un relevé plus
  // récent de la même source (même produit, magasin et variante) n'est plus à contrôler.
  const cle = (p) => [p.articleId, p.banniere, p.varianteId || '', p.source || '', p.lienId || ''].join('|');
  const bons = (prix || []).filter((p) => p?.id && p.banniere && !p.annule && !p.aVerifier && connus.has(p.articleId) && etatPrix(p, auj) === 'courant');
  const dernier = new Map();
  for (const p of bons) { const d = dateDuPrix(p) || ''; if (d > (dernier.get(cle(p)) || '')) dernier.set(cle(p), d); }
  const candidats = bons.filter((p) => { const f = finRabais(p); return !(f && String(f).slice(0, 10) < auj) && (dateDuPrix(p) || '') >= (dernier.get(cle(p)) || ''); })
    .map((p) => ({ p, v: verifiable(p), h: hachage(`${semaine}|${p.id}`) })).sort((a, b) => a.v - b.v || a.h - b.h || String(a.p.id).localeCompare(String(b.p.id)));
  const aFaire = [];
  for (const { p } of candidats) {
    if (faits.length + aFaire.length >= n) break;
    if (pris.has(p.articleId)) continue;
    pris.add(p.articleId); aFaire.push(p);
  }
  return { semaine, faits, aFaire };
}

/** Bilan des contrôles : { n, exacts, pct } (pct null sans contrôle), sur les `semaines` dernières semaines si précisé. */
export function bilanControles(controles, auj, semaines = null) {
  const depuis = semaines ? iso(T(semaineDe(auj)) - (semaines - 1) * 7 * 864e5) : '';
  const cs = (controles || []).filter((c) => (c.verdict === 'exact' || c.verdict === 'inexact') && String(c.semaine || '') >= depuis);
  const exacts = cs.filter((c) => c.verdict === 'exact').length;
  return { n: cs.length, exacts, pct: cs.length ? Math.round((exacts / cs.length) * 1000) / 10 : null };
}

/** Économies des `n` derniers mois, du plus récent au plus ancien : [{ mois, reel, nRecus, estime, nVisitesEstimees, parBanniere }]. */
export function economiesParMois(recus, achats, auj, n = 6) {
  const out = [];
  let [a, m] = auj.slice(0, 7).split('-').map(Number);
  for (let i = 0; i < n; i++) {
    const mois = `${a}-${String(m).padStart(2, '0')}`;
    out.push({ mois, ...economiesMois(recus, achats, mois) });
    if (--m < 1) { m = 12; a--; }
  }
  return out;
}

/**
 * Prix qui ont bougé depuis `depuis` (« AAAA-MM-JJ ») dans tout le catalogue, d'après les relevés gardés dans l'app :
 * les changements de changementsPrix, chacun avec son article. Du plus récent au plus ancien.
 */
export function prixQuiOntBouge(articles, prix, depuis) {
  const parArticle = new Map();
  for (const p of prix || []) {
    if (!p?.articleId || p.source === 'demo') continue;
    (parArticle.get(p.articleId) || parArticle.set(p.articleId, []).get(p.articleId)).push(p);
  }
  const out = [];
  for (const a of articles || []) {
    const releves = (parArticle.get(a.id) || []).map((p) => releveDePrix(p, a)).filter(Boolean);
    for (const c of changementsPrix(releves)) if (c.a >= depuis) out.push({ ...c, articleId: a.id, nom: a.nom, uniteRef: a.uniteRef });
  }
  return out.sort((x, y) => y.a.localeCompare(x.a) || String(x.nom).localeCompare(String(y.nom)));
}
