// =====================================================================
// Ta liste face à un reçu (maquette articles-oublies-v1, approuvée par Chris le 27 déc. 2026).
// Sans dépendance à l'app : testable avec node.
//
// « Oublié » = prévu chez la bannière de CE reçu, absent du reçu, et pas acheté ailleurs depuis son ajout à la liste.
// Prévu ailleurs ou sans magasin : ce n'est pas un oubli. Rien n'est retiré de la liste ici.
// =====================================================================
import { listeDuRecu, etatLigne } from './lignes-recu.js';
import { enfantsGenerique } from './arbre-recherche.js';
import { familleDe } from './visuels.js';

const JOURS_SANS_AJOUT = 21;   // vieille ligne sans date d'ajout : on ne remonte pas plus loin

/** Une ligne de liste couvre-t-elle cette fiche ? La sienne, ou une ligne générique (niveau 1 ou 2, v117) dont elle est une fiche dessous. */
export function ligneCouvre(etat, ligne, articleId) {
  return fichesCouvertes(etat, ligne.articleId).has(articleId);
}
function fichesCouvertes(etat, articleId) {
  const g = (etat.articles || []).find((a) => a.id === articleId);
  return new Set([articleId, ...(g?.estGenerique ? enfantsGenerique(g, etat.articles, familleDe).map((a) => a.id) : [])]);
}

/** Clé de magasin (« iga », « perso:IGA Extra Varennes ») → bannière, ou null. */
export function banniereDeCle(etat, cle) {
  if (!cle || cle === 'aucun' || cle === 'tous') return null;
  return cle.startsWith('perso:') ? (etat.magasins || []).find((m) => m.nom === cle.slice(6))?.banniere || null : cle;
}

/** Ce que le reçu garde d'une ligne de ta liste. */
export const itemListe = (etat, l) => ({ id: l.id, articleId: l.articleId, nom: (etat.articles || []).find((a) => a.id === l.articleId)?.nom || '', note: l.note || '',
  magasin: l.magasinCible || null, coche: !!l.coche, cree: l.cree || null });

/** La liste gardée avec un nouveau reçu : { listeJour } ; panier coché : { listeJour (cochés), listeReste (les autres) }. */
export function listeAGarder(etat, lienListe) {
  const panier = lienListe?.mode === 'panier' ? new Set(lienListe.ids) : null;
  const items = (f) => (etat.liste || []).filter(f).slice(0, 200).map((l) => itemListe(etat, l));
  const jour = items((l) => !panier || panier.has(l.id)), reste = panier ? items((l) => !panier.has(l.id)) : [];
  return { ...(jour.length ? { listeJour: jour } : {}), ...(reste.length ? { listeReste: reste } : {}) };
}

const jourDe = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
/** Achat fait après l'ajout à la liste ? Même jour : l'heure du reçu tranche ; sans heure, on ne présume pas. */
function depuis(achat, cree) {
  const jour = jourDe(cree);
  if (achat.date !== jour) return achat.date > jour;
  const h = /^(\d{1,2})\D(\d{2})/.exec(achat.heure || '');
  return !!h && new Date(`${achat.date}T${h[1].padStart(2, '0')}:${h[2]}`) >= new Date(cree);
}

