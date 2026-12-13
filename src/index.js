/**
 * Service technique — API et service des pages.
 *
 * Tourne sur Cloudflare Workers (offre gratuite, sans mise en veille).
 * Données : D1 (SQLite). Photos : R2. Aucune donnée d'exemple.
 */

import {
  agentConnecte,
  definirPremierMotDePasse,
  enteteCookie,
  fermerSession,
  hacherJeton,
  hacherMotDePasse,
  jetonDuCookie,
  maintenant,
  memeChaine,
  motDePasseValide,
  noterEssaiRate,
  oublierEssais,
  ouvrirSession,
  prolongerSession,
  tropDEssais,
  verifierMotDePasse,
} from "./auth.js";
import { analyser, anonymiser, etatCascade, fournisseursConfigures } from "./ia.js";

const json = (donnees, statut = 200, entetes = {}) =>
  new Response(JSON.stringify(donnees), {
    status: statut,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...entetes },
  });
const erreur = (message, statut = 400) => json({ erreur: message }, statut);
const idNouveau = () => crypto.randomUUID();
const texte = (v, max = 2000) => String(v ?? "").slice(0, max).trim();
const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;
const HEURE = /^\d{2}:\d{2}$/;

/* ------------------------------------------------------------------ *
 * Mise en forme
 * ------------------------------------------------------------------ */

function ficheSortie(ligne, agentsParIv, photosParIv) {
  return {
    id: ligne.id,
    titre: ligne.titre,
    categorieId: ligne.categorie_id,
    description: ligne.description,
    lieu: ligne.lieu,
    evenement: ligne.evenement,
    date: ligne.date,
    heureDebut: ligne.heure_debut,
    heureFin: ligne.heure_fin,
    dureeMin: ligne.duree_min,
    statut: ligne.statut,
    priorite: ligne.priorite,
    materiel: ligne.materiel,
    observations: ligne.observations,
    source: ligne.source,
    creePar: ligne.cree_par,
    creeLe: ligne.cree_le,
    modifieLe: ligne.modifie_le,
    supprimeLe: ligne.supprime_le,
    agents: agentsParIv.get(ligne.id) || [],
    photos: photosParIv.get(ligne.id) || [],
  };
}

/**
 * Le responsable voit toutes les fiches. Un agent ne voit que celles qu'il a
 * créées ou qui lui ont été confiées.
 */
const visibleDe = (agent) =>
  agent.estResponsable
    ? { sql: "", args: [] }
    : {
        sql: " AND (cree_par = ? OR id IN (SELECT intervention_id FROM affectations WHERE agent_id = ?))",
        args: [agent.id, agent.id],
      };

async function listerInterventions(db, { depuis = 0, agent } = {}) {
  const v = visibleDe(agent);
  const ivs = await db
    .prepare(`SELECT * FROM interventions WHERE modifie_le > ?${v.sql} ORDER BY date DESC, heure_debut DESC`)
    .bind(depuis, ...v.args)
    .all();
  const affs = await db.prepare("SELECT intervention_id, agent_id FROM affectations").all();
  const photos = await db.prepare("SELECT id, intervention_id, moment, cle_r2 FROM photos").all();
  const agentsParIv = new Map();
  for (const a of affs.results || []) {
    if (!agentsParIv.has(a.intervention_id)) agentsParIv.set(a.intervention_id, []);
    agentsParIv.get(a.intervention_id).push(a.agent_id);
  }
  const photosParIv = new Map();
  for (const p of photos.results || []) {
    if (!photosParIv.has(p.intervention_id)) photosParIv.set(p.intervention_id, []);
    photosParIv.get(p.intervention_id).push({ id: p.id, moment: p.moment, url: `/api/photos/${p.id}` });
  }
  return (ivs.results || []).map((l) => ficheSortie(l, agentsParIv, photosParIv));
}

