// =====================================================================
// Onglet COMPARER : vue tableau (aliments × bannières), vue détail,
// « Créer mes listes » (le moins cher en N arrêts max, avec bannières
// forcées ou ignorées) et préparation des paniers en ligne.
// =====================================================================
import * as S from './store.js';
import { $, $$, esc, argent, texteOffre, offresArticle, libelleUnitaire, libelleFin, joursRestants, nomBanniere, nomBanniereVille,
  banniereActive, nomOffre, puce, toast, logo, logoVille, logoMagasin } from './ui.js';
import { BANNIERES, BANNIERES_MAGASIN } from './demo-data.js';
import { analyserFormat, formatLisible, prixComparable, surplusPlafond, besoinPour, coutOffreQuantite, classer } from './normalise.js';
import { photoDe } from './visuels.js';
import { textePointsOffre, coutNetArticle, avantagePct, compterPoints, reglerCompterPoints, pointsPourQuantite, pointsDuPlan, offresPanierActives, bonusPanier } from './points.js';
import { offresPanierPerso } from './offres-perso.js';

/** Étape 4 : offres de panier en cours du foyer (e.offresPanier + v199 : celles lues sur les captures), structurées. */
export function offresPanierDuFoyer() {
  const e = S.get();
  const auj = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
  return offresPanierActives([...(e?.offresPanier || []), ...offresPanierPerso(e?.offresPerso, auj)], auj);
}

let vue = 'tableau';      // 'tableau' | 'details' | 'online' | 'econo'
let portee = 'liste';     // 'liste' | 'tout'
// v178 : même nombre d'arrêts que la carte « Ton plan » de la liste (gardé sur ce téléphone)
const PREF_ARRETS = 'plan.arrets';
const lireArrets = () => { try { const n = Number(localStorage.getItem(PREF_ARRETS)); return [1, 2, 3, 4].includes(n) ? n : 2; } catch { return 2; } };
let maxArrets = lireArrets();
let nbSitesEnLigne = 1;

// ---------------------------------------------------------------------
// Commande en ligne (liens vérifiés le 2026-11-15 dans un vrai navigateur).
// Un lien https ouvre l'app du magasin si elle est installée et prend ces liens en charge.
// `prixDe` : bannière dont on utilise les prix pour ce site.
// ---------------------------------------------------------------------
export const EN_LIGNE = {
  voila: { nom: 'Voilà (IGA)', prixDe: 'iga', site: 'https://voila.ca/', recherche: (q) => `https://voila.ca/search?q=${encodeURIComponent(q)}`, note: 'Épicerie en ligne d\'IGA. Prix d\'IGA en magasin à titre indicatif.' },
  metro: { nom: 'Metro', prixDe: 'metro', site: 'https://www.metro.ca/epicerie-en-ligne', recherche: (q) => `https://www.metro.ca/epicerie-en-ligne/recherche?filter=${encodeURIComponent(q)}`, note: 'App Metro.' },
  maxi: { nom: 'Maxi (PC Express)', prixDe: 'maxi', site: 'https://www.maxi.ca/fr', recherche: (q) => `https://www.maxi.ca/fr/search?search-bar=${encodeURIComponent(q)}`, note: 'App PC Express.' },
  // L'épicerie Costco en ligne passe par Instacart : on l'affiche comme tel.
  costco: { nom: 'Costco via Instacart', logo: 'instacart', prixDe: 'costco', site: 'https://www.instacart.ca/store/costco', recherche: (q) => `https://www.instacart.ca/store/costco/s?k=${encodeURIComponent(q)}`, note: 'Costco via Instacart : plus cher qu\'en entrepôt (prix affichés = prix d\'entrepôt, à titre indicatif).' },
  jean_coutu: { nom: 'Jean Coutu', prixDe: 'jean_coutu', site: 'https://www.jeancoutu.com/', recherche: (q) => `https://www.jeancoutu.com/magasiner/recherche?filter=${encodeURIComponent(q)}`, note: 'Boutique en ligne (choix limité).' },
  instacart: { nom: 'Instacart', prixDe: null, site: 'https://www.instacart.ca/', recherche: (q) => `https://www.instacart.ca/store/s?k=${encodeURIComponent(q)}`, note: '⚠️ Prix souvent plus élevés qu\'en magasin + frais.' },
};
const SITE_DE_BANNIERE = Object.fromEntries(Object.entries(EN_LIGNE).filter(([, s]) => s.prixDe).map(([k, s]) => [s.prixDe, k]));

/** Clé d'un « arrêt » : bannière, ou magasin précis quand un rabais perso s'applique. */
export const cleOffre = (o) => (o.perso ? 'perso:' + o.magasinNom : o.banniere);
export const nomCle = (k) => (k.startsWith('perso:') ? k.slice(6) : nomBanniereVille(k));
const banniereDeCle = (k) => {
  if (!k.startsWith('perso:')) return k;
  return S.get().magasins.find((m) => m.nom === k.slice(6))?.banniere || 'iga';
};

// ---------------------------------------------------------------------
// Tableau des offres d'un article (fiche + vue détail)
// ---------------------------------------------------------------------
/** v147 : pastille d'un prix hors calcul (ancien ou à venir). */
function pastilleEtat(l) {
  if (l.etat === 'aVenir') return `<span class="pastille ambre">à venir · dès le ${esc(String(l.debut).slice(0, 10))}</span>`;
  if (l.etat === 'ancien') return `<span class="pastille">${l.age != null ? `vu il y a ${l.age} j` : 'date inconnue'} · à revérifier</span>`;
  return '';
}

/**
 * Étape 3 (PC Optimum) — classement « après points » des lignes courantes : même règle que le classement payé
 * (vert = le moins cher, rouge = le plus cher, douteux à la fin), mais sur le prix comparable × (coût net ÷ prix payé).
 * → Map(ligne → { net (par article ou null), inconnu (points sans valeur vérifiée), rang, classe })
 */
