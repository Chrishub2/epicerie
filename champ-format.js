// =====================================================================
// Champ « Format » standard (v187) — le même dans la fiche du catalogue (app) et dans la page de révision.
//
//   htmlChampFormat(valeur, { attrs, unites })   le HTML du champ ; la valeur vit dans un <input type="hidden">
//                                                qui porte `attrs` (id="fFormat", data-champ="format"…) :
//                                                le code qui lisait l'ancien champ texte lit toujours `.value`.
//   brancherChampsFormat(racine, { unites, surNouvelleUnite })   une fois par conteneur (écoute déléguée).
//
// Nombre + liste d'unités ; « × paquet » (12 × 355 mL) ; « + poids » pour un produit compté (6 unités (375 g)).
// Un format qui n'est pas reconnu reste TEL QUEL dans un champ libre : rien n'est deviné.
// =====================================================================
import { listeUnites, lireFormat, ecrireFormat, uniteInconnue, nouvelleUnite } from './format-standard.js';

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nombre = (t) => { const n = Number(String(t ?? '').trim().replace(',', '.')); return n > 0 ? n : null; };
const ecrireNombre = (n) => (n > 0 ? String(Math.round(n * 1000) / 1000).replace('.', ',') : '');

const STYLE = `
.chf { display: grid; gap: 4px; min-width: 0; }
.chf-c { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.chf-c input, .chf-c select { width: auto; min-width: 0; margin: 0; }
.chf-c select { flex: 0 1 9em; min-width: 4.2em; }
.chf-c input[data-chf="qte"], .chf-c input[data-chf="poidsQ"] { width: 4.6em; text-align: right; }
.chf-c input[data-chf="paquet"] { width: 3.6em; text-align: right; }
.chf-c input[data-chf="libre"], .chf-c input[data-chf="mot"] { flex: 1 1 8em; }
.chf-c button { font: inherit; font-size: .88em; padding: .35em .65em; border-radius: 8px; border: 1px solid var(--ligne, #d9e0e7);
  background: var(--carte, #fff); color: var(--doux, #5d6b7a); cursor: pointer; width: auto; margin: 0; }
.chf-c button[aria-pressed="true"] { background: var(--texte, #1c2733); color: var(--carte, #fff); border-color: var(--texte, #1c2733); }
.chf-c button[data-chf-b="ajouter"] { background: var(--accent, #1f7a4d); border-color: var(--accent, #1f7a4d); color: #fff; }
.chf-c .chf-s { color: var(--doux, #5d6b7a); }
.chf-n { display: flex; flex-wrap: wrap; gap: 6px; flex-basis: 100%; }
.chf-r { font-size: .85em; color: var(--doux, #5d6b7a); min-height: 1.2em; }
.chf-r b { color: var(--texte, #1c2733); }
`;
function poserStyle() {
  if (typeof document === 'undefined' || document.getElementById('chf-style')) return;
  const s = document.createElement('style');
  s.id = 'chf-style'; s.textContent = STYLE;
  document.head.appendChild(s);
}

/** Unités offertes pour une valeur : la liste + l'unité de cette valeur si elle est hors liste (fiche d'un autre foyer). */
function unitesPour(valeur, enPlus) {
  const u = uniteInconnue(valeur, enPlus);
  return u ? [...enPlus, u] : enPlus;
}

/** État de départ d'un champ, d'après le texte enregistré. */
function etatDe(valeur, enPlus) {
  const brut = String(valeur || '').trim();
  const f = lireFormat(brut, enPlus);
  if (f) return { ...f, avecPaquet: !!f.paquet, avecPoids: !!f.poids, libre: null, nouvelle: false };
  return { paquet: null, qte: null, unite: 'g', poids: null, avecPaquet: false, avecPoids: false, libre: brut || null, nouvelle: false };
}

