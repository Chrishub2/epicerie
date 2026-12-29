// =====================================================================
// Alertes de la cloche (maquette alertes-v1, approuvée par Chris le 28 déc. 2026).
// Module PUR, testé par tests/alertes.test.mjs. Aucune dépendance au DOM ni au store.
//
//  - Rappel de produit : écrit dans la base par agents/rappels.py (objet « alerte », type « rappel »),
//    seulement quand la marque ET le produit sont dans les reçus. « C'est réglé » = lue : elle ne revient pas.
//  - Rabais qui finit : un article encore à acheter dont le MEILLEUR prix d'aujourd'hui est un rabais
//    qui se termine dans les 2 jours. Un prix douteux ou « à vérifier » n'est jamais une alerte.
// =====================================================================
import { estRabaisPrix, finRabais } from './rabais.js';

export const JOURS_AVANT_FIN = 2;

const T = (j) => Date.parse(`${j}T12:00:00Z`);
const estJour = (j) => /^\d{4}-\d{2}-\d{2}$/.test(String(j || ''));
/** Jours entre deux dates « AAAA-MM-JJ » (négatif si `a` est avant `de`). */
export const joursEntre = (de, a) => Math.round((T(a) - T(de)) / 864e5);

/** Rappels de produits pas encore réglés, le plus récent d'abord. */
export function rappelsActifs(alertes) {
  return (alertes || []).filter((a) => a && a.type === 'rappel' && !a.lue)
    .sort((a, b) => String(b.dateRappel || '').localeCompare(String(a.dateRappel || '')));
}

/**
 * Rabais qui finissent, pour les articles encore à acheter.
 * `offresDe(article)` rend les offres d'aujourd'hui, de la moins chère à la plus chère (offresArticle de ui.js).
 * → [{ ligneId, articleId, nom, offre, fin, jours, suivante }] ; `suivante` = meilleure offre d'une autre bannière.
 */
export function rabaisQuiFinissent(liste, articles, { auj, offresDe, joursAvant = JOURS_AVANT_FIN } = {}) {
  if (!estJour(auj) || typeof offresDe !== 'function') return [];
  const fiches = new Map((articles || []).map((a) => [a.id, a]));
  const vus = new Set(), out = [];
  for (const l of liste || []) {
    if (!l || l.coche || l.indisponible || vus.has(l.articleId)) continue;
    const a = fiches.get(l.articleId);
    if (!a) continue;
    vus.add(l.articleId);
    const sures = (offresDe(a) || []).filter((o) => o && o.pu != null && !o.douteux && !o.aVerifier && (o.etat ?? 'courant') === 'courant');
    const offre = sures[0];
    if (!offre || !estRabaisPrix(offre)) continue;
    const fin = String(finRabais(offre) || '').slice(0, 10);
    if (!estJour(fin)) continue;
    const jours = joursEntre(auj, fin);
    if (jours < 0 || jours > joursAvant) continue;
    out.push({ ligneId: l.id, articleId: a.id, nom: a.nom, offre, fin, jours, suivante: sures.find((o) => o.banniere !== offre.banniere) || null });
  }
  return out.sort((x, y) => x.fin.localeCompare(y.fin) || String(x.nom).localeCompare(String(y.nom), 'fr'));
}

/** « finit aujourd'hui », « finit demain », puis le jour de la semaine (« finit mercredi »). */
export function texteFin(jours, fin) {
  if (jours <= 0) return "finit aujourd'hui";
  if (jours === 1) return 'finit demain';
  return `finit ${new Date(T(fin)).toLocaleDateString('fr-CA', { weekday: 'long', timeZone: 'UTC' })}`;
}

/** « 2026-11-25 » → « 25 novembre 2026 » ; texte vide si la date manque. */
export function dateLongue(jour) {
  return estJour(jour) ? new Date(T(jour)).toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
}

/** Adresse de l'avis officiel, seulement sur le site des rappels du gouvernement du Canada. */
export function lienAvis(url) {
  try { const u = new URL(String(url || '')); return u.protocol === 'https:' && u.hostname === 'recalls-rappels.canada.ca' ? u.href : ''; } catch { return ''; }
}
