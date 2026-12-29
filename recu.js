// =====================================================================
// Reçus : vérification (complet ? lisible ?), aperçu du reçu entier,
// rapprochement avec la liste d'épicerie et compléments en ligne.
//
// Règles du projet : les reçus et les prix observés sont en AJOUT seulement ;
// rien n'est inventé (une ligne non reconnue reste « non reliée »).
// =====================================================================
import * as S from './store.js';
import { esc, argent, nomBanniere, offresArticle, memeFormat, logo } from './ui.js';
import { gtinVariantes, chiffreControle, analyserFormat, formatLisible, normaliser } from './normalise.js';
import * as P from './produits.js';
import { BANNIERES } from './demo-data.js';
import { analyserPlu, infosPlu } from './plu.js';
import { decompositionRecu, programmeDe } from './points.js';
import { valeurPoints } from './fidelite.js';
import { verifierPrix, reunir } from './verif-recu.js';
import { ligneCouvre, classerListe } from './liste-recu.js';

/**
 * Deux notes d'une ligne du reçu (demande de Chris, 25 nov. 2026) :
 * fiche = la fiche produit reliée (ou null) ; liste = 'coche' (article de ta liste coché par ce reçu),
 * 'achete' (article de ta liste déjà retiré comme acheté chez cette bannière, à ±1 jour), 'non' (pas sur ta liste).
 */
export function notesLigne(etat, r, l) {
  const fiche = l?.articleId ? etat.articles.find((a) => a.id === l.articleId) || null : null;
  // v172 : article de ta liste choisi pour cette ligne
  const i = (r.lignes || []).indexOf(l);
  const art = i >= 0 ? articleListeDeLigne(listeDuRecu(etat, r), r.lignes, i) : null;
  if (art) return { fiche, liste: 'lie', nomListe: art.nom };
  if (!fiche) return { fiche: null, liste: 'non' };
  const coche = (etat.liste || []).some((y) => y.recu?.recuId === r.id && !y.recu.absent && ligneCouvre(etat, y, fiche.id));
  if (coche) return { fiche, liste: 'coche' };
  const jour = (d) => (d ? Date.parse(`${String(d).slice(0, 10)}T12:00Z`) / 864e5 : NaN);
  const dR = jour(r.date || r.cree);
  const achete = (etat.achats || []).some((ac) => (!r.banniere || ac.banniere === r.banniere)
    && Math.abs(jour(ac.date) - dR) <= 1 && ligneCouvre(etat, ac, fiche.id));
  return { fiche, liste: achete ? 'achete' : 'non' };
}

/** HTML des deux notes (📦 Fiche, 🛒 Liste) sous une ligne du reçu. */
export function htmlNotesLigne(etat, r, l) {
  const { fiche, liste, nomListe } = notesLigne(etat, r, l);
  const f = fiche ? `<span class="rc-ok">✓</span> ${esc(fiche.nom)}${fiche.marque ? ` · ${esc(fiche.marque)}` : ''}` : '<span class="rc-non">✗</span> aucune fiche';
  const li = liste === 'lie' ? `<span class="rc-ok">✓</span> ${esc(nomListe)}`
    : liste === 'coche' ? '<span class="rc-ok">✓</span> coché sur ta liste'
    : liste === 'achete' ? '<span class="rc-ok">✓</span> acheté (retiré de ta liste)'
    : fiche ? '— pas sur ta liste' : '<span class="rc-non">✗</span> rien de coché';
  return `<span class="rc-notes"><span>🛒 Liste : ${li}</span><span>📦 Fiche : ${f}</span></span>`;
}

import { modeRabais, prixParArticle, offreLigne, estPese, pesee, nbArticles, cibleLignes, natureLigne, consignes, reporterAssociations, etatLigne,
  texteFiche, indexBase, achatsDuProduit, resumeAchats, soustrait, scoresAssociation, decisionAssociation, listeDuRecu, articleListeDeLigne, prixRegulierLigne, ecartVerdict, bilanVerdicts, magasinDuRecu } from './lignes-recu.js';

const TOLERANCE = 0.02; // $ : en deçà, c'est le bon prix

/**
 * Prix affiché dans l'app AVANT l'achat (on ignore les prix venant des reçus) :
 * celui de la bannière du reçu si on l'a, sinon le meilleur ailleurs.
 */
function prixAttendu(a, banniere, varianteId, format = null) {
  const utiles = (l) => l.filter((o) => o.source !== 'recu' && !o.perso && o.pu != null);
  // v212 : le même format à cette bannière d'abord (un 2 L en circulaire cachait le 4 L acheté)
  const exact = format ? utiles(offresArticle(a, { formatVoulu: format })).filter((o) => o.banniere === banniere && (!varianteId || o.varianteId === varianteId)) : [];
  const toutes = exact.length ? exact : utiles(offresArticle(a));
  // La même marque/format d'abord ; sinon une autre, comparée seulement au kg / L (pas « par article »)
  const memes = varianteId ? toutes.filter((o) => o.varianteId === varianteId) : toutes;
  const autreVariante = !memes.length && !!varianteId;
  const offres = memes.length ? memes : toutes;
  const ici = offres.filter((o) => o.banniere === banniere).sort((x, y) => x.pu - y.pu)[0];
  const o = ici || offres[0];
  return o ? { pu: o.pu, uniteRef: o.uniteRef, prixArticle: autreVariante ? null : o.prixArticle, prixFormat: o.prixArticle, format: o.format || null, banniere: o.banniere, offre: o.offre, type: o.type,
    fin: o.fin || null, source: o.source, observeLe: o.observeLe || null, ailleurs: !ici, autreVariante, produitAffiche: o.produitOffre || '',
    preuve: preuveDe(o) } : null;
}

/** Ce qui permet de prouver le prix affiché à la caisse : où il a été vu, lien ou photo. */
function preuveDe(o) {
  return { prixId: o.id || null, source: o.source || null, type: o.type || null, debut: o.debut || null, fin: o.fin || null, observeLe: o.observeLe || null,
    banniere: o.banniere, magasinNom: o.magasinNom || null, produit: o.produitOffre || o.nomProduit || null, format: o.format || null,
    url: o.url || null, lienMarchand: o.lienMarchand || null, photoId: o.photoId || null, offre: o.offre || null, offreCirculaire: o.offreCirculaire || null };
}

/** « Prix affichés dans l'app » envoyés à l'IA pour qu'elle explique les écarts. */
export function attendusListe() {
  const e = S.get();
  const vus = new Set();
  return e.liste.flatMap((l) => {
    const a = e.articles.find((x) => x.id === l.articleId);
    if (!a || vus.has(a.id)) return [];
    vus.add(a.id);
    const parBanniere = {};
    offresArticle(a).filter((o) => o.source !== 'recu' && !o.perso && o.pu != null)
      .forEach((o) => { if (!parBanniere[o.banniere] || o.pu < parBanniere[o.banniere].pu) parBanniere[o.banniere] = o; });
    const t = Object.values(parBanniere).map((o) => `${nomBanniere(o.banniere)} ${o.offre}${o.format ? ` (${o.format})` : ''}${o.type === 'circulaire' ? ` rabais${o.fin ? ` jusqu'au ${o.fin}` : ''}` : ''}`);
    return t.length ? [`${a.nom}${a.format ? ` [${a.format}]` : ''} : ${t.join(' ; ')}`.slice(0, 200)] : [];
  });
}

/** Prix au kg écrit dans un texte (« 4,39 $/kg », « 3,49 $/lb », « 0,77 $/100 g ») ; null s'il n'y en a pas. */
export function auKg(texte) {
  const m = /(\d+(?:[.,]\d+)?)\s*\$?\s*\/\s*(kg|lb|100\s*g)\b/i.exec(String(texte || ''));
  if (!m) return null;
  const v = Number(m[1].replace(',', '.')), u = m[2].toLowerCase().replace(/\s/g, '');
  return u === 'kg' ? v : u === 'lb' ? v / 0.45359237 : v * 10;
}

/**
 * Prix attendu AU KG pour un produit pesé : prix au kg / à la lb affiché, sinon prix d'un sac ÷ son poids (« 3,49 $ · 907 g »).
 * null si le prix affiché n'a pas de poids : il n'est alors pas comparable à une pesée.
 */
export function attenduAuKg(att) {
  if (!att) return null;
  const k = auKg(att.offre);
  if (k != null) return k;
  if (att.uniteRef === 'kg' && att.pu != null) return att.pu;
  const f = analyserFormat(att.format);
  if (f?.base === 'kg' && f.total > 0 && att.prixArticle != null) return att.prixArticle / f.total;
  return null;
}

