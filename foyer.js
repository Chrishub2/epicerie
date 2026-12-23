// Foyer et compte : fonctions pures (sans réseau), testées dans tests/foyer.test.mjs.
// v201 — préparation de l'app pour la famille (journal/PLAN-famille-nuit.md).

/**
 * Choisit le foyer d'un compte parmi ses adhésions (lignes de « membres » avec leur foyer).
 * Avant : « limit(1) » sans ordre → foyer imprévisible si le compte est dans deux foyers
 * (ex. un membre qui s'est créé un foyer par erreur, puis a joint celui de la famille).
 * Règle : le foyer déjà retenu sur ce téléphone s'il en fait encore partie, sinon le plus ancien.
 * @param {{ foyer_id: string, nom_affiche: string, foyers: { id: string, nom: string, code_invitation: string, cree_le?: string } }[]} adhesions
 * @param {string|undefined} foyerRetenu identifiant mémorisé sur le téléphone
 * @returns {object|null} l'adhésion choisie
 */
export function choisirAdhesion(adhesions, foyerRetenu) {
  const valides = (adhesions || []).filter((a) => a?.foyers?.id);
  if (!valides.length) return null;
  const retenue = foyerRetenu && valides.find((a) => a.foyers.id === foyerRetenu);
  if (retenue) return retenue;
  const temps = (a) => { const t = Date.parse(a.foyers.cree_le || ''); return Number.isFinite(t) ? t : Infinity; };
  return [...valides].sort((a, b) => temps(a) - temps(b) || String(a.foyers.id).localeCompare(String(b.foyers.id)))[0];
}

/**
 * v204 — Foyer à retenir au démarrage. La lecture des adhésions peut être refusée (limite de téléchargement du jour,
 * réseau) : ce n'est PAS « aucun foyer ». Incident du 2026-12-19 : l'app proposait alors de créer un foyer.
 * @param {{ adhesions: object[]|null, erreur: object|null, foyerRetenu?: string, foyerConnu?: object|null }} p
 *   foyerRetenu : identifiant du foyer suivi par ce téléphone ; foyerConnu : sa dernière copie lue ({ id, nom, code_invitation }).
 * @returns {{ etat: 'foyer'|'aucun'|'illisible', foyer?: object, adhesion?: object, deMemoire?: boolean }}
 */
export function foyerAuDemarrage({ adhesions, erreur, foyerRetenu, foyerConnu }) {
  if (erreur || !Array.isArray(adhesions)) {
    if (foyerConnu?.id && foyerConnu.id === foyerRetenu) return { etat: 'foyer', foyer: foyerConnu, deMemoire: true };
    return { etat: 'illisible' };
  }
  const adhesion = choisirAdhesion(adhesions, foyerRetenu);
  return adhesion ? { etat: 'foyer', foyer: adhesion.foyers, adhesion, deMemoire: false } : { etat: 'aucun' };
}

/** Message d'erreur de connexion ou d'inscription, en français simple. */
export function messageCompte(err) {
  const m = err?.message || String(err ?? '');
  // Refus du déclencheur « inscription_sur_invitation » (db/invitations.sql) : le serveur d'authentification
  // le renvoie comme une erreur de base générale.
  if (/invitation seulement|Database error saving new user/i.test(m)) return 'Ce courriel n\'est pas encore invité : demande à la personne qui t\'a invité de l\'ajouter, puis réessaie';
  if (/Invalid login credentials/i.test(m)) return 'Courriel ou mot de passe incorrect';
  if (/Email not confirmed/i.test(m)) return 'Confirme d\'abord ton courriel : clique le lien reçu, puis reconnecte-toi';
  if (/already registered|already exists/i.test(m)) return 'Ce courriel a déjà un compte : touche « Me connecter »';
  if (/Password should be|weak/i.test(m)) return 'Mot de passe trop court ou trop simple (8 caractères ou plus)';
  if (/rate limit|too many/i.test(m)) return 'Trop de courriels envoyés : réessaie dans une heure';
  if (/Code d'invitation invalide/i.test(m)) return 'Code du foyer introuvable : vérifie les lettres et les chiffres';
  return m;
}

// ---------------------------------------------------------------------
// v202 — Mode membre (maquette journal/maquettes/famille-v1.html, accord de Chris 16 déc. ; choix 2-B et 4-A).
// Un membre de la famille voit une app simplifiée : Liste, Comparer, Recettes, et dans Plus seulement
// Suivi, Mes reçus et Mon foyer. Affichage seulement : rien n'est verrouillé ni effacé en base.
// Réglage propre à ce téléphone (localStorage) : '1' = mode membre, '0' = app complète, absent = pas encore décidé.
// ---------------------------------------------------------------------
export const PREF_MODE_MEMBRE = 'mode.membre';
export const SECTIONS_MEMBRE = ['suivi', 'recus', 'foyer'];   // dans cet ordre, comme la maquette
export const ONGLETS_CACHES_MEMBRE = ['magasins'];

/** Lit le réglage du téléphone : true, false ou null (jamais décidé). */
export function lireModeMembre(stockage = globalThis.localStorage) {
  try { const v = stockage?.getItem(PREF_MODE_MEMBRE); return v === '1' ? true : v === '0' ? false : null; } catch { return null; }
}

/** Écrit le réglage et prévient l'app pour qu'elle se redessine. */
export function ecrireModeMembre(actif, stockage = globalThis.localStorage) {
  try { stockage?.setItem(PREF_MODE_MEMBRE, actif ? '1' : '0'); } catch { /* navigation privée */ }
  try { globalThis.document?.dispatchEvent(new Event('mode-membre')); } catch { /* hors navigateur */ }
}

/** Vrai si ce téléphone affiche l'app simplifiée. */
export function estModeMembre(stockage = globalThis.localStorage) {
  return lireModeMembre(stockage) === true;
}

/**
 * Décision par défaut, seulement quand le téléphone n'a encore rien décidé (réglage absent) :
 * un compte qui n'est pas l'administrateur, dans un foyer d'au moins 2 membres, passe en mode membre
 * (cas d'un membre qui réinstalle l'app : il retrouve son foyer sans repasser par « Joindre »).
 * @returns {boolean|null} la valeur à écrire, ou null pour ne rien changer
 */
export function modeMembreParDefaut({ reglage, admin, nbMembres }) {
  if (reglage !== null && reglage !== undefined) return null;
  if (admin === true) return false;
  return nbMembres >= 2 ? true : null;
}

/** Entrées du menu Plus à montrer : toutes, ou celles du mode membre dans l'ordre de la maquette. */
export function filtrerMenuPlus(menu, membre) {
  if (!membre) return menu;
  return SECTIONS_MEMBRE.map((k) => menu.find((m) => m[0] === k)).filter(Boolean);
}
