// =====================================================================
// Partage entre les téléphones du foyer (Supabase)
// - Connexion par courriel : code à 6 chiffres (fiable dans l'app installée) ou lien.
// - Foyer : créer, ou joindre avec un code d'invitation.
// - Synchronisation élément par élément (articles, liste, prix…) dans la table
//   `objets`, en temps réel. Le plus récent gagne, élément par élément.
// - Photos sauvegardées dans le stockage privé du foyer ; possibilité de les retirer
//   du téléphone (elles sont retéléchargées au besoin).
// Sans connexion ou sans réseau, l'app fonctionne comme avant ; tout est envoyé au retour.
// =====================================================================
import * as S from './store.js';
import { toast } from './ui.js';
import { SUPABASE_URL, SUPABASE_CLE_PUBLIQUE, SUPABASE_JS } from './config.js';
import { fetchPlafonne, plafondAtteint } from './plafond-trafic.js';
import { versionActuelle } from './maj.js';
import { envoyerParPaquets, lireParPaquets, filtreApres, clePrix, SOURCES_RAFRAICHIES, fusionner3 } from './envoi.js';
import * as Commun from './commun.js';
import { foyerAuDemarrage, lireModeMembre, ecrireModeMembre, modeMembreParDefaut } from './foyer.js';

// type d'objet en base → collection de l'état local
const COLLECTIONS = {
  article: 'articles', liste: 'liste', prix: 'prix', magasin: 'magasins', rayon: 'rayons',
  recette: 'recettes', livre: 'livres', carte: 'cartes', point: 'points', rabais: 'rabaisPerso',
  photo: 'photos', recu: 'recus', releve: 'releves', cp: 'codesPostaux', alerte: 'alertes',
  banniere: 'bannieres',   // registre de bannières (extension Flipp 1.5), lu seulement
  achat: 'achats',         // v152 : historique des achats (une ligne par article retiré après une visite), ajout seulement
  controle: 'controles',   // v180 : contrôle hebdomadaire de 5 prix (exact ou différent)
  lecon: 'lecons',         // v159 : corrections de noms d'ingrédients, redonnées à l'IA des recettes
  recherche: 'recherches', // demandes de recherche chez les bannières (extension 1.13 : l'ordinateur y écrit les résultats)
  offreperso: 'offresPerso', // v199 : offres de points lues sur des captures de l'app du magasin (privées au foyer)
};
const cleDe = (type, o) => (type === 'cp' ? o.code : o.id);
// Réglages partagés du foyer (un seul objet)
const REGLAGES = ['ordreRayons', 'rayonsJoints', 'optim', 'versionAppMin'];
// v147 (leçon du 2026-11-23) : avant une correction de données, Claude met `versionAppMin` (ex. « v147 ») dans les
// réglages du foyer ; une fenêtre plus vieille arrête d'envoyer au lieu de réécrire la correction 2 s plus tard.
const numeroVersion = (v) => Number(String(v || '').match(/(\d+)/)?.[1] || 0);
async function versionTropVieille() {
  const min = numeroVersion(S.get().versionAppMin);
  if (!min) return false;
  const ici = numeroVersion(await versionActuelle().catch(() => null));
  return ici > 0 && ici < min;   // version inconnue (aperçu sans service worker) : pas bloquée
}
const META = 'epicerie-sync';
// v147 (C2) : objets que les 2 téléphones modifient souvent ; on garde leur dernière version commune
// (meta.bases) pour fusionner champ par champ au lieu d'écraser. Pas les prix (ajout seulement, trop nombreux).
const TYPES_FUSION = new Set(['liste', 'article', 'recette', 'magasin', 'rayon', 'rabais', 'carte', 'cp']);
const copie = (o) => JSON.parse(JSON.stringify(o));
function retenirVersion(k, version) {
  meta.versions ||= {};
  if (version == null) delete meta.versions[k]; else meta.versions[k] = version;
}
function retenirBase(k, type, data) {
  if (!TYPES_FUSION.has(type)) return;
  meta.bases ||= {};
  if (data == null) delete meta.bases[k]; else meta.bases[k] = copie(data);
} // { foyerId, empreintes: { 'type:id': empreinte courte du json } }

/** Empreinte courte d'un texte (cyrb53 + longueur). v133 : remplace la copie complète de chaque objet,
 *  qui doublait les données dans la mémoire du navigateur et la remplissait (« Mémoire du téléphone pleine », 23 nov. 2026). */