function htmlControles(e, enPlus) {
  if (e.libre != null) {
    return `<input data-chf="libre" value="${esc(e.libre)}" aria-label="Format (texte libre)">
      <button type="button" data-chf-b="standard" title="Remplacer par le champ standard">Champ standard</button>`;
  }
  const unites = listeUnites(enPlus);
  const mesure = !!unites.find((u) => u.id === e.unite)?.mesure;
  const options = (sel, seulementMesures) => unites.filter((u) => !seulementMesures || u.mesure)
    .map((u) => `<option value="${esc(u.id)}"${u.id === sel ? ' selected' : ''}>${esc(u.pl || u.id)}</option>`).join('')
    + (seulementMesures ? '' : '<option value="+">+ Nouvelle unité…</option>');
  return `${e.avecPaquet ? `<input data-chf="paquet" inputmode="numeric" value="${e.paquet ?? ''}" aria-label="Nombre d'items dans le paquet"><span class="chf-s">×</span>` : ''}
    <input data-chf="qte" inputmode="decimal" value="${ecrireNombre(e.qte)}" aria-label="Quantité">
    <select data-chf="unite" aria-label="Unité">${options(e.unite, false)}</select>
    ${e.avecPoids && !mesure ? `<span class="chf-s">(</span><input data-chf="poidsQ" inputmode="decimal" value="${ecrireNombre(e.poids?.qte)}" placeholder="poids" aria-label="Poids total"><select data-chf="poidsU" aria-label="Unité du poids">${options(e.poids?.unite || 'g', true)}</select><span class="chf-s">)</span>` : ''}
    <button type="button" data-chf-b="paquet" aria-pressed="${e.avecPaquet}">× paquet</button>
    ${mesure ? '' : `<button type="button" data-chf-b="poids" aria-pressed="${e.avecPoids}">+ poids</button>`}
    ${e.nouvelle ? `<span class="chf-n"><input data-chf="mot" placeholder="ex. capsules" aria-label="Nouvelle unité"><button type="button" data-chf-b="ajouter">Ajouter</button><button type="button" data-chf-b="annuler">Annuler</button></span>` : ''}`;
}

const texteDe = (e, enPlus) => (e.libre != null ? e.libre.trim() : ecrireFormat({ ...e, paquet: e.avecPaquet ? e.paquet : null, poids: e.avecPoids ? e.poids : null }, enPlus));
const htmlResultat = (e, texte) => (e.libre != null && texte ? 'Format non reconnu : gardé tel quel' : texte ? `Enregistré : <b>${esc(texte)}</b>` : '');

/**
 * HTML du champ.
 * @param valeur le format enregistré (« 2,4 kg »)
 * @param attrs  attributs du champ caché qui porte la valeur (ex. `id="fFormat"`)
 * @param unites unités ajoutées ({ id, pl })
 */
export function htmlChampFormat(valeur, { attrs = '', unites = [] } = {}) {
  const enPlus = unitesPour(valeur, unites);
  const e = etatDe(valeur, enPlus);
  const texte = texteDe(e, enPlus);
  return `<div class="chf" data-chf-racine data-chf-unite="${esc(e.unite)}"><input type="hidden" ${attrs} data-chf-valeur value="${esc(texte)}">
    <div class="chf-c">${htmlControles(e, enPlus)}</div><div class="chf-r">${htmlResultat(e, texte)}</div></div>`;
}

/** Relit l'état d'un champ dans ses contrôles (aucun état caché : la page peut être redessinée à tout moment). */
function lireControles(racine) {
  const v = (k) => racine.querySelector(`[data-chf="${k}"]`);
  const libre = v('libre');
  if (libre) return { paquet: null, qte: null, unite: 'g', poids: null, avecPaquet: false, avecPoids: false, libre: libre.value, nouvelle: false };
  const unite = v('unite').value;
  return { avecPaquet: !!v('paquet'), paquet: v('paquet') ? Math.floor(nombre(v('paquet').value) || 0) || null : null,
    qte: nombre(v('qte').value), unite: unite === '+' ? racine.dataset.chfUnite || 'g' : unite,
    avecPoids: !!v('poidsQ'), poids: v('poidsQ') ? { qte: nombre(v('poidsQ').value), unite: v('poidsU').value } : null,
    libre: null, nouvelle: !!v('mot') || unite === '+' };
}

/**
 * Branche tous les champs Format d'un conteneur (présents ou à venir).
 * @param unites           () → unités ajoutées ({ id, pl }) à offrir en plus de la liste de départ
 * @param surNouvelleUnite ({ id, pl }) → appelée quand une unité est ajoutée (peut être asynchrone)
 */