/** Champs acceptés depuis le client, nettoyés. Toute autre clé est ignorée. */
function champsFiche(corps) {
  const f = {};
  if (corps.titre !== undefined) f.titre = texte(corps.titre, 300);
  if (corps.categorieId !== undefined) f.categorie_id = texte(corps.categorieId, 60) || null;
  if (corps.description !== undefined) f.description = texte(corps.description, 5000);
  if (corps.lieu !== undefined) f.lieu = texte(corps.lieu, 200);
  if (corps.evenement !== undefined) f.evenement = texte(corps.evenement, 200);
  // Une date vide = « sans date » (enregistrée comme texte vide). Une date
  // illisible reste refusée.
  if (corps.date !== undefined) f.date = corps.date === "" || corps.date === null ? "" : DATE_ISO.test(corps.date) ? corps.date : null;
  if (corps.heureDebut !== undefined) f.heure_debut = HEURE.test(corps.heureDebut) ? corps.heureDebut : "";
  if (corps.heureFin !== undefined) f.heure_fin = HEURE.test(corps.heureFin) ? corps.heureFin : "";
  if (corps.dureeMin !== undefined) {
    const n = Number(corps.dureeMin);
    f.duree_min = Number.isFinite(n) && n > 0 && n < 100_000 ? Math.round(n) : null;
  }
  if (corps.statut !== undefined)
    f.statut = ["a_faire", "en_cours", "termine"].includes(corps.statut) ? corps.statut : "a_faire";
  if (corps.priorite !== undefined)
    f.priorite = ["faible", "normal", "urgent"].includes(corps.priorite) ? corps.priorite : "normal";
  if (corps.materiel !== undefined) f.materiel = texte(corps.materiel, 500);
  if (corps.observations !== undefined) f.observations = texte(corps.observations, 2000);
  if (corps.source !== undefined) f.source = corps.source === "voix" ? "voix" : "manuel";
  return f;
}

/**
 * Met à jour l'équipe d'une intervention. Ceux qui y étaient déjà gardent leur
 * date d'affectation ; les nouveaux sont datés et on note qui les a mis : c'est
 * ce que regarde l'assistant pour prévenir leur téléphone d'une nouvelle mission.
 */
async function remplacerAffectations(db, ivId, agents, auteurId = null) {
  const ids = [...new Set((Array.isArray(agents) ? agents : []).map((a) => texte(a, 60)).filter(Boolean))].slice(0, 20);
  const connus = await db.prepare("SELECT id FROM agents").all();
  const valides = ids.filter((id) => (connus.results || []).some((a) => a.id === id));
  const avant = await db.prepare("SELECT agent_id FROM affectations WHERE intervention_id = ?").bind(ivId).all();
  const deja = new Set((avant.results || []).map((l) => l.agent_id));
  const t = maintenant();
  const ordres = [];
  for (const id of deja) {
    if (!valides.includes(id)) {
      ordres.push(db.prepare("DELETE FROM affectations WHERE intervention_id = ? AND agent_id = ?").bind(ivId, id));
    }
  }
  for (const id of valides) {
    if (deja.has(id)) continue;
    ordres.push(
      db
        .prepare("INSERT INTO affectations (intervention_id, agent_id, affecte_le, affecte_par) VALUES (?, ?, ?, ?)")
        .bind(ivId, id, t, auteurId),
    );
  }
  if (ordres.length) await db.batch(ordres);
  return valides;
}

/** Un agent modifie ses propres fiches ; le responsable modifie tout. */
async function peutModifier(db, agent, ivId) {
  if (agent.estResponsable) return true;
  const l = await db
    .prepare(
      `SELECT 1 FROM interventions i
        WHERE i.id = ? AND (i.cree_par = ?
              OR EXISTS (SELECT 1 FROM affectations f WHERE f.intervention_id = i.id AND f.agent_id = ?))`,
    )
    .bind(ivId, agent.id, agent.id)
    .first();
  return !!l;
}

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

