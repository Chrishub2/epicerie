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