export function empreinte(txt) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < txt.length; i++) { const c = txt.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${txt.length.toString(36)}.${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}
/** Anciennes empreintes (json complet) → empreintes courtes, sans rien renvoyer à la base. */
function compacterEmpreintes(m) {
  let change = false;
  for (const [k, v] of Object.entries(m.empreintes || {})) if (typeof v === 'string' && /^[[{"]/.test(v)) { m.empreintes[k] = empreinte(v); change = true; }
  return change;
}

let sb = null;          // client Supabase
let session = null;
let foyer = null;       // { id, nom, code_invitation }
let membres = [];
let canal = null;
let minuterie = null;
let enEnvoi = false;
let meta = lireMeta();
if (compacterEmpreintes(meta)) ecrireMeta();
const ecouteurs = new Set();

function lireMeta() { try { return JSON.parse(localStorage.getItem(META)) || { empreintes: {} }; } catch { return { empreintes: {} }; } }
function ecrireMeta() { try { localStorage.setItem(META, JSON.stringify(meta)); } catch { /* plein */ } }
function signaler() { ecouteurs.forEach((f) => f(etatSync())); }

export function surChangement(fn) { ecouteurs.add(fn); return () => ecouteurs.delete(fn); }
export function etatSync() {
  return { connecte: !!session, courriel: session?.user?.email || null, foyer, membres, dernier: meta.dernier || null, enLigne: navigator.onLine, recuperation,
    refuses: meta.refuses || [], erreurEnvoi: meta.erreurEnvoi || null, admin,
    // v204 : foyerIllisible = connecté, mais la base n'a pas pu dire quel est le foyer (ce n'est pas « aucun foyer »)
    // foyerEnLecture = la question est posée à la base, la réponse n'est pas encore là (jusqu'à quelques secondes)
    foyerIllisible, foyerEnLecture, plafondAtteint: plafondAtteint() };
}
export function finRecuperation() { recuperation = false; signaler(); }
export function client() { return sb; }
export function estPret() { return !!(sb && session && foyer); }

// ---------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------
export async function initialiser() {
  lireCommunLocal().then(signaler).catch(() => {});   // v182 : le catalogue commun déjà reçu sert aussi hors ligne
  try {
    const { createClient } = await import(SUPABASE_JS);
    sb = createClient(SUPABASE_URL, SUPABASE_CLE_PUBLIQUE, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { fetch: fetchPlafonne({ surPlafond: () => toast('Limite de téléchargement du jour atteinte : la synchro reprend demain') }) } });
  } catch {
    return; // hors ligne au premier lancement : on réessaiera plus tard
  }
  S.brancherTelechargement(telechargerPhoto);
  const { data } = await sb.auth.getSession();
  session = data.session;
  sb.auth.onAuthStateChange((evenement, s) => {
    const avant = session?.user?.id;
    session = s;
    if (evenement === 'PASSWORD_RECOVERY') recuperation = true;
    if (s?.user?.id !== avant) demarrer();
    signaler();
  });
  await demarrer();
  window.addEventListener('online', () => { if (estPret()) { tirer().then(pousser); } signaler(); });
  window.addEventListener('offline', signaler);
}

async function demarrer() {
  if (canal) { sb.removeChannel(canal); canal = null; }
  foyer = null; membres = []; admin = false; foyerIllisible = false;
  if (!session) { signaler(); return; }
  foyerEnLecture = true; signaler();
  const { data: adhesions, error: erreurAdhesions } = await sb.from('membres').select('foyer_id, nom_affiche, foyers(id, nom, code_invitation, cree_le)').eq('user_id', session.user.id);
  // v201 : foyer stable si le compte est dans deux foyers. v204 : une lecture refusée (limite de téléchargement, réseau)
  // n'est pas « aucun foyer » : on garde le foyer déjà connu de ce téléphone, sinon on dit qu'il est illisible.
  const depart = foyerAuDemarrage({ adhesions, erreur: erreurAdhesions, foyerRetenu: meta.foyerId, foyerConnu: meta.foyerConnu });
  foyerEnLecture = false;
  if (depart.etat !== 'foyer') { foyerIllisible = depart.etat === 'illisible'; signaler(); return; }
  foyer = depart.foyer;
  if (meta.foyerId !== foyer.id) meta = { foyerId: foyer.id, empreintes: {} };
  meta.foyerConnu = foyer; ecrireMeta();
  await chargerMembres();
  S.maj((e) => { if (depart.adhesion) e.utilisateur = depart.adhesion.nom_affiche; e.demo = false; });
  await tirer();
  await lireVersions();
  await pousser();
  ecouterTempsReel();
  if (!abonne) { S.abonner(() => planifierEnvoi()); abonne = true; }
  planifierEnvoi();   // v210 : ce qui a changé pendant le démarrage (personne n'écoutait encore) part aussi
  signaler();
  // v182 — catalogue commun : lu après le foyer (jamais bloquant), puis les fiches du foyer sont proposées
  sb.rpc('est_admin').then(({ data }) => {
    admin = data === true;
    // v202 — mode membre par défaut (une seule fois par téléphone) : compte non administrateur dans un foyer de 2 membres ou plus
    const defaut = modeMembreParDefaut({ reglage: lireModeMembre(), admin, nbMembres: membres.length });
    if (defaut !== null) ecrireModeMembre(defaut);
    signaler();
  }, () => {});
  chargerCommun().then(proposerFiches).catch(() => {});
}
let abonne = false;
let foyerIllisible = false, foyerEnLecture = false;

async function chargerMembres() {
  const { data, error } = await sb.from('membres').select('nom_affiche, user_id').eq('foyer_id', foyer.id);
  if (error || !data) return;   // v204 : lecture refusée → la liste déjà connue reste
  membres = data;
  S.maj((e) => { e.membres = membres.map((x) => x.nom_affiche); });
}

// ---------------------------------------------------------------------
// Connexion
// ---------------------------------------------------------------------
// Connexion par courriel + mot de passe (fonctionne dans l'app installée sur iPhone ;
// le forfait gratuit de Supabase ne permet pas d'ajouter un code dans le courriel).
const retourApp = () => location.origin + location.pathname;

/** Crée le compte. Retourne true si un courriel de confirmation a été envoyé. */
export async function creerCompte(courriel, motDePasse) {
  if (!sb) throw new Error('Pas de réseau');
  const { data, error } = await sb.auth.signUp({ email: courriel, password: motDePasse, options: { emailRedirectTo: retourApp() } });
  if (error) throw error;
  return !data.session; // pas de session = confirmation par courriel requise
}

export async function connecter(courriel, motDePasse) {
  if (!sb) throw new Error('Pas de réseau');
  const { error } = await sb.auth.signInWithPassword({ email: courriel, password: motDePasse });
  if (error) throw error;
}

export async function motDePasseOublie(courriel) {
  if (!sb) throw new Error('Pas de réseau');
  const { error } = await sb.auth.resetPasswordForEmail(courriel, { redirectTo: retourApp() });
  if (error) throw error;
}

export async function changerMotDePasse(motDePasse) {
  const { error } = await sb.auth.updateUser({ password: motDePasse });
  if (error) throw error;
}

/** Vrai quand on arrive par le lien « mot de passe oublié » : l'app demande le nouveau mot de passe. */
export let recuperation = false;

export async function deconnecter() {
  await sb.auth.signOut();
  meta = { empreintes: {} }; ecrireMeta();
}

// v181 — Demande de suppression de compte (Loi 25) : l'app enregistre une demande, l'administrateur l'exécute sous 30 jours.
// Chaque fonction rend la demande en cours ({ demandeLe, limite }) ou null.
async function suppression(fonction) {
  const { data, error } = await sb.rpc(fonction);
  if (error) throw error;
  return data || null;
}
export const etatSuppression = () => suppression('etat_suppression');
export const demanderSuppression = () => suppression('demander_suppression');
export const annulerSuppression = () => suppression('annuler_suppression');

// ---------------------------------------------------------------------
// Foyer
// ---------------------------------------------------------------------
/** Crée le foyer. garderDonnees=false : on part d'un état vide (sans la démo). */
export async function creerFoyer(nomFoyer, prenom, garderDonnees) {
  // v204 — jamais de 2e foyer par erreur (3 foyers vides créés le 2026-12-19 pendant que les lectures étaient refusées) :
  // on relit les adhésions ; lecture refusée ou foyer déjà là → on ne crée rien.
  const { data: deja, error: illisible } = await sb.from('membres').select('foyer_id').eq('user_id', session.user.id).limit(1);
  if (illisible || !deja) throw new Error('Impossible de vérifier ton foyer pour l\'instant : rien n\'a été créé. Réessaie plus tard.');
  if (deja.length) { await demarrer(); throw new Error('Tu as déjà un foyer : rien n\'a été créé.'); }
  if (!garderDonnees) {
    S.maj((e) => {
      for (const c of ['articles', 'liste', 'prix', 'recettes', 'livres', 'cartes', 'points', 'photos', 'recus', 'releves', 'alertes']) e[c] = [];
      e.fileAttente = [];
    });
  }
  const { data: nouveau, error } = await sb.rpc('creer_foyer', { p_nom: nomFoyer, p_nom_affiche: prenom });
  if (error) throw error;
  meta = { foyerId: nouveau || undefined, empreintes: {} }; ecrireMeta();
  ecrireModeMembre(false);   // v202 : celui qui crée le foyer garde l'app complète   // v201 : ce téléphone suit le foyer qu'il vient de créer
  await demarrer();
}

/** Joint un foyer existant : les données du foyer remplacent celles de ce téléphone. */
export async function joindreFoyer(code, prenom) {
  if (foyerIllisible || foyerEnLecture) throw new Error('Impossible de vérifier ton foyer pour l\'instant : rien n\'a été changé. Réessaie plus tard.');
  const { data: joint, error } = await sb.rpc('joindre_foyer', { p_code: code, p_nom_affiche: prenom });
  if (error) throw error;
  S.maj((e) => { for (const c of Object.values(COLLECTIONS)) e[c] = []; });
  meta = { foyerId: joint || undefined, empreintes: {} }; ecrireMeta();
  ecrireModeMembre(true);   // v202 : celui qui joint un foyer voit l'app simplifiée (réglable dans Mon foyer)   // v201 : ce téléphone suit le foyer qu'il vient de joindre
  await demarrer();
}

// ---------------------------------------------------------------------
// Synchronisation
// ---------------------------------------------------------------------
/** Tout l'état partageable, en lignes { type, id, data }. Donne un id à ce qui n'en a pas. */
function objetsLocaux() {
  const e = S.get();
  const out = [];
  for (const [type, coll] of Object.entries(COLLECTIONS)) {
    for (const o of e[coll] || []) {
      if (type !== 'cp' && !o.id) o.id = S.uid(type.slice(0, 2));
      out.push({ type, id: String(cleDe(type, o)), data: o });
    }
  }
  out.push({ type: 'reglages', id: 'foyer', data: Object.fromEntries(REGLAGES.map((k) => [k, e[k] ?? null])) });
  return out;
}

function planifierEnvoi() {
  if (!estPret()) return;
  clearTimeout(minuterie);
  minuterie = setTimeout(() => pousser().catch(() => {}), 900);
  clearTimeout(minuterieCommun);
  minuterieCommun = setTimeout(() => proposerFiches().catch(() => {}), 20_000);   // v182 : une fiche créée ou complétée est proposée peu après
}
let minuterieCommun = null;

/** Envoie ce qui a changé sur ce téléphone depuis le dernier envoi. */
export async function pousser() {
  if (!estPret() || !navigator.onLine) return;
  // v210 : un changement fait pendant un envoi était abandonné jusqu'au changement suivant → on renvoie juste après
  if (enEnvoi) { aRenvoyer = true; return; }
  enEnvoi = true;
  try {
    if (await versionTropVieille()) {
      meta.erreurEnvoi = `Mise à jour requise (version ${S.get().versionAppMin} ou plus) : rien n'est envoyé tant que l'app n'est pas à jour.`;
      ecrireMeta(); signaler(); return;
    }
    const locaux = objetsLocaux();
    const vus = new Set();
    const lignes = [];
    for (const o of locaux) {
      const k = `${o.type}:${o.id}`; vus.add(k);
      // v161 : demande allégée sur ce téléphone (produits trouvés retirés) → jamais renvoyée ; la base garde la complète
      if (o.type === 'recherche' && o.data?.allege) continue;
      const emp = empreinte(JSON.stringify(o.data));
      if (meta.empreintes[k] !== emp) lignes.push({ foyer_id: foyer.id, type: o.type, id: o.id, data: o.data, supprime: false, _k: k, _emp: emp });
    }
    // Éléments supprimés sur ce téléphone → suppression douce (sauf l'historique des prix) ; la base garde leur dernière version
    for (const k of Object.keys(meta.empreintes)) {
      if (vus.has(k)) continue;
      const [type, ...r] = k.split(':'); const id = r.join(':');
      if (type === 'prix') { delete meta.empreintes[k]; continue; }
      lignes.push({ foyer_id: foyer.id, type, id, supprime: true, _k: k, _emp: null });
    }
    // v147 (C2, vu en simulant 2 téléphones sur un réseau lent) : un objet déjà connu de la base est écrit avec sa
    // version (ecrire_objet). Si l'autre téléphone l'a changé entre-temps : conflit → on relit, on fusionne, on renverra.
    // Avant : l'envoi remplaçait l'objet entier et effaçait un changement que ce téléphone n'avait pas encore reçu.
    const versionnees = lignes.filter((l) => !l.supprime && TYPES_FUSION.has(l.type) && meta.versions?.[l._k] != null);
    refusVersion.length = 0;
    for (const l of versionnees) await ecrireVersionnee(l);
    lignes.splice(0, lignes.length, ...lignes.filter((l) => !versionnees.includes(l)));
    // Un élément refusé par la base ne doit JAMAIS bloquer les autres (incident du 2026-11-16 :
    // un seul prix refusé faisait échouer tout le paquet de 200, plus rien ne passait).
    const envoyer = async (lot) => {
      const ajouts = lot.filter((l) => !l.supprime), retraits = lot.filter((l) => l.supprime);
      if (ajouts.length) {
        const { error } = await sb.from('objets').upsert(ajouts.map(({ _k, _emp, ...l }) => l), { onConflict: 'foyer_id,type,id' });
        if (error) return error;
      }
      for (const l of retraits) {
        const { error } = await sb.from('objets').update({ supprime: true }).eq('foyer_id', foyer.id).eq('type', l.type).eq('id', l.id);
        if (error) return error;
      }
      lot.forEach((l) => { if (l._emp == null) delete meta.empreintes[l._k]; else meta.empreintes[l._k] = l._emp; retenirBase(l._k, l.type, l.supprime ? null : l.data); });
      ecrireMeta();
      return null;
    };
    const refuses = await envoyerParPaquets(lignes, envoyer, new Set((meta.refuses || []).map((r) => r.k)));
    if (refuses.length) console.warn('Synchronisation : élément(s) refusé(s) par la base', refuses);
    // Prix modifié sur ce téléphone alors que la base les garde en ajout seulement (incident du 2026-11-19 :
    // 102 prix dont la variante avait été réécrite) → on reprend la version de la base, rien n'est perdu.
    const aRetablir = refuses.filter((r) => r.k.startsWith('prix:') && /ajout seulement/i.test(r.erreur) && meta.empreintes[r.k]);
    if (aRetablir.length) {
      // La version de la base est relue (le téléphone ne garde plus de copie complète, seulement une empreinte)
      const ids = aRetablir.map((r) => r.k.slice(5));
      const { data: versions } = await sb.from('objets').select('id,data').eq('foyer_id', foyer.id).eq('type', 'prix').in('id', ids);
      if (versions?.length) {
        S.maj((e) => {
          for (const v of versions) {
            const i = (e.prix || []).findIndex((p) => String(cleDe('prix', p)) === v.id);
            if (i >= 0) e.prix[i] = v.data;
          }
        });
        versions.forEach((v) => { meta.empreintes[`prix:${v.id}`] = empreinte(JSON.stringify(v.data)); });
      }
    }
    // v208 : un changement de fiche refusé par la base (doublon) est montré lui aussi, avec sa raison ; il est renvoyé à chaque envoi
    meta.refuses = [...refusVersion, ...refuses.filter((r) => !aRetablir.includes(r))];
    await envoyerPhotos();
    meta.erreurEnvoi = null;
    meta.dernier = new Date().toISOString(); ecrireMeta(); signaler();
  } catch (err) {
    console.warn('Synchronisation : envoi reporté', err);
    meta.erreurEnvoi = err?.message || String(err); ecrireMeta(); signaler();
  } finally {
    enEnvoi = false;
    if (aRenvoyer) { aRenvoyer = false; planifierEnvoi(); }
  }
}
let aRenvoyer = false;

const refusVersion = [];   // refus des écritures versionnées de l'envoi en cours (v208)
/** Écriture avec contrôle de version ; conflit (40001) → version de la base relue et fusionnée (appliquer). */
async function ecrireVersionnee(l) {
  const { data: v, error } = await sb.rpc('ecrire_objet', { p_foyer: foyer.id, p_type: l.type, p_id: l.id, p_data: l.data,
    p_version: meta.versions[l._k], p_supprime: false, p_source: 'telephone' });
  if (!error) { retenirVersion(l._k, v); meta.empreintes[l._k] = l._emp; retenirBase(l._k, l.type, l.data); ecrireMeta(); return; }
  if (error.code !== '40001') {
    console.warn('Synchronisation : écriture refusée', l._k, error.message);
    if (error.code) refusVersion.push({ k: l._k, erreur: error.message, quand: new Date().toISOString() });   // refus de la base, pas une panne de réseau
    return;
  }
  const { data: rows } = await sb.from('objets').select('type,id,data,supprime,maj,version').eq('foyer_id', foyer.id)
    .eq('type', l.type).eq('id', l.id).limit(1);
  if (rows?.length) appliquer(rows);   // la modification locale en attente est fusionnée, puis renvoyée avec la nouvelle version
}

/** Une seule fois par téléphone : la version de chaque objet fusionnable (les objets jamais relus n'en avaient pas). */
async function lireVersions() {
  if (meta.versionsLues) return;
  for (let de = 0; ; de += 1000) {
    const { data, error } = await sb.from('objets').select('type,id,version').eq('foyer_id', foyer.id).in('type', [...TYPES_FUSION])
      .order('type', { ascending: true }).order('id', { ascending: true }).range(de, de + 999);
    if (error) return;
    for (const r of data || []) if (meta.versions?.[`${r.type}:${r.id}`] == null) retenirVersion(`${r.type}:${r.id}`, r.version);
    if (!data || data.length < 1000) break;
  }
  meta.versionsLues = true; ecrireMeta();
}

/** Taille d'un paquet tiré (Supabase plafonne souvent à 1000 lignes par requête). */
const PAQUET_TIRE = 1000;
/** v145 : rattrapage unique des objets sautés par l'ancienne synchro (paquets coupés au milieu d'objets à la même heure). */
const VERSION_TIRAGE = 2;

/** Lit tout ce qui suit le curseur, paquet par paquet, sans rien sauter quand plusieurs objets partagent la même heure. */
function lirePaquets(curseur, surPaquet) {
  const lire = async (c, taille) => {
    let q = sb.from('objets').select('type,id,data,supprime,maj,version').eq('foyer_id', foyer.id)
      .order('maj', { ascending: true }).order('type', { ascending: true }).order('id', { ascending: true }).limit(taille);
    if (c) q = q.or(filtreApres(c));
    const r = await q;
    if (r.error) console.warn(r.error);
    return r;
  };
  return lireParPaquets(lire, curseur, (lignes, c) => {
    surPaquet(lignes);
    meta.curseurTire = c; meta.dernierTire = c.maj; ecrireMeta();
  }, PAQUET_TIRE);
}

/** Récupère ce que l'autre téléphone a changé. */
export async function tirer() {
  if (!estPret() || !navigator.onLine) return;
  // Ancien curseur (heure seule) : reprendre au début de cette heure, c'est sans danger (appliquer est idempotent)
  const curseurActuel = () => meta.curseurTire || (meta.dernierTire ? { maj: meta.dernierTire, type: '', id: '' } : null);
  if ((meta.versionTirage || 1) < VERSION_TIRAGE) {
    // Rattrapage : relire toute la base, n'ajouter que ce qui manque ici (jamais écraser une modif locale pas encore envoyée)
    const avant = curseurActuel();
    let n = 0;
    const ok = await lirePaquets(null, (lignes) => { n += rattraper(lignes); });
    meta.curseurTire = avant; meta.dernierTire = avant?.maj; // la suite normale reprend où elle était (modifs et suppressions)
    if (!ok) { ecrireMeta(); return; }
    meta.versionTirage = VERSION_TIRAGE; ecrireMeta();
    if (n) console.info(`Synchro : ${n} objet(s) manquant(s) récupéré(s)`);
  }
  await lirePaquets(curseurActuel(), appliquer);
}

/** Ajoute seulement les objets absents d'ici (et jamais connus ici : une suppression locale pas encore envoyée reste supprimée). */
function rattraper(lignes) {
  let n = 0;
  S.maj((e) => {
    const presents = new Map(); // type → ids déjà ici
    const ici = (type, coll) => presents.get(type) || presents.set(type, new Set((e[coll] || []).map((o) => String(cleDe(type, o))))).get(type);
    // v146 : jamais ramener les copies de prix (épiceries.ca et démo sont rafraîchis ici ; un prix identique déjà là suffit)
    const clesPrix = new Set((e.prix || []).filter((p) => !p.annule).map(clePrix));
    for (const l of lignes) {
      if (l.supprime || l.type === 'reglages') continue;
      if (l.type === 'prix') {
        if (l.data?.annule || SOURCES_RAFRAICHIES.has(l.data?.source)) continue;
        const cp = clePrix(l.data || {});
        if (clesPrix.has(cp)) continue;
        clesPrix.add(cp);
      }
      const coll = COLLECTIONS[l.type];
      const k = `${l.type}:${l.id}`;
      if (!coll || meta.empreintes[k]) continue;
      e[coll] ||= [];
      if (ici(l.type, coll).has(l.id)) continue;
      ici(l.type, coll).add(l.id);
      e[coll].push(l.data);
      meta.empreintes[k] = empreinte(JSON.stringify(l.data));
      retenirBase(k, l.type, l.data);
      retenirVersion(k, l.version);
      n++;
    }
  });
  return n;
}

function appliquer(lignes) {
  S.maj((e) => {
    for (const l of lignes) {
      const k = `${l.type}:${l.id}`;
      if (l.type === 'reglages') { for (const c of REGLAGES) if (l.data[c] != null) e[c] = l.data[c]; meta.empreintes[k] = empreinte(JSON.stringify(l.data)); continue; }
      const coll = COLLECTIONS[l.type];
      if (!coll) continue;
      e[coll] ||= [];
      const i = e[coll].findIndex((o) => String(cleDe(l.type, o)) === l.id);
      if (l.supprime) { if (i >= 0) e[coll].splice(i, 1); delete meta.empreintes[k]; retenirBase(k, l.type, null); retenirVersion(k, null); continue; }
      // v147 (C2) : modification locale pas encore envoyée → fusion champ par champ (rien de perdu d'un côté ni de l'autre)
      const enAttente = i >= 0 && meta.empreintes[k] && empreinte(JSON.stringify(e[coll][i])) !== meta.empreintes[k];
      const base = meta.bases?.[k];
      if (enAttente && base && TYPES_FUSION.has(l.type)) {
        const { fusion, conflits } = fusionner3(base, e[coll][i], l.data);
        e[coll][i] = fusion;
        if (conflits.length) console.info(`Synchro : ${k} changé sur les 2 téléphones (${conflits.join(', ')}) — ce téléphone garde sa version`);
      } else if (i >= 0) e[coll][i] = l.data; else e[coll].push(l.data);
      meta.empreintes[k] = empreinte(JSON.stringify(l.data));   // version de la base ; la fusion, si elle diffère, repartira
      retenirBase(k, l.type, l.data);
      retenirVersion(k, l.version);
    }
  });
  ecrireMeta();
}

function ecouterTempsReel() {
  let premiere = true;
  canal = sb.channel(`foyer-${foyer.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'objets', filter: `foyer_id=eq.${foyer.id}` }, (p) => {
      if (!p.new?.type) return;
      appliquer([p.new]); // v145 : le temps réel n'avance plus le curseur (sinon un objet manqué ne serait jamais relu)
    })
    // v173 : une reconnexion du temps réel ne rattrape pas ce qui a changé pendant la coupure (reçu corrigé le 29 nov.
    // jamais reçu par le téléphone) → on relit la base à chaque reconnexion
    .subscribe((statut) => { if (statut === 'SUBSCRIBED') { if (premiere) premiere = false; else rattraperSynchro(); } });
}

// v173 : relire la base quand l'app revient à l'écran ou que le temps réel se reconnecte (au plus une fois par 30 s)
let dernierRattrapage = 0;
function rattraperSynchro() {
  if (!estPret() || !navigator.onLine || Date.now() - dernierRattrapage < 30_000) return;
  dernierRattrapage = Date.now();
  tirer().then(pousser).catch(() => {});
  chargerCommun().then(proposerFiches).catch(() => {});
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') rattraperSynchro(); });

// ---------------------------------------------------------------------
// Catalogue commun (v182 ; db/catalogue-commun.sql, commun.js)
// Lecture : fiches approuvées, sans auteur. Écriture : seulement des PROPOSITIONS (proposer_fiche) ;
// l'administrateur approuve. Ni la liste, ni les achats, ni les prix ne partent d'ici.
// ---------------------------------------------------------------------
const CLE_COMMUN = 'catalogue-commun';          // copie locale (IndexedDB)
const CLE_PROPOSEES = 'epicerie-commun-envois';  // { _foyer, articleId: empreinte de ce qui a été proposé }
const PROPOSITIONS_PAR_PASSAGE = 40;             // jamais de rafale
let commun = { curseur: null, fiches: {}, prix: [], unites: [] };
let consentement = null;   // { prix, prix_depuis } du foyer, ou null tant qu'il n'est pas lu
let communLu = false, enProposition = false, admin = false;

/** Fiches du catalogue commun connues de ce téléphone : { id: data }. */
export const fichesCommunes = () => commun.fiches;
/** Prix partagés par la communauté pour les secteurs du foyer (lignes de prix_communs, 9 dernières semaines). */
export const prixCommuns = () => commun.prix || [];

/** Unités de format ajoutées à la liste commune par l'administrateur (db/unites-communes.sql) : [{ id, pl }]. */
export const unitesCommunes = () => commun.unites || [];
async function chargerUnitesCommunes() {
  const { data, error } = await sb.from('unites_communes').select('id,pluriel').order('id');
  if (error) return false;   // table pas encore créée, ou hors ligne : la liste de départ suffit
  const lues = (data || []).map((u) => ({ id: u.id, pl: u.pluriel }));
  const change = JSON.stringify(lues) !== JSON.stringify(commun.unites || []);
  commun.unites = lues;
  return change;
}

/** Lit les prix partagés des secteurs où le foyer a un magasin. Remplace la copie locale (petite : 9 semaines). */
async function chargerPrixCommuns() {
  const secteurs = Commun.secteursDuFoyer(S.get().magasins);
  if (!secteurs.length) return false;
  const depuis = new Date(Date.now() - 63 * 86400000).toISOString().slice(0, 10);
  const { data, error } = await sb.from('prix_communs').select('id,commun_id,banniere,secteur,semaine,type,offre,prix_num,format,marque,n')
    .in('secteur', secteurs).gte('semaine', depuis).order('semaine', { ascending: false }).limit(5000);
  if (error) { console.warn('Prix partagés : lecture reportée', error.message); return false; }
  const change = JSON.stringify(data || []) !== JSON.stringify(commun.prix || []);
  commun.prix = data || [];
  return change;
}

/** Consentement du foyer au partage de ses prix : { prix, prix_depuis } (éteint par défaut). */
export async function etatConsentement() {
  if (!estPret()) return null;
  const { data, error } = await sb.from('consentements').select('prix,prix_depuis').eq('foyer_id', foyer.id).maybeSingle();
  if (error) throw error;
  consentement = data || { prix: false, prix_depuis: null };
  return consentement;
}
/** Active ou arrête le partage des prix. retro : partager aussi les prix des 60 derniers jours. */
export async function definirConsentement(valeur, retro = false) {
  if (!estPret()) throw new Error('Connecte-toi d\'abord');
  const { data, error } = await sb.rpc('definir_consentement', { p_quoi: 'prix', p_valeur: !!valeur, p_version: valeur ? Commun.VERSION_CONSENTEMENT : null, p_retro: !!(valeur && retro) });
  if (error) throw error;
  consentement = data;
  return data;
}

async function lireCommunLocal() {
  if (communLu) return;
  communLu = true;
  try { const c = JSON.parse(await S.lireDonnee(CLE_COMMUN) || 'null'); if (c?.fiches) commun = c; } catch { /* première fois, ou stockage indisponible */ }
}

/** Lit ce qui a changé dans le catalogue commun depuis la dernière fois (hors ligne : la copie locale suffit). */
export async function chargerCommun() {
  await lireCommunLocal();
  if (!sb || !session || !navigator.onLine) return;
  const q = (v) => `"${String(v ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  let n = 0;
  for (let tour = 0; tour < 60; tour++) {
    let r = sb.from('catalogue_commun').select('id,data,statut,maj').order('maj', { ascending: true }).order('id', { ascending: true }).limit(500);
    const c = commun.curseur;
    if (c) r = r.or(`maj.gt.${q(c.maj)},and(maj.eq.${q(c.maj)},id.gt.${q(c.id)})`);
    const { data, error } = await r;
    if (error) { console.warn('Catalogue commun : lecture reportée', error.message); break; }
    if (!data?.length) break;
    n += Commun.appliquerLignes(commun.fiches, data);
    const d = data[data.length - 1];
    commun.curseur = { maj: d.maj, id: d.id };
    if (data.length < 500) break;
  }
  const prixChange = estPret() ? await chargerPrixCommuns().catch(() => false) : false;
  const unitesChange = await chargerUnitesCommunes().catch(() => false);
  if (n || prixChange || unitesChange) { try { await S.ecrireDonnee(CLE_COMMUN, JSON.stringify(commun)); } catch { /* relu la prochaine fois */ } signaler(); }
}

/** Propose au catalogue commun les fiches du foyer qui décrivent un produit, puis relie celles qui ont été acceptées. */
export async function proposerFiches() {
  if (!estPret() || !navigator.onLine || enProposition) return;
  enProposition = true;
  try {
    let envois = {};
    try { envois = JSON.parse(localStorage.getItem(CLE_PROPOSEES)) || {}; } catch { /* repart de zéro */ }
    if (envois._foyer !== foyer.id) envois = { _foyer: foyer.id };
    const e = S.get();
    let n = 0;
    for (const a of e.articles || []) {
      if (!Commun.aProposer(a)) continue;
      const d = Commun.pourProposition(a, e.rayons);
      const emp = empreinte(JSON.stringify(d));
      if (envois[a.id] === emp) continue;
      const { data, error } = await sb.rpc('proposer_fiche', { p_article_id: a.id, p_data: d });
      if (error) { console.warn('Catalogue commun : proposition reportée', error.message); break; }
      if (data?.statut === 'file_pleine') break;
      envois[a.id] = emp;
      if (++n >= PROPOSITIONS_PAR_PASSAGE) break;
    }
    try { localStorage.setItem(CLE_PROPOSEES, JSON.stringify(envois)); } catch { /* plein : elles seront reproposées, sans effet */ }
    await relierFiches();
  } finally { enProposition = false; }
}

/** Les fiches du foyer acceptées au catalogue commun gardent son identifiant (communId) : plus jamais proposées en double. */
async function relierFiches() {
  const { data, error } = await sb.from('catalogue_propositions').select('article_id,commun_id,statut').eq('foyer_id', foyer.id)
    .not('commun_id', 'is', null).in('statut', ['approuvee', 'fusionnee']).limit(2000);
  if (error || !data?.length) return;
  const lien = new Map(data.map((l) => [l.article_id, l.commun_id]));
  if (!(S.get().articles || []).some((a) => lien.has(a.id) && a.communId !== lien.get(a.id))) return;
  S.maj((e) => { for (const a of e.articles || []) if (lien.has(a.id) && a.communId !== lien.get(a.id)) a.communId = lien.get(a.id); });
}

// ---------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------
const cheminPhoto = (id) => `${foyer.id}/${id}.jpg`;

async function envoyerPhotos() {
  const aEnvoyer = (S.get().photos || []).filter((p) => !p.enLigne);
  for (const p of aEnvoyer) {
    const blob = await S.lirePhoto(p.id);
    if (!blob) continue;
    const { error } = await sb.storage.from('photos').upload(cheminPhoto(p.id), blob, { contentType: 'image/jpeg', upsert: true });
    if (error) { console.warn('Photo non envoyée', error); continue; }
    S.maj((e) => { const x = e.photos.find((y) => y.id === p.id); if (x) x.enLigne = true; });
  }
}

async function telechargerPhoto(id) {
  if (!estPret() || !navigator.onLine) return null;
  const { data, error } = await sb.storage.from('photos').download(cheminPhoto(id));
  return error ? null : data;
}

/** Retire du téléphone les photos déjà sauvegardées en ligne. Retourne le nombre retiré. */
export async function libererEspacePhotos() {
  let n = 0;
  for (const p of (S.get().photos || []).filter((x) => x.enLigne)) {
    if (await S.photoLocaleExiste(p.id)) { await S.supprimerPhotoLocale(p.id); n++; }
  }
  return n;
}

// ---------------------------------------------------------------------
// IA : lecture d'une photo par Claude (fonction « lire-photo »)
// ---------------------------------------------------------------------
const enBase64 = (blob) => new Promise((ok, ko) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]);
  r.onerror = () => ko(r.error);
  r.readAsDataURL(blob);
});

/** Retourne les données lues, ou null (pas connecté, hors ligne, fonction absente, erreur). */
// v173 : raison du dernier échec de lecture par l'IA (affichée au lieu de passer en silence à la lecture de secours)
let erreurIA = null;
export const derniereErreurIA = () => erreurIA;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Lecture d'une photo par l'IA. v173 : la fonction répond tout de suite et lit en arrière-plan ; le résultat est écrit
 * dans la base (objet « lecture ») et relu ici par petites requêtes. Une connexion qui coupe pendant la lecture
 * (en voiture, écran verrouillé) ne la perd plus : on continue de chercher le résultat jusqu'à 3 min.
 */
export async function lireAvecIA(type, blobs, extra = {}) {
  erreurIA = null;
  if (!navigator.onLine) { erreurIA = 'pas de réseau'; return null; }
  if (!sb || !session || !foyer) { erreurIA = 'téléphone pas connecté à ton foyer (Plus → Mon foyer)'; return null; }
  const tache = S.uid('lec');
  try {
    const images = await Promise.all(blobs.map(async (b) => ({ data: await enBase64(b), media_type: 'image/jpeg' })));
    const { data, error } = await sb.functions.invoke('lire-photo', { body: { type, images, ...extra, tache, foyer: foyer.id } });
    if (!error && data?.ok && !data.enCours) return data.data;              // fonction d'avant 173 : résultat direct
    if (!error && data && data.ok === false) { erreurIA = data.erreur || 'lecture refusée'; return null; }
    if (error) console.warn('IA : réponse perdue, je cherche le résultat dans la base', error);
  } catch (err) { console.warn('IA : envoi interrompu, je cherche le résultat dans la base', err); }
  for (const fin = Date.now() + 180_000; Date.now() < fin;) {
    await pause(4000);
    try {
      const { data } = await sb.from('objets').select('data').eq('foyer_id', foyer.id).eq('type', 'lecture').eq('id', tache).maybeSingle();
      const l = data?.data;
      if (!l) continue;
      sb.from('objets').update({ supprime: true }).eq('foyer_id', foyer.id).eq('type', 'lecture').eq('id', tache).then(() => {}, () => {});
      if (l.ok) return l.data;
      erreurIA = l.erreur || 'lecture échouée'; return null;
    } catch { /* réseau coupé un instant : on réessaie */ }
  }
  erreurIA = "l'IA n'a pas répondu en 3 minutes (réseau coupé ou photos jamais reçues)";
  return null;
}

/** Codes-barres possibles d'un produit par marque + nom (Open Food Facts, via la fonction). [] si rien / indisponible. */
export async function chercherCodesEnLigne(q, marque) {
  if (!sb || !session || !navigator.onLine) return null;
  try {
    const { data, error } = await sb.functions.invoke('lire-photo', { body: { type: 'chercher_code', q, marque } });
    return error || !data?.ok ? null : data.data;
  } catch { return null; }
}

/** Nom, marque et photos d'un code-barres (base UPCitemdb, via la fonction). null si indisponible. */
export async function chercherCode(code) {
  if (!sb || !session || !navigator.onLine) return null;
  try {
    const { data, error } = await sb.functions.invoke('lire-photo', { body: { type: 'code', code } });
    return error || !data?.ok ? null : data.data;
  } catch { return null; }
}

/**
 * Photos professionnelles du foyer (table photos_pro, journal/SPEC-photos-niveaux.md).
 * [{ article_id, source_url, statut, page_url }] : une photo traitée par l'agent (image_chemin, Storage privé)
 * reçoit une adresse signée valide 1 an. null hors ligne ou en erreur (on garde alors la dernière liste connue).
 */
export async function photosPro() {
  if (!estPret() || !navigator.onLine) return null;
  try {
    const { data, error } = await sb.from('photos_pro').select('article_id, source_url, statut, page_url, image_chemin, source_type').eq('foyer_id', foyer.id)
      .in('statut', ['approuvee', 'a_traiter', 'a_detourer']);
    if (error) return null;
    const chemins = data.filter((l) => l.statut === 'approuvee' && l.image_chemin).map((l) => l.image_chemin);
    if (chemins.length) {
      // Adresses gardées d'une ouverture à l'autre : une nouvelle adresse à chaque ouverture empêchait le téléphone
      // de garder l'image et la faisait retélécharger au complet (plafond de trafic, 2026-12-15).
      const CLE = 'epicerie.adressesPhotos', AN = 365 * 24 * 3600 * 1000, maintenant = Date.now();
      let gardees = {};
      try { gardees = JSON.parse(localStorage.getItem(CLE)) || {}; } catch { /* aucune */ }
      const valides = (c) => gardees[c]?.url && gardees[c].exp - maintenant > 30 * 24 * 3600 * 1000;
      const manquants = chemins.filter((c) => !valides(c));
      if (manquants.length) {
        const { data: urls } = await sb.storage.from('photos').createSignedUrls(manquants, AN / 1000);
        (urls || []).filter((u) => u.signedUrl).forEach((u) => { gardees[u.path] = { url: u.signedUrl, exp: maintenant + AN }; });
        const garder = Object.fromEntries(chemins.filter((c) => gardees[c]).map((c) => [c, gardees[c]]));
        try { localStorage.setItem(CLE, JSON.stringify(garder)); } catch { /* stockage indisponible */ }
      }
      const parChemin = new Map(chemins.filter((c) => gardees[c]?.url).map((c) => [c, gardees[c].url]));
      data.forEach((l) => { if (l.image_chemin && parChemin.has(l.image_chemin)) l.source_url = parChemin.get(l.image_chemin); });
    }
    return data;
  } catch { return null; }
}

/**
 * Photo collée par Chris dans la fiche (maquette v102) : l'image brute part dans Storage, la ligne photos_pro
 * passe « a_traiter ». L'agent du PC (agents/photos_a_traiter.py) retire le fond, la met à nos standards et la range.
 * Rend { ok } ou { erreur }.
 */
export async function envoyerPhotoCollee(articleId, blob, pageUrl, source = 'chris') {   // source : 'chris' (photo pro collée) ou 'maison' (ta photo, dernier recours)
  if (!estPret()) return { erreur: 'Connecte-toi pour envoyer la photo' };
  if (!navigator.onLine) return { erreur: 'Hors ligne : réessaie au retour du réseau' };
  const ext = ({ 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' })[blob.type] || 'jpg';
  const chemin = `${foyer.id}/pro-brut/${articleId}.${ext}`;
  try {
    const { error: e1 } = await sb.storage.from('photos').upload(chemin, blob, { contentType: blob.type || 'image/jpeg', upsert: true });
    if (e1) return { erreur: e1.message };
    const { error: e2 } = await sb.from('photos_pro').upsert({ foyer_id: foyer.id, article_id: articleId, statut: 'a_traiter', source_type: source === 'maison' ? 'maison' : 'chris',
      page_url: pageUrl || null, brut_chemin: chemin, note: null, verifier: null, cherche_le: new Date().toISOString(), decide_le: null });
    return e2 ? { erreur: e2.message } : { ok: true };
  } catch (e) { return { erreur: String(e?.message || e) }; }
}

/**
 * Preuve d'un rabais de circulaire : lien (valide 1 h) vers l'image de la page où il a été lu.
 * { idOffre: url } pour celles dont la page est encore gardée (absente = page effacée) ; null hors ligne ou en erreur.
 */
export async function pagesDesOffres(idsOffres) {
  const ids = [...new Set(idsOffres)].filter(Boolean);
  if (!ids.length || !estPret() || !navigator.onLine) return null;
  try {
    const { data: offres } = await sb.from('offres_circulaires').select('id, page_id').in('id', ids);
    const parPage = new Map((offres || []).filter((o) => o.page_id).map((o) => [o.id, o.page_id]));
    if (!parPage.size) return {};
    const { data: pages } = await sb.from('pages_circulaires').select('id, chemin').in('id', [...new Set(parPage.values())]);
    const chemins = new Map((pages || []).filter((p) => p.chemin).map((p) => [p.id, p.chemin]));
    if (!chemins.size) return {};
    const { data: urls } = await sb.storage.from('circulaires').createSignedUrls([...new Set(chemins.values())], 3600);
    const parChemin = new Map((urls || []).filter((u) => u.signedUrl).map((u) => [u.path, u.signedUrl]));
    const res = {};
    for (const [offre, page] of parPage) { const u = parChemin.get(chemins.get(page)); if (u) res[offre] = u; }
    return res;
  } catch (err) { console.warn('Pages de circulaire indisponibles', err); return null; }
}

/** v172 : lignes de liste déjà retirées (après un reçu), relues dans la base pour l'association « ligne du reçu → ta liste ». */
export async function lignesListeArchivees(ids) {
  if (!estPret() || !navigator.onLine || !ids?.length) return [];
  const { data, error } = await sb.from('objets').select('id,data').eq('foyer_id', foyer.id).eq('type', 'liste').in('id', ids.slice(0, 200));
  return error ? [] : (data || []).map((r) => r.data).filter(Boolean);
}

export function synchroniserMaintenant() { return tirer().then(pousser); }