async function routeur(request, env) {
  const url = new URL(request.url);
  const chemin = url.pathname;
  const methode = request.method;
  const db = env.DB;

  if (!chemin.startsWith("/api/")) return null; // servi par les pages statiques

  const typeEnvoi = request.headers.get("Content-Type") || "";
  const corps =
    ["POST", "PATCH", "PUT"].includes(methode) && typeEnvoi.includes("json")
      ? await request.json().catch(() => ({}))
      : {};

  /* --- Connexion ------------------------------------------------- */

  // L'écran de connexion montre les prénoms de l'équipe : chacun touche le sien.
  // « active » dit si la personne a déjà choisi son mot de passe. Rien d'autre
  // ne sort d'ici (ni rôle détaillé, ni date, ni empreinte de mot de passe).
  if (chemin === "/api/profils" && methode === "GET") {
    const r = await db
      .prepare(
        `SELECT identifiant, nom, role, mdp_hash IS NOT NULL AS active FROM agents
          WHERE actif = 1 ORDER BY CASE role WHEN 'responsable' THEN 0 ELSE 1 END, nom`,
      )
      .all();
    return json({
      profils: (r.results || []).map((a) => ({
        identifiant: a.identifiant,
        nom: a.nom,
        responsable: a.role === "responsable",
        active: !!a.active,
      })),
    });
  }

  if (chemin === "/api/connexion" && methode === "POST") {
    const identifiant = texte(corps.identifiant, 60).toLowerCase();
    const motDePasse = String(corps.motDePasse ?? "");
    // Coché par défaut sur l'écran : on garde le téléphone connecté.
    const longue = corps.resterConnecte !== false;
    if (!identifiant || !motDePasse) return erreur("Identifiant et mot de passe obligatoires.");

    const a = await db
      .prepare("SELECT * FROM agents WHERE identifiant = ? AND actif = 1")
      .bind(identifiant)
      .first();
    // Message volontairement identique dans tous les cas d'échec : ne dit pas
    // si l'identifiant existe.
    const refus = () => erreur("Identifiant ou mot de passe incorrect.", 401);
    if (!a) return refus();

    if (await tropDEssais(db, identifiant)) {
      return erreur("Trop d'essais ratés sur ce profil. Réessayez dans un quart d'heure.", 429);
    }

    if (!a.mdp_hash) {
      // Première connexion : l'agent choisit son mot de passe, protégé par le
      // code d'inscription du service. Ensuite, le profil est à lui seul.
      const code = String(corps.codeInscription ?? "");
      if (!env.CODE_INSCRIPTION) return erreur("Le code d'inscription n'est pas configuré sur le serveur.", 503);
      if (!memeChaine(code, env.CODE_INSCRIPTION)) {
        await noterEssaiRate(db, identifiant);
        return erreur("Code d'inscription incorrect.", 403);
      }
      if (!motDePasseValide(motDePasse)) return erreur("Choisissez un mot de passe de 8 caractères au minimum.");
      await definirPremierMotDePasse(db, { id: a.id }, motDePasse);
    } else if (!(await verifierMotDePasse(motDePasse, a.mdp_hash, a.mdp_salt))) {
      await noterEssaiRate(db, identifiant);
      return refus();
    }

    await oublierEssais(db, identifiant);
    const jeton = await ouvrirSession(db, a.id, longue);
    return json(
      { agent: { id: a.id, nom: a.nom, identifiant: a.identifiant, role: a.role, estResponsable: a.role === "responsable" } },
      200,
      { "Set-Cookie": enteteCookie(jeton, false, env.SANS_HTTPS !== "1", longue) },
    );
  }

  if (chemin === "/api/deconnexion" && methode === "POST") {
    await fermerSession(db, jetonDuCookie(request));
    return json({ ok: true }, 200, { "Set-Cookie": enteteCookie("", true, env.SANS_HTTPS !== "1") });
  }

  /* --- Tout le reste exige une session --------------------------- */

  const agent = await agentConnecte(db, request);
  if (!agent) return erreur("Connexion nécessaire.", 401);

  if (chemin === "/api/moi" && methode === "GET") {
    // L'application appelle /api/moi à chaque ouverture : c'est là que
    // « rester connecté » repart pour six mois.
    const jeton = jetonDuCookie(request);
    const prolongee = await prolongerSession(db, jeton);
    return json(
      { agent, ia: { fournisseurs: await etatCascade(env, db) } },
      200,
      prolongee ? { "Set-Cookie": enteteCookie(jeton, false, env.SANS_HTTPS !== "1") } : {},
    );
  }

  // État de la cascade : qui est disponible, qui est au quota, et jusqu'à quand.
  if (chemin === "/api/ia/etat" && methode === "GET") {
    return json({ fournisseurs: await etatCascade(env, db), horloge: maintenant() });
  }

  if (chemin === "/api/motdepasse" && methode === "POST") {
    const ancien = String(corps.ancien ?? "");
    const nouveau = String(corps.nouveau ?? "");
    if (!motDePasseValide(nouveau)) return erreur("Le nouveau mot de passe doit faire 8 caractères au minimum.");
    const a = await db.prepare("SELECT mdp_hash, mdp_salt FROM agents WHERE id = ?").bind(agent.id).first();
    if (!(await verifierMotDePasse(ancien, a.mdp_hash, a.mdp_salt))) return erreur("Ancien mot de passe incorrect.", 403);
    const { hash, sel } = await hacherMotDePasse(nouveau);
    await db.prepare("UPDATE agents SET mdp_hash = ?, mdp_salt = ?, mdp_a_changer = 0 WHERE id = ?").bind(hash, sel, agent.id).run();
    // Les autres téléphones connectés avec l'ancien mot de passe sont déconnectés.
    await db
      .prepare("DELETE FROM sessions WHERE agent_id = ? AND token_hash != ?")
      .bind(agent.id, await hacherJeton(jetonDuCookie(request) || ""))
      .run();
    return json({ ok: true });
  }

  /* --- Agents ---------------------------------------------------- */

  if (chemin === "/api/agents" && methode === "GET") {
    const r = await db.prepare("SELECT id, nom, identifiant, role, actif FROM agents ORDER BY role DESC, nom").all();
    return json({ agents: (r.results || []).map((a) => ({ ...a, actif: !!a.actif })) });
  }

  if (chemin === "/api/agents" && methode === "POST") {
    if (!agent.estResponsable) return erreur("Réservé au responsable.", 403);
    const nom = texte(corps.nom, 120);
    const identifiant = texte(corps.identifiant, 60).toLowerCase().replace(/[^a-z0-9._-]/g, "");
    if (!nom || !identifiant) return erreur("Nom et identifiant obligatoires.");
    const role = corps.role === "responsable" ? "responsable" : "agent";
    const existe = await db.prepare("SELECT 1 FROM agents WHERE identifiant = ?").bind(identifiant).first();
    if (existe) return erreur("Cet identifiant est déjà pris.", 409);
    const id = idNouveau();
    await db
      .prepare("INSERT INTO agents (id, nom, identifiant, role, actif, mdp_a_changer, cree_le) VALUES (?, ?, ?, ?, 1, 1, ?)")
      .bind(id, nom, identifiant, role, maintenant())
      .run();
    return json({ agent: { id, nom, identifiant, role, actif: true } }, 201);
  }

  const majAgent = chemin.match(/^\/api\/agents\/([\w-]+)$/);
  if (majAgent && methode === "PATCH") {
    if (!agent.estResponsable) return erreur("Réservé au responsable.", 403);
    const id = majAgent[1];
    const champs = [];
    const valeurs = [];
    if (corps.nom !== undefined) (champs.push("nom = ?"), valeurs.push(texte(corps.nom, 120)));
    if (corps.role !== undefined) (champs.push("role = ?"), valeurs.push(corps.role === "responsable" ? "responsable" : "agent"));
    if (corps.actif !== undefined) (champs.push("actif = ?"), valeurs.push(corps.actif ? 1 : 0));
    if (corps.reinitialiserMotDePasse) champs.push("mdp_hash = NULL, mdp_salt = NULL, mdp_a_changer = 1");
    if (!champs.length) return erreur("Rien à modifier.");
    // Au moins un responsable actif doit subsister.
    if (corps.role === "agent" || corps.actif === false) {
      const n = await db
        .prepare("SELECT COUNT(*) AS n FROM agents WHERE role = 'responsable' AND actif = 1 AND id != ?")
        .bind(id)
        .first();
      if (!n.n) return erreur("Gardez au moins un responsable actif.", 409);
    }
    valeurs.push(id);
    await db.prepare(`UPDATE agents SET ${champs.join(", ")} WHERE id = ?`).bind(...valeurs).run();
    // Mot de passe réinitialisé (téléphone perdu, oubli) : ses téléphones encore
    // connectés sont déconnectés, et il refait sa première connexion.
    // Le compteur d'essais ratés repart à zéro : il a sans doute insisté avant
    // d'appeler, il ne doit pas attendre un quart d'heure de plus.
    if (corps.reinitialiserMotDePasse) {
      const cible = await db.prepare("SELECT identifiant FROM agents WHERE id = ?").bind(id).first();
      await db.prepare("DELETE FROM sessions WHERE agent_id = ?").bind(id).run();
      if (cible) await oublierEssais(db, cible.identifiant);
    }
    return json({ ok: true });
  }

  /* --- Catégories ------------------------------------------------ */

  if (chemin === "/api/categories" && methode === "GET") {
    const r = await db.prepare("SELECT id, emoji, nom, couleur FROM categories ORDER BY rang, nom").all();
    return json({ categories: r.results || [] });
  }

  if (chemin === "/api/categories" && methode === "POST") {
    if (!agent.estResponsable) return erreur("Réservé au responsable.", 403);
    const nom = texte(corps.nom, 120);
    if (!nom) return erreur("Nom obligatoire.");
    const id = texte(corps.id, 60) || idNouveau().slice(0, 8);
    await db
      .prepare("INSERT OR REPLACE INTO categories (id, emoji, nom, couleur, rang) VALUES (?, ?, ?, ?, ?)")
      .bind(id, texte(corps.emoji, 8) || "📌", nom, texte(corps.couleur, 20) || "#0D5C4F", Number(corps.rang) || 99)
      .run();
    return json({ categorie: { id, emoji: texte(corps.emoji, 8) || "📌", nom, couleur: texte(corps.couleur, 20) || "#0D5C4F" } }, 201);
  }

  /* --- Interventions --------------------------------------------- */

  if (chemin === "/api/interventions" && methode === "GET") {
    const depuis = Number(url.searchParams.get("depuis")) || 0;
    return json({ interventions: await listerInterventions(db, { depuis, agent }), horloge: maintenant() });
  }

  if (chemin === "/api/interventions" && methode === "POST") {
    const f = champsFiche(corps);
    if (!f.titre) return erreur("Indiquez un titre.");
    if (f.date === null) return erreur("Date illisible (AAAA-MM-JJ).");
    f.date = f.date ?? "";
    const t = maintenant();
    const id = idNouveau();
    await db
      .prepare(
        `INSERT INTO interventions
           (id, titre, categorie_id, description, lieu, evenement, date, heure_debut, heure_fin, duree_min,
            statut, priorite, materiel, observations, source, cree_par, cree_le, modifie_le)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id, f.titre, f.categorie_id ?? null, f.description ?? "", f.lieu ?? "", f.evenement ?? "", f.date,
        f.heure_debut ?? "", f.heure_fin ?? "", f.duree_min ?? null, f.statut ?? "a_faire",
        f.priorite ?? "normal", f.materiel ?? "", f.observations ?? "", f.source ?? "manuel",
        agent.id, t, t,
      )
      .run();
    // Sans agent précisé, la fiche revient à son auteur. Le responsable peut
    // en affecter d'autres (« Donner du travail »).
    const agents = Array.isArray(corps.agents) && corps.agents.length ? corps.agents : [agent.id];
    const affectes = await remplacerAffectations(db, id, agents, agent.id);
    return json({ intervention: { id, ...corps, agents: affectes, creePar: agent.id, creeLe: t, modifieLe: t } }, 201);
  }

  const uneIv = chemin.match(/^\/api\/interventions\/([\w-]+)$/);
  if (uneIv && (methode === "PATCH" || methode === "DELETE")) {
    const id = uneIv[1];
    const existe = await db.prepare("SELECT id FROM interventions WHERE id = ? AND supprime_le IS NULL").bind(id).first();
    if (!existe) return erreur("Intervention introuvable.", 404);
    if (!(await peutModifier(db, agent, id))) return erreur("Vous ne pouvez modifier que vos interventions.", 403);
    const t = maintenant();

    if (methode === "DELETE") {
      await db.prepare("UPDATE interventions SET supprime_le = ?, modifie_le = ? WHERE id = ?").bind(t, t, id).run();
      return json({ ok: true });
    }

    const f = champsFiche(corps);
    if (f.date === null) return erreur("Date illisible (AAAA-MM-JJ).");
    const champs = Object.keys(f);
    if (champs.length) {
      await db
        .prepare(`UPDATE interventions SET ${champs.map((c) => `${c} = ?`).join(", ")}, modifie_le = ? WHERE id = ?`)
        .bind(...champs.map((c) => f[c]), t, id)
        .run();
    }
    if (corps.agents !== undefined) {
      if (!agent.estResponsable && !f.statut) {
        // Un agent peut se retirer ou s'ajouter, mais pas réaffecter l'équipe.
        const voulus = Array.isArray(corps.agents) ? corps.agents : [];
        if (voulus.some((x) => x !== agent.id)) return erreur("Seul le responsable affecte les autres agents.", 403);
      }
      await remplacerAffectations(db, id, corps.agents, agent.id);
    }
    return json({ ok: true, modifieLe: t });
  }

  /* --- Photos ---------------------------------------------------- */

  if (chemin === "/api/photos" && methode === "POST") {
    // Envoi en multipart : intervention, moment (avant/apres) et le fichier.
    const formulaire = await request.formData().catch(() => null);
    if (!formulaire) return erreur("Envoi illisible.");
    const ivId = texte(formulaire.get("interventionId"), 60);
    const moment = formulaire.get("moment") === "apres" ? "apres" : "avant";
    const fichier = formulaire.get("photo");
    if (!ivId || !fichier || typeof fichier === "string") return erreur("Intervention et photo obligatoires.");
    if (!String(fichier.type || "").startsWith("image/")) return erreur("Seules les images sont acceptées.");
    if (fichier.size > 6 * 1024 * 1024) return erreur("Photo trop lourde (6 Mo maximum).", 413);
    const existe = await db.prepare("SELECT id FROM interventions WHERE id = ? AND supprime_le IS NULL").bind(ivId).first();
    if (!existe) return erreur("Intervention introuvable.", 404);
    if (!(await peutModifier(db, agent, ivId))) return erreur("Vous ne pouvez modifier que vos interventions.", 403);

    const id = idNouveau();
    const cle = `${ivId}/${moment}/${id}.jpg`;
    await env.PHOTOS.put(cle, fichier.stream(), {
      httpMetadata: { contentType: fichier.type || "image/jpeg" },
    });
    const t = maintenant();
    await db
      .prepare("INSERT INTO photos (id, intervention_id, moment, cle_r2, cree_le) VALUES (?, ?, ?, ?, ?)")
      .bind(id, ivId, moment, cle, t)
      .run();
    await db.prepare("UPDATE interventions SET modifie_le = ? WHERE id = ?").bind(t, ivId).run();
    return json({ photo: { id, moment, url: `/api/photos/${id}` } }, 201);
  }

  const supprPhoto = chemin.match(/^\/api\/photos\/([\w-]+)$/);
  if (supprPhoto && methode === "DELETE") {
    const p = await db.prepare("SELECT id, intervention_id, cle_r2 FROM photos WHERE id = ?").bind(supprPhoto[1]).first();
    if (!p) return erreur("Photo introuvable.", 404);
    if (!(await peutModifier(db, agent, p.intervention_id))) return erreur("Modification non autorisée.", 403);
    await env.PHOTOS.delete(p.cle_r2).catch(() => {});
    await db.prepare("DELETE FROM photos WHERE id = ?").bind(p.id).run();
    await db.prepare("UPDATE interventions SET modifie_le = ? WHERE id = ?").bind(maintenant(), p.intervention_id).run();
    return json({ ok: true });
  }

  const unePhoto = chemin.match(/^\/api\/photos\/([\w-]+)$/);
  if (unePhoto && methode === "GET") {
    const p = await db.prepare("SELECT cle_r2, intervention_id FROM photos WHERE id = ?").bind(unePhoto[1]).first();
    if (!p) return erreur("Photo introuvable.", 404);
    // Une photo suit la fiche : même règle de visibilité.
    const v = visibleDe(agent);
    const vue = await db
      .prepare(`SELECT 1 FROM interventions WHERE id = ?${v.sql}`)
      .bind(p.intervention_id, ...v.args)
      .first();
    if (!vue) return erreur("Photo introuvable.", 404);
    const objet = await env.PHOTOS.get(p.cle_r2);
    if (!objet) return erreur("Photo introuvable.", 404);
    return new Response(objet.body, {
      headers: { "Content-Type": objet.httpMetadata?.contentType || "image/jpeg", "Cache-Control": "private, max-age=3600" },
    });
  }

  /* --- Notifications sur le téléphone ----------------------------- */

  // La clé publique que le téléphone doit connaître pour s'abonner.
  if (chemin === "/api/push/cle" && methode === "GET") {
    return json({ cle: env.VAPID_PUBLIQUE || null, actif: !!(env.VAPID_PUBLIQUE && env.VAPID_PRIVEE) });
  }

  if (chemin === "/api/push/abonnement" && methode === "POST") {
    const ab = corps.abonnement || {};
    const point = texte(ab.endpoint, 600);
    const p256dh = texte(ab.keys?.p256dh, 200);
    const auth = texte(ab.keys?.auth, 200);
    if (!point || !p256dh || !auth) return erreur("Abonnement incomplet.");
    const t = maintenant();
    await db
      .prepare(
        `INSERT INTO abonnements_push (endpoint, agent_id, p256dh, auth, appareil, cree_le, vu_le)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET agent_id = excluded.agent_id, p256dh = excluded.p256dh,
           auth = excluded.auth, vu_le = excluded.vu_le`,
      )
      .bind(point, agent.id, p256dh, auth, texte(corps.appareil, 120), t, t)
      .run();
    return json({ ok: true });
  }

  if (chemin === "/api/push/abonnement" && methode === "DELETE") {
    const point = texte(corps.endpoint, 600);
    if (point) await db.prepare("DELETE FROM abonnements_push WHERE endpoint = ? AND agent_id = ?").bind(point, agent.id).run();
    return json({ ok: true });
  }

  // Réglages de l'agent : recevoir ou non, et à quelle heure le bilan.
  if (chemin === "/api/push/reglages" && methode === "POST") {
    const champs = [];
    const valeurs = [];
    if (corps.notifications !== undefined) (champs.push("notifications = ?"), valeurs.push(corps.notifications ? 1 : 0));
    if (corps.heureBilan !== undefined && HEURE.test(corps.heureBilan)) (champs.push("heure_bilan = ?"), valeurs.push(corps.heureBilan));
    if (!champs.length) return erreur("Rien à modifier.");
    valeurs.push(agent.id);
    await db.prepare(`UPDATE agents SET ${champs.join(", ")} WHERE id = ?`).bind(...valeurs).run();
    return json({ ok: true });
  }

  /* --- Rappels « rappelle-moi de … » ------------------------------- */

  /* --- Liste de courses : commune à toute l'équipe --------------- */

  const achatJSON = (x) => ({
    id: x.id, libelle: x.libelle, quantite: x.quantite, magasin: x.magasin, urgent: !!x.urgent,
    ajoutePar: x.ajoute_par, ajouteLe: x.ajoute_le, achetePar: x.achete_par || null, acheteLe: x.achete_le || null,
  });

  if (chemin === "/api/achats" && methode === "GET") {
    // Ce qui reste à acheter, et ce qui a été acheté ces 60 derniers jours.
    const r = await db
      .prepare("SELECT * FROM achats WHERE achete_le IS NULL OR achete_le > ? ORDER BY urgent DESC, ajoute_le")
      .bind(maintenant() - 60 * 86400)
      .all();
    return json({ achats: (r.results || []).map(achatJSON) });
  }

  if (chemin === "/api/achats" && methode === "POST") {
    const libelle = texte(corps.libelle, 200);
    if (!libelle) return erreur("Dites ce qu'il faut acheter.");
    const ligne = {
      id: idNouveau(), libelle, quantite: texte(corps.quantite, 60), magasin: texte(corps.magasin, 80),
      urgent: corps.urgent ? 1 : 0, ajoute_par: agent.id, ajoute_le: maintenant(),
    };
    await db
      .prepare("INSERT INTO achats (id, libelle, quantite, magasin, urgent, ajoute_par, ajoute_le) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(ligne.id, ligne.libelle, ligne.quantite, ligne.magasin, ligne.urgent, ligne.ajoute_par, ligne.ajoute_le)
      .run();
    return json({ achat: achatJSON(ligne) }, 201);
  }

  const unAchat = chemin.match(/^\/api\/achats\/([\w-]+)$/);
  if (unAchat && methode === "PATCH") {
    const x = await db.prepare("SELECT * FROM achats WHERE id = ?").bind(unAchat[1]).first();
    if (!x) return erreur("Article introuvable.", 404);
    if (corps.achete !== undefined) {
      x.achete_par = corps.achete ? agent.id : null;
      x.achete_le = corps.achete ? maintenant() : null;
    }
    if (corps.libelle !== undefined) x.libelle = texte(corps.libelle, 200) || x.libelle;
    if (corps.quantite !== undefined) x.quantite = texte(corps.quantite, 60);
    if (corps.magasin !== undefined) x.magasin = texte(corps.magasin, 80);
    if (corps.urgent !== undefined) x.urgent = corps.urgent ? 1 : 0;
    await db
      .prepare("UPDATE achats SET libelle = ?, quantite = ?, magasin = ?, urgent = ?, achete_par = ?, achete_le = ? WHERE id = ?")
      .bind(x.libelle, x.quantite, x.magasin, x.urgent, x.achete_par, x.achete_le, x.id)
      .run();
    return json({ achat: achatJSON(x) });
  }

  if (unAchat && methode === "DELETE") {
    await db.prepare("DELETE FROM achats WHERE id = ?").bind(unAchat[1]).run();
    return json({ ok: true });
  }

  if (chemin === "/api/rappels" && methode === "GET") {
    const r = await db
      .prepare("SELECT id, texte, date, heure, fait_le FROM rappels WHERE agent_id = ? AND fait_le IS NULL ORDER BY date")
      .bind(agent.id)
      .all();
    return json({ rappels: (r.results || []).map((x) => ({ id: x.id, texte: x.texte, date: x.date, heure: x.heure })) });
  }

  if (chemin === "/api/rappels" && methode === "POST") {
    const quoi = texte(corps.texte, 300);
    if (!quoi) return erreur("Dites-moi quoi vous rappeler.");
    const date = DATE_ISO.test(corps.date) ? corps.date : new Date().toISOString().slice(0, 10);
    const id = idNouveau();
    await db
      .prepare("INSERT INTO rappels (id, agent_id, texte, date, heure, cree_le) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, agent.id, quoi, date, HEURE.test(corps.heure) ? corps.heure : "", maintenant())
      .run();
    return json({ rappel: { id, texte: quoi, date } }, 201);
  }

  const unRappel = chemin.match(/^\/api\/rappels\/([\w-]+)$/);
  if (unRappel && methode === "DELETE") {
    await db.prepare("UPDATE rappels SET fait_le = ? WHERE id = ? AND agent_id = ?").bind(maintenant(), unRappel[1], agent.id).run();
    return json({ ok: true });
  }

  /* --- Analyse d'une dictée -------------------------------------- */

  if (chemin === "/api/analyse" && methode === "POST") {
    const dit = texte(corps.texte, 4000);
    if (!dit) return erreur("Rien à analyser.");
    if (!fournisseursConfigures(env).length) {
      // Aucune clé posée : l'application analyse sur le téléphone.
      return json({ fiche: null, fournisseur: null, repli: "local", raison: "aucune_ia_configuree" }, 503);
    }
    const [cats, noms, lieux] = await Promise.all([
      db.prepare("SELECT id, nom FROM categories ORDER BY rang").all(),
      db.prepare("SELECT nom FROM agents").all(),
      db.prepare("SELECT DISTINCT lieu FROM interventions WHERE lieu != '' ORDER BY lieu LIMIT 200").all(),
    ]);
    const listeNoms = (noms.results || []).map((a) => a.nom);
    const { fiche, fournisseur, essais, tousEpuises } = await analyser(env, db, {
      // Les noms des agents ne sortent jamais du serveur.
      texte: anonymiser(dit, listeNoms),
      categories: cats.results || [],
      lieux: (lieux.results || []).map((l) => l.lieu),
      aujourdhui: new Date().toISOString().slice(0, 10),
      fiche: corps.fiche || null,
    });
    if (fiche) return json({ fiche, fournisseur, essais });
    // Toutes les IA au quota ou en panne : l'application prend le relais sur
    // le téléphone. La prochaine reprise est indiquée, pour l'afficher.
    const etat = await etatCascade(env, db);
    const reprises = etat.map((f) => f.repriseLe).filter(Boolean);
    return json(
      {
        fiche: null,
        fournisseur: null,
        repli: "local",
        raison: tousEpuises ? "toutes_au_quota" : "aucune_reponse",
        repriseLe: reprises.length ? Math.min(...reprises) : 0,
        essais,
        fournisseurs: etat,
      },
      503,
    );
  }

  return erreur("Route inconnue.", 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const reponse = await routeur(request, env);
      if (reponse) return reponse;
      // Pages statiques (interface). Configuré par [assets] dans wrangler.toml.
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Interface absente", { status: 404 });
    } catch (e) {
      // Le détail reste dans les journaux du serveur, pas dans la réponse.
      console.error("erreur serveur", e?.stack || e);
      return erreur("Erreur du serveur. Réessayez.", 500);
    }
  },
};
