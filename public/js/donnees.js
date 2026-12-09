/**
 * Couche de données : serveur, cache local, file d'attente hors ligne.
 *
 * Un agent sur le terrain perd le réseau. L'application doit donc :
 *  - s'ouvrir et s'afficher même sans connexion (cache local) ;
 *  - accepter les saisies hors ligne et les envoyer plus tard (file d'attente) ;
 *  - ne jamais perdre une fiche dictée sous la pluie.
 */

const CLE_CACHE = "st_cache_v1";
const CLE_FILE = "st_file_v1";
const CLE_REGLAGES = "st_reglages_v1";

export const Etat = {
  moi: null,
  agents: [],
  categories: [],
  interventions: [],
  ia: [],
  enLigne: navigator.onLine,
  synchroniseLe: 0,
};

/* --- Réglages locaux (par appareil) ------------------------------- */

export const Reglages = {
  valeurs: { theme: "auto", terrain: false, soleil: false, sansIA: false, dicteeClavier: false, lireQuestions: false, choixDictee: false },
  charger() {
    try {
      Object.assign(this.valeurs, JSON.parse(localStorage.getItem(CLE_REGLAGES) || "{}"));
    } catch {
      /* réglages illisibles : on garde les valeurs par défaut */
    }
    return this.valeurs;
  },
  definir(cle, valeur) {
    this.valeurs[cle] = valeur;
    try {
      localStorage.setItem(CLE_REGLAGES, JSON.stringify(this.valeurs));
    } catch {
      /* stockage plein : le réglage ne survivra pas à la fermeture */
    }
  },
};

/* --- Cache local -------------------------------------------------- */

function lireCache() {
  try {
    return JSON.parse(localStorage.getItem(CLE_CACHE) || "null");
  } catch {
    return null;
  }
}

function ecrireCache() {
  try {
    localStorage.setItem(
      CLE_CACHE,
      JSON.stringify({
        moi: Etat.moi,
        agents: Etat.agents,
        categories: Etat.categories,
        interventions: Etat.interventions,
        synchroniseLe: Etat.synchroniseLe,
      }),
    );
  } catch {
    /* quota dépassé : on continue, la prochaine synchronisation réessaiera */
  }
}

export function chargerCache() {
  const c = lireCache();
  if (!c) return false;
  Object.assign(Etat, {
    moi: c.moi || null,
    agents: c.agents || [],
    categories: c.categories || [],
    interventions: c.interventions || [],
    synchroniseLe: c.synchroniseLe || 0,
  });
  return !!c.moi;
}

export function viderCache() {
  localStorage.removeItem(CLE_CACHE);
  localStorage.removeItem(CLE_FILE);
}

/* --- File d'attente hors ligne ------------------------------------ */

function lireFile() {
  try {
    return JSON.parse(localStorage.getItem(CLE_FILE) || "[]");
  } catch {
    return [];
  }
}

function ecrireFile(file) {
  try {
    localStorage.setItem(CLE_FILE, JSON.stringify(file));
  } catch {
    /* rien à faire de mieux : la saisie reste au moins dans le cache */
  }
}

export const enAttente = () => lireFile().length;

function empiler(operation) {
  const file = lireFile();
  file.push({ ...operation, cleFile: Date.now() + "-" + Math.random().toString(36).slice(2, 7) });
  ecrireFile(file);
}

/* --- Appels au serveur -------------------------------------------- */

class ErreurReseau extends Error {
  constructor(message) {
    super(message);
    this.reseau = true;
  }
}

export class ErreurServeur extends Error {
  constructor(message, statut) {
    super(message);
    this.statut = statut;
  }
}

export async function appel(chemin, options = {}) {
  let reponse;
  try {
    reponse = await fetch(chemin, {
      ...options,
      headers: options.corpsBrut ? options.headers : { "Content-Type": "application/json", ...(options.headers || {}) },
    });
  } catch {
    Etat.enLigne = false;
    throw new ErreurReseau("Pas de connexion.");
  }
  Etat.enLigne = true;
  if (reponse.status === 401) {
    // À la connexion, 401 veut dire « mauvais identifiant » : il faut garder
    // le message du serveur. Ailleurs, c'est la session qui a expiré.
    const estConnexion = chemin === "/api/connexion";
    if (!estConnexion) Etat.moi = null;
    const dit = await reponse.json().catch(() => ({}));
    throw new ErreurServeur(dit.erreur || (estConnexion ? "Identifiant ou mot de passe incorrect." : "Session expirée. Reconnectez-vous."), 401);
  }
  const type = reponse.headers.get("Content-Type") || "";
  const donnees = type.includes("json") ? await reponse.json().catch(() => ({})) : {};
  if (!reponse.ok) throw new ErreurServeur(donnees.erreur || `Erreur ${reponse.status}`, reponse.status);
  return donnees;
}