function classementApresPoints(lignes) {
  const hors = (l) => l.classe === 'ancien' || l.classe === 'avenir';
  const info = new Map(lignes.map((l) => {
    const net = hors(l) ? null : coutNetArticle(l.prixArticle, l.pointsBonis);
    const c = prixComparable(l);
    return [l, { net, inconnu: !hors(l) && !!l.pointsBonis && net == null, cn: c == null ? null : net != null ? c * (net / l.prixArticle) : c }];
  }));
  const douteux = (l) => (l.classe === 'douteux' ? 1 : 0);
  const courantes = lignes.filter((l) => !hors(l));
  const tri = [...courantes].sort((x, y) => douteux(x) - douteux(y) || (info.get(x).cn ?? Infinity) - (info.get(y).cn ?? Infinity));
  const avec = tri.filter((l) => info.get(l).cn != null && !douteux(l));
  const meilleur = avec.length ? info.get(avec[0]).cn : null;
  const pire = avec.length > 1 ? info.get(avec[avec.length - 1]).cn : null;
  [...tri, ...lignes.filter(hors)].forEach((l, i) => {
    const x = info.get(l);
    x.rang = i;
    x.classe = hors(l) || douteux(l) ? l.classe : classer(x.cn, meilleur);
    if (!hors(l) && !douteux(l) && pire != null && x.cn === pire && pire > meilleur) x.classe = 'cher';
  });
  return info;
}

/** Ordre et couleurs d'un tableau d'offres selon l'interrupteur (les rangées sont déplacées, pas redessinées). */
function appliquerCompter(bloc, oui) {
  bloc.dataset.compter = oui ? '1' : '0';
  const k = oui ? '1' : '0';
  const bouton = bloc.querySelector('[data-compterpts]');
  if (bouton) { bouton.setAttribute('aria-checked', String(oui)); bouton.querySelector('small').textContent = oui ? 'Classé par coût après points' : 'Classé par prix payé'; }
  const corps = bloc.querySelector('table.comp tbody') || bloc.querySelector('table.comp');
  const rangs = [...corps.querySelectorAll('tr[data-r0]')].sort((x, y) => Number(x.dataset[`r${k}`]) - Number(y.dataset[`r${k}`]));
  const apres = corps.querySelector('tr:not([data-r0])');
  for (const tr of rangs) { tr.className = tr.dataset[`c${k}`]; corps.insertBefore(tr, apres); }
}
if (typeof document !== 'undefined') document.addEventListener('click', (ev) => {
  const b = ev.target.closest?.('[data-compterpts]');
  if (!b) return;
  ev.stopPropagation();
  const oui = !compterPoints();
  reglerCompterPoints(oui);
  document.querySelectorAll('.offres-pts').forEach((bloc) => appliquerCompter(bloc, oui));
  document.dispatchEvent(new CustomEvent('compter-points', { detail: oui }));
}, true);

export function tableauOffres(a, { avecManquants = false } = {}) {
  let lignes = offresArticle(a, { avecAnciens: true });
  // Étape 3 : interrupteur « Compter les points », seulement si une offre courante donne des points
  const avecPoints = lignes.some((l) => l.pointsBonis && l.classe !== 'ancien' && l.classe !== 'avenir');
  const compter = avecPoints && compterPoints();
  const info = avecPoints ? classementApresPoints(lignes) : null;
  const rang0 = new Map(lignes.map((l, i) => [l, i]));
  if (compter) lignes = [...lignes].sort((x, y) => info.get(x).rang - info.get(y).rang);
  const attrs = (l) => (info ? ` data-r0="${rang0.get(l)}" data-r1="${info.get(l).rang}" data-c0="${l.classe}" data-c1="${info.get(l).classe}"` : '');
  const classeDe = (l) => (compter ? info.get(l).classe : l.classe);
  const htmlNet = (l) => {
    const x = info?.get(l);
    if (!x || l.classe === 'douteux' || (x.net == null && !x.inconnu)) return '';   // prix douteux : aucun coût après points
    if (x.inconnu) return l.pointsBonis.valeur == null ? '<div class="net-pts inconnu">points non comptés<small>valeur du point inconnue</small></div>' : '';
    const reg = l.prixRegulier && l.prixNum ? l.prixArticle * (l.prixRegulier / l.prixNum) : null;
    const av = avantagePct(reg, x.net);
    return `<div class="net-pts">${argent(x.net)}<small>après points${av != null ? ` · avantage ${av.toFixed(2).replace('.', ',')} %` : ''}</small></div>`;
  };
  const presentes = new Set(lignes.map((l) => l.banniere));
  const manquantes = avecManquants ? BANNIERES_MAGASIN.filter((b) => !presentes.has(b) && banniereActive(b) && (!a.exclusif || a.exclusif === b)) : [];
  if (!lignes.length && !manquantes.length) return `<p class="doux">Aucun prix connu pour l'instant.</p>`;
  const debut = info ? `<div class="offres-pts" data-compter="${compter ? 1 : 0}"><button type="button" class="inter-pts" role="switch" aria-checked="${compter}" data-compterpts>
    <b>Compter les points<small>${compter ? 'Classé par coût après points' : 'Classé par prix payé'}</small></b><span class="rail"></span></button>` : '';
  return `${debut}<table class="comp">${lignes.map((l) => `
    <tr class="${classeDe(l)}"${attrs(l)}>
      <td>${l.perso ? logoCleHtml(cleOffre(l)) : logoVille(l.banniere)}
        ${l.produitOffre ? `<div style="font-size:13px"><b>${esc(l.produitOffre)}</b></div>` : ''}
        <div class="doux">${esc(texteOffre(l.offre))}${l.economie ? ` <b style="color:var(--vert)">(−${argent(l.economie)})</b>` : ''}${l.format ? ` · ${esc(formatLisible(l.format))}` : ''}</div>
        <div>${pastilleEtat(l)}${l.type === 'circulaire' ? '<span class="pastille ambre">rabais</span>' : ''}${l.prixRegulier ? `<span class="pastille">rég. ${argent(l.prixRegulier)}</span>` : ''}${l.type === 'fidelite' ? '<span class="pastille vert">fidélité</span>' : ''}${l.bonus ? `<span class="pastille vert">${esc(l.bonus)}</span>` : ''}${l.pointsBonis ? `<span class="pastille vert">${esc(textePointsOffre(l.pointsBonis))}</span>` : ''}${l.perso ? `<span class="pastille vert">${esc(l.rabaisTexte)}</span>` : ''}${l.fin ? `<span class="pastille ${joursRestants(l.fin) <= 2 ? 'ambre' : ''}">${libelleFin(l.fin)}</span>` : ''}${l.source === 'photo' ? '<span class="pastille">📷 vu en magasin</span>' : ''}${l.aVerifier ? '<span class="pastille ambre">lu sur photo : à vérifier</span>' : ''}${l.source === 'manuel' ? '<span class="pastille">saisi</span>' : ''}${l.source === 'flipp' ? '<span class="pastille" title="Trouvé automatiquement dans la circulaire (Flipp) : vérifie le produit">📰 circulaire</span>' : ''}${l.source === 'circulaire' ? `<span class="pastille" title="Lu dans une circulaire que tu as envoyée">📰 circulaire</span>${l.conditions && !(l.pointsBonis && !l.limite && !l.carte) ? `<span class="pastille ambre">${esc(l.conditions)}</span>` : ''}` : ''}${l.source === 'demo' ? '<span class="pastille">démo</span>' : ''}</div>
        ${l.erreur ? `<div class="doux" style="color:var(--rouge)">${esc(l.erreur)}</div>` : ''}
        ${htmlPreuveRabais(l)}
      </td>
      <td class="pu">${puHtml(l)}${l.prixArticle != null ? `<div class="doux">${argent(l.prixArticle)} / article</div>` : ''}${htmlNet(l)}</td>
    </tr>`).join('')}
    ${manquantes.map((b) => `<tr><td>${logoVille(b)}<div class="doux">Prix inconnu</div></td>
      <td class="pu"><button class="btn sec" data-ajprix="${b}" style="padding:4px 10px">+ prix</button></td></tr>`).join('')}
  </table>
  <p class="doux">Vert = le moins cher · rouge = le plus cher · ambre = moins de 5 % d'écart. (−x $) = économie sur le prix régulier.${lignes.some((l) => l.etat && l.etat !== 'courant') ? ' Gris = prix vu il y a plus de 60 jours ou pas encore commencé : pas compté.' : ''}</p>${info ? '<p class="doux net-pts">Les points servent à un prochain achat : à la caisse, tu paies le prix du haut.</p></div>' : ''}`;
}