/** Compare le prix payé (ligne de reçu) au prix affiché ; explique l'écart avec des règles simples + l'IA. */
function comparerPrix(l, ar, att, r, mode = modeRabais(r)) {
  const offre = offreLigne(l, mode);
  const date = r.date || r.cree.slice(0, 10);
  const base = { recuId: r.id, date, banniere: r.banniere, offrePayee: offre, explicationIA: l.explicationPrix || null };
  if (!offre) return { ...base, statut: 'inconnu' };
  const np = normaliser(offre, ar.format, ar.uniteRef);
  let paye = null, attendu = null, unite = '', ramene = false;
  const fAchat = analyserFormat(ar.format), fVu = analyserFormat(att?.format);
  if (att && estPese(l)) {
    // Produit pesé : TOUJOURS au kg, quelle que soit l'unité de la fiche (« Poires » comptées à l'unité, 22 nov. 2026 :
    // le total 5,07 $ pour 1,155 kg était comparé à 3,49 $ « l'article »). Pas de prix au poids affiché → pas comparable.
    // Le vrac se compare au vrac : un prix au kg / à la lb de la même bannière passe avant un sac (« 3,49 $ · 907 g »).
    const vrac = offresArticle(ar).filter((o) => o.source !== 'recu' && !o.perso && o.banniere === r.banniere && auKg(o.offre) != null)
      .sort((x, y) => auKg(x.offre) - auKg(y.offre))[0];
    if (vrac && auKg(att.offre) == null) {
      att = { ...att, offre: vrac.offre, format: vrac.format || null, prixArticle: null, type: vrac.type, fin: vrac.fin || null,
        source: vrac.source, observeLe: vrac.observeLe || null, ailleurs: false, preuve: preuveDe(vrac) };
    }
    const pk = auKg(offre), ak = attenduAuKg(att);
    if (pk != null && ak != null) { paye = pk; attendu = ak; unite = '/kg'; }
  } else if (att && att.prixFormat != null && fAchat && fVu && fAchat.base === fVu.base && !memeFormat(ar.format, att.format)) {
    // v212 : autre format → prix affiché ramené au format acheté (4,79 $ les 2 L = 9,58 $ les 4 L) ; l'écart reste en dollars par article
    paye = prixParArticle(l, mode); attendu = Math.round(att.prixFormat * fAchat.total / fVu.total * 100) / 100; ramene = true;
  } else if (att && att.prixArticle != null) {               // à l'unité : prix d'un article
    paye = prixParArticle(l, mode); attendu = att.prixArticle;
  } else if (att && np.prixUnitaire != null) {               // sinon : au kg / L / unité
    paye = np.prixUnitaire; attendu = att.pu; unite = att.uniteRef === 'kg' ? '/kg' : att.uniteRef === 'l' ? '/L' : '/unité';
  }
  if (paye == null) {
    const p = estPese(l) ? null : prixParArticle(l, mode);
    const pourquoi = att && estPese(l)
      ? `Le prix affiché dans l'app (${att.offre || argent(att.prixArticle)}) n'indique pas de poids : il ne se compare pas à un produit pesé.`
      : 'Aucun prix n\'était affiché dans l\'app pour comparer.';
    return { ...base, statut: 'inconnu', paye: p, explication: [pourquoi] };
  }
  // Règle « prix démesuré » (×2,5) : un format de fiche est sans doute faux ; on ne chiffre pas d'écart, on le signale
  if (!unite && attendu > 0 && (paye / attendu > 2.5 || attendu / paye > 2.5)) {
    return { ...base, statut: 'inconnu', paye, offreAffichee: att.offre, banniereAffichee: att.banniere, preuve: att.preuve || null,
      explication: [`Écart trop grand pour être comparé (${argent(paye)} payé, ${argent(attendu)} prévu) : le format de la fiche ou du prix affiché est à vérifier.`] };
  }
  const ecart = paye - attendu;
  const statut = Math.abs(ecart) <= TOLERANCE ? 'ok' : ecart < 0 ? 'moins' : 'plus';
  const raisons = [];
  if (ramene) raisons.push(`Prix affiché pour ${formatLisible(att.format)} (${argent(att.prixFormat)}), ramené à ton format de ${formatLisible(ar.format)}.`);
  if (statut !== 'ok') {
    if (att.autreVariante && !ramene) raisons.push(`Aucun prix connu pour cette marque/format : comparé au ${unite.replace('/', '') || 'prix unitaire'} avec ${att.produitAffiche || 'une autre marque/format'}.`);
    if (att.ailleurs) raisons.push(`Le prix affiché vient de ${nomBanniere(att.banniere)}, pas de ${nomBanniere(r.banniere)}.`);
    if (att.type === 'circulaire' && att.fin && att.fin < date) raisons.push(`Le rabais affiché se terminait le ${att.fin}.`);
    else if (att.type === 'circulaire' && statut === 'plus') raisons.push('Le prix affiché était un prix en rabais : il n\'a peut-être pas été appliqué à la caisse.');
    const fL = analyserFormat(l.format), fA = analyserFormat(ar.format);
    if (fL && fA && fL.base === fA.base && Math.abs(fL.total - fA.total) / fA.total > 0.05) raisons.push(`Format sur la facture (${formatLisible(l.format)}) différent de ta fiche (${formatLisible(ar.format)}).`);
    if (l.rabais) raisons.push(`Un rabais de ${argent(l.rabais)} a été appliqué à la caisse${mode === 'net' ? ' (déjà déduit du prix imprimé)' : ''}.`);
    if (att.source === 'epiceries_ca') raisons.push('Le prix affiché vient d\'épiceries.ca (en ligne) : il peut différer de ta succursale.');
    if (att.source === 'demo') raisons.push('Le prix affiché était un prix de démonstration.');
    if (statut === 'plus' && !att.ailleurs && !ramene) raisons.push('Si le prix à la caisse dépasse le prix affiché en magasin, la Politique d\'exactitude des prix s\'applique : article gratuit jusqu\'à 15 $, sinon 15 $ de rabais. Garde ton reçu.');
  }
  return { ...base, statut, paye, attendu, ecart, unite, offreAffichee: att.offre, banniereAffichee: att.banniere, preuve: att.preuve || null, explication: raisons };
}

const ECART_MAX = 0.10; // $ d'écart toléré entre la somme des lignes et le sous-total

/** Noms des articles à acheter (envoyés à l'IA pour relier les lignes du reçu). */
export function nomsListe() {
  const e = S.get();
  return [...new Set(e.liste.map((l) => e.articles.find((a) => a.id === l.articleId)?.nom).filter(Boolean))];
}

/**
 * Verdict sur un reçu lu : { ok, problemes[], resume }.
 * Combine l'avis de l'IA et des contrôles chiffrés (somme des lignes vs sous-total).
 */
export function verifierRecu(r) {
  const problemes = [];
  if (r.source !== 'ia') {
    return { ok: false, incertain: true, problemes: ['Lecture approximative sur le téléphone (IA non connectée) : je ne peux pas confirmer que le reçu est complet.'], resume: '' };
  }
  const v = r.verification || {};
  if (v.complet === false) problemes.push(...(v.problemes?.length ? v.problemes : ['Le reçu semble incomplet.']));
  else if (v.problemes?.length) problemes.push(...v.problemes);
  if (v.lisible === false && !problemes.length) problemes.push('Certaines lignes sont illisibles.');
  const lignes = r.lignes || [];
  if (!lignes.length) problemes.push('Aucun produit lu.');
  if (r.total == null) problemes.push('Le total n\'est pas visible : il manque probablement le bas du reçu.');
  const somme = lignes.reduce((s, l) => s + (Number(l.prix) || 0), 0);
  const rabais = lignes.reduce((s, l) => s + (Number(l.rabais) || 0), 0);
  let concorde = null;
  const cible = cibleLignes(r); // sous-total imprimé, sinon total − taxes
  const mode = modeRabais(r);
  const sommeMixte = lignes.reduce((s, l) => s + (Number(l.prix) || 0) - soustrait(l), 0);
  // Lecture v11+ : chaque ligne porte rabaisSoustrait → le montant payé est toujours prix − rabaisSoustrait
  const lectureRecente = lignes.some((l) => l.rabaisSoustrait != null);
  // Photos bonnes = haut et bas visibles, lisibles, total lu. Les remarques écrites de l'IA n'entrent pas ici :
  // depuis son contrôle de la somme, elle y décrit aussi un écart de LECTURE (que de nouvelles photos ne règlent pas).
  const photosOk = v.complet !== false && v.lisible !== false && r.total != null && lignes.length > 0;
  let ecart = null;
  if (cible != null && lignes.length) {
    concorde = Math.abs(somme - cible) <= ECART_MAX || Math.abs(somme - rabais - cible) <= ECART_MAX || Math.abs(sommeMixte - cible) <= ECART_MAX;
    if (!concorde) {
      const lu = mode === 'net' ? somme : mode === 'mixte' || (!mode && lectureRecente) ? sommeMixte : somme - rabais;
      ecart = { lu: Math.round(lu * 100) / 100, cible, montant: Math.round((lu - cible) * 100) / 100, suspects: suspectsEcart(lignes, lu - cible) };
      problemes.push(`La somme des produits lus (${argent(lu)}) ne correspond pas au ${r.sousTotal != null ? 'sous-total imprimé' : 'total moins les taxes'} (${argent(cible)}) : écart de ${argent(Math.abs(lu - cible))}.`);
    }
  }
  const nbQte = lignes.reduce((s, l) => s + nbArticles(l), 0);
  const ok = !problemes.length && v.complet !== false && v.lisible !== false;
  const resume = `${lignes.length} produit(s) lu(s)${r.nombreArticles != null ? ` (le reçu en annonce ${r.nombreArticles}${Math.round(nbQte) !== r.nombreArticles ? ` ; j'en compte ${Math.round(nbQte)} avec les quantités` : ''})` : ''}`
    + `${r.total != null ? ` · total ${argent(r.total)}` : ''}${concorde ? ` · la somme des lignes concorde avec le ${r.sousTotal != null ? 'sous-total' : 'total moins les taxes'}` : ''}`
    + `${rabais > 0 ? (mode === 'net' ? ' · rabais déjà déduits des prix imprimés' : mode === 'brut' ? ' · rabais soustraits des prix' : mode === 'mixte' ? ' · rabais déjà déduits, sauf les rabais instantanés soustraits à la caisse' : ' · impossible de confirmer si les rabais sont déjà déduits') : ''}.`;
  // photosOk + ecart : les photos sont bonnes, c'est la LECTURE d'une ou deux lignes qui cloche → reprendre les photos n'aide pas
  return { ok, problemes: [...new Set(problemes)], resume, photosOk: photosOk && !!ecart, ecart };
}

/**
 * Lignes qui expliqueraient l'écart (somme lue − sous-total) : une ligne lue en trop ou oubliée de ce montant,
 * une même ligne recopiée deux fois (zone de chevauchement des photos), un rabais compté à l'envers.
 * Ce sont des pistes à vérifier, pas des corrections.
 */
export function suspectsEcart(lignes, diff) {
  const d = Math.abs(diff), pres = (x) => Math.abs(Math.abs(x) - d) <= 0.02;
  const net = (l) => (Number(l.prix) || 0) - soustrait(l);
  const out = [];
  lignes.forEach((l, i) => {
    const jumelles = lignes.filter((x) => x.libelle === l.libelle && Number(x.prix) === Number(l.prix)).length;
    const deja = lignes.slice(0, i).some((x) => x.libelle === l.libelle && Number(x.prix) === Number(l.prix));
    if (diff > 0 && jumelles > 1 && pres(net(l))) { if (deja) out.push(`« ${l.libelle} » (${argent(net(l))}) est lu ${jumelles} fois : peut-être recopié dans la zone où les photos se chevauchent.`); }
    else if (diff > 0 && pres(net(l))) out.push(`« ${l.libelle} » (${argent(net(l))}) : ligne peut-être lue en trop ou mal lue.`);
    else if (pres(Number(l.rabais) || 0)) out.push(`« ${l.libelle} » : son rabais de ${argent(Number(l.rabais))} est peut-être compté du mauvais côté.`);
    else if (pres(2 * (Number(l.rabais) || 0))) out.push(`« ${l.libelle} » : son rabais de ${argent(Number(l.rabais))} est peut-être compté deux fois.`);
  });
  if (diff < 0 && !out.length) out.push(`Il manque ${argent(d)} : une ligne a peut-être été oubliée ou un montant lu trop bas.`);
  return [...new Set(out)].slice(0, 4);
}

/** Affiche les sections l'une sous l'autre (le reçu entier) dans conteneur. */
export async function apercuEntier(sources, conteneur) {
  conteneur.innerHTML = '';
  conteneur.className = 'recu-entier';
  for (const [i, s] of sources.entries()) {
    const blob = s instanceof Blob ? s : await S.lirePhoto(s);
    if (!blob) continue;
    const img = document.createElement('img');
    img.src = URL.createObjectURL(blob);
    img.alt = `Section ${i + 1}`;
    conteneur.appendChild(img);
  }
}

/** Variantes d'un code imprimé sur un reçu (souvent sans chiffre de contrôle). */
function variantesRecu(code) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length < 6) return [];
  const v = new Set(gtinVariantes(c));
  if (c.length === 11 || c.length === 12) gtinVariantes(c + chiffreControle(c)).forEach((x) => v.add(x));
  return [...v];
}