export function brancherChampsFormat(racine, { unites = () => [], surNouvelleUnite = null } = {}) {
  poserStyle();
  if (!racine || racine.dataset.chfBranche) return;
  racine.dataset.chfBranche = '1';
  const enPlusDe = (champ) => unitesPour(champ.querySelector('[data-chf-valeur]').value, [...unites(), ...(champ._chfUnites || [])]);
  const poser = (champ, e, redessiner) => {
    const enPlus = enPlusDe(champ);
    if (redessiner) champ.querySelector('.chf-c').innerHTML = htmlControles(e, enPlus);
    const texte = texteDe(e, enPlus);
    champ.querySelector('[data-chf-valeur]').value = texte;
    champ.querySelector('.chf-r').innerHTML = htmlResultat(e, texte);
    if (!e.nouvelle) champ.dataset.chfUnite = e.unite;
  };
  racine.addEventListener('input', (ev) => {
    const champ = ev.target.closest?.('[data-chf-racine]');
    if (!champ || !ev.target.dataset.chf || ev.target.dataset.chf === 'mot') return;
    poser(champ, lireControles(champ), false);
  });
  racine.addEventListener('change', (ev) => {
    const champ = ev.target.closest?.('[data-chf-racine]'), k = ev.target.dataset?.chf;
    if (!champ || !k) return;
    const e = lireControles(champ);
    if (k === 'libre') {                                   // un texte libre devenu lisible passe au champ standard
      const f = lireFormat(e.libre, enPlusDe(champ));
      if (f) { poser(champ, { ...f, avecPaquet: !!f.paquet, avecPoids: !!f.poids, libre: null, nouvelle: false }, true); return; }
    }
    if (k === 'unite' || k === 'poidsU') {
      poser(champ, e, true);
      if (e.nouvelle) champ.querySelector('[data-chf="mot"]')?.focus();
    }
  });
  racine.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.dataset?.chf === 'mot') { ev.preventDefault(); ev.target.closest('[data-chf-racine]').querySelector('[data-chf-b="ajouter"]').click(); }
  });
  racine.addEventListener('click', async (ev) => {
    const b = ev.target.closest?.('[data-chf-b]'), champ = b?.closest('[data-chf-racine]');
    if (!champ) return;
    ev.preventDefault();
    const e = lireControles(champ), quoi = b.dataset.chfB;
    if (quoi === 'standard') { poser(champ, { paquet: null, qte: null, unite: 'g', poids: null, avecPaquet: false, avecPoids: false, libre: null, nouvelle: false }, true); return; }
    if (quoi === 'paquet') { e.avecPaquet = !e.avecPaquet; e.paquet = e.avecPaquet ? e.paquet || null : null; }
    if (quoi === 'poids') { e.avecPoids = !e.avecPoids; e.poids = e.avecPoids ? e.poids || { qte: null, unite: 'g' } : null; }
    if (quoi === 'annuler') e.nouvelle = false;
    if (quoi === 'ajouter') {
      const mot = champ.querySelector('[data-chf="mot"]').value;
      const dans = listeUnites(enPlusDe(champ));
      const connue = lireFormat(`1 ${mot.trim()}`, enPlusDe(champ))?.unite;      // « Rouleaux », « un » : déjà dans la liste
      const u = connue ? dans.find((x) => x.id === connue) : nouvelleUnite(mot);
      if (!u) { champ.querySelector('[data-chf="mot"]').focus(); return; }
      if (!connue) {
        champ._chfUnites = [...(champ._chfUnites || []), u];
        try { await surNouvelleUnite?.(u); } catch { /* l'unité reste dans ce champ ; elle sera reproposée */ }
      }
      e.unite = u.id; e.nouvelle = false;
      if (dans.find((x) => x.id === u.id)?.mesure) { e.avecPoids = false; e.poids = null; }
    }
    poser(champ, e, true);
    // Une unité ajoutée s'offre aussitôt dans les autres champs de la page (leur saisie est relue, donc gardée)
    if (quoi === 'ajouter') for (const autre of racine.querySelectorAll('[data-chf-racine]')) if (autre !== champ && !autre.querySelector('[data-chf="mot"]')) poser(autre, lireControles(autre), true);
    if (quoi === 'paquet' && e.avecPaquet) champ.querySelector('[data-chf="paquet"]')?.focus();
    if (quoi === 'poids' && e.avecPoids) champ.querySelector('[data-chf="poidsQ"]')?.focus();
  });
}
