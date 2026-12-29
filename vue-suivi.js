// =====================================================================
// Écran « Suivi » (v180, lot 6 ; v190 : points de fidélité et rabais à venir) : économies, rabais de la semaine sur la liste, rachats à prévoir,
// fraîcheur des prix par magasin, contrôle de 5 prix par semaine, prix qui ont bougé.
// Les calculs sont dans suivi.js (pur, testé) ; ici, seulement l'affichage.
// =====================================================================
import * as S from './store.js';
import { $$, esc, argent, nomBanniere, puce, offresArticle, toast, banniereActive } from './ui.js';
import { jourQuebec } from './couverture-circulaires.js';
import { estRabaisPrix } from './rabais.js';
import { aRacheter } from './plan.js';
import { formatLisible } from './normalise.js';
import { MIN_RABAIS, rabaisAVenir, textesCycle } from './cycles.js';
import { bilanPoints } from './points.js';
import { valeurPoints, unite as uniteProgramme } from './fidelite.js';
import { PROGRAMMES, BANNIERES_MAGASIN } from './demo-data.js';
import { FRAICHEUR_MAX_JOURS, CIBLE_CONTROLE, CONTROLE_PAR_SEMAINE, fraicheurBannieres, controleSemaine, bilanControles, economiesParMois, prixQuiOntBouge } from './suivi.js';