/**
 * Rabais (circulaire, prix barré, rabais perso…) : liens vers la donnée qui le prouve.
 * - circulaire lue : la page de la circulaire (image privée ; lien signé posé par brancherPreuves) + la circulaire officielle ;
 * - épiceries.ca : le produit sur le site de la bannière + sa fiche et son historique sur épiceries.ca.
 */
function htmlPreuveRabais(l) {
  const rabais = l.economie || l.perso || (l.type && l.type !== 'regulier');
  if (!rabais) return '';
  const lien = (url, texte, attrs = '') => `<a href="${esc(url)}" target="_blank" rel="noopener"${attrs}>${texte}</a>`;
  const ban = esc(nomBanniere(l.banniere));
  const liens = [];
  if (l.offreCirculaire) liens.push(lien(BANNIERES[l.banniere]?.circulaire || '#', '📰 Page de la circulaire', ` data-offrecirc="${esc(l.offreCirculaire)}"`));
  if (l.lienMarchand) liens.push(lien(l.lienMarchand, `🌐 Site de ${ban}`));
  if (l.url) liens.push(lien(l.url, l.source === 'epiceries_ca' ? '📈 épiceries.ca' : '🔗 Source'));
  if (!l.offreCirculaire && (l.type === 'circulaire' || l.source === 'flipp') && BANNIERES[l.banniere]?.circulaire) liens.push(lien(BANNIERES[l.banniere].circulaire, `📰 Circulaire ${ban}`));
  if (l.perso) liens.push(`<span class="doux">Rabais perso : ta carte ${ban}</span>`);
  if (l.source === 'photo') liens.push('<span class="doux">📷 Photo de l\'étiquette (📈 Historique)</span>');
  if (l.source === 'commun') liens.push('<span class="doux">👥 Prix partagé par un autre foyer du secteur (vu cette semaine-là)</span>');
  if (!liens.length) liens.push('<span class="doux">Aucune source en ligne pour ce rabais</span>');
  return `<div class="preuve-rabais"><span class="doux">Preuve :</span>${liens.join('')}</div>`;
}

function puHtml(l) {
  const t = libelleUnitaire(l.pu, l.uniteRef).split(' · ');
  return `${esc(t[0])}${t[1] ? `<br><span class="doux">${esc(t[1])}</span>` : ''}`;
}

// ---------------------------------------------------------------------
// Optimiseur : le moins cher avec au plus N arrêts
// ---------------------------------------------------------------------
function lignesListe() {
  const e = S.get();
  return e.liste.filter((l) => !l.coche).map((l) => ({ l, a: e.articles.find((x) => x.id === l.articleId) })).filter((x) => x.a);
}

/** Pour chaque ligne : coût par arrêt (prix unitaire × quantité voulue). */
function options(cleAutorisee = () => true, compter = false) {
  return lignesListe().map(({ l, a }) => {
    const offres = offresArticle(a);
    const besoin = besoinDe(a, l, offres);
    const parCle = {};
    // v150 : un prix ⚠ (démesuré ou « à vérifier ») n'est jamais choisi s'il existe un autre prix pour cet article
    const fiables = offres.some((o) => o.pu != null && !o.douteux && !o.aVerifier);
    for (const o of offres) {
      if (o.pu == null) continue;
      if (fiables && (o.douteux || o.aVerifier)) continue;
      const k = cleOffre(o);
      if (!cleAutorisee(k)) continue;
      const cout = coutOffre(o, l, besoin);
      if (cout == null) continue;
      // Étape 4 (PC Optimum) : interrupteur « Compter les points » ouvert → le choix se fait sur le coût après points
      // (points du produit pour cette quantité) ; le coût payé reste celui affiché et additionné.
      const g = compter && o.pointsBonis ? pointsPourQuantite(o.pointsBonis, l.quantite) : null;
      const net = g?.valeur > 0 ? Math.max(0, cout - g.valeur) : cout;
      if (!(k in parCle) || net < parCle[k].net - 1e-9 || (Math.abs(net - parCle[k].net) < 1e-9 && cout < parCle[k].cout)) parCle[k] = { cout, net, offre: o };
    }
    return { l, a, parCle };
  });
}

/**
 * v147 — Quantité de produit voulue (dans l'unité de comparaison de la fiche) : format de la fiche, sinon de sa variante
 * préférée, sinon celui de l'offre la mieux classée. Toutes les bannières sont ainsi chiffrées pour la même quantité
 * (avant : une fiche sans format comparait des emballages de tailles différentes). null si rien n'est lisible.
 */
export function besoinDe(a, l, offres = offresArticle(a)) {
  const pref = (a.variantes || []).find((v) => v.id === a.variantePreferee && !v.retiree);
  return besoinPour({ format: a.format, formatPref: pref?.format, uniteRef: a.uniteRef }, offres, l.quantite);
}

/**
 * Coût d'une offre pour une ligne de liste. v147 (règle de Chris) : « N pour X $ » vaut à l'unité, sauf condition
 * « min. » / « ou X $ l'unité » : sous le minimum, prix d'un seul article (ou offre inaccessible si on ne le connaît pas).
 */