const simple = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Article dont le nom ressemble au texte d'une ligne de reçu (abréviations : « BEUR SAL » ≈ « Beurre salé »).
 * Chaque mot (3+ lettres) de l'article doit commencer comme un mot de la ligne, ou l'inverse.
 * Articles de la liste d'abord ; le reste du catalogue seulement si tous les mots concordent.
 */
function parNom(texte, e) {
  const mots = (s) => simple(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((m) => m.length >= 3);
  const ligne = mots(texte);
  if (!ligne.length) return null;
  const pareil = (m) => ligne.some((t) => (t.length >= 3 && m.startsWith(t)) || t.startsWith(m));
  const score = (a) => { const ms = mots(a.nom); return ms.length ? ms.filter(pareil).length / ms.length : 0; };
  const surListe = new Set(e.liste.map((l) => l.articleId));
  let meilleur = null, max = 0;
  for (const a of e.articles) {
    const s = score(a);
    const seuil = surListe.has(a.id) ? 0.6 : 1;
    if (s >= seuil && s + (surListe.has(a.id) ? 0.01 : 0) > max) { max = s + (surListe.has(a.id) ? 0.01 : 0); meilleur = a; }
  }
  return meilleur;
}

/**
 * Cherche le code-barres d'un article par marque + nom (Open Food Facts).
 * Gardé seulement si UN produit concorde exactement (marque, nom et format) ; sinon les candidats
 * sont proposés dans la fiche (« Ajouter ce code ») et une mention invite à scanner le produit.
 */
export async function trouverCode(articleId, marqueLigne) {
  const a = S.get().articles.find((x) => x.id === articleId);
  if (!a || a.codes?.length) return 'deja';
  const Sync = await import('./sync.js');
  const marque = marqueLigne || a.marque || '';
  const mots = (t) => simple(t).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((m) => m.length >= 3);
  const motsMarque = new Set(mots(marque));
  const cle = mots(a.nom).filter((m) => !motsMarque.has(m));
  const hits = await Sync.chercherCodesEnLigne(cle.join(' ') || a.nom, marque);
  if (hits == null) return 'indisponible';
  const nomOk = (h) => { const t = mots(`${h.nom} ${h.marque}`); return !cle.length || cle.filter((m) => t.some((x) => x.startsWith(m) || m.startsWith(x))).length / cle.length >= 0.5; };
  const marqueOk = (h) => !marque || simple(h.marque).includes(simple(marque));
  const bons = hits.filter((h) => marqueOk(h) && nomOk(h));
  const fA = analyserFormat(a.format);
  const exacts = fA ? bons.filter((h) => { const f = analyserFormat(h.format); return f && f.base === fA.base && Math.abs(f.total - fA.total) / fA.total < 0.03; }) : [];
  S.maj((x) => {
    const ar = x.articles.find((y) => y.id === articleId);
    if (!ar) return;
    if (exacts.length === 1) {
      ar.codes = [...new Set([...(ar.codes || []), ...gtinVariantes(exacts[0].code)])];
      ar.codeSource = 'en ligne'; delete ar.codesProposes;
    } else {
      ar.codesProposes = bons.slice(0, 5); ar.codeCherche = new Date().toISOString();
    }
  });
  return exacts.length === 1 ? 'trouve' : 'propose';
}

/** v143 : prix connus de chaque fiche à la bannière du reçu (actifs, sans ceux tirés de CE reçu) → part « prix » du score. */
function prixConnusA(e, banniere, recuId) {
  const m = new Map();
  (e.prix || []).forEach((p) => {
    if (p.annule || p.enAttente || p.banniere !== banniere || p.recuId === recuId || !p.articleId) return;
    const v = Number(p.prixNum) || Number(String(p.offre || '').replace(',', '.').match(/\d+(?:\.\d+)?/)?.[0]);
    if (v > 0) (m.get(p.articleId) || m.set(p.articleId, []).get(p.articleId)).push(v);
  });
  return m;
}

/** v143 : fiches proposées pour une ligne (30 % et plus, sauf celle reliée seule), calculées à l'ouverture de la ligne. */
export function candidatsPourLigne(r, i) {
  const e = S.get(), l = r?.lignes?.[i];
  if (!l || l.articleId) return [];
  const nomsPrix = new Map();
  (e.prix || []).forEach((p) => { if (p.nomProduit && !p.annule) (nomsPrix.get(p.articleId) || nomsPrix.set(p.articleId, new Set()).get(p.articleId)).add(p.nomProduit); });
  const base = indexBase(e.articles.map((a) => ({ id: a.id, nom: a.nom, texte: texteFiche(a, [...(nomsPrix.get(a.id) || [])]) })));
  return scoresAssociation(l, base, e.articles, prixConnusA(e, r.banniere, r.id), 3, { banniere: r.banniere }).filter((c) => c.pct >= 30)
    .map(({ id, pct, raisons }) => ({ id, pct, raisons }));
}

/** Associe à la main les lignes d'un reçu : choix = { indexLigne: articleId | '' (aucun) }. Puis recompare et complète. */
export async function associerManuellement(recuId, choix, etat, listes = null) {
  S.maj((x) => {
    const rc = x.recus.find((y) => y.id === recuId);
    Object.entries(choix).forEach(([i, id]) => {
      const ln = rc?.lignes?.[i];
      if (!ln) return;
      const ancien = ln.articleId;
      if (ancien && ancien !== id) {
        // Mauvaise association corrigée : le prix enregistré pour l'ancien article est annulé (gardé, mais ignoré)
        x.prix.filter((p) => p.recuId === recuId && p.articleId === ancien).forEach((p) => { p.annule = true; p.annuleRaison = 'association corrigée à la main'; });
        x.liste.filter((y) => y.articleId === ancien && y.recu?.recuId === recuId).forEach((y) => { delete y.recu; });
      }
      ln.articleId = id || null; ln.manuel = true;
      // v172 : article de ta liste choisi pour cette ligne (null = « pas sur ma liste »)
      if (listes && i in listes) { if (listes[i]) ln.ligneListe = listes[i]; else delete ln.ligneListe; }
    });
  });
  return appliquerRecu(recuId, etat, { force: true });
}

/**
 * Produit en main (code scanné ou photo) : relie les lignes `indices` du reçu au produit `articleId`
 * et y inscrit le code-barres (il sera ajouté à la fiche, à la bonne marque/format), puis recalcule le reçu.
 */
export async function associerProduit(recuId, indices, articleId, code, etat) {
  if (code) S.maj((x) => { const rc = x.recus.find((y) => y.id === recuId); indices.forEach((i) => { if (rc?.lignes?.[i]) rc.lignes[i].code = code; }); });
  return associerManuellement(recuId, Object.fromEntries(indices.map((i) => [i, articleId])), etat);
}

/** Détail d'une ligne (touchée dans la liste du reçu) : texte imprimé, code, quantité, lien, prix payé. */
export function htmlLigne(r, i) {
  const l = r.lignes?.[i];
  if (!l) return '';
  const e = S.get();
  const a = l.articleId && e.articles.find((x) => x.id === l.articleId);
  const mode = modeRabais(r);
  const cons = consignes(r.lignes)[i];
  const plu = l.code && analyserPlu(l.code);
  const morceaux = [
    `Imprimé : <b>${esc(l.libelle)}</b>`,
    l.code ? (plu ? `PLU ${esc(plu.plu)}${plu.bio ? ' bio' : ''}` : `Code ${esc(l.code)}`) : '',
    [l.marque, l.format || l.formatEnLigne].filter(Boolean).map(esc).join(' · '),
    l.poids ? esc(l.poids) : pesee(l) ? `${String(pesee(l).qte).replace('.', ',')} kg (pesé)` : l.quantite > 1 ? `Quantité ${l.quantite}` : '',
    l.rabais ? (mode === 'net' ? `Économie ${argent(l.rabais)} (déjà déduite)`
      : mode === 'mixte' ? `Économie ${argent(l.rabais)}${soustrait(l) ? ` (dont −${argent(soustrait(l))} à la caisse)` : ' (déjà déduite)'}`
      : `Rabais −${argent(l.rabais)}`) : '',
    cons ? `+ consigne ${argent(cons)}` : '',
  ].filter(Boolean);
  const v = l.verdict || (a?.dernierAchat?.recuId === r.id ? a.dernierAchat : null);
  const etat = etatLigne(l);
  return `<div>${morceaux.join('<br>')}</div>
    ${a ? `<div style="margin-top:4px">${etat === 'ok' ? '✓ Associé' : '! Associé (à vérifier)'} à <b>${esc(a.nom)}</b>${a.marque ? ` · ${esc(a.marque)}` : ''}</div>`
      : etat === 'hors' ? `<div style="margin-top:4px" class="doux">${l.manuel ? 'Mis de côté (« aucun produit »)' : 'Pas un produit'}</div>`
      : '<div style="margin-top:4px">✗ Aucune association</div>'}
    ${v?.statut === 'plus' ? `<div style="color:var(--rouge)">⚠️ Payé ${argent(v.paye)}${v.unite || ''} au lieu de ${argent(v.attendu)}${v.unite || ''}</div>`
      : v?.statut === 'ok' || v?.statut === 'moins' ? `<div style="color:var(--vert)">✓ Bon prix : ${argent(v.paye)}${v.unite || ''}</div>` : ''}`;
}

/** Relit un reçu enregistré avec l'IA (nouvelle lecture : codes, liens avec la liste, vérification). */
export async function relireRecu(recuId) {
  const { lireRecu, iaDisponible } = await import('./ocr.js');
  if (!iaDisponible()) throw new Error('IA indisponible : connecte-toi à ton foyer (Plus → Mon foyer) et au réseau.');
  const r = (S.get().recus || []).find((x) => x.id === recuId);
  const blobs = [];
  for (const id of r?.photoIds || [r?.photoId]) { const b = id && await S.lirePhoto(id); if (b) blobs.push(b); }
  if (!blobs.length) throw new Error('Photos du reçu introuvables sur ce téléphone.');
  const lu = await lireRecu(blobs, undefined, nomsListe(), attendusListe());
  if (lu.source !== 'ia') throw new Error(`La lecture par l'IA a échoué${lu.erreurIA ? ` : ${lu.erreurIA}` : ''}. Réessaie dans un instant.`);
  S.maj((x) => {
    const rc = x.recus.find((y) => y.id === recuId);
    if (!rc) return;
    const anciennes = rc.lignes || [];
    Object.assign(rc, lu, { statut: 'lu', relu: new Date().toISOString() });
    // Tes associations faites à la main (et tes « aucun produit ») survivent à la relecture
    lu.reportees = reporterAssociations(anciennes, rc.lignes || []);
    delete rc.reportees; delete rc.applique; delete rc.bilan;
  });
  return lu;
}

/**
 * Relie chaque ligne du reçu à un article (liste puis code-barres), enregistre le prix payé,
 * coche l'article acheté et complète les fiches (code, marque, format, photo) par une recherche en ligne.
 * etat(msg) suit l'avancement. Retourne un bilan.
 */
export async function appliquerRecu(recuId, etat = () => {}, opts = {}) {
  const e = S.get();
  const r = (e.recus || []).find((x) => x.id === recuId);
  if (!r || (r.applique && r.bilan?.relies && !opts.force)) return null; // déjà appliqué avec succès
  const mag = magasinDuRecu(e.magasins, r); // null dans le doute (v212)
  const date = r.date || r.cree.slice(0, 10);
  const bilan = { relies: 0, coches: 0, prix: 0, completes: 0, nonRelies: 0, bonPrix: 0, ecarts: 0, horsProduits: 0, absents: 0 };
  // Lien avec la liste, choisi à l'enregistrement : { mode: 'panier', ids } = ce reçu correspond au panier ;
  // { mode: 'aucun' } = autre achat, la liste n'est pas touchée ; absent = toute la liste (comme avant)
  const lien = opts.lienListe || r.lienListe || null;
  const lignesListe = new Set(lien?.mode === 'aucun' ? [] : lien?.mode === 'panier' ? lien.ids || [] : e.liste.map((x) => x.id));
  const relies = new Set();
  const mode = modeRabais(r); // prix imprimés déjà rabais déduits ('net') ou non ('brut')
  // Nouvelle application (relecture, correction) : les prix déjà tirés de ce reçu qui ne
  // correspondent plus à une ligne seront annulés (gardés, mais ignorés : ajout seulement).
  const anciens = new Set((e.prix || []).filter((p) => p.recuId === recuId && !p.annule).map((p) => p.id));
  const gardes = new Set();
  const { infosCode } = await import('./scan.js');
  // Ta base, prête pour la recherche : fiches + noms des produits vus dans les prix (épiceries.ca, circulaires…)
  const nomsPrix = new Map();
  (e.prix || []).forEach((p) => { if (p.nomProduit && !p.annule) (nomsPrix.get(p.articleId) || nomsPrix.set(p.articleId, new Set()).get(p.articleId)).add(p.nomProduit); });
  const base = indexBase(e.articles.map((a) => ({ id: a.id, nom: a.nom, texte: texteFiche(a, [...(nomsPrix.get(a.id) || [])]) })));
  const prixConnus = prixConnusA(e, r.banniere, recuId);

  for (const [i, l] of (r.lignes || []).entries()) {
    etat(`Produit ${i + 1}/${r.lignes.length}…`);
    // Consigne, coupon, sac, frais : pas un produit (sauf association faite à la main)
    const nature = natureLigne(l);
    if (nature !== 'produit' && !(l.manuel && l.articleId)) {
      bilan.horsProduits++;
      S.maj((x) => { const ln = x.recus.find((y) => y.id === recuId)?.lignes?.[i]; if (ln) ln.nature = nature; });
      continue;
    }
    const codes = variantesRecu(l.code);
    const pluL = await infosPlu(l.code); // fruit ou légume : code PLU (4 chiffres, 9 + PLU = bio)
    const etatNow = S.get();
    // ① par le nom de la liste (relié par l'IA), ② par code-barres dans tout le catalogue
    // ⓪ association faite à la main (prioritaire)
    let a = l.manuel && l.articleId && etatNow.articles.find((x) => x.id === l.articleId);
    let v = null; // variante exacte (marque + format), quand elle est certaine
    if (l.manuel && !l.articleId) { // « aucun produit » choisi à la main : ce nom de reçu ne doit plus rien relier
      bilan.nonRelies++;
      S.maj((x) => P.retenirAlias(x, null, null, r.banniere, l.libelle));
      continue;
    }
    // Source du lien (écran du reçu : ✓ sûr pour manuel / code / plu / alias, ! à vérifier pour liste / nom)
    let lien = a ? 'manuel' : null;
    const source = (s) => { if (a && !lien) lien = s; };
    // ① code-barres → variante exacte ; ② nom déjà vu sur un reçu de cette bannière (appris)
    if (!a && codes.length) { const t = P.varianteParCode(etatNow, codes); if (t) ({ article: a, variante: v } = t); }
    source('code');
    // ①b code PLU déjà associé à un produit (appris d'un reçu précédent ou ajouté à la main)
    // Spec S14 : le bio est un produit à part — 94011 ne va qu'à une fiche qui porte 94011, jamais à celle du 4011
    if (!a && pluL) a = etatNow.articles.find((x) => (x.plu || []).includes(pluL.bio ? `9${pluL.plu}` : pluL.plu));
    source('plu');
    if (!a) { const t = P.varianteParAlias(etatNow, r.banniere, l.libelle); if (t) ({ article: a, variante: v } = t); }
    source('alias');
    // ③ nom de la liste (relié par l'IA) : à vérifier, et pas appris tant que tu ne l'as pas confirmé
    if (!a) a = l.articleListe && etatNow.articles.find((x) => simple(x.nom) === simple(l.articleListe)
      && etatNow.liste.some((li) => li.articleId === x.id));
    source('liste');
    // ③b v143 — ta base, avec un score de certitude par fiche (nom + marque + prix connu à cette bannière) :
    // ≥ 70 % ET 30 points d'avance : reliée seule (à vérifier) ; 30 % et plus : proposées ; < 30 % : dans le doute
    let candidats = [];
    if (!a) {
      const cands = scoresAssociation(l, base, etatNow.articles, prixConnus, 3, { banniere: r.banniere });
      const d = decisionAssociation(cands);
      if (d.auto) a = etatNow.articles.find((x) => x.id === d.auto.id) || null;
      candidats = d.proposes.filter((c) => !a || c.id !== a.id).map(({ id, pct, raisons }) => ({ id, pct, raisons }));
    }
    source('base');
    // (lien deviné : on ne l'apprend pas comme nom de reçu, pour ne pas répéter une erreur)
    let devine = lien === 'liste' || lien === 'base';
    // Fruit ou légume : nom officiel du PLU ; bio ↔ bio seulement (S14)
    if (!a && pluL) { a = parNom(`${pluL.produit} ${pluL.variete}${pluL.bio ? ' biologique' : ''}`, etatNow); if (a && pluL.bio !== !!a.bio) a = null; devine = !!a; }
    source('nom');
    S.maj((x) => { const ln = x.recus.find((y) => y.id === recuId)?.lignes?.[i]; if (ln) { if (candidats.length && !a) ln.candidats = candidats; else delete ln.candidats; } });
    // ④ lien d'une application précédente (ex. article retiré de la liste depuis) : gardé, mais à vérifier
    if (!a && l.articleId) { a = etatNow.articles.find((x) => x.id === l.articleId) || null; if (a) devine = true; }
    source('ancien');
    // Recherche en ligne : complète la fiche reliée ou documente la ligne non reliée
    let info = null;
    const manque = a && !devine && (!a.imageUrl || !a.format || !a.marque); // lien deviné : son numéro ne documente pas la fiche
    if (codes.length && (manque || !a) && navigator.onLine) {
      try { info = await infosCode(codes[0]); } catch { info = null; }
    }
    if (!a) {
      bilan.nonRelies++;
      S.maj((x) => {
        const ln = x.recus.find((y) => y.id === recuId)?.lignes?.[i];
        if (ln) { ln.articleId = null; delete ln.varianteId; delete ln.lien; delete ln.verdict; } // plus de lien (ancien lien périmé effacé)
        if (ln && info) Object.assign(ln, { nomEnLigne: info.nom || null, imageUrl: info.image || null, formatEnLigne: info.format || null });
        if (ln && pluL && !ln.nomEnLigne) ln.nomEnLigne = pluL.nom; // le nom officiel aide à l'associer à la main
      });
      continue;
    }
    bilan.relies++;
    relies.add(a.id);
    const offre = offreLigne(l, mode);
    // Quelle marque/format a été achetée ? (code, nom appris, marque + format… sinon la ★)
    const fmtLigne = l.format || info?.format, marqueLigne = l.marque || info?.marque;
    const artNow = S.get().articles.find((y) => y.id === a.id) || a;
    const choixV = v ? { variante: v } : P.varianteDeLAchat(artNow,
      { codes, banniere: r.banniere, libelle: l.libelle, marque: marqueLigne, format: fmtLigne ? formatLisible(fmtLigne) || fmtLigne : '' });
    if (choixV.nouvelle) {
      // Lien deviné : le numéro n'est pas appris (il ferait passer l'erreur pour un lien sûr au prochain reçu)
      if (devine) choixV.nouvelle.codes = [];
      // Variante déjà créée pour cet achat (relecture, 2e reçu, confirmation à la main) : on la reprend au lieu d'en ajouter une
      const deja = P.varianteSansCode(artNow, choixV.nouvelle);
      if (deja) { choixV.variante = deja; delete choixV.nouvelle; }
    }
    // Prix payé comparé au prix affiché de la MÊME marque/format (son format à elle), avant d'ajouter le prix payé
    const vChoisie = choixV.variante;
    const formatAchat = vChoisie?.format || choixV.nouvelle?.format || artNow.format;
    const verdict = comparerPrix(l, { ...artNow, format: formatAchat }, prixAttendu(artNow, r.banniere, vChoisie?.id || (choixV.nouvelle ? 'nouvelle' : null), formatAchat), r, mode);
    if (verdict.statut === 'ok' || verdict.statut === 'moins') bilan.bonPrix++;
    if (verdict.statut === 'plus') bilan.ecarts++;
    // Pas de code-barres ni sur la facture ni dans la fiche : recherche en ligne (sinon mention dans la fiche)
    const chercheRecent = a.codeCherche && Date.now() - Date.parse(a.codeCherche) < 7 * 864e5;
    if (!codes.length && !a.codes?.length && !pluL && !a.plu?.length && !chercheRecent && navigator.onLine) { etat(`Code-barres de ${a.nom}…`); await trouverCode(a.id, l.marque); }
    let coche = false, complete = false;
    S.maj((x) => {
      const ar = x.articles.find((y) => y.id === a.id);
      if (!ar) return;
      let va;
      if (choixV.nouvelle) { va = P.ajouterVariante(ar, choixV.nouvelle); if (info?.image) va.imageUrl = info.image; complete = true; }
      else va = ar.variantes?.find((y) => y.id === choixV.variante?.id) || P.variantePref(ar);
      const estPref = va === P.variantePref(ar);
      if (codes.length && !devine) { // lien sûr : numéro appris, y compris les numéros de magasin de 6 ou 7 chiffres (Costco)
        ar.codes = [...new Set([...(ar.codes || []), ...codes])];
        if (!estPref) va.codes = [...new Set([...(va.codes || []), ...codes])];
      }
      const fmt = fmtLigne;
      if (!estPref) { // autre marque/format : on complète la variante, pas la fiche
        if (!va.format && fmt) { va.format = formatLisible(fmt) || fmt; complete = true; }
        if (!va.marque && marqueLigne) { va.marque = marqueLigne; complete = true; }
        if (!va.imageUrl && info?.image) { va.imageUrl = info.image; complete = true; }
      }
      if (estPref && !ar.format && fmt) { ar.format = formatLisible(fmt) || fmt; const f = analyserFormat(ar.format); if (f) ar.uniteRef = f.base; complete = true; }
      if (estPref && !ar.marque && marqueLigne) { ar.marque = marqueLigne; complete = true; }
      if (estPref && !ar.imageUrl && info?.image) { ar.imageUrl = info.image; complete = true; }
      if (va && !devine) P.retenirAlias(x, ar.id, va.id, r.banniere, l.libelle); // le prochain reçu se reliera seul
      if (pluL && !devine && !(ar.plu || []).includes(pluL.plu)) ar.plu = [...(ar.plu || []), pluL.plu]; // PLU appris (sûr seulement)
      if (info?.details) { if (info.details.quebec) ar.local = true; if (info.details.bio) ar.bio = true; if (info.details.allergenes.length && !ar.allergenes?.length) ar.allergenes = info.details.allergenes; }
      if (info?.ecp && !(ar.liens || []).some((k) => k.id === info.ec.id)) {
        ar.liens = [...(ar.liens || []), { id: info.ec.id, nom: [info.ecp.brand, info.ecp.name].filter(Boolean).join(' '), size: info.ecp.size, image: info.ecp.image }];
      }
      if (offre && r.banniere) {
        // Même prix déjà tiré de ce reçu (application précédente) : on le garde ; sinon on l'ajoute
        const meme = x.prix.find((p) => anciens.has(p.id) && !gardes.has(p.id) && p.articleId === ar.id && p.offre === offre);
        if (meme) gardes.add(meme.id);
        else {
          const id = S.uid('p');
          gardes.add(id);
          x.prix.push({ id, articleId: ar.id, varianteId: va?.id, banniere: r.banniere, magasinId: mag?.id, offre, format: va?.format || ar.format,
            type: l.rabais ? 'circulaire' : 'regulier', fin: null, source: 'recu', recuId, observeLe: date,
            // v149 (audit D6) : prix payé pour 1 article en nombre (pas pour un prix au kg), comme les autres sources
            ...(/^\d+,\d{2} \$$/.test(offre) ? { prixNum: Number(offre.slice(0, -2).replace(',', '.')) } : {}),
            // v177 : prix régulier d'après le reçu (payé + rabais). Sert de prix courant quand le rabais est fini (rabais.js)
            ...(/^\d+,\d{2} \$$/.test(offre) && prixRegulierLigne(l, mode) ? { prixRegulier: prixRegulierLigne(l, mode) } : {}) });
        }
      }
      // Cocher l'article acheté : seulement sans lien choisi (panier : déjà coché ; autre achat : liste intacte)
      const li = !lien && x.liste.find((y) => y.articleId === ar.id && !y.coche);
      if (li) { li.coche = true; li.cocheLe = new Date().toISOString(); coche = true; }
      x.liste.filter((y) => (lignesListe.has(y.id) && ligneCouvre(x, y, ar.id)) || y.id === l.ligneListe).forEach((y) => { y.recu = verdict; });
      ar.dernierAchat = verdict;
      const ln = x.recus.find((y) => y.id === recuId)?.lignes?.[i];
      if (ln) {
        ln.articleId = ar.id; ln.lien = lien; if (va) ln.varianteId = va.id;
        // v128 : la source du prix prévu est gardée (preuve en lien dans l'écran du reçu ; « chez cette bannière » ou « ailleurs »)
        ln.verdict = { statut: verdict.statut, paye: verdict.paye ?? null, attendu: verdict.attendu ?? null, unite: verdict.unite || '',
          banniere: verdict.banniereAffichee || null, explication: verdict.explication?.length ? verdict.explication : null, preuve: verdict.preuve || null };
      }
    });
    if (offre && r.banniere) bilan.prix++;
    if (coche) bilan.coches++;
    if (complete) bilan.completes++;
  }
  // Articles de la liste absents de cette facture (sans effacer un achat confirmé par une autre facture)
  S.maj((x) => {
    x.liste.filter((y) => lignesListe.has(y.id) && ![...relies].some((id) => ligneCouvre(x, y, id)) && !(r.lignes || []).some((l) => l.ligneListe === y.id) && (!y.recu || y.recu.absent))
      .forEach((y) => { y.recu = { recuId, date, banniere: r.banniere, absent: true }; if (lien?.mode === 'panier') bilan.absents++; });
  });
  // Anciens prix de ce reçu qui ne correspondent plus (rabais ou pesée recalculés, ligne changée)
  S.maj((x) => {
    x.prix.filter((p) => anciens.has(p.id) && !gardes.has(p.id) && !p.annule)
      .forEach((p) => { p.annule = true; p.annuleRaison = 'prix du reçu recalculé'; });
  });
  S.maj((x) => { const rc = x.recus.find((y) => y.id === recuId); if (rc) { rc.applique = new Date().toISOString(); rc.bilan = bilan; } });
  return bilan;
}

/** Articles reliés à ce reçu sans photo ou sans lien avec les bannières : [{ articleId, q, libelle }]. */
export async function aCompleter(recuId) {
  const { MAGASINS_EC } = await import('./epiceries.js');
  const e = S.get();
  const r = (e.recus || []).find((x) => x.id === recuId);
  const vus = new Set();
  return (r?.lignes || []).flatMap((l) => {
    const a = l.articleId && e.articles.find((x) => x.id === l.articleId);
    if (!a || vus.has(a.id)) return [];
    vus.add(a.id);
    if (a.exclusif && !Object.values(MAGASINS_EC).includes(a.exclusif)) return []; // ex. Costco : pas couvert
    if (a.imageUrl && a.liens?.length) return [];
    const marque = l.marque || a.marque;
    return [{ articleId: a.id, q: marque ? `${marque} ${a.nom}` : a.nom, essais: [marque && `${marque} ${a.nom}`, a.nom, l.nomClair], libelle: a.nom }];
  });
}

/**
 * Pour chaque article à compléter, ouvre la recherche par nom chez les bannières (épiceries.ca).
 * Rien n'est lié sans ton toucher sur « Lier la sélection » ; « Plus tard » passe au suivant.
 */
export async function completerFiches(recuId, fin) {
  const { ouvrirLiaison } = await import('./epiceries.js');
  const file = await aCompleter(recuId);
  let i = 0;
  const suivant = () => {
    const x = file[i++];
    if (!x) { fin?.(); return; }
    ouvrirLiaison(x.articleId, suivant, { auto: true, sansCoche: true, q: x.q, essais: x.essais, etape: `Fiche ${i}/${file.length} — ${x.libelle} : touche le bon produit, puis « Lier la sélection »`, passer: suivant });
  };
  suivant();
  return file.length;
}

export const texteBilan = (b) => b ? `${b.relies} produit(s) relié(s) à ton catalogue · ${b.coches} coché(s) sur la liste · ${b.prix} prix payé(s) enregistré(s)${b.bonPrix != null ? ` · ${b.bonPrix} au bon prix` : ''}${b.ecarts ? ` · ⚠️ ${b.ecarts} payé(s) plus cher` : ''} · ${b.completes} fiche(s) complétée(s)${b.nonRelies ? ` · ${b.nonRelies} non relié(s)` : ''}${b.horsProduits ? ` · ${b.horsProduits} consigne(s), coupon(s) ou sac(s) mis à part` : ''}${b.absents ? ` · ⚠️ ${b.absents} article(s) du panier pas sur la facture` : ''}` : '';

const dateCourte = (d) => (d ? new Date(`${d}T12:00`).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' }) : '');

/** Ligne du haut de l'encadré de la liste : « payé le bon prix ? » selon la facture. */
/** absence : 'oublie' ou 'panier' (absenceASignaler, liste-recu.js) ; sinon un article absent du reçu n'est pas une alerte. */
export function htmlVerdictListe(v, absence = null) {
  if (!v || (v.absent && !absence)) return '';
  const ou = `${v.banniere ? nomBanniere(v.banniere) + ', ' : ''}${dateCourte(v.date)}`;
  if (v.absent) return `<div class="item-recu ecart">🧾 ! ${absence === 'oublie' ? 'Oublié' : 'Coché, mais pas sur la facture'} (${esc(ou)})</div>`;
  const p = (x) => `${argent(x)}${v.unite || ''}`;
  if (v.statut === 'ok') return `<div class="item-recu ok">🧾 ✓ Bon prix selon la facture : ${p(v.paye)} (${esc(ou)})</div>`;
  if (v.statut === 'moins') return `<div class="item-recu ok">🧾 ✓ Payé moins cher : ${p(v.paye)} au lieu de ${p(v.attendu)} (${esc(ou)})</div>`;
  if (v.statut === 'plus') return `<div class="item-recu ecart">🧾 ⚠️ Payé ${p(v.paye)} au lieu de ${p(v.attendu)} (+${argent(v.ecart)}) — touche pour comprendre</div>`;
  return `<div class="item-recu doux">🧾 Payé ${v.paye != null ? argent(v.paye) : esc(v.offrePayee || '?')} (${esc(ou)}) — aucun prix affiché pour comparer</div>`;
}

/**
 * Preuve du prix affiché, pour la montrer à la caisse : d'où vient ce prix (photo d'étiquette,
 * circulaire, site de l'enseigne, saisie, démo), avec le lien ou la photo quand on les a.
 * Les anciens verdicts (sans « preuve ») retrouvent le prix par bannière + offre.
 */
function htmlPreuve(v, articleId) {
  let pr = v.preuve;
  if (!pr && articleId && v.banniereAffichee) {
    const p = [...(S.get().prix || [])].reverse().find((x) => x.articleId === articleId && x.banniere === v.banniereAffichee && x.offre === v.offreAffichee);
    if (p) pr = { prixId: p.id, source: p.source, type: p.type, fin: p.fin, observeLe: p.observeLe, banniere: p.banniere, magasinNom: p.magasinNom,
      produit: p.nomProduit, url: p.url, lienMarchand: p.lienMarchand, photoId: p.photoId, offre: p.offre };
  }
  if (!pr) return '';
  const ban = nomBanniere(pr.banniere);
  const quand = pr.observeLe ? ` le ${esc(dateCourte(pr.observeLe))}` : '';
  const lien = (url, texte) => `<a class="btn sec" href="${esc(url)}" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none;margin-top:6px">${texte}</a>`;
  const morceaux = [];
  if (pr.photoId) morceaux.push(`<p style="margin:4px 0">📷 <b>Photo de l'étiquette</b> prise${quand}${pr.magasinNom ? ` chez ${esc(pr.magasinNom)}` : ''} : c'est ta meilleure preuve à la caisse.</p><div class="vignettes" data-preuve-photo="${esc(pr.photoId)}"></div>`);
  if (pr.type === 'circulaire') {
    morceaux.push(`<p style="margin:4px 0">📰 Prix en <b>circulaire</b> chez ${esc(ban)}${pr.fin ? `, valide jusqu'au ${esc(dateCourte(pr.fin))}` : '.'}</p>`);
    if (BANNIERES[pr.banniere]?.circulaire) morceaux.push(lien(BANNIERES[pr.banniere].circulaire, `📰 Ouvrir la circulaire ${esc(ban)}`));
  }
  if (pr.source === 'epiceries_ca') {
    morceaux.push(`<p style="margin:4px 0">🌐 Prix du <b>site web de ${esc(ban)}</b>${pr.produit ? ` (${esc(pr.produit)})` : ''}, relevé${quand} par épiceries.ca.</p>`);
    if (pr.lienMarchand) morceaux.push(lien(pr.lienMarchand, `🌐 Voir le produit sur le site de ${esc(ban)}`));
    if (pr.url) morceaux.push(lien(pr.url, '📈 Fiche et historique sur épiceries.ca'));
    morceaux.push('<p class="doux" style="margin:4px 0">Attention : la Politique d\'exactitude des prix vise le prix affiché <b>en magasin</b> (étiquette, circulaire). Un prix en ligne peut différer de celui de ta succursale.</p>');
  }
  if (pr.source === 'manuel') morceaux.push(`<p style="margin:4px 0">✍️ Prix <b>saisi à la main</b>${quand} — sans photo, ce n'est pas une preuve : vérifie l'étiquette en magasin.</p>`);
  if (pr.source === 'demo') morceaux.push('<p style="margin:4px 0">🧪 Prix de <b>démonstration</b> : ce n\'est pas une preuve.</p>');
  if (!morceaux.length) morceaux.push(`<p style="margin:4px 0">Prix vu chez ${esc(ban)}${quand}</p>`);
  return `<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--ligne)"><b>🔎 Preuve du prix affiché</b>${morceaux.join('')}</div>`;
}

/** Fiche produit : « Mes achats », chaque achat avec sa date, son magasin, sa quantité et son prix payé (touche → son reçu). */
export function htmlAchats(articleId) {
  const achats = achatsDuProduit(S.get().recus || [], articleId);
  if (!achats.length) return '';
  const s = resumeAchats(achats);
  const annee = new Date().getFullYear();
  const quand = (d) => (d ? new Date(`${d}T12:00`).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', ...(Number(d.slice(0, 4)) !== annee ? { year: 'numeric' } : {}) }) : '?');
  const lignes = achats.map((a) => `<li class="rc-l ${a.sur ? 'ok' : 'verifier'}" data-achat-recu="${esc(a.recuId)}">
      <span class="rc-et ${a.sur ? 'ok' : 'ver'}">${a.sur ? '✓' : '!'}</span>
      <span class="rc-nom">${esc(quand(a.date))} · ${esc(a.banniere ? nomBanniere(a.banniere) : a.magasin || 'Magasin ?')} · ${a.poids ? esc(a.poids) : `×${a.quantite}`}${a.prixUnitaire && (a.poids || a.quantite > 1) ? ` · ${esc(a.prixUnitaire)}` : ''}${a.verdict?.statut === 'plus' ? ' ⚠️' : ''}</span>
      <span class="rc-px">${argent(a.paye)}</span></li>`).join('');
  return `<h3>🧾 Mes achats (${s.n})</h3>
    <p class="doux" style="margin:0 0 4px">Total payé ${argent(s.total)} · dernier achat le ${esc(quand(s.dernier))}${s.intervalle != null ? ` · environ tous les ${s.intervalle} jours (hypothèse, n = ${s.nDates} dates)` : ''}. Touche un achat pour ouvrir son reçu.</p>
    <ul class="rc-liste" style="margin-bottom:10px">${lignes}</ul>`;
}

/** Bloc de la fiche produit : détail du dernier achat et explication de l'écart. */
export function htmlDernierAchat(v, articleId) {
  if (!v || v.absent) return '';
  const p = (x) => `${argent(x)}${v.unite || ''}`;
  const titre = v.statut === 'plus' ? '⚠️ Payé plus cher que le prix affiché' : v.statut === 'inconnu' ? '🧾 Dernier achat' : '✓ Payé le bon prix';
  return `<div class="carte" style="margin:0 0 10px;${v.statut === 'plus' ? 'border-color:var(--rouge)' : ''}">
    <b>${titre}</b>
    <table class="comp" style="margin-top:6px">
      <tr><td class="doux">Facture</td><td>${v.banniere ? esc(nomBanniere(v.banniere)) + ' · ' : ''}${esc(dateCourte(v.date))}</td></tr>
      <tr><td class="doux">Payé</td><td><b>${v.paye != null ? p(v.paye) : esc(v.offrePayee || '?')}</b></td></tr>
      ${v.attendu != null ? `<tr><td class="doux">Affiché dans l'app</td><td>${p(v.attendu)}${v.banniereAffichee ? ` (${esc(nomBanniere(v.banniereAffichee))}${v.offreAffichee ? ` · ${esc(v.offreAffichee)}` : ''})` : ''}</td></tr>` : ''}
      ${v.ecart != null && v.statut !== 'ok' ? `<tr><td class="doux">Écart</td><td>${v.ecart > 0 ? '+' : '−'}${argent(Math.abs(v.ecart))}</td></tr>` : ''}
    </table>
    ${v.explicationIA ? `<p style="margin:6px 0 0">🤖 <b>Explication (IA, d'après la facture)</b> : ${esc(v.explicationIA)}</p>` : ''}
    ${v.explication?.length ? `<ul style="margin:6px 0 0;padding-left:18px">${v.explication.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${v.statut === 'plus' && !v.explicationIA && !v.explication?.length ? '<p class="doux" style="margin:6px 0 0">Aucune explication évidente sur la facture : vérifie l\'étiquette en magasin.</p>' : ''}
    ${v.statut === 'plus' ? htmlPreuve(v, articleId) : ''}
  </div>`;
}

// ---------------------------------------------------------------------
// Écran du reçu (v128, maquette recu-v2 approuvée par Chris le 22 nov. 2026) :
// la facture en un coup d'œil ; « payé plus que le prix affiché ICI » (à réclamer) séparé de
// « moins cher ailleurs » (pour la prochaine fois) ; chaque prix prévu avec sa PREUVE en lien et sa date ;
// le reste regroupé et replié. Les lignes restent touchables (data-ligne) : « C'est le bon produit » / « Changer ».
// ---------------------------------------------------------------------

/** Source du prix prévu d'une ligne : gardée dans le verdict (reçus récents), sinon retrouvée parmi les prix du produit. */
function sourcePrevu(r, l) {
  const vd = l.verdict;
  if (!vd || vd.attendu == null) return null;
  if (vd.preuve) return { ...vd.preuve, banniere: vd.banniere || vd.preuve.banniere };
  const a = l.articleId && S.get().articles.find((x) => x.id === l.articleId);
  if (!a) return null;
  const valeur = (o) => (vd.unite === '/kg' ? auKg(o.offre) : (o.prixArticle ?? o.pu));
  const cands = offresArticle(a).filter((o) => o.source !== 'recu' && !o.perso && valeur(o) != null && Math.abs(valeur(o) - vd.attendu) < 0.011);
  const o = cands.find((x) => x.banniere === r.banniere) || cands[0];
  return o ? { ...preuveDe(o), retrouvee: true } : null;
}

/** Liens de preuve (page de circulaire signée, site de la bannière, épiceries.ca) + date du prix. */
function htmlPreuvePrevu(src, dateAchat) {
  if (!src) return '<div class="rc-vu">Source du prix prévu introuvable.</div>';
  const ban = esc(nomBanniere(src.banniere));
  const lien = (url, texte, attrs = '') => `<a href="${esc(url)}" target="_blank" rel="noopener"${attrs}>${texte}</a>`;
  const liens = [];
  if (src.offreCirculaire) liens.push(lien(BANNIERES[src.banniere]?.circulaire || '#', `📄 Page de la circulaire ${ban}`, ` data-offrecirc="${esc(src.offreCirculaire)}"`));
  else if (src.type === 'circulaire' && BANNIERES[src.banniere]?.circulaire && !src.url) liens.push(lien(BANNIERES[src.banniere].circulaire, `📄 Circulaire ${ban}`));
  if (src.lienMarchand) liens.push(lien(src.lienMarchand, `🔗 Site de ${ban}`));
  if (src.url) liens.push(lien(src.url, src.source === 'epiceries_ca' ? '🔗 épiceries.ca' : src.source === 'site_banniere' ? `🔗 Site de ${ban}` : '🔗 Source'));
  if (src.source === 'photo') liens.push('<span class="rc-vu">📷 Photo de l\'étiquette</span>');
  // Fraîcheur : en vigueur le jour de l'achat, sinon l'âge du relevé
  let vu = '', vieux = false;
  if (src.debut && src.fin && dateAchat && src.debut <= dateAchat && dateAchat <= src.fin) vu = `En vigueur le jour de l'achat (jusqu'au ${dateCourte(src.fin)})`;
  else if (src.observeLe) {
    const jours = dateAchat ? Math.round((Date.parse(dateAchat) - Date.parse(src.observeLe)) / 864e5) : 0;
    vieux = jours > 14;
    vu = `Prix vu le ${dateCourte(src.observeLe)}${jours > 60 ? ' — trop vieux pour s\'y fier' : vieux ? ' — à revérifier' : ''}`;
  }
  return `${liens.length ? `<div class="rc-preuve">${liens.join('')}</div>` : '<div class="rc-vu">Aucune preuve en ligne pour ce prix.</div>'}${vu ? `<div class="rc-vu${vieux ? ' vieux' : ''}">${esc(vu)}</div>` : ''}`;
}

/**
 * Force d'une preuve de prix (Québec) :
 *  'forte'      : photo de l'étiquette en magasin, ou circulaire de cette bannière en vigueur le jour de l'achat (prix affiché / annoncé) ;
 *  'indicative' : site de la bannière (« les prix peuvent varier »), épiceries.ca, saisie, ou relevé de plus de 14 jours.
 */
export function forcePreuve(src, dateAchat) {
  if (!src) return 'indicative';
  if (src.source === 'photo') return 'forte';
  const enVigueur = src.debut && src.fin && dateAchat ? src.debut <= dateAchat && dateAchat <= src.fin : !!(src.fin && dateAchat && src.fin >= dateAchat);
  if ((src.type === 'circulaire' || src.source === 'circulaire' || src.offreCirculaire) && src.source !== 'epiceries_ca' && src.source !== 'site_banniere' && enVigueur) return 'forte';
  return 'indicative';
}

/** Montant de l'écart sur la ligne entière (prix × quantité, ou × poids en kg). */
const ecartLigne = ecartVerdict;   // v177 : le calcul est dans lignes-recu.js (testé)

/** v209 — Vérification du reçu (verif-recu.js, testé) avec les preuves et les anciens reçus de l'app. */
export function verification(r) {
  return verifierPrix(r, S.get().recus || [], { sourceDe: (l) => sourcePrevu(r, l), forceDe: (src) => forcePreuve(src, r.date) });
}

/** Total « à réclamer » d'un reçu : payé plus que le prix affiché de CE magasin (preuve forte) + articles « un de trop ». */
export const aReclamer = (r) => verification(r).aReclamer;

/** « Un de trop » : note (ou retire la note) qu'un article passé plusieurs fois a été compté une fois de trop. */
export function basculerDeTrop(recuId, cle) {
  S.maj((x) => {
    const r = (x.recus || []).find((y) => y.id === recuId);
    if (!r) return;
    const d = new Set(r.deTrop || []);
    if (d.has(cle)) d.delete(cle); else d.add(cle);
    r.deTrop = [...d];
  });
}

// v211 — « Ta liste ce jour-là » (liste-recu.js, testé). Lignes retirées depuis cet écran : gardées jusqu'à la fermeture de l'app, pour « Annuler ».
const retirees = new Map();   // recuId → Map(id de l'article du jour → ligne de liste)
const listeDuJour = (r) => classerListe(S.get(), r, retirees.get(r.id));

/** Retire de ta liste ces articles du jour, ou les remet s'ils viennent d'être retirés ici. */
export function basculerRetrait(recuId, ids) {
  const r = (S.get().recus || []).find((x) => x.id === recuId), c = r && listeDuJour(r);
  if (!c) return;
  const memo = retirees.get(recuId) || new Map(); retirees.set(recuId, memo);
  const vises = [...c.oublies, ...c.achetes].filter((x) => ids.includes(x.id));
  const remettre = vises.every((x) => x.retire);
  S.maj((e) => {
    for (const x of vises) {
      if (remettre) {
        // Nouvel id : l'ancien est peut-être déjà marqué supprimé dans la base, et cette suppression reviendrait l'effacer
        const l = memo.get(x.id); e.liste.push({ ...l, id: S.uid('l'), cree: l.cree || r.cree }); memo.delete(x.id);
      } else if (!x.retire) {
        const i = e.liste.findIndex((l) => l.id === x.ligneId);
        if (i >= 0) memo.set(x.id, e.liste.splice(i, 1)[0]);
      }
    }
  });
}

function htmlListeDuJour(r) {
  const c = listeDuJour(r);
  if (!c) return '';
  const ban = esc(nomBanniere(r.banniere)), s = (n) => (n > 1 ? 's' : '');
  const li = (x, sous, droite = '') => `<li class="rc-lj"><span>${esc(x.nom)}${sous ? `<small>${sous}</small>` : ''}</span>${droite}</li>`;
  const grp = (cle, titre, xs, rendu, bas = '') => (xs.length ? `<details class="rc-groupe" data-g="${cle}"><summary>${titre}<span class="rc-n">${xs.length}</span></summary><ul class="rc-liste">${xs.map(rendu).join('')}</ul>${bas}</details>` : '');
  const n = c.oublies.filter((x) => !x.retire).length;
  const partis = c.achetes.length > 0 && c.achetes.every((x) => x.retire), nA = c.achetes.filter((x) => partis || !x.retire).length;
  const etat = n ? `<div class="rc-bilan ambre"><b>${n} article${s(n)} oublié${s(n)} chez ${ban}</b><span>${n > 1 ? 'Ils restent' : 'Il reste'} sur ta liste</span></div>`
    : c.oublies.length ? `<div class="rc-bilan"><b>✓ Plus rien à reprendre chez ${ban}</b></div>`
    : `<div class="rc-bilan"><b>✓ Rien d'oublié chez ${ban}</b></div>`;
  return `<h3 class="rc-h">Ta liste ce jour-là <span class="doux">${c.total} article${s(c.total)}</span></h3>${etat}
    <ul class="rc-liste rc-cartes" style="margin-top:8px">${c.oublies.map((x) => `<li class="rc-carte rc-double rc-oubli"><span><b class="${x.retire ? 'rc-barre' : ''}">${esc(x.nom)}</b><small>${x.retire ? 'Retiré de ta liste' : x.dernier ? `Dernier achat trouvé : ${esc(dateCourte(x.dernier.date))}` : 'Aucun achat trouvé'}</small></span>
      <button type="button" class="rc-retrait" data-retrait="${esc(x.id)}" aria-pressed="${x.retire}" aria-label="${x.retire ? 'Annuler' : 'Plus besoin'} : ${esc(x.nom)}">${x.retire ? 'Annuler' : 'Plus besoin'}</button></li>`).join('')}</ul>
    ${c.panier.length + c.ailleurs.length + c.sans.length + c.achetes.length ? '<h3 class="rc-h">Le reste de ta liste</h3>' : ''}
    ${grp('panier', 'Cochés, mais pas sur le reçu', c.panier, (x) => li(x))}
    ${grp('ailleurs', 'Prévus ailleurs', c.ailleurs, (x) => li(x, '', logo(x.banniere)))}
    ${grp('sans', 'Sans magasin choisi', c.sans, (x) => li(x))}
    ${grp('achetes', partis ? '✓ Retirés de ta liste' : 'Déjà achetés, encore sur ta liste', c.achetes.filter((x) => partis || !x.retire),
    (x) => li(x, [x.achat.recuId === r.id ? 'Sur ce reçu' : esc(dateCourte(x.achat.date)), x.achat.sur ? '' : 'à vérifier'].filter(Boolean).join(' · '), x.achat.banniere ? logo(x.achat.banniere) : ''),
    `<div class="rc-details"><button type="button" class="rc-retrait large" data-retrait="${esc(c.achetes.filter((x) => partis || !x.retire).map((x) => x.id).join(' '))}" aria-pressed="${partis}">${partis ? '✓ Retirés · Annuler' : nA > 1 ? `Retirer les ${nA} de ma liste` : 'Le retirer de ma liste'}</button></div>`)}`;
}

/** Écran à montrer au comptoir : quoi corriger, et de quoi retrouver la transaction. */
function htmlComptoir(r, V, nomDe) {
  const L = r.lignes || [];
  const items = [
    ...reunir(L, V.groupes.reclamer, V.mode).map((x) => {
      const vd = L[x.i].verdict, src = sourcePrevu(r, L[x.i]), u = vd.unite || '';
      const ou = src?.source === 'photo' ? 'étiquette' : 'circulaire';
      return { nom: nomDe(L[x.i], x.n), detail: `Payé ${argent(vd.paye)}${u} · ${ou} ${argent(vd.attendu)}${u}`, montant: x.lignes.reduce((t, i) => t + ecartLigne(L[i]), 0), src };
    }),
    ...V.doubles.filter((d) => d.deTrop).map((d) => ({ nom: nomDe(L[d.lignes[0]]), detail: `Compté ${d.n} fois, ${d.n - 1} pris`, montant: d.prix })),
  ];
  const info = (t, v) => (v ? `<dt>${t}</dt><dd>${esc(String(v))}</dd>` : '');
  const quand = r.date ? new Date(`${r.date}T12:00`).toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  return `<div id="rcComptoir" hidden><button class="btn sec" data-retour-recu>← Retour au reçu</button>
    <h3 class="rc-h rc-grand">À corriger <span>${argent(V.aReclamer)}</span></h3>
    ${items.map((x) => `<div class="rc-carte"><div class="rc-c1 rc-grand"><span>${esc(x.nom)}</span><span>${argent(x.montant)}</span></div><div>${esc(x.detail)}</div>${x.src ? htmlPreuvePrevu(x.src, r.date) : ''}</div>`).join('')}
    <div class="rc-carte"><dl class="rc-comp" style="margin:0">${info('Magasin', r.magasin || nomBanniere(r.banniere))}${info('Date', [quand, r.heure].filter(Boolean).join(', '))}${info('Transaction', r.transaction)}${info('Caisse', r.caisse)}</dl></div>
    <p class="rc-note">Montants avant taxes.</p>
    <button class="btn sec" data-photo-comptoir>Photo du reçu</button><div id="rcPhotoComptoir"></div></div>`;
}

/** « IGA Les Marchés Pépin » → « Les Marchés Pépin » : la pastille dit déjà la bannière. */
const sansBanniere = (magasin, ban) => (String(magasin || '').toLowerCase().startsWith(ban.toLowerCase()) ? magasin.slice(ban.length).replace(/^[\s,–-]+/, '') : magasin || '');

export function htmlDetail(r) {
  const champ = (lib, val) => (val != null && val !== '' ? `<tr><td class="doux">${esc(lib)}</td><td>${esc(String(val))}</td></tr>` : '');
  const v = r.statut === 'lu' ? verifierRecu(r) : null;
  const cons = consignes(r.lignes || []);
  const NATURE = { consigne: '♻️ Consigne', coupon: '🎟️ Coupon', sac: '🛍️ Sac', frais: '🧾 Frais', points: '💳 Payé en points' };
  const ban = r.banniere ? nomBanniere(r.banniere) : 'ce magasin';
  const pu = (x, u) => `${argent(x)}${u || ''}`;
  const nomBrut = (l) => {
    const nat = natureLigne(l);
    return etatLigne(l) === 'hors' && nat !== 'produit' ? `${NATURE[nat]} · ${l.libelle}` : (l.nomClair || l.nomEnLigne || l.libelle);
  };
  const nomDe = (l, n = 1) => nomBrut(l) + (n > 1 ? ` ×${n}` : '');
  const sousRabais = (l) => (l.rabais ? (soustrait(l) ? `rabais ${argent(l.rabais)}, dont −${argent(soustrait(l))} à la caisse` : `rabais ${argent(l.rabais)} déjà déduit`) : '');
  const etat = S.get();
  const notes = (l) => (etatLigne(l) === 'hors' && !l.articleId ? '' : htmlNotesLigne(etat, r, l));   // sac, consigne… : pas de notes
  const L = r.lignes || [];
  const V = verification(r), G = V.groupes;
  const montant = (x) => x.lignes.reduce((t, i) => t + (Number(L[i].prix) || 0), 0);
  // Une ligne par article (les lignes identiques sont réunies) ; toucher ouvre toujours son détail
  const ligne = (x, sous = '') => {
    const l = L[x.i];
    return `<li class="rc-l ${etatLigne(l)}" data-ligne="${x.i}"><span class="rc-nom">${esc(nomDe(l, x.n))}${cons[x.i] ? ' ♻️' : ''}${sous ? `<span class="rc-sous">${sous}</span>` : ''}${notes(l)}</span><span class="rc-px">${argent(montant(x))}</span></li>`;
  };
  const groupe = (titre, ids, sous = () => '') => {
    const xs = reunir(L, ids, V.mode);
    return xs.length ? `<details class="rc-groupe"><summary>${titre}<span class="rc-n">${xs.reduce((n, x) => n + x.n, 0)}</span></summary><ul class="rc-liste">${xs.map((x) => ligne(x, sous(x))).join('')}</ul></details>` : '';
  };
  const fois = (i) => { const h = V.avant[i]; return h ? `${pu(h.prix, h.unite)} le ${dateCourte(h.date)}` : ''; };
  // v200 (étape 6) : payé de ta poche / payé en points / économisé, chacun compté une seule fois
  const dec = decompositionRecu(r);
  const prog = programmeDe(r.programmeFidelite);
  const nomProg = { scene_plus: 'Scène+', pc_optimum: 'PC Optimum', metro_moi: 'Moi', familiplus: 'Familiplus', triangle: 'Triangle' }[prog] || '';
  const valGagnes = dec.ptsGagnes && prog ? valeurPoints(dec.ptsGagnes, prog) : null;

  // Carte d'un écart. genre : 'ici' (à réclamer, preuve forte) · 'indicatif' (vu en ligne, même magasin) · 'ailleurs'
  const carte = (x, genre) => {
    const l = L[x.i], vd = l.verdict, src = sourcePrevu(r, l), h = V.avant[x.i];
    const ecart = Math.abs(x.lignes.reduce((t, i) => t + ecartLigne(L[i]), 0));
    const lib = genre === 'ailleurs' ? 'Ailleurs' : src?.source === 'photo' ? 'Étiquette' : genre === 'ici' ? 'Circulaire' : src?.source === 'manuel' ? 'Noté' : 'Vu en ligne';
    const quandVu = src?.debut && src.fin ? `${dateCourte(src.debut)} au ${dateCourte(src.fin)}` : src?.observeLe ? dateCourte(src.observeLe) : '';
    return `<li class="rc-carte ${genre}" data-ligne="${x.i}">
      <div class="rc-c1"><span>${esc(nomDe(l, x.n))}</span><span class="rc-ecart">${genre === 'ailleurs' ? '−' : '+'}${argent(ecart)}</span></div>
      <dl class="rc-comp trois">
        <dt>Payé</dt><dd></dd><dd>${pu(vd.paye, vd.unite)}${x.n > 1 && !vd.unite ? ' chacun' : ''}</dd>
        <dt>${lib}</dt><dd>${logo(src.banniere)} <span class="doux">${esc(quandVu)}</span></dd><dd>${pu(vd.attendu, vd.unite)}</dd>
        ${h && genre !== 'ailleurs' ? `<dt>La dernière fois</dt><dd class="doux">${esc(dateCourte(h.date))}</dd><dd>${pu(h.prix, h.unite)}</dd>` : ''}
      </dl>
      ${genre === 'ailleurs' && src.produit ? `<div class="rc-vu">${esc(src.produit)}${src.format ? ` · ${esc(src.format)}` : ''}</div>` : ''}
      ${htmlPreuvePrevu(src, r.date)}
      ${genre === 'ici' ? '<div class="rc-vu">Politique d\'exactitude des prix : un article de 15 $ ou moins peut être remis gratuitement.</div>'
        : genre === 'indicatif' ? '<div class="rc-vu">Le prix en ligne peut différer de celui du magasin.</div>' : ''}
    </li>`;
  };
  const cartes = (ids, genre) => `<ul class="rc-liste rc-cartes">${reunir(L, ids, V.mode).map((x) => carte(x, genre)).join('')}</ul>`;
  const titre = (t, n) => `<h3 class="rc-h">${t} <span class="doux">${n}</span></h3>`;
  const nTrop = V.doubles.filter((d) => d.deTrop).length, nPlus = reunir(L, G.reclamer, V.mode).length;
  const s = (n) => (n > 1 ? 's' : '');
  const verdict = V.aReclamer > 0
    ? `<div class="rc-bilan mal"><b>${argent(V.aReclamer)} à réclamer</b><span>${[nPlus ? `${nPlus} article${s(nPlus)} payé${s(nPlus)} plus cher que le prix affiché` : '', nTrop ? `${nTrop} article${s(nTrop)} compté${s(nTrop)} une fois de trop` : ''].filter(Boolean).join(' · ')}</span></div>
      <button class="btn" data-comptoir style="width:100%;margin-top:8px">Montrer au comptoir</button>`
    : !V.articles ? ''
    : V.compares ? `<div class="rc-bilan"><b>✓ Aucune erreur de caisse trouvée</b><span>${V.compares} article${s(V.compares)} sur ${V.articles} ${V.compares > 1 ? 'avaient' : 'avait'} un prix à comparer</span></div>`
    : '<div class="rc-bilan neutre"><b>Aucun prix à comparer pour l\'instant</b><span>Ce reçu servira de repère pour ton prochain achat ici</span></div>';

  const alerte = !v ? '<div class="alerte">⏳ Pas encore lu (en attente du réseau).</div>'
    : v.ok ? '' : `<div class="alerte">⚠️ À vérifier : ${v.problemes.map(esc).join(' ')}</div>`;
  const date = r.date ? new Date(`${r.date}T12:00`).toLocaleDateString('fr-CA', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const quand = [date, r.heure ? r.heure.replace(':', ' h ') : '', r.nombreArticles != null ? `${r.nombreArticles} articles` : '', r.modePaiement].filter(Boolean);
  return `<div id="rcEcran">${alerte}
    <div class="rc-tete">
      <div class="rc-mag">${r.banniere ? `${logo(r.banniere)} ${esc(sansBanniere(r.magasin, ban))}` : esc(r.magasin || ban)}</div>
      <div class="rc-quand">${quand.map(esc).join(' · ')}</div>
      <div class="rc-chiffres${dec.points > 0 ? ' quatre' : ''}">
        <div><b>${r.total != null ? argent(r.total) : '—'}</b><span>${dec.points > 0 ? 'de ta poche' : 'payé'}</span></div>
        ${dec.points > 0 ? `<div class="bleu"><b>${argent(dec.points)}</b><span>en points${nomProg ? ` ${esc(nomProg)}` : ''}</span></div>` : ''}
        <div class="vert"><b>${r.economies != null ? argent(r.economies) : bilanVerdicts(L).rabaisCaisse > 0 ? argent(bilanVerdicts(L).rabaisCaisse) : '—'}</b><span>${r.economies == null && bilanVerdicts(L).rabaisCaisse > 0 ? 'économisé (rabais des lignes)' : 'économisé'}</span></div>
        <div class="${V.aReclamer > 0 ? 'rouge' : 'vert'}"><b>${argent(V.aReclamer)}</b><span>à réclamer</span></div>
      </div>
      ${dec.points > 0 && dec.poche != null ? `<dl class="rc-decomp"><dt>Achats (avant points)</dt><dd>${argent(dec.achats)}</dd>
        <dt>Payé avec ${dec.ptsEchanges ? `${dec.ptsEchanges.toLocaleString('fr-CA')} pts` : 'des points'}${nomProg ? ` ${esc(nomProg)}` : ''}</dt><dd>−${argent(dec.points)}</dd>
        <dt class="tot">Payé de ta poche</dt><dd class="tot">${argent(dec.poche)}</dd></dl>
        <p class="rc-note">Les points échangés ne sont pas un rabais : ils comptent une fois, aujourd'hui, dans tes économies « points compris » (Suivi).</p>` : ''}
      ${dec.ptsGagnes ? `<div class="rc-banque">+ ${dec.ptsGagnes.toLocaleString('fr-CA')} pts${nomProg ? ` ${esc(nomProg)}` : ''} gagnés${valGagnes != null ? ` (≈ ${argent(valGagnes)})` : ''} · en banque sur ta carte, pas une économie tant que tu ne les échanges pas</div>` : ''}
      ${v ? verdict : ''}
    </div>
    ${G.reclamer.length ? titre('À réclamer', reunir(L, G.reclamer, V.mode).length) + cartes(G.reclamer, 'ici') : ''}
    ${G.regarder.length ? titre('À regarder', reunir(L, G.regarder, V.mode).length) + cartes(G.regarder, 'indicatif') : ''}
    ${V.doubles.length ? `${titre('Passés plus d\'une fois', V.doubles.length)}<ul class="rc-liste rc-cartes">${V.doubles.map((d) => `<li class="rc-carte rc-double">
      <div class="rc-c1"><span>${esc(nomDe(L[d.lignes[0]]))}</span><span class="rc-px">×${d.n} · ${argent(d.n * d.prix)}</span></div>
      <button type="button" class="rc-trop" data-trop="${esc(d.cle)}" aria-pressed="${d.deTrop}">Un de trop${d.deTrop ? ` · ${argent(d.prix)}` : ''}</button></li>`).join('')}</ul>` : ''}
    ${htmlListeDuJour(r)}
    <h3 class="rc-h">Le reste du reçu</h3>
    ${groupe('✓ Même prix que la dernière fois', G.meme, (x) => fois(x.i))}
    ${groupe(`✓ Au prix vu chez ${esc(ban)}`, G.affiche, (x) => sousRabais(L[x.i]))}
    ${groupe('↓ Moins cher', G.moins, (x) => `<span class="rc-vert">${V.avant[x.i] ? fois(x.i) : `prix vu : ${pu(L[x.i].verdict.attendu, L[x.i].verdict.unite)}`}</span>`)}
    ${groupe('Rabais terminé, prix régulier inchangé', G.fini, (x) => `${fois(x.i)}, en rabais`)}
    ${groupe('↑ Plus cher que la dernière fois', G.hausse, (x) => fois(x.i))}
    ${groupe('Sans prix à comparer', G.sans)}
    ${G.ailleurs.length ? `<details class="rc-groupe"><summary>Moins cher ailleurs, pour la prochaine fois<span class="rc-n">${reunir(L, G.ailleurs, V.mode).length}</span></summary><div class="rc-details">${cartes(G.ailleurs, 'ailleurs')}</div></details>` : ''}
    ${groupe('Hors produits', G.hors)}
    <details id="rcEntierBloc" class="rc-groupe"><summary>🧾 Photos du reçu</summary><div id="rcEntier"></div></details>
    <details class="rc-groupe"><summary>Détails de la facture</summary><div class="rc-details">
      <table class="comp">${champ('Bannière', r.banniere && nomBanniere(r.banniere))}${champ('Succursale', r.magasin)}${champ('Adresse', r.adresse)}${champ('Téléphone', r.telephone)}
      ${champ('Date', r.date)}${champ('Heure', r.heure)}${champ('Caisse', r.caisse)}${champ('Caissier', r.caissier)}${champ('Transaction', r.transaction)}
      ${champ('Nombre d\'articles', r.nombreArticles)}${champ('Sous-total', r.sousTotal != null ? argent(r.sousTotal) : null)}
      ${champ('TPS', r.tps != null ? argent(r.tps) : null)}${champ('TVQ', r.tvq != null ? argent(r.tvq) : null)}${champ('Total', r.total != null ? argent(r.total) : null)}
      ${champ('Économies', r.economies != null ? argent(r.economies) : null)}${champ('Paiement', r.modePaiement)}${champ('Programme', r.programmeFidelite)}
      ${champ('Points gagnés', r.pointsGagnes)}${champ('Points échangés', r.pointsEchanges)}${champ('Payé en points', r.argentPoints != null ? argent(r.argentPoints) : null)}${champ('Solde de points', r.soldePoints)}${(r.autres || []).map((x) => champ(x.libelle, x.valeur)).join('')}</table>
      ${v?.resume ? `<p class="doux">${esc(v.resume)}</p>` : ''}
      ${r.texte ? `<details style="margin-top:8px"><summary class="doux">Texte lu</summary><pre style="white-space:pre-wrap;font-size:12px">${esc(r.texte)}</pre></details>` : ''}</div></details>
    <button class="btn rv-principal" id="rcTermine" style="margin-top:14px">✓ Terminé</button>
    <div class="rv-note">Tes corrections sont déjà enregistrées.</div></div>${V.aReclamer > 0 ? htmlComptoir(r, V, nomDe) : ''}`;
}
