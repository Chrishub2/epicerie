// =====================================================================
// Complétion du nom de ville (champ « Ville ou code postal » de Secteurs, app et console).
// Liste locale (villes-qc.js, MAMH) : rien de ce qui est tapé ne quitte l'appareil.
// villesProposees : fonction pure, testée par tests/completion-ville.test.mjs.
// =====================================================================
import { VILLES_QC } from './villes-qc.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sansAccents = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const lettres = (s) => s.replace(/[^a-z]/g, '');
// « St- » / « Ste- » tapés comme abréviation (suivis d'un séparateur ou en fin de saisie) → « saint » / « sainte »
const developper = (s) => s.replace(/\b(ste?)(?=[-\s.']|$)/g, (m) => (m === 'ste' ? 'sainte' : 'saint'));

// Clés précalculées : le nom en lettres seules, et le nom à partir de chacun de ses mots
const INDEX = VILLES_QC.map(([nom, region], rang) => {
  const n = sansAccents(nom);
  const mots = [];
  n.replace(/(^|[-\s'’])([a-z])/g, (m, sep, c, pos) => { mots.push(lettres(n.slice(pos + sep.length))); return m; });
  return { nom, region, rang, cle: lettres(n), mots };
});

/** Saisie → villes proposées [{ nom, region }] : d'abord celles qui commencent par la saisie, puis celles dont un mot
 *  commence par la saisie ; dans chaque groupe, de la plus peuplée à la moins peuplée. Rien pour un code postal. */
export function villesProposees(saisie, max = 6) {
  const t = sansAccents(saisie).trim();
  if (/^[a-z]\d/.test(t) || /\d/.test(t)) return [];
  const q = [lettres(t), lettres(developper(t))].filter((x, i, a) => x && a.indexOf(x) === i);
  if (!q.length || q[0].length < 2) return [];
  const debut = [], mot = [];
  for (const v of INDEX) {
    if (q.some((x) => v.cle.startsWith(x))) debut.push(v);
    else if (q.some((x) => v.mots.some((m) => m.startsWith(x)))) mot.push(v);
    if (debut.length >= max) break;
  }
  return [...debut, ...mot].slice(0, max).map(({ nom, region }) => ({ nom, region }));
}

/**
 * Branche la complétion sur un champ. Les propositions s'affichent dans `zone` (sous le champ) ; toucher une ville
 * remplit le champ. Le clavier reste ouvert (le champ garde le focus). opts.classe : classe des boutons.
 */
export function brancherCompletionVille(input, zone, opts = {}) {
  const { max = 6, classe = 'btn sec' } = opts;
  let liste = [], muet = false;
  const vider = () => { liste = []; zone.innerHTML = ''; zone.hidden = true; };
  const afficher = () => {
    if (muet) { muet = false; vider(); return; }
    liste = villesProposees(input.value, max);
    if (!liste.length) { vider(); return; }
    zone.innerHTML = liste.map((v, i) => `<button type="button" class="${classe} ville-sugg" data-ville="${i}">${esc(v.nom)} <small>${esc(v.region)}</small></button>`).join('');
    zone.hidden = false;
  };
  const choisir = (b) => {
    const v = liste[Number(b?.dataset.ville)];
    if (!v || zone.hidden) return;
    input.value = v.nom;
    muet = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));   // les écouteurs de la page voient la nouvelle valeur
    vider();
  };
  input.addEventListener('input', afficher);
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') vider(); });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) vider(); }, 200));
  // Le champ garde le focus (sinon l'écran se redessine et la proposition disparaît sous le doigt)
  zone.addEventListener('mousedown', (e) => e.preventDefault());
  // iPhone : on choisit quand le doigt se lève sans avoir glissé (même principe que le sélecteur de produit, v167)
  let depart = null;
  zone.addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-ville]'); depart = b ? { b, x: e.clientX, y: e.clientY } : null; });
  zone.addEventListener('pointercancel', () => { depart = null; });
  zone.addEventListener('pointerup', (e) => {
    const d = depart; depart = null;
    if (d && e.pointerType !== 'mouse' && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 12) { e.preventDefault(); choisir(d.b); }
  });
  zone.addEventListener('click', (e) => { const b = e.target.closest('[data-ville]'); if (b) { e.preventDefault(); choisir(b); } });
  vider();
}