export function coutOffre(o, l, besoin) {
  return coutOffreQuantite(o, l.quantite, besoin);
}

/** Coût d'une ligne de liste dans un « arrêt » donné (bannière ou magasin à rabais perso). null si pas de prix. */
export function coutPour(l, a, cle) {
  const offres = offresArticle(a);
  const besoin = besoinDe(a, l, offres);
  let min = null;
  for (const o of offres) {
    if (o.pu == null || cleOffre(o) !== cle) continue;
    const c = coutOffre(o, l, besoin);
    if (c != null && (min == null || c < min)) min = c;
  }
  return min;
}

function combinaisons(cles, k, debut = 0, acc = [], out = []) {
  if (acc.length === k) { out.push([...acc]); return out; }
  for (let i = debut; i < cles.length; i++) { acc.push(cles[i]); combinaisons(cles, k, i + 1, acc, out); acc.pop(); }
  return out;
}

/**
 * Borne « ecartMax » des grandes listes (plus de 8 lignes, sans calcul exhaustif) : ce qu'une autre répartition dans le
 * MÊME nombre de magasins au plus pourrait encore économiser. Pour chaque combinaison de magasins essayée, aucune
 * répartition ne coûte moins que le meilleur prix de chaque article dans ces magasins, moins le plus gros boni de panier
 * possible (le plafond du rabais perso ne fait que remonter un prix déjà réduit). Le plancher retenu est le plus bas de
 * ces combinaisons : la borne reste prudente, jamais sous le vrai écart. Les articles sans aucun prix ne comptent pas.
 */

/** Points dont la valeur en dollars est inconnue : aucune borne chiffrée (jamais de montant inventé). */
function valeurInconnue(opts, offresPanier) {
  return offresPanier.some((o) => !['fixe', 'par_dollar'].includes(o.type))
    || opts.some((o) => Object.values(o.parCle).some((x) => x.offre?.pointsBonis?.pts > 0 && x.offre.pointsBonis.valeur == null));
}

/**
 * Le plus gros boni de panier (en dollars) qu'une répartition entre les magasins de `combo` peut donner : chaque offre est
 * évaluée sur le plus gros sous-total possible à sa bannière. null si la valeur d'un boni atteignable est inconnue.
 */
function boniPanierMax(opts, combo, offresPanier) {
  let boni = 0;
  for (const offre of offresPanier) {
    const maximum = opts.reduce((t, o) => {
      const prix = combo.filter((c) => o.parCle[c] && (o.parCle[c].offre?.banniere || c) === offre.banniere).map((c) => o.parCle[c].cout);
      return t + (prix.length ? Math.max(...prix) : 0);
    }, 0);
    const atteintes = bonusPanier(maximum, [offre], { maxManque: 0 }).atteintes;
    if (atteintes.some((x) => x.valeur == null)) return null;
    boni += atteintes.reduce((t, x) => t + x.valeur, 0);
  }
  return boni;
}

/** Écart au plancher, arrondi au cent supérieur (1e-9 : pas de « 0,01 $ » né d'une erreur d'arrondi). null si inconnu. */
function borneEcart(r, plancher) {
  if (r.manquants || plancher == null || !Number.isFinite(plancher)) return null;
  const prixPlan = r.compter ? r.net : r.total;
  return Math.max(0, Math.ceil((prixPlan - Math.max(0, plancher) - 1e-9) * 100) / 100);
}

/**
 * Meilleure combinaison de magasins pour chaque nombre d'arrêts jusqu'à max.
 * forcees : arrêts obligatoires ; ignorees : arrêts exclus de ce calcul.
 */
export function optimiser(max, { forcees = [], ignorees = [], cleAutorisee, compter = compterPoints(), offresPanier = offresPanierDuFoyer() } = {}) {
  const opts = options((k) => !ignorees.includes(k) && (!cleAutorisee || cleAutorisee(k)), compter);
  const cles = [...new Set(opts.flatMap((o) => Object.keys(o.parCle)))];
  const forcesValides = forcees.filter((k) => !ignorees.includes(k) && (!cleAutorisee || cleAutorisee(k)));
  const libres = cles.filter((k) => !forcesValides.includes(k));
  const sansPrix = opts.filter((o) => !Object.keys(o.parCle).length);
  const resultats = [];
  // Au-delà de 8 lignes, pas de calcul exhaustif : chaque plan reçoit une borne (ecartMax), voir borneEcart.
  const grande = opts.length > 8;
  const inconnue = grande && compter && valeurInconnue(opts, offresPanier);
  for (let k = Math.max(1, forcesValides.length); k <= Math.min(max, libres.length + forcesValides.length); k++) {
    let meilleur = null, plancher = inconnue ? null : Infinity;
    for (const reste of combinaisons(libres, k - forcesValides.length)) {
      const combo = [...forcesValides, ...reste];
      let total = 0, net = 0, manquants = 0; const affect = [];
      for (const o of opts) {
        if (!Object.keys(o.parCle).length) continue;
        let best = null;
        for (const c of combo) if (o.parCle[c] && (!best || o.parCle[c].net < best.net - 1e-9 || (Math.abs(o.parCle[c].net - best.net) < 1e-9 && o.parCle[c].cout < best.cout))) best = { cle: c, ...o.parCle[c] };
        if (best) { total += best.cout; net += best.net; affect.push({ ...o, choix: best }); } else manquants++;
      }
      // Plancher de cette combinaison, avant plafond et boni : toute combinaison qui couvre la liste compte, même celle
      // dont un magasin reste inutilisé ici (une autre répartition pourrait s'en servir).
      if (grande && !manquants && plancher != null) {
        const boni = compter ? boniPanierMax(opts, combo, offresPanier) : 0;
        plancher = boni == null ? null : Math.min(plancher, (compter ? net : total) - boni);
      }
      // Un arrêt choisi librement mais inutile ne compte pas (un arrêt forcé, lui, est gardé).
      const utilises = new Set(affect.map((x) => x.choix.cle));
      // v149 : plafond du rabais perso suivi sur le total de l'arrêt
      for (const c of utilises) {
        const ici = affect.filter((x) => x.choix.cle === c);
        const surplus = sousTotalArret(ici) - ici.reduce((t, x) => t + x.choix.cout, 0);
        total += surplus; net += surplus;
      }
      const exhaustif = opts.length <= 8 && ((offresPanier.length && compter) || opts.some((o) => Object.values(o.parCle).some((x) => x.offre?.persoPlafond)));
      if (!exhaustif && reste.some((c) => !utilises.has(c))) continue;
      // Les seuils de panier et le plafond rendent le meilleur choix par article non optimal.
      // Sur une petite liste, vérifier toutes les affectations des arrêts retenus.
      if (exhaustif) {
        let optimal = null;
        const explorer = (i, xs, somme, sommeNette) => {
          if (i === opts.length) {
            const util = new Set(xs.map((x) => x.choix.cle));
            if (reste.some((c) => !util.has(c))) return;
            const surplus = [...util].reduce((t, c) => {
              const ici = xs.filter((x) => x.choix.cle === c);
              return t + sousTotalArret(ici) - ici.reduce((u, x) => u + x.choix.cout, 0);
            }, 0);
            const paye = somme + surplus;
            const bonus = compter ? pointsDuPlan({ affect: xs }, offresPanier).panier.reduce((t, p) => t + p.atteintes.reduce((u, a) => u + (a.valeur || 0), 0), 0) : 0;
            const apres = sommeNette + surplus - bonus;
            if (!optimal || (compter ? apres < optimal.net - 1e-9 : paye < optimal.total - 1e-9)) optimal = { total: paye, net: apres, affect: [...xs] };
            return;
          }
          const o = opts[i], choix = combo.filter((c) => o.parCle[c]);
          if (!choix.length) { explorer(i + 1, xs, somme, sommeNette); return; }
          for (const c of choix) {
            const x = o.parCle[c];
            xs.push({ ...o, choix: { cle: c, ...x } });
            explorer(i + 1, xs, somme + x.cout, sommeNette + x.net);
            xs.pop();
          }
        };
        explorer(0, [], 0, 0);
        if (!optimal) continue;
        total = optimal.total; net = optimal.net; affect.splice(0, affect.length, ...optimal.affect);
      }
      // Étape 4 : offres de panier atteintes (une fois par bannière), seulement dans le coût après points
      if (!exhaustif && compter && offresPanier.length) net -= pointsDuPlan({ affect }, offresPanier).panier.reduce((t, p) => t + p.atteintes.reduce((u, a) => u + (a.valeur || 0), 0), 0);
      const score = compter ? net : total, scoreMeilleur = meilleur && (compter ? meilleur.net : meilleur.total);
      if (!meilleur || manquants < meilleur.manquants || (manquants === meilleur.manquants && score < scoreMeilleur - 1e-9)) {
        meilleur = { arrets: k, combo, total, net: Math.max(0, net), manquants, affect, compter };
      }
    }
    if (meilleur) {
      meilleur.ecartMax = grande ? borneEcart(meilleur, plancher) : 0;
      resultats.push(meilleur);
    }
  }
  return { resultats, sansPrix, nb: opts.length, cles };
}

