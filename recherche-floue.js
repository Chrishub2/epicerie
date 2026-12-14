// =====================================================================
// Recherche tolérante et habitudes (v176, demande de Chris du 2026-12-13).
//
//  1) Fautes de frappe : « fromge » trouve « Fromage », « bananne » trouve « Banane ». Sert seulement quand la
//     recherche exacte ne trouve rien : les résultats sont alors présentés comme « proches ».
//  2) Mots dans le désordre ou séparés : « lait chocolat » trouve « Lait au chocolat ».
//  3) Habitudes : ce que tu mets souvent sur ta liste ou que tu achètes souvent remonte dans les propositions.
//
// Module pur (aucun accès à l'app) : testé par tests/recherche-floue.test.mjs.
// =====================================================================

const sansAcc = (t) => String(t || '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const mots = (t) => sansAcc(t).split(/[^a-z0-9]+/).filter(Boolean);

/** Nombre de fautes entre deux mots : lettre en trop, manquante, changée, ou deux lettres voisines inversées. */
export function distance(a, b) {
  const n = a.length, m = b.length;
  if (!n) return m;
  if (!m) return n;
  let avant = null, ligne = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cour = [i];
    for (let j = 1; j <= m; j++) {
      const cout = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(ligne[j] + 1, cour[j - 1] + 1, ligne[j - 1] + cout);
      if (avant && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, avant[j - 2] + 1);
      cour.push(v);
    }
    avant = ligne; ligne = cour;
  }
  return ligne[m];
}

/**
 * Un mot tapé ressemble-t-il au début d'un mot du nom ? 2 = c'est exactement son début, 1 = à une faute près
 * (deux fautes à partir de 8 lettres), 0 = non. La première lettre doit être la bonne, et il faut au moins
 * 4 lettres tapées pour tolérer une faute : en dessous, presque tout se ressemble.
 */
export function motProche(mot, tape) {
  if (!mot || !tape) return 0;
  if (mot.startsWith(tape)) return 2;
  if (tape.length < 4 || mot[0] !== tape[0]) return 0;
  const tolerance = tape.length >= 8 ? 2 : 1;
  for (const l of [tape.length, tape.length - 1, tape.length + 1]) {
    if (distance(mot.slice(0, l), tape) <= tolerance) return 1;
  }
  return 0;
}

/**
 * Pertinence « proche » d'un nom pour le texte tapé : chaque mot tapé (3 lettres et plus) doit ressembler au début
 * d'un mot du nom, dans n'importe quel ordre. 0,8 = tous les mots y sont sans faute ; 0,6 = avec au moins une faute ; 0 = non.
 * Toujours sous 1 : un résultat proche ne passe jamais devant un résultat exact.
 */
export function pertinenceApprox(nom, texte) {
  const duNom = mots(nom);
  let tapes = mots(texte);
  const longs = tapes.filter((t) => t.length >= 3);
  if (longs.length) tapes = longs;
  if (!duNom.length || !tapes.length) return 0;
  let faute = false;
  for (const t of tapes) {
    const m = Math.max(...duNom.map((d) => motProche(d, t)));
    if (!m) return 0;
    if (m === 1) faute = true;
  }
  return faute ? 0.6 : 0.8;
}

/**
 * Habitude pour un article : chaque ligne sur la liste compte 1 ; chaque achat compte 1 s'il date de moins de
 * 60 jours, 0,5 de moins de 180 jours, 0,25 au-delà (ou sans date). Les goûts changent : le récent pèse plus.
 */
export function poidsHabitude(articleId, liste, achats, aujourdhui) {
  const auj = Date.parse(aujourdhui);
  let w = (liste || []).filter((l) => l.articleId === articleId).length;
  for (const x of achats || []) {
    if (x.articleId !== articleId) continue;
    const jours = Number.isFinite(auj) && x.date ? (auj - Date.parse(x.date)) / 86_400_000 : NaN;
    w += jours < 60 ? 1 : jours < 180 ? 0.5 : 0.25;
  }
  return w;
}

/**
 * Coup de pouce au classement, de 0 à 1 : 1 fois → 0,25 ; 3 fois → 0,5 ; 7 fois → 0,75 ; 15 fois et plus → 1.
 * Plafonné à 1 : une habitude fait monter d'un cran (un « contient » habituel rejoint un « mot qui commence par »),
 * jamais plus, pour que ce qui correspond le mieux au texte reste en tête.
 */
export const bonusHabitude = (w) => Math.min(1, Math.log2(1 + Math.max(0, Number(w) || 0)) / 4);