/** Tous les achats d'un article de liste (reçus et visites terminées), le plus récent d'abord. */
function achatsDe(etat, articleId) {
  const fiches = fichesCouvertes(etat, articleId), out = [];
  for (const r of etat.recus || []) {
    const date = r.date || String(r.cree || '').slice(0, 10);
    if (!date) continue;
    for (const l of r.lignes || []) if (l.articleId && fiches.has(l.articleId) && etatLigne(l) !== 'hors') out.push({ date, heure: r.heure || '', banniere: r.banniere || null, recuId: r.id, sur: etatLigne(l) === 'ok' });
  }
  for (const a of etat.achats || []) if (a.date && fiches.has(a.articleId)) out.push({ date: String(a.date).slice(0, 10), heure: '', banniere: a.banniere || null, recuId: null, sur: true });
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** L'achat qui répond à ce besoin : sur ce reçu, sinon le plus récent depuis l'ajout (lien sûr d'abord) ; null si aucun. */
function achatPour(etat, item, r, achats = achatsDe(etat, item.articleId)) {
  const ici = achats.find((a) => a.recuId === r?.id);
  if (ici) return ici;
  if ((r?.lignes || []).some((l) => l.ligneListe === item.id)) return { date: r.date, banniere: r.banniere, recuId: r.id, sur: true };
  const cree = item.cree || `${jourDe(Date.parse(`${r?.date || jourDe(Date.now())}T12:00`) - JOURS_SANS_AJOUT * 864e5)}T00:00`;
  const ok = achats.filter((a) => depuis(a, cree));
  return ok.find((a) => a.sur) || ok[0] || null;
}

/**
 * Classe ta liste du jour pour ce reçu, ou null s'il n'y a rien à dire (reçu pas encore appliqué, liste non gardée, autre achat).
 * { total, oublies, panier, ailleurs, sans, achetes } — chaque article : { id, ligneId, nom, banniere, achat, dernier, retire }
 * retires : Map id → ligne retirée depuis cet écran (reste affichée, pour « Annuler »).
 */
export function classerListe(etat, r, retires = new Map()) {
  if (!r?.applique || !r.banniere || r.lienListe?.mode === 'aucun' || !(r.listeJour?.length || r.listeReste?.length)) return null;
  const items = [...(r.listeJour?.length ? listeDuRecu(etat, r) : []), ...(r.listeReste || [])].filter((x) => x.articleId);
  if (!items.length) return null;
  const c = { total: items.length, oublies: [], panier: [], ailleurs: [], sans: [], achetes: [] };
  const fin = Date.parse(r.cree || `${r.date}T23:59`);
  for (const it of items) {
    // Encore sur la liste ? La même ligne, ou la même fiche remise par « Annuler » (pas un nouveau besoin ajouté après ce reçu)
    const ligne = (etat.liste || []).find((l) => l.id === it.id)
      || (etat.liste || []).find((l) => l.articleId === it.articleId && l.cree && Date.parse(l.cree) <= fin);
    const l = ligne || retires.get(it.id);
    if (!l) continue;
    const x = { ...it, cree: it.cree || l.cree || null }, achats = achatsDe(etat, it.articleId);
    const banniere = banniereDeCle(etat, it.magasin !== undefined ? it.magasin : l.magasinCible);
    const achat = achatPour(etat, x, r, achats);
    const nom = it.nom || (etat.articles || []).find((a) => a.id === it.articleId)?.nom || '';
    const groupe = achat ? 'achetes' : it.coche ? 'panier' : banniere === r.banniere ? 'oublies' : banniere ? 'ailleurs' : 'sans';
    c[groupe].push({ id: it.id, ligneId: l.id, nom, banniere, achat, dernier: achats[0] || null, retire: !ligne });
  }
  c.ailleurs.sort((a, b) => a.banniere.localeCompare(b.banniere));
  c.achetes.sort((a, b) => (b.achat.recuId === r.id) - (a.achat.recuId === r.id) || b.achat.date.localeCompare(a.achat.date));
  return c;
}

/** Sur ta liste : l'article marqué absent d'un reçu est-il vraiment à signaler ? 'oublie', 'panier' (coché, pas facturé) ou null. */
export function absenceASignaler(etat, l) {
  if (!l?.recu?.absent) return null;
  const r = (etat.recus || []).find((x) => x.id === l.recu.recuId) || { id: l.recu.recuId, date: l.recu.date, banniere: l.recu.banniere };
  if (achatPour(etat, l, r)) return null;
  if (l.coche) return 'panier';
  return l.recu.banniere && banniereDeCle(etat, l.magasinCible) === l.recu.banniere ? 'oublie' : null;
}