function appliquer(res) {
  S.maj((e) => {
    for (const l of e.liste) { if (!l.coche) { l.magasinCible = null; } }
    for (const x of res.affect) {
      const l = e.liste.find((i) => i.id === x.l.id);
      if (l) l.magasinCible = x.choix.cle;
    }
  });
  // On ouvre la liste filtrée sur le 1er magasin, dans l'ordre de ses rayons.
  import('./app.js').then((m) => m.allerOnglet('liste', { filtre: res.affect[0]?.choix.cle || res.combo[0] }));
  toast(`Liste répartie sur ${res.arrets} magasin(s). Touche un magasin en haut de la liste pour voir sa partie.`);
}

/** Petite photo du produit (ou un emplacement vide pour garder l'alignement). */
const vignette = (a) => (photoDe(a) ? `<img class="vignette mini" src="${esc(photoDe(a))}" alt="">` : '<span class="vignette mini"></span>');

/** Total d'un arrêt, plafond du rabais perso compris (v149). */
function sousTotalArret(xs) {
  const somme = xs.reduce((t, x) => t + x.choix.cout, 0);
  const r = xs.find((x) => x.choix.offre?.persoPlafond)?.choix.offre;
  return somme + (r ? surplusPlafond(somme, r.persoPct, r.persoPlafond) : 0);
}