const envoyer = (chemin, methode, corps) =>
  appel(chemin, { method: methode, body: JSON.stringify(corps || {}) });

/* --- Connexion ---------------------------------------------------- */

/** Les prénoms de l'équipe, pour l'écran de connexion. */
export const listerProfils = () => appel("/api/profils");

export async function connexion({ identifiant, motDePasse, codeInscription, resterConnecte = true }) {
  await envoyer("/api/connexion", "POST", { identifiant, motDePasse, codeInscription, resterConnecte });
  await synchroniser({ complet: true });
  return Etat.moi;
}

export async function deconnexion() {
  await appel("/api/deconnexion", { method: "POST" }).catch(() => {});
  viderCache();
  Etat.moi = null;
}

export const changerMotDePasse = (ancien, nouveau) => envoyer("/api/motdepasse", "POST", { ancien, nouveau });

/* --- Synchronisation ---------------------------------------------- */

/**
 * Récupère tout depuis le serveur, après avoir vidé la file d'attente.
 * En cas de coupure, on garde ce qu'on a : l'application reste utilisable.
 */
export async function synchroniser({ complet = false } = {}) {
  await viderFile();
  const moi = await appel("/api/moi");
  Etat.moi = moi.agent;
  Etat.ia = (moi.ia && moi.ia.fournisseurs) || [];
  if (complet || !Etat.categories.length) {
    const [cats, ags] = await Promise.all([appel("/api/categories"), appel("/api/agents")]);
    Etat.categories = cats.categories || [];
    Etat.agents = (ags.agents || []).map((a) => ({ ...a, actif: !!a.actif }));
  } else {
    const ags = await appel("/api/agents");
    Etat.agents = (ags.agents || []).map((a) => ({ ...a, actif: !!a.actif }));
  }
  const ivs = await appel("/api/interventions");
  Etat.interventions = (ivs.interventions || []).filter((i) => !i.supprimeLe);
  Etat.synchroniseLe = ivs.horloge || Math.floor(Date.now() / 1000);
  ecrireCache();
  return Etat;
}

/** Envoie les opérations faites hors ligne, dans l'ordre. */
export async function viderFile() {
  let file = lireFile();
  if (!file.length) return { envoyees: 0, restantes: 0 };
  let envoyees = 0;
  while (file.length) {
    const op = file[0];
    try {
      if (op.type === "creer") {
        const r = await envoyer("/api/interventions", "POST", op.fiche);
        // On remplace l'identifiant provisoire par celui du serveur.
        const local = Etat.interventions.find((i) => i.id === op.idLocal);
        if (local && r.intervention) local.id = r.intervention.id;
      } else if (op.type === "modifier") {
        await envoyer(`/api/interventions/${op.id}`, "PATCH", op.champs);
      } else if (op.type === "supprimer") {
        await appel(`/api/interventions/${op.id}`, { method: "DELETE" });
      }
      envoyees++;
      file.shift();
      ecrireFile(file);
    } catch (e) {
      if (e.reseau) break; // toujours hors ligne : on réessaiera
      // Refus définitif du serveur (fiche supprimée, droit manquant) :
      // on abandonne cette opération pour ne pas bloquer les suivantes.
      file.shift();
      ecrireFile(file);
    }
    file = lireFile();
  }
  ecrireCache();
  return { envoyees, restantes: file.length };
}

/* --- Interventions ------------------------------------------------ */

const idLocal = () => "local-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export async function creerIntervention(fiche) {
  const provisoire = {
    ...fiche,
    id: idLocal(),
    creePar: Etat.moi?.id,
    creeLe: Math.floor(Date.now() / 1000),
    modifieLe: Math.floor(Date.now() / 1000),
    photos: [],
    agents: fiche.agents?.length ? fiche.agents : [Etat.moi?.id].filter(Boolean),
    enAttente: true,
  };
  Etat.interventions.unshift(provisoire);
  ecrireCache();
  try {
    const r = await envoyer("/api/interventions", "POST", fiche);
    provisoire.id = r.intervention?.id || provisoire.id;
    delete provisoire.enAttente;
    ecrireCache();
    return provisoire;
  } catch (e) {
    if (!e.reseau) {
      // Refus du serveur : on retire la fiche provisoire et on prévient.
      Etat.interventions = Etat.interventions.filter((i) => i !== provisoire);
      ecrireCache();
      throw e;
    }
    empiler({ type: "creer", fiche, idLocal: provisoire.id });
    return provisoire;
  }
}

