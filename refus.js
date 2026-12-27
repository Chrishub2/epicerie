// =====================================================================
// Éléments refusés par la base (v208) : dire lequel et pourquoi, en mots simples. Règles pures, sans écran.
// La base refuse une fiche quand elle créerait un doublon (db/garde-doublons.sql) ; sa raison commence par « Fiche refusée : ».
// =====================================================================
const NOMS_TYPES = { article: 'Fiche', prix: 'Prix', liste: 'Ligne de la liste', recette: 'Recette', magasin: 'Magasin', rayon: 'Rayon', recu: 'Reçu' };

/** [{ k, type, id, titre, raison, fiche }] : `fiche` = id de la fiche à ouvrir pour corriger (ou null). */
export function decrireRefus(refuses, articles = []) {
  return (refuses || []).map((r) => {
    const i = String(r.k || '').indexOf(':');
    const type = i > 0 ? r.k.slice(0, i) : '', id = i > 0 ? r.k.slice(i + 1) : String(r.k || '');
    const a = type === 'article' ? articles.find((x) => String(x.id) === id) : null;
    let raison = String(r.erreur || '').replace(/^Fiche refusée\s*:\s*/i, '').trim() || 'raison inconnue';
    raison = raison.charAt(0).toUpperCase() + raison.slice(1);
    const titre = a ? [a.marque, a.nom].filter(Boolean).join(' ') : `${NOMS_TYPES[type] || 'Élément'}${id ? ` ${id}` : ''}`;
    return { k: r.k, type, id, titre, raison, fiche: a ? a.id : null };
  });
}

/** Texte du bandeau : une fiche est nommée ; plusieurs éléments sont comptés. */
export function texteBandeauRefus(lignes) {
  if (!lignes.length) return '';
  if (lignes.length === 1) return `⚠ ${lignes[0].fiche ? `« ${lignes[0].titre} »` : lignes[0].titre} n'est pas enregistré dans la base · touche pour voir pourquoi`;
  return `⚠ ${lignes.length} éléments ne sont pas enregistrés dans la base · touche pour voir pourquoi`;
}