function blocResultat(r, un, avecBouton, attr = 'data-appliquer') {
  const eco = un && r !== un ? un.total - r.total : 0;
  const parMag = {};
  r.affect.forEach((x) => (parMag[x.choix.cle] ??= []).push(x));
  return `<div class="carte" style="margin:10px 0 0;background:var(--gris-fond)">
    <div class="total"><span>${r.arrets} arrêt${r.arrets > 1 ? 's' : ''}</span><span>${argent(r.total)}</span></div>
    ${un && r !== un && r.manquants < un.manquants
      // v150 : totaux pas comparables (1 arrêt laisse des articles sans prix) → le dire, au lieu d'un total qui paraît plus cher
      ? `<div class="doux">Trouve <b>${un.manquants - r.manquants} article${un.manquants - r.manquants > 1 ? 's' : ''} de plus</b> qu'en 1 arrêt (le total de 1 arrêt ne les compte pas)</div>`
      : eco > 0.005 ? `<div class="doux">Économie de <b>${argent(eco)}</b> par rapport à 1 arrêt</div>` : ''}
    ${r.manquants ? `<div class="doux" style="color:var(--ambre)">${r.manquants} article(s) sans prix dans ces magasins</div>` : ''}
    ${Object.entries(parMag).map(([k, xs]) => `<div style="margin-top:8px">${logoCleHtml(k)} — <b>${argent(sousTotalArret(xs))}</b>
      <ul class="liste-arret">${xs.map((x) => `<li><span class="rang" style="gap:6px">${vignette(x.a)}${x.l.quantite > 1 ? `${x.l.quantite} × ` : ''}${esc(x.a.nom)}</span>
        <span class="doux">${esc(texteOffre(x.choix.offre.offre))}${x.choix.offre.perso ? ' −' + esc(x.choix.offre.rabaisTexte.replace(/^−/, '').split(' (')[0]) : ''}</span></li>`).join('')}</ul></div>`).join('')}
    ${avecBouton ? `<button class="btn" ${attr}="${r.arrets}" style="margin-top:8px">Utiliser cette répartition</button>` : ''}</div>`;
}

// ---------------------------------------------------------------------
// Vue
// ---------------------------------------------------------------------
/**
 * Quatre affichages, choisis par les boutons d'en-tête (de gauche à droite) :
 * Tableau · Détails · Online (paniers en ligne) · Écono (le moins cher en N arrêts).
 * Chacun n'affiche que ses propres options.
 */
export function vueComparaison(v, rendre) {
  const e = S.get();
  e.optim ||= { forcees: [], ignorees: [] };
  const onglets = [['tableau', '▦ Tableau'], ['details', '☰ Détails'], ['online', '🛒 Online'], ['econo', '💲 Écono']];
  let html = `<div class="sous-onglets barre-collante">${onglets.map(([k, t]) =>
    `<button class="${vue === k ? 'actif' : ''}" data-vue="${k}">${t}</button>`).join('')}</div>`;

  if (vue === 'tableau' || vue === 'details') {
    const articles = portee === 'liste'
      ? [...new Set(lignesListe().map((x) => x.a.id))].map((id) => e.articles.find((a) => a.id === id))
      : [...e.articles].sort((x, y) => x.nom.localeCompare(y.nom, 'fr'));
    html += `<div class="rang" style="margin-bottom:8px">
      <button class="btn ${portee === 'liste' ? '' : 'sec'}" data-portee="liste" style="padding:6px 10px">Ma liste</button>
      <button class="btn ${portee === 'tout' ? '' : 'sec'}" data-portee="tout" style="padding:6px 10px">Tout le catalogue</button></div>`;
    if (!articles.length) html += `<div class="vide">Rien à comparer.</div>`;
    else if (vue === 'tableau') html += matrice(articles);
    else for (const a of articles) {
      // En-tête identique pour chaque produit : image · nom · format et unité de comparaison
      html += `<div class="carte" data-art="${a.id}" style="cursor:pointer"><div class="cel-produit" style="margin-bottom:8px">${vignetteProduit(a, 48)}
        <div class="grandir"><div class="cel-nom" style="font-size:16px">${esc(a.nom)}${a.local ? ' 🍁' : ''}</div>
        <div class="cel-prix">${esc(formatLisible(a.format) || 'format ?')} · comparé ${a.uniteRef === 'unite' ? 'à l\'unité' : a.uniteRef === 'kg' ? 'au kilo' : 'au litre'}</div></div></div>${tableauOffres(a)}</div>`;
    }
  }

  let opt = null;
  if (vue === 'econo') {
    const { forcees, ignorees } = e.optim;
    maxArrets = lireArrets();
    opt = optimiser(maxArrets, { forcees, ignorees });
    const toutesCles = [...new Set([...optimiser(1).cles, ...forcees, ...ignorees])];
    if (!opt.nb) html += `<div class="vide">Ta liste est vide.</div>`;
    else html += `<div class="carte"><h2>Le moins cher pour ma liste</h2>
      <div class="rang"><label class="doux grandir">Nombre d'arrêts maximum</label>
        <select id="maxArrets" style="width:auto">${[1, 2, 3, 4].map((n) => `<option ${n === maxArrets ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="doux" style="margin:8px 0 4px">Touche un magasin : <b>★ forcé</b> (toujours un arrêt) → <b>✕ ignoré</b> → normal.</div>
      <div class="rang envelopper">${toutesCles.map((k) => {
        const etat = forcees.includes(k) ? 'forcee' : ignorees.includes(k) ? 'ignoree' : '';
        return `<button class="puce-ban ${etat}" data-cle="${esc(k)}">${etat === 'forcee' ? '★ ' : etat === 'ignoree' ? '✕ ' : ''}${logoCleHtml(k)}</button>`;
      }).join('')}</div>
      <button class="btn sec" id="recalculer" style="margin-top:8px">🔄 Refaire l'optimisation</button></div>
      ${opt.resultats.length ? opt.resultats.map((r) => blocResultat(r, opt.resultats[0], true)).join('')
        : '<p class="doux">Aucune combinaison possible avec ces choix (trop de magasins forcés pour le nombre d\'arrêts ?).</p>'}
      ${opt.sansPrix.length ? `<p class="doux">Sans prix connu : ${opt.sansPrix.map((o) => esc(o.a.nom)).join(', ')}. Touche l'article dans la liste pour trouver ses prix.</p>` : ''}
      <p class="doux">Coût = prix unitaire × ta quantité habituelle (les gros formats Costco sont ramenés à ton format), avant taxes. Le plafond du rabais perso (ex. 10 % sur les premiers 150 $) est appliqué au total du magasin.</p>`;
  }

  if (vue === 'online') html += lignesListe().length ? blocEnLigne() : `<div class="vide">Ta liste est vide.</div>`;
  v.innerHTML = html;

  $$('[data-portee]', v).forEach((b) => b.onclick = () => { portee = b.dataset.portee; rendre(); });
  $$('[data-vue]', v).forEach((b) => b.onclick = () => { vue = b.dataset.vue; window.scrollTo(0, 0); rendre(); });
  $('#maxArrets', v)?.addEventListener('change', (ev) => {
    maxArrets = Number(ev.target.value);
    try { localStorage.setItem(PREF_ARRETS, String(maxArrets)); } catch { /* navigation privée */ }
    rendre();
  });
  $$('[data-masquer]', v).forEach((b) => b.onclick = () => S.maj((x) => {
    const k = b.dataset.masquer; const o = (x.optim ||= { forcees: [], ignorees: [] });
    if (o.ignorees.includes(k)) o.ignorees = o.ignorees.filter((y) => y !== k);
    else { o.ignorees.push(k); o.forcees = o.forcees.filter((y) => y !== k); }
  }));
  $$('[data-cle]', v).forEach((b) => b.onclick = () => S.maj((x) => {
    const k = b.dataset.cle; const o = (x.optim ||= { forcees: [], ignorees: [] });
    if (o.forcees.includes(k)) { o.forcees = o.forcees.filter((y) => y !== k); o.ignorees.push(k); }
    else if (o.ignorees.includes(k)) o.ignorees = o.ignorees.filter((y) => y !== k);
    else o.forcees.push(k);
  }));
  $('#recalculer', v)?.addEventListener('click', async () => {
    toast('Mise à jour des prix et nouveau calcul…');
    const m = await import('./epiceries.js'); await m.actualiserTout().catch(() => {});
    rendre();
  });
  $$('[data-appliquer]', v).forEach((b) => b.onclick = () => appliquer(opt.resultats.find((r) => r.arrets === Number(b.dataset.appliquer))));
  $$('[data-art]', v).forEach((el) => el.onclick = () => import('./app.js').then((m) => m.ficheArticle(el.dataset.art)));
  brancherEnLigne(v, rendre);
}

/** Logo + ville (ou succursale à rabais perso) pour une clé d'arrêt. */
export function logoCleHtml(k) {
  if (k.startsWith('perso:')) { const m = S.get().magasins.find((x) => x.nom === k.slice(6)); return m ? logoMagasin(m) : esc(k.slice(6)); }
  return logoVille(k);
}

/** Image du produit, ou sa première lettre dans une case grise (même place pour tous). */
export function vignetteProduit(a, taille = 40) {
  return photoDe(a)
    ? `<img class="vignette-fixe" src="${esc(photoDe(a))}" alt="" style="width:${taille}px;height:${taille}px" onerror="this.removeAttribute('src');this.classList.add('vignette-vide')">`
    : `<span class="vignette-fixe vignette-vide" style="width:${taille}px;height:${taille}px">${esc((a.nom || '?')[0].toUpperCase())}</span>`;
}

/** Colonne « Aliment » : image, nom, puis format et unité de comparaison — toujours au même endroit. */
function celluleProduit(a) {
  const unite = a.uniteRef === 'unite' ? 'à l\'unité' : a.uniteRef === 'kg' ? 'au kg' : 'au litre';
  return `<div class="cel-produit">${vignetteProduit(a, 36)}<div><div class="cel-nom">${esc(a.nom)}${a.local ? ' 🍁' : ''}</div>
    <div class="cel-prix">${esc(formatLisible(a.format) || 'format ?')} · ${unite}</div></div></div>`;
}

/** Tableau : une ligne par aliment, une colonne par bannière ; vert = moins cher, rouge = plus cher. */
function matrice(articles) {
  const offres = articles.map((a) => ({ a, os: offresArticle(a) }));
  const toutes = [...new Set(offres.flatMap(({ os }) => os.filter((o) => o.pu != null).map(cleOffre)))];
  const ordre = Object.keys(BANNIERES);
  toutes.sort((x, y) => ordre.indexOf(banniereDeCle(x)) - ordre.indexOf(banniereDeCle(y)) || x.localeCompare(y));
  // v178 (demande de Chris) : magasins au choix dans le tableau. Un magasin masqué ici est aussi ignoré dans Écono.
  const masquees = S.get().optim?.ignorees || [];
  const cles = toutes.filter((k) => !masquees.includes(k));
  const puces = `<div class="doux" style="margin:0 0 4px">Magasins affichés — touche pour masquer ou remettre :</div>
    <div class="rang envelopper" style="margin-bottom:8px">${toutes.map((k) => `<button class="puce-ban ${masquees.includes(k) ? 'ignoree' : ''}" data-masquer="${esc(k)}" aria-pressed="${masquees.includes(k) ? 'false' : 'true'}">${masquees.includes(k) ? '✕ ' : ''}${logoCleHtml(k)}</button>`).join('')}</div>`;
  if (!cles.length) return `${puces}<div class="vide">Tous les magasins sont masqués.</div>`;
  return `${puces}<div class="tableau-wrap"><table class="matrice">
    <thead><tr><th>Aliment</th>${cles.map((k) => `<th>${logoCleHtml(k)}${k.startsWith('perso:') ? '<div class="doux">rabais perso</div>' : ''}</th>`).join('')}</tr></thead>
    <tbody>${offres.map(({ a, os }) => {
      const parCle = {};
      for (const o of os) { if (o.pu == null) continue; const k = cleOffre(o); if (!parCle[k] || (prixComparable(o) ?? Infinity) < (prixComparable(parCle[k]) ?? Infinity)) parCle[k] = o; }
      return `<tr><th data-art="${a.id}">${celluleProduit(a)}</th>${cles.map((k) => {
        const o = parCle[k];
        if (!o) return '<td class="vide-cel"><div class="cel-pu">—</div></td>';
        // Toujours les mêmes 3 lignes, dans le même ordre : ① prix comparable (au kg/L/unité) ② prix payé · format ③ rabais / fin
        const affiche = o.perso && o.prixArticle != null ? argent(o.prixArticle) : texteOffre(o.offre);
        const note = [o.economie ? `−${argent(o.economie)}` : '', o.perso ? o.rabaisTexte.split(' (')[0] : '', o.fin ? libelleFin(o.fin) : ''].filter(Boolean).join(' · ');
        return `<td class="${o.classe}"><div class="cel-pu">${esc(libelleUnitaire(o.pu, o.uniteRef).split(' · ')[0])}</div>
          <div class="cel-prix">${esc(affiche)}${o.format ? ` · ${esc(formatLisible(o.format))}` : ''}</div>
          ${o.produitOffre ? `<div class="cel-prix">${esc(o.produitOffre)}</div>` : ''}
          <div class="cel-note">${esc(note) || '&nbsp;'}</div></td>`;
      }).join('')}</tr>`;
    }).join('')}</tbody></table></div>
    <p class="doux">Dans chaque case : <b>prix comparable</b> (au kg, au litre ou à l'unité), puis prix et format, puis rabais. Vert = le moins cher · rouge = le plus cher. Glisse le tableau vers la gauche pour voir toutes les bannières.</p>`;
}

// ---------------------------------------------------------------------
// Paniers en ligne : le moins cher sur 1 à 3 sites, liens exacts, aide au remplissage
// ---------------------------------------------------------------------
function lienProduit(siteKey, a) {
  const site = EN_LIGNE[siteKey];
  // Lien exact vers la fiche du produit chez le marchand quand on le connaît (sauf IGA : l'ancien site iga.net renvoie 404)
  const p = site.prixDe && site.prixDe !== 'iga' && S.get().prix.find((x) => x.articleId === a.id && x.banniere === site.prixDe && x.lienMarchand);
  return p ? { url: p.lienMarchand, exact: true } : { url: site.recherche(`${a.marque ? a.marque + ' ' : ''}${a.nom}`), exact: false };
}

function blocEnLigne() {
  const e = S.get();
  const sitesActifs = Object.keys(EN_LIGNE).filter((k) => !EN_LIGNE[k].prixDe || EN_LIGNE[k].prixDe === 'iga' ? true : banniereActive(EN_LIGNE[k].prixDe));
  const autorisee = (k) => !k.startsWith('perso:') && SITE_DE_BANNIERE[k] && sitesActifs.includes(SITE_DE_BANNIERE[k]) && !(e.optim?.ignorees || []).includes(k);
  const opt = optimiser(nbSitesEnLigne, { cleAutorisee: autorisee, forcees: (e.optim?.forcees || []).filter(autorisee) });
  const r = opt.resultats[opt.resultats.length - 1];
  let html = `<div class="carte"><h2>Préparer mes paniers en ligne</h2>
    <div class="rang"><label class="doux grandir">Nombre de sites maximum</label>
      <select id="nbSites" style="width:auto">${[1, 2, 3].map((n) => `<option ${n === nbSitesEnLigne ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <p class="doux">Le moins cher pour ta liste parmi Voilà (IGA), Metro, Maxi, Costco (via Instacart) et Jean Coutu, avec les magasins forcés ou ignorés dans Écono. Super C n'a pas de commande en ligne.</p>`;
  if (!r) {
    html += '<p class="doux">Pas assez de prix connus pour proposer des paniers. Lie tes produits aux vrais prix (fiche → 🔎).</p>';
  } else {
    html += `<div class="total"><span>Total estimé</span><span>${argent(r.total)}</span></div>`;
    const parSite = {};
    r.affect.forEach((x) => (parSite[SITE_DE_BANNIERE[x.choix.cle]] ??= []).push(x));
    for (const [site, xs] of Object.entries(parSite)) {
      const s = EN_LIGNE[site];
      html += `<div class="carte" style="margin:10px 0 0;background:var(--gris-fond)" data-site="${site}">
        <div class="rang"><span class="grandir">${logo(s.logo || (s.prixDe === 'iga' ? 'voila' : s.prixDe))}${s.logo ? ` ${logo(s.prixDe)}` : ''} <b>${argent(xs.reduce((t, x) => t + x.choix.cout, 0))}</b></span>
          <a class="btn" href="${s.site}" target="_blank" rel="noopener" style="text-decoration:none;padding:6px 10px">Ouvrir</a></div>
        <div class="doux">${esc(s.note)}</div>
        ${xs.map((x) => { const lp = lienProduit(site, x.a); return `<div class="rang" style="padding:6px 0;border-top:1px solid var(--ligne)">
          ${vignette(x.a)}<span class="grandir une-ligne">${x.l.quantite} × ${esc(x.a.nom)}${x.a.format ? ` <span class="doux">${esc(formatLisible(x.a.format))}</span>` : ''}</span>
          <a href="${esc(lp.url)}" target="_blank" rel="noopener" style="white-space:nowrap">${lp.exact ? 'Produit ›' : 'Chercher ›'}</a></div>`; }).join('')}
        <div class="rang envelopper" style="margin-top:8px">
          <button class="btn sec" data-copier="${site}">Copier la liste</button>
          <button class="btn sec" data-claude="${site}">🤖 Remplir avec Claude</button></div></div>`;
    }
  }
  // Articles qui ne sont PAS dans ces paniers : on les montre, avec où les trouver en ligne
  const dansPanier = new Set((r?.affect || []).map((x) => x.l.id));
  const manquants = lignesListe().filter(({ l }) => !dansPanier.has(l.id));
  if (manquants.length) {
    html += `<div class="carte manquants" style="margin:10px 0 0">
      <b>⚠️ ${manquants.length} article(s) manquent dans ${nbSitesEnLigne > 1 ? 'ces paniers' : 'ce panier'}</b>
      ${manquants.map(({ l, a }) => {
        const ailleurs = [...new Set(offresArticle(a).filter((o) => o.pu != null && !o.perso && SITE_DE_BANNIERE[o.banniere]).map((o) => SITE_DE_BANNIERE[o.banniere]))]
          .filter((sk) => !r || !Object.keys(r.affect.reduce((m, x) => ({ ...m, [SITE_DE_BANNIERE[x.choix.cle]]: 1 }), {})).includes(sk));
        const ou = ailleurs.length ? `Offert en ligne chez ${ailleurs.map((sk) => logo(EN_LIGNE[sk].logo || (EN_LIGNE[sk].prixDe === 'iga' ? 'voila' : EN_LIGNE[sk].prixDe))).join(' ')}${ailleurs.includes('costco') ? ' <span class="doux">(Costco via Instacart, plus cher qu\'en entrepôt)</span>' : ''} — choisis plus de sites`
          : a.exclusif && !SITE_DE_BANNIERE[a.exclusif] ? `Vendu seulement chez ${esc(nomBanniere(a.exclusif))} (pas en ligne)` : 'Aucun prix en ligne connu';
        return `<div class="rang" style="padding:6px 0;border-top:1px solid var(--ligne)">${vignette(a)}
          <div class="grandir"><div class="une-ligne">${l.quantite} × ${esc(a.nom)}</div><div class="doux" style="font-size:12px">${ou}</div></div></div>`;
      }).join('')}</div>`;
  }
  html += `<p class="doux">🤖 « Remplir avec Claude » copie des instructions : colle-les dans Claude sur ton ordinateur pendant que tu es connecté au site dans Chrome. Claude ajoute les articles au panier et s'arrête <b>avant le paiement</b> ; tu vérifies et tu paies toi-même. Depuis le téléphone, l'app ne peut pas remplir le panier seule (aucun magasin n'offre d'accès pour ça).</p></div>`;
  return html;
}

function brancherEnLigne(v, rendre) {
  $('#nbSites', v)?.addEventListener('change', (ev) => { nbSitesEnLigne = Number(ev.target.value); rendre(); });
  const itemsDuSite = (site) => [...$$(`[data-site="${site}"] .une-ligne`, v)].map((el) => el.textContent.replace(/\s+/g, ' ').trim());
  const liensDuSite = (site) => [...$$(`[data-site="${site}"] a[href]`, v)].slice(1).map((a) => a.href);
  $$('[data-copier]', v).forEach((b) => b.onclick = async () => {
    try { await navigator.clipboard.writeText(itemsDuSite(b.dataset.copier).join('\n')); toast('Liste copiée'); } catch { toast('Copie impossible'); }
  });
  $$('[data-claude]', v).forEach((b) => b.onclick = async () => {
    const site = b.dataset.claude, s = EN_LIGNE[site];
    const items = itemsDuSite(site), liens = liensDuSite(site);
    const txt = `Claude, remplis mon panier sur ${s.nom} (${s.site}). Je suis déjà connecté dans Chrome.\n`
      + `Ajoute ces articles (même produit et même format si possible ; sinon, propose-moi l'équivalent le moins cher au kg/L) :\n`
      + items.map((it, i) => `- ${it}${liens[i] ? ` → ${liens[i]}` : ''}`).join('\n')
      + `\nNe passe PAS la commande et ne paie pas : arrête-toi au panier et fais-moi un résumé (articles, prix, total).`;
    try { await navigator.clipboard.writeText(txt); toast('Instructions copiées — colle-les dans Claude sur ton ordinateur'); } catch { toast('Copie impossible'); }
  });
}