export async function modifierIntervention(id, champs) {
  const iv = Etat.interventions.find((i) => i.id === id);
  if (iv) {
    Object.assign(iv, champs, { modifieLe: Math.floor(Date.now() / 1000) });
    ecrireCache();
  }
  try {
    await envoyer(`/api/interventions/${id}`, "PATCH", champs);
    if (iv) delete iv.enAttente;
    ecrireCache();
  } catch (e) {
    if (!e.reseau) throw e;
    if (iv) iv.enAttente = true;
    empiler({ type: "modifier", id, champs });
    ecrireCache();
  }
}

export async function supprimerIntervention(id) {
  Etat.interventions = Etat.interventions.filter((i) => i.id !== id);
  ecrireCache();
  try {
    await appel(`/api/interventions/${id}`, { method: "DELETE" });
  } catch (e) {
    if (!e.reseau) throw e;
    empiler({ type: "supprimer", id });
  }
}

/* --- Photos (réseau obligatoire) ---------------------------------- */

export async function envoyerPhoto(interventionId, moment, fichier) {
  const formulaire = new FormData();
  formulaire.append("interventionId", interventionId);
  formulaire.append("moment", moment);
  formulaire.append("photo", fichier, "photo.jpg");
  const r = await appel("/api/photos", { method: "POST", body: formulaire, corpsBrut: true });
  const iv = Etat.interventions.find((i) => i.id === interventionId);
  if (iv && r.photo) {
    iv.photos = [...(iv.photos || []), r.photo];
    ecrireCache();
  }
  return r.photo;
}

export async function supprimerPhoto(photoId, interventionId) {
  await appel(`/api/photos/${photoId}`, { method: "DELETE" });
  const iv = Etat.interventions.find((i) => i.id === interventionId);
  if (iv) {
    iv.photos = (iv.photos || []).filter((p) => p.id !== photoId);
    ecrireCache();
  }
}

/** Réduit une photo avant envoi : 1280 px au plus long côté, JPEG 72 %. */
export function compresser(fichier) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(fichier);
    const img = new Image();
    img.onload = () => {
      const max = 1280;
      let { width: l, height: h } = img;
      if (l > max || h > max) {
        const r = Math.min(max / l, max / h);
        l = Math.round(l * r);
        h = Math.round(h * r);
      }
      const toile = document.createElement("canvas");
      toile.width = l;
      toile.height = h;
      toile.getContext("2d").drawImage(img, 0, 0, l, h);
      URL.revokeObjectURL(url);
      toile.toBlob((b) => (b ? resolve(b) : reject(new Error("compression impossible"))), "image/jpeg", 0.72);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("photo illisible"));
    };
    img.src = url;
  });
}

/* --- Agents et catégories ----------------------------------------- */

export async function creerAgent(donnees) {
  const r = await envoyer("/api/agents", "POST", donnees);
  if (r.agent) {
    Etat.agents.push(r.agent);
    ecrireCache();
  }
  return r.agent;
}

export async function modifierAgent(id, champs) {
  await envoyer(`/api/agents/${id}`, "PATCH", champs);
  const a = Etat.agents.find((x) => x.id === id);
  if (a) {
    Object.assign(a, champs);
    ecrireCache();
  }
}

export async function enregistrerCategorie(donnees) {
  const r = await envoyer("/api/categories", "POST", donnees);
  const i = Etat.categories.findIndex((c) => c.id === r.categorie?.id);
  if (i >= 0) Etat.categories[i] = r.categorie;
  else if (r.categorie) Etat.categories.push(r.categorie);
  ecrireCache();
  return r.categorie;
}

/* --- Analyse d'une dictée par le serveur -------------------------- */

/**
 * Demande au serveur d'analyser la dictée (cascade d'IA).
 * Renvoie { fiche, fournisseur } ou { fiche: null, repli: "local", repriseLe }.
 * Toute panne est traitée comme un repli local : l'agent n'est jamais bloqué.
 */
export async function analyserParServeur(texte, fiche) {
  try {
    return await envoyer("/api/analyse", "POST", { texte, fiche });
  } catch (e) {
    if (e.reseau) return { fiche: null, repli: "local", raison: "hors_ligne" };
    if (e.statut === 503) return { fiche: null, repli: "local", raison: "ia_indisponible" };
    throw e;
  }
}

export const etatIA = () => appel("/api/ia/etat").catch(() => ({ fournisseurs: [] }));

/* --- Suivi de la connexion ---------------------------------------- */

export function surveillerReseau(auChangement) {
  const maj = () => {
    Etat.enLigne = navigator.onLine;
    auChangement(Etat.enLigne);
    if (Etat.enLigne && enAttente()) viderFile().then(() => auChangement(true));
  };
  addEventListener("online", maj);
  addEventListener("offline", maj);
}
