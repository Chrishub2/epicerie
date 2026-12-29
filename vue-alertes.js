// =====================================================================
// Cloche de l'en-tête et écran des alertes (maquette alertes-v1, approuvée par Chris le 28 déc. 2026).
// Le tri est dans alertes.js (pur, testé) ; ici, seulement l'affichage.
// =====================================================================
import * as S from './store.js';
import { $, $$, esc, texteOffre, argent, ouvrirModale, fermerModale, offresArticle, logo, nomBanniere, libelleUnitaire } from './ui.js';
import { formatLisible } from './normalise.js';
import { jourQuebec } from './couverture-circulaires.js';
import { rappelsActifs, rabaisQuiFinissent, texteFin, dateLongue, lienAvis } from './alertes.js';

let ouvrirFiche = () => {};
/** app.js fournit l'ouverture de la fiche d'un article (évite un import en boucle). */
export function brancherAlertes(fns) { ouvrirFiche = fns.ouvrirFiche || ouvrirFiche; }

export function alertesDuJour() {
  const e = S.get();
  return { rappels: rappelsActifs(e.alertes), rabais: rabaisQuiFinissent(e.liste, e.articles, { auj: jourQuebec(), offresDe: (a) => offresArticle(a) }) };
}

const SVG_CLOCHE = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7z"/><path d="M10 20.5h4"/></svg>';

/** Met la cloche à jour : nombre d'alertes en pastille, rien si tout est réglé. */
export function majCloche() {
  const b = $('#btnAlertes');
  if (!b) return;
  const { rappels, rabais } = alertesDuJour();
  const n = rappels.length + rabais.length;
  b.innerHTML = `${SVG_CLOCHE}${n ? `<i class="${rappels.length ? 'rappel' : ''}">${n}</i>` : ''}`;
  b.setAttribute('aria-label', n ? `Alertes : ${n}` : 'Alertes : rien à signaler');
  b.onclick = ouvrirAlertes;
}

const unitaire = (o) => libelleUnitaire(o.pc ?? o.pu, o.pcUnite || o.uniteRef).split(' · ')[0];

function htmlRabais(x) {
  const o = x.offre, fmt = formatLisible(o.formatVendu || o.format || '');
  const reg = o.prixRegulier > (o.prixNum ?? 0) + 0.004 ? ` <s class="doux">${esc(argent(o.prixRegulier))}</s>` : '';
  const autre = x.suivante ? ` · ${esc(nomBanniere(x.suivante.banniere))} ${esc(unitaire(x.suivante))}` : '';
  return `<button type="button" class="al-carte" data-fiche="${esc(x.articleId)}" data-ligne="${esc(x.ligneId)}">
    <span class="al-h"><b>${esc(x.nom)}${fmt ? `, ${esc(fmt)}` : ''}</b><b class="al-px">${esc(texteOffre(o.offre))}${reg}</b></span>
    <span class="al-l">${logo(o.banniere)}<span class="al-fin">${esc(texteFin(x.jours, x.fin))}</span><span class="doux">${esc(unitaire(o))}${autre}</span></span>
  </button>`;
}

function htmlListe({ rappels, rabais }) {
  if (!rappels.length && !rabais.length) return '<div class="alerte vert"><b>✓ Rien à signaler</b><br>Aucun rappel sur tes achats, aucun rabais qui finit.</div>';
  const titre = (t, n) => `<div class="al-sect"><span>${t}</span><span>${n}</span></div>`;
  return (rappels.length ? titre('Rappel de produit', rappels.length) + rappels.map((r) => `<button type="button" class="al-carte rappel" data-rappel="${esc(r.id)}">
      <span class="al-h"><b>${esc([r.produit, r.marque].filter(Boolean).join(' ') || r.titre || 'Produit rappelé')}</b><span class="doux">Voir ›</span></span>
      <span class="al-raison">${esc(r.raison || r.probleme || '')}</span>
      ${r.achat?.date ? `<span class="doux">Acheté le ${esc(dateLongue(r.achat.date))}${r.achat.banniere ? `, ${esc(nomBanniere(r.achat.banniere))}` : ''}${r.achat.prix > 0 ? ` · ${esc(argent(r.achat.prix))}` : ''}</span>` : ''}
    </button>`).join('') : '')
    + (rabais.length ? titre('Rabais qui finissent', rabais.length) + rabais.map(htmlRabais).join('') : '');
}

function htmlRappel(r) {
  const vises = Array.isArray(r.produitsVises) ? r.produitsVises : [];
  const formats = [...new Set(vises.map((v) => v.format && (formatLisible(v.format) || v.format).replace(/\bml\b/gi, 'mL')).filter(Boolean))];
  const codes = [...new Set(vises.flatMap((v) => v.codes || []).filter(Boolean))];
  const cups = [...new Set(vises.map((v) => v.cup).filter(Boolean))];
  const lien = lienAvis(r.url);
  const ligne = (t, v) => (v ? `<dt>${t}</dt><dd>${esc(v)}</dd>` : '');
  return `<button type="button" class="btn sec" data-retour>← Alertes</button>
    <h3 class="al-titre">${esc([r.produit, r.marque].filter(Boolean).join(' ') || r.titre || '')}</h3>
    <div class="alerte rouge"><b>${esc(r.raison || r.probleme || 'Rappel')}</b>${r.quoiFaire ? `<br>${esc(r.quoiFaire)}` : ''}</div>
    <dl class="al-dl">${ligne('Ton achat', r.achat?.date ? `${dateLongue(r.achat.date)}${r.achat.banniere ? `, ${nomBanniere(r.achat.banniere)}` : ''}` : '')}
      ${ligne('Format visé', formats.join(', '))}${ligne('Ta fiche', formatLisible(r.formatFiche || ''))}${ligne('Code-barres visé', cups.join(', '))}${ligne('Rappel', dateLongue(r.dateRappel))}</dl>
    ${codes.length ? `<div class="al-sect"><span>Codes visés sur l'emballage</span></div><div class="al-codes">${codes.map((c) => `<span>${esc(c)}</span>`).join('')}</div>` : ''}
    <p class="doux">Agence canadienne d'inspection des aliments${r.avis ? `, avis ${esc(r.avis)}` : ''}.</p>
    ${lien ? `<a class="al-lien al-large" href="${esc(lien)}" target="_blank" rel="noopener noreferrer">Voir l'avis officiel</a>` : ''}
    <button type="button" class="btn al-large" data-regle="${esc(r.id)}">C'est réglé</button>`;
}

export function ouvrirAlertes() {
  const montrer = (c, rappelId) => {
    const a = alertesDuJour();
    const r = rappelId && a.rappels.find((x) => x.id === rappelId);
    c.innerHTML = r ? htmlRappel(r) : htmlListe(a);
    c.scrollTop = 0;
    $$('[data-rappel]', c).forEach((b) => b.onclick = () => montrer(c, b.dataset.rappel));
    $$('[data-fiche]', c).forEach((b) => b.onclick = () => { fermerModale(); ouvrirFiche(b.dataset.fiche, b.dataset.ligne); });
    const retour = $('[data-retour]', c); if (retour) retour.onclick = () => montrer(c);
    const regle = $('[data-regle]', c);
    if (regle) regle.onclick = () => {
      // « C'est réglé » : l'alerte est marquée lue dans la base ; elle ne revient pas, sur aucun appareil.
      S.maj((e) => { const x = (e.alertes || []).find((y) => y.id === regle.dataset.regle); if (x) x.lue = true; });
      montrer(c);
    };
  };
  ouvrirModale('Alertes', '', (c) => montrer(c));
}