const jourCourt = (iso) => new Date(`${iso}T12:00`).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' });
const nomMois = (m) => { const t = new Date(`${m}-15T12:00`).toLocaleDateString('fr-CA', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
const nb = (v) => v.toLocaleString('fr-CA', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const signe = (x) => `${x > 0 ? '+' : '−'}${String(Math.abs(x)).replace('.', ',')} %`;
const unite = (u) => (u === 'kg' ? '$/kg' : u === 'l' ? '$/L' : '$/unité');
const carte = (titre, corps) => `<div class="carte"><h2>${titre}</h2>${corps}</div>`;

function htmlEconomies(e, auj) {
  const mois = economiesParMois(e.recus, e.achats, auj, 6);
  const total = mois.reduce((s, m) => s + m.reel, 0);
  const totalPoints = mois.reduce((s, m) => s + (m.points || 0), 0);   // v200 : points échangés, comptés une fois (jour de l'échange)
  const totalEstime = mois.reduce((s, m) => s + m.estime, 0);
  if (!(total > 0.004) && !(totalPoints > 0.004) && !(totalEstime > 0.004)) {
    return carte('💰 Économies', '<p class="doux">Rien à montrer pour l\'instant. Les économies viennent de tes reçus (Plus → Mes reçus) et des rabais prévus quand tu retires les articles achetés.</p>');
  }
  const parBan = new Map();
  for (const m of mois) for (const b of m.parBanniere) parBan.set(b.banniere, (parBan.get(b.banniere) || 0) + b.total);
  const bans = [...parBan.entries()].filter(([, t]) => t > 0.004).sort((a, b) => b[1] - a[1]);
  // En banque : solde imprimé le plus récent de chaque carte, jamais ajouté aux économies
  const banque = bilanPoints(e.recus, e.cartes).programmes.filter((p) => p.solde).map((p) => {
    const nom = PROGRAMMES[p.programme] || p.programme;
    if (uniteProgramme(p.programme) === 'argent') return `${esc(nom)} ${argent(p.solde.solde)} au ${esc(jourCourt(p.solde.date))}`;
    const v = valeurPoints(p.solde.solde, p.programme);
    return `${esc(nom)} ${p.solde.solde.toLocaleString('fr-CA')} pts${v != null ? ` (≈ ${argent(v)})` : ''} au ${esc(jourCourt(p.solde.date))}`;
  });
  const avecPoints = totalPoints > 0.004;
  return carte('💰 Économies, points compris', `<p style="margin:0 0 4px">6 derniers mois, d'après tes reçus : <b class="plan-vert" style="font-size:20px">−${argent(total + totalPoints)}</b></p>
    <div class="decomp-eco"><span>Rabais imprimés sur tes reçus</span><span>−${argent(total)}</span>
      <span>Payé avec tes points (échangés)</span><span>${avecPoints ? `−${argent(totalPoints)}` : '0,00 $'}</span>
      <span class="tot">Total, chaque dollar une fois</span><span class="tot">−${argent(total + totalPoints)}</span></div>
    ${banque.length ? `<div class="eco-banque">En banque, pas compté : ${banque.join(' · ')}</div>` : ''}
    ${totalEstime > 0.004 ? `<p class="doux" style="margin:6px 0 0">Environ −${argent(totalEstime)} de plus estimés (visites sans reçu), gardés à part.</p>` : ''}
    <div class="tableau-wrap"><table class="comp"><tr class="doux"><td>Mois</td><td>Rabais</td>${avecPoints ? '<td>En points</td>' : ''}<td>Reçus</td><td>Estimé sans reçu</td></tr>
    ${mois.map((m) => `<tr><td>${esc(nomMois(m.mois))}</td><td>${m.reel > 0.004 ? `<b>−${argent(m.reel)}</b>` : '—'}</td>${avecPoints ? `<td>${m.points > 0.004 ? `−${argent(m.points)}` : '—'}</td>` : ''}<td>${m.nRecus || '—'}</td><td class="doux">${m.estime > 0.004 ? `≈ −${argent(m.estime)}` : '—'}</td></tr>`).join('')}</table></div>
    ${bans.length ? `<p class="doux" style="margin-top:8px">Rabais par magasin : ${bans.map(([b, t]) => `${esc(nomBanniere(b))} −${argent(t)}`).join(' · ')}</p>` : ''}
    <p class="doux">Les rabais comptent le jour de l'achat ; les points, le jour où tu les échanges. Les points gagnés restent en banque tant que tu ne les échanges pas. Le « coût après points » de la Liste et de « Ton plan » n'entre jamais ici.</p>`);
}

function htmlRabaisListe(e) {
  const lignes = e.liste.filter((l) => !l.coche).map((l) => {
    const a = e.articles.find((x) => x.id === l.articleId);
    if (!a) return null;
    const o = offresArticle(a).filter((x) => x.etat === 'courant' && x.pu != null && estRabaisPrix(x)).sort((x, y) => x.pu - y.pu)[0];
    return o ? { a, o } : null;
  }).filter(Boolean).sort((x, y) => (y.o.economie || 0) - (x.o.economie || 0));
  const nListe = e.liste.filter((l) => !l.coche).length;
  if (!lignes.length) return carte('🏷️ Cette semaine sur ta liste', `<p class="doux">Aucun rabais en cours sur les ${nListe} article${nListe > 1 ? 's' : ''} de ta liste.</p>`);
  const total = lignes.reduce((s, x) => s + (x.o.economie || 0), 0);
  return carte('🏷️ Cette semaine sur ta liste', `<p style="margin:0 0 8px"><b>${lignes.length}</b> article${lignes.length > 1 ? 's' : ''} sur ${nListe} en rabais${total > 0.004 ? ` · jusqu'à <b class="plan-vert">−${argent(total)}</b> sur le prix régulier` : ''}</p>
    ${lignes.slice(0, 15).map(({ a, o }) => `<div class="rang" style="padding:6px 0;border-bottom:1px solid var(--ligne)">
      <span class="grandir" style="min-width:0"><b>${esc(a.nom)}</b><div class="doux">${puce(o.banniere)}${esc(nomBanniere(o.banniere))}${o.fin ? ` · jusqu'au ${esc(jourCourt(String(o.fin).slice(0, 10)))}` : ''}${o.produitOffre ? ` · ${esc(o.produitOffre)}` : ''}</div></span>
      <span style="text-align:right"><b>${esc(typeof o.offre === 'number' ? argent(o.offre) : String(o.offre ?? ''))}</b>${o.economie > 0.004 ? `<div class="plan-vert" style="font-size:12px">−${argent(o.economie)}</div>` : ''}</span></div>`).join('')}
    ${lignes.length > 15 ? `<p class="doux">… et ${lignes.length - 15} autre${lignes.length - 15 > 1 ? 's' : ''}.</p>` : ''}
    <p class="doux">Le meilleur rabais en cours pour chaque article, tous magasins confondus. L'onglet Comparer dit où aller.</p>`);
}

/** v190 — Rabais annoncés (fait) ou probables (hypothèse avec n) dans les 14 jours, magasins suivis, produits sans rabais en cours. */
function htmlRabaisAVenir(e, auj) {
  const suivis = new Set(BANNIERES_MAGASIN.filter((b) => banniereActive(b)));
  const surListe = new Set(e.liste.filter((l) => !l.coche).map((l) => l.articleId));
  const rs = rabaisAVenir(e.articles, e.prix, auj, { horizon: 14, bannieres: suivis })
    .sort((x, y) => surListe.has(y.articleId) - surListe.has(x.articleId) || x.repere.date.localeCompare(y.repere.date));
  if (!rs.length) return carte('🔮 Rabais à venir', `<p class="doux">Rien d'annoncé ni de probable dans les 14 prochains jours. Il faut au moins ${MIN_RABAIS} rabais observés d'un produit dans un même magasin pour estimer son cycle.</p>`);
  return carte('🔮 Rabais à venir', `${rs.slice(0, 15).map((x) => {
    const c = x.cycles.find((k) => k.banniere === x.repere.banniere), t = textesCycle(c);
    const j = Math.round((Date.parse(`${x.repere.date}T12:00:00Z`) - Date.parse(`${auj}T12:00:00Z`)) / 864e5);
    return `<div class="rang" style="padding:6px 0;border-bottom:1px solid var(--ligne)"><span class="grandir" style="min-width:0"><b>${esc(x.nom)}</b>${surListe.has(x.articleId) ? ' <span class="pastille">sur ta liste</span>' : ''}
      <div class="doux">${puce(x.repere.banniere)}${esc(nomBanniere(x.repere.banniere))} · ${esc(t.rythme)} · ${esc(t.preuve)}</div></span>
      <span class="pastille ${x.repere.type === 'annonce' ? 'vert' : ''}">${x.repere.type === 'annonce' ? 'annoncé' : 'probable'} ${j <= 0 ? 'ces jours-ci' : `le ${esc(jourCourt(x.repere.date))}`}</span></div>`;
  }).join('')}${rs.length > 15 ? `<p class="doux">… et ${rs.length - 15} autre${rs.length - 15 > 1 ? 's' : ''}.</p>` : ''}
    <p class="doux">« Annoncé » = déjà dans une circulaire lue. « Probable » = hypothèse tirée des rabais passés, pas une certitude ; une circulaire non lue allonge l'écart mesuré. Le détail est dans la fiche de chaque produit (Historique des prix).</p>`);
}

/** v190 — Points de fidélité d'après les reçus : par carte et par magasin, achats, points gagnés et argent payé en points. */
function htmlPoints(e) {
  const b = bilanPoints(e.recus, e.cartes);
  if (!b.lignes.length) return carte('💳 Points de fidélité', '<p class="doux">Aucun reçu avec un programme de fidélité imprimé pour l\'instant. Les points viennent de tes reçus (Plus → Mes reçus).</p>');
  const pts = (n) => (n ? n.toLocaleString('fr-CA') : '—');
  const parProg = b.programmes.map((p) => {
    const lignes = b.lignes.filter((l) => l.programme === p.programme);
    return `<p style="margin:8px 0 4px"><b>${esc(PROGRAMMES[p.programme] || p.programme)}</b>${p.carteId ? '' : ' <span class="doux">· carte pas encore dans l\'app</span>'}</p>
    <div class="tableau-wrap"><table class="comp"><tr class="doux"><td>Magasin</td><td>Reçus</td><td>Achats</td><td>Points gagnés</td><td>Payé en points</td></tr>
    ${lignes.map((l) => `<tr><td>${puce(l.banniere)}${esc(nomBanniere(l.banniere))}</td><td>${l.nRecus}</td><td>${argent(l.achats)}</td><td>${pts(l.pointsGagnes)}</td>
      <td>${l.argentEchange > 0.004 ? `<b class="plan-vert">−${argent(l.argentEchange)}</b> <span class="doux">(${pts(l.pointsEchanges)} pts)</span>` : l.pointsEchanges ? `${pts(l.pointsEchanges)} pts` : '—'}</td></tr>`).join('')}</table></div>
    <p class="doux" style="margin:4px 0 0">${[p.solde ? `Solde imprimé : ${pts(p.solde.solde)} points au ${esc(jourCourt(p.solde.date))}` : '',
      p.valeurPoint ? `valeur constatée : 1 000 points = ${argent(p.valeurPoint * 1000)}` : 'valeur du point pas encore constatée (aucun échange lu)'].filter(Boolean).join(' · ')}</p>`;
  }).join('');
  return carte('💳 Points de fidélité', `<p style="margin:0 0 4px">Payé avec tes points : <b class="plan-vert" style="font-size:20px">${b.argentEchange > 0.004 ? `−${argent(b.argentEchange)}` : '0,00 $'}</b>
    <span class="doux">d'après tes reçus${b.depuis ? `, du ${esc(jourCourt(b.depuis))} au ${esc(jourCourt(b.jusqua))}` : ''}</span></p>${parProg}
    <p class="doux">Déjà dans « Économies, points compris » ci-dessus, une seule fois. « Achats » = payé de ta poche + payé en points. Seulement ce qui est imprimé sur tes reçus : le montant en dollars de chaque échange, jamais une valeur supposée du point. « Points gagnés » dépend de ce que le reçu affiche.</p>`);
}

function htmlRachats(e, auj) {
  const rs = aRacheter(e.recus, e.liste, auj, { achats: e.achats, horizon: 7 })
    .map((x) => ({ ...x, a: e.articles.find((a) => a.id === x.articleId) })).filter((x) => x.a);
  if (!rs.length) return carte('🔁 À racheter bientôt', '<p class="doux">Rien à prévoir dans les 7 prochains jours. Il faut au moins 3 achats d\'un produit (reçus ou « Retirer les achetés ») pour estimer son rythme.</p>');
  return carte('🔁 À racheter bientôt', `${rs.slice(0, 12).map((x) => {
    const j = Math.round((Date.parse(`${x.prochain}T12:00:00Z`) - Date.parse(`${auj}T12:00:00Z`)) / 864e5);
    return `<div class="rang" style="padding:6px 0;border-bottom:1px solid var(--ligne)"><span class="grandir"><b>${esc(x.a.nom)}</b>
      <div class="doux">environ tous les ${x.intervalle} jours · dernier achat le ${esc(jourCourt(x.dernier))} · n = ${x.n} achats</div></span>
      <span class="pastille ${j <= 0 ? 'ambre' : ''}">${j < 0 ? `prévu il y a ${-j} j` : j === 0 ? 'aujourd\'hui' : `dans ${j} j`}</span></div>`;
  }).join('')}
    <p class="doux">Hypothèse tirée de tes achats passés (écart habituel entre deux achats), pas une certitude. Produits absents de ta liste seulement.</p>`);
}

function htmlFraicheur(e, auj) {
  const f = fraicheurBannieres(e.prix, auj);
  if (!f.length) return carte('⏱️ Fraîcheur des prix', '<p class="doux">Aucun prix daté pour l\'instant.</p>');
  const retard = f.filter((x) => x.enRetard);
  return carte('⏱️ Fraîcheur des prix', `<p style="margin:0 0 8px">${retard.length
    ? `<span class="pastille rouge">⚠ ${retard.length} magasin${retard.length > 1 ? 's' : ''} en retard</span> ${retard.map((x) => esc(nomBanniere(x.banniere))).join(', ')}`
    : `<span class="pastille vert">✓ tous à jour</span> chaque magasin a un prix de ${FRAICHEUR_MAX_JOURS} jours ou moins`}</p>
    <div class="tableau-wrap"><table class="comp"><tr class="doux"><td>Magasin</td><td>Dernier relevé</td><td>Âge</td><td>Prix des ${FRAICHEUR_MAX_JOURS} derniers jours</td></tr>
    ${f.map((x) => `<tr><td>${puce(x.banniere)}${esc(nomBanniere(x.banniere))}</td><td>${esc(jourCourt(x.dernier))}</td>
      <td>${x.enRetard ? `<span class="pastille rouge">${x.age} j</span>` : `${x.age} j`}</td><td>${x.recents}</td></tr>`).join('')}</table></div>
    <p class="doux">En retard = aucun prix relevé depuis plus de ${FRAICHEUR_MAX_JOURS} jours (circulaire non chargée, ou prix en ligne non rafraîchis).</p>`);
}

function htmlControle(e, auj) {
  const c = controleSemaine(e.prix, e.articles, e.controles, auj);
  const tout = bilanControles(e.controles, auj), recent = bilanControles(e.controles, auj, 4);
  const nomDe = (id) => e.articles.find((a) => a.id === id)?.nom || 'Produit retiré';
  const fait = (x) => `<div class="rang" style="padding:6px 0;border-bottom:1px solid var(--ligne)"><span class="grandir" style="min-width:0"><b>${esc(x.nom || nomDe(x.articleId))}</b>
    <div class="doux">${puce(x.banniere)}${esc(nomBanniere(x.banniere))} · attendu ${esc(x.attendu || '')}${x.prixVu ? ` · vu ${esc(x.prixVu)}` : ''}</div></span>
    <span class="pastille ${x.verdict === 'exact' ? 'vert' : 'rouge'}">${x.verdict === 'exact' ? '✓ exact' : '✗ différent'}</span>
    <button class="btn sec" data-ctl-annuler="${esc(x.id)}" title="Annuler cette réponse" aria-label="Annuler cette réponse" style="padding:4px 8px">↺</button></div>`;
  // v215 : le produit tel que le magasin le nomme, son format, d'où vient le prix et jusqu'à quand ; la fiche en dessous
  const origine = (p) => (p.source === 'circulaire' ? `circulaire${p.fin ? `, jusqu'au ${jourCourt(p.fin)}` : ''}`
    : p.source === 'recu' ? `ton reçu${p.observeLe ? ` du ${jourCourt(p.observeLe)}` : ''}`
    : `prix en ligne${p.observeLe ? `, vu le ${jourCourt(p.observeLe)}` : ''}${p.fin ? `, jusqu'au ${jourCourt(p.fin)}` : ''}`);
  const page = (p) => { const u = String(p.lienMarchand || ''); return /^https:\/\//.test(u) ? ` · <a href="${esc(u)}" target="_blank" rel="noopener noreferrer">voir la page</a>` : ''; };
  const aFaire = (p) => { const fiche = nomDe(p.articleId), nom = String(p.nomProduit || '').trim(); return `<div style="padding:8px 0;border-bottom:1px solid var(--ligne)">
    <b>${esc(nom || fiche)}</b>${p.format ? ` <span class="doux">· ${esc(formatLisible(p.format) || p.format)}</span>` : ''}
    <div class="doux">${puce(p.banniere)}${esc(nomBanniere(p.banniere))} · <b>${esc(typeof p.offre === 'number' ? argent(p.offre) : String(p.offre ?? ''))}</b>${estRabaisPrix(p) ? ' · rabais' : ''} · ${esc(origine(p))}${page(p)}</div>
    ${nom ? `<div class="doux">Ta fiche : ${esc(fiche)}</div>` : ''}
    <div class="rang" style="gap:8px;margin-top:6px"><button class="btn" data-ctl="${esc(p.id)}" data-v="exact" style="padding:4px 10px">✓ Exact</button>
    <button class="btn sec" data-ctl="${esc(p.id)}" data-v="inexact" style="padding:4px 10px">✗ Différent</button></div></div>`; };
  const etat = (b, lib) => (b.n ? `${lib} : <b>${b.exacts} exacts sur ${b.n}</b> (${String(b.pct).replace('.', ',')} %) <span class="pastille ${b.pct >= CIBLE_CONTROLE ? 'vert' : 'ambre'}">cible ${CIBLE_CONTROLE} %</span>` : '');
  return carte('✅ Contrôle de la semaine', `<p class="doux" style="margin:0 0 6px">${CONTROLE_PAR_SEMAINE} prix tirés au hasard chaque semaine (semaine du ${esc(jourCourt(c.semaine))}). En magasin ou sur le site du magasin, dis si le prix affiché est le bon.</p>
    ${c.faits.map(fait).join('')}${c.aFaire.map(aFaire).join('')}
    ${!c.faits.length && !c.aFaire.length ? '<p class="doux">Aucun prix courant à contrôler.</p>' : ''}
    ${recent.n ? `<p style="margin-top:8px">${etat(recent, '4 dernières semaines')}${tout.n > recent.n ? `<br><span class="doux">${etat(tout, 'Depuis le début')}</span>` : ''}</p>` : ''}
    ${recent.n && recent.n < 20 ? `<p class="doux">Avec ${recent.n} contrôle${recent.n > 1 ? 's' : ''}, ce pourcentage reste fragile : il en faut une vingtaine pour s'y fier.</p>` : ''}`);
}

function htmlBouge(e, auj) {
  const depuis = new Date(Date.parse(`${auj}T12:00:00Z`) - 90 * 864e5).toISOString().slice(0, 10);
  const cs = prixQuiOntBouge(e.articles, e.prix, depuis);
  if (!cs.length) return carte('📈 Prix qui ont bougé', '<p class="doux">Aucun changement de prix régulier ni de format repéré depuis 90 jours dans tes relevés. Il faut deux relevés au prix régulier d\'un même produit dans le même magasin.</p>');
  const n = (t) => cs.filter((c) => c.type === t).length;
  const ligne = (c) => {
    const prix = `${nb(c.avant)} → ${nb(c.apres)} ${unite(c.uniteRef)} (${signe(c.pct)})`;
    const tete = c.type === 'format' ? `📦 ${esc(formatLisible(c.formatAvant) || c.formatAvant)} → ${esc(formatLisible(c.formatApres) || c.formatApres)}${c.reduflation ? ' <span class="pastille rouge">réduflation</span>' : ''}`
      : c.type === 'hausse' ? '<span style="color:var(--rouge)">▲ hausse</span>' : '<span style="color:var(--vert)">▼ baisse</span>';
    return `<div style="padding:6px 0;border-bottom:1px solid var(--ligne)"><b>${esc(c.nom)}</b> · ${esc(nomBanniere(c.banniere))} · ${tete}
      <div class="doux">${prix} · entre le ${esc(jourCourt(c.de))} et le ${esc(jourCourt(c.a))}</div></div>`;
  };
  return carte('📈 Prix qui ont bougé', `<p style="margin:0 0 6px">Depuis 90 jours : <b>${n('hausse')}</b> hausse${n('hausse') > 1 ? 's' : ''} · <b>${n('baisse')}</b> baisse${n('baisse') > 1 ? 's' : ''} · <b>${n('format')}</b> changement${n('format') > 1 ? 's' : ''} de format</p>
    ${cs.slice(0, 25).map(ligne).join('')}${cs.length > 25 ? `<p class="doux">… et ${cs.length - 25} plus ancien${cs.length - 25 > 1 ? 's' : ''}.</p>` : ''}
    <p class="doux">Prix régulier seulement, magasin par magasin, d'après les relevés gardés dans l'app. Le détail est dans la fiche de chaque produit (Historique des prix).</p>`);
}

/** Écran Suivi. `entete` = bouton Retour (HTML) fourni par plus.js ; `brancher` rebranche ce bouton après chaque rendu. */
export function vueSuivi(v, entete, brancher) {
  const e = S.get();
  const auj = jourQuebec();
  v.innerHTML = entete + htmlEconomies(e, auj) + htmlPoints(e) + htmlRabaisListe(e) + htmlRabaisAVenir(e, auj) + htmlRachats(e, auj) + htmlFraicheur(e, auj) + htmlControle(e, auj) + htmlBouge(e, auj);
  brancher(v);
  $$('[data-ctl]', v).forEach((b) => b.onclick = () => {
    const p = S.get().prix.find((x) => x.id === b.dataset.ctl);
    if (!p) return;
    const verdict = b.dataset.v;
    let prixVu = '';
    if (verdict === 'inexact') {
      const r = prompt('Quel prix as-tu vu ? (facultatif)', '');
      if (r === null) return;
      prixVu = r.trim().slice(0, 40);
    }
    const a = S.get().articles.find((x) => x.id === p.articleId);
    S.maj((x) => { (x.controles ||= []).push({ id: S.uid('ct'), semaine: controleSemaine([], [], [], auj).semaine, date: auj, prixId: p.id, articleId: p.articleId, nom: [String(p.nomProduit || '').trim() || a?.nom || '', formatLisible(p.format || '') || p.format || ''].filter(Boolean).join(', '),
      banniere: p.banniere, attendu: typeof p.offre === 'number' ? argent(p.offre) : String(p.offre ?? ''), source: p.source || '', verdict, prixVu, creeLe: new Date().toISOString() }); });
    toast(verdict === 'exact' ? 'Noté : prix exact' : 'Noté : prix différent');
    vueSuivi(v, entete, brancher);
  });
  $$('[data-ctl-annuler]', v).forEach((b) => b.onclick = () => {
    S.maj((x) => { x.controles = (x.controles || []).filter((c) => c.id !== b.dataset.ctlAnnuler); });
    vueSuivi(v, entete, brancher);
  });
}
