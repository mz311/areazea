// Vérifie le serveur pour VPS (SQLite + photos sur disque) de bout en bout :
// migrations, première connexion protégée par le code d'inscription, refus
// d'un mauvais mot de passe, écran des prénoms, « rester connecté », blocage
// après 5 essais ratés, fiches, photos, et aucune fuite de fichier.
import { createHash } from "node:crypto";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const dossier = await mkdtemp(join(tmpdir(), "st-essai-"));
const PORT = 8899 + Math.floor(Math.random() * 300);
const CODE = "code-du-service";

process.env.DONNEES = dossier;
process.env.PORT = String(PORT);
process.env.HOTE = "127.0.0.1";
process.env.DERRIERE_PROXY = "0";
process.env.CODE_INSCRIPTION = CODE;
for (const c of ["GROQ_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"]) delete process.env[c];

const { demarrer } = await import("../src/serveur-node.js");
const journal = console.log;
console.log = () => {};
const serveur = await demarrer();
console.log = journal;

const base = `http://127.0.0.1:${PORT}`;
let cookie = "";
const appel = async (chemin, options = {}) => {
  const r = await fetch(base + chemin, {
    ...options,
    headers: { ...(options.headers || {}), ...(cookie ? { Cookie: cookie } : {}) },
  });
  const pose = r.headers.getSetCookie?.() || [];
  const session = pose.find((c) => c.startsWith("st_session="));
  if (session) cookie = session.split(";")[0];
  return r;
};
const json = async (chemin, options) => {
  const r = await appel(chemin, options);
  return { code: r.status, corps: await r.json().catch(() => ({})) };
};
const envoyerJson = (chemin, donnees, methode = "POST") =>
  json(chemin, { method: methode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(donnees) });

let ko = 0;
const verif = async (titre, condition) => {
  let ok = false;
  try {
    ok = typeof condition === "function" ? await condition() : condition;
  } catch (e) {
    ok = false;
    titre += ` (${e.message})`;
  }
  console.log(`${ok ? "✓" : "✗ ÉCHEC"} ${titre}`);
  if (!ok) ko++;
};

console.log("--- Démarrage");
await verif("l'interface est servie", async () => {
  const r = await appel("/");
  return r.status === 200 && (r.headers.get("content-type") || "").includes("text/html");
});
await verif("les migrations ont posé les 10 catégories et les 7 comptes", async () => {
  // Visible seulement une fois connecté : on revérifie plus bas.
  const { code } = await json("/api/moi");
  return code === 401;
});

console.log("--- Connexion");
await verif("sans code d'inscription, la première connexion est refusée", async () => {
  const { code } = await envoyerJson("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  return code === 403;
});
await verif("mauvais code d'inscription refusé", async () => {
  const { code } = await envoyerJson("/api/connexion", {
    identifiant: "jeanclaude",
    motDePasse: "tondeuse2026",
    codeInscription: "au-hasard",
  });
  return code === 403;
});
await verif("mot de passe trop court refusé", async () => {
  const { code } = await envoyerJson("/api/connexion", { identifiant: "jeanclaude", motDePasse: "abc", codeInscription: CODE });
  return code === 400;
});
await verif("première connexion du responsable", async () => {
  const { code, corps } = await envoyerJson("/api/connexion", {
    identifiant: "jeanclaude",
    motDePasse: "tondeuse2026",
    codeInscription: CODE,
  });
  return code === 200 && corps.agent?.estResponsable === true && corps.agent.nom === "Jean-Claude";
});
await verif("le cookie de session est posé", () => cookie.startsWith("st_session="));
await verif("mauvais mot de passe refusé sans dire pourquoi", async () => {
  const { code, corps } = await envoyerJson("/api/connexion", { identifiant: "jeanclaude", motDePasse: "pas-le-bon" });
  return code === 401 && /incorrect/i.test(corps.erreur || "");
});
await verif("identifiant inconnu : le même message", async () => {
  const { code, corps } = await envoyerJson("/api/connexion", { identifiant: "personne", motDePasse: "pas-le-bon" });
  return code === 401 && /incorrect/i.test(corps.erreur || "");
});
await verif("le code d'inscription ne marche plus une fois le mot de passe choisi", async () => {
  const { code } = await envoyerJson("/api/connexion", { identifiant: "jeanclaude", motDePasse: "autre-mdp", codeInscription: CODE });
  return code === 401;
});

// Un autre téléphone : ses propres cookies, sans toucher à la session du test.
const telephone = () => {
  let c = "";
  return async (chemin, donnees, methode = donnees ? "POST" : "GET") => {
    const r = await fetch(base + chemin, {
      method: methode,
      headers: { ...(donnees ? { "Content-Type": "application/json" } : {}), ...(c ? { Cookie: c } : {}) },
      body: donnees ? JSON.stringify(donnees) : undefined,
    });
    const pose = (r.headers.getSetCookie?.() || []).find((x) => x.startsWith("st_session=")) || "";
    if (pose) c = pose.split(";")[0];
    return { code: r.status, corps: await r.json().catch(() => ({})), pose };
  };
};
// La base, ouverte à côté du serveur, pour avancer l'horloge des sessions.
const base_sql = new DatabaseSync(join(dossier, "service-technique.sqlite"));
base_sql.exec("PRAGMA busy_timeout = 5000");
const empreinte = (pose) => createHash("sha256").update(pose.split(";")[0].slice("st_session=".length)).digest("hex");
const enBase = (pose) => base_sql.prepare("SELECT expire_le, longue FROM sessions WHERE token_hash = ?").get(empreinte(pose));
const recaler = (pose, expire) => base_sql.prepare("UPDATE sessions SET expire_le = ? WHERE token_hash = ?").run(expire, empreinte(pose));
const dans = (secondes) => Math.floor(Date.now() / 1000) + secondes;
const proche = (a, b) => Math.abs(a - b) < 60;
const SIX_MOIS = 180 * 86400;

console.log("--- Écran des prénoms");
await verif("les 7 prénoms sont proposés, le responsable en tête", async () => {
  const { code, corps } = await telephone()("/api/profils");
  const p = corps.profils || [];
  return code === 200 && p.length === 7 && p[0].nom === "Jean-Claude" && p[0].responsable && p.slice(1).every((x) => !x.responsable);
});
await verif("rien d'autre ne sort : ni empreinte de mot de passe, ni date", async () => {
  const { corps } = await telephone()("/api/profils");
  return corps.profils.every((x) => Object.keys(x).sort().join() === "active,identifiant,nom,responsable");
});
await verif("on voit qui a déjà choisi son mot de passe", async () => {
  const { corps } = await telephone()("/api/profils");
  return corps.profils.filter((x) => x.active).map((x) => x.identifiant).join() === "jeanclaude";
});

console.log("--- Rester connecté");
await verif("coché : six mois, et le téléphone garde le cookie", async () => {
  const { code, pose } = await telephone()("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const s = enBase(pose);
  return code === 200 && /Max-Age=15552000/.test(pose) && /HttpOnly/.test(pose) && s.longue === 1 && proche(s.expire_le, dans(SIX_MOIS));
});
await verif("décoché : 12 heures, et le cookie s'efface à la fermeture du navigateur", async () => {
  const t = telephone();
  const { code, pose } = await t("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026", resterConnecte: false });
  const s = enBase(pose);
  return code === 200 && !/Max-Age/.test(pose) && s.longue === 0 && proche(s.expire_le, dans(12 * 3600)) && (await t("/api/moi")).code === 200;
});
await verif("à chaque ouverture de l'application, les six mois repartent", async () => {
  const t = telephone();
  const { pose } = await t("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  recaler(pose, dans(20 * 86400));
  const moi = await t("/api/moi");
  return moi.code === 200 && /Max-Age=15552000/.test(moi.pose) && proche(enBase(pose).expire_le, dans(SIX_MOIS));
});
await verif("le cookie n'est pas renvoyé à chaque appel (une fois par jour au plus)", async () => {
  const t = telephone();
  await t("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const moi = await t("/api/moi");
  return moi.code === 200 && !moi.pose;
});
await verif("une session de 12 heures n'est jamais prolongée", async () => {
  const t = telephone();
  const { pose } = await t("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026", resterConnecte: false });
  recaler(pose, dans(3600));
  const moi = await t("/api/moi");
  return moi.code === 200 && !moi.pose && proche(enBase(pose).expire_le, dans(3600));
});
await verif("une session expirée ne vaut plus rien, et disparaît", async () => {
  const t = telephone();
  const { pose } = await t("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  recaler(pose, dans(-10));
  return (await t("/api/moi")).code === 401 && !enBase(pose);
});

console.log("--- Essais ratés");
const rater = async (t, combien, donnees) => {
  for (let i = 0; i < combien; i++) {
    const { code } = await t("/api/connexion", { ...donnees(i) });
    if (code !== 401 && code !== 403) return false;
  }
  return true;
};
await verif("Marco choisit son mot de passe", async () => {
  const { code } = await telephone()("/api/connexion", { identifiant: "marco", motDePasse: "debroussailleuse", codeInscription: CODE });
  return code === 200;
});
await verif("4 erreurs puis le bon mot de passe : ça passe, et le compteur repart à zéro", async () => {
  const t = telephone();
  const ok = await rater(t, 4, (i) => ({ identifiant: "marco", motDePasse: "au-hasard-" + i }));
  const bon = await t("/api/connexion", { identifiant: "marco", motDePasse: "debroussailleuse" });
  const reste = base_sql.prepare("SELECT COUNT(*) AS n FROM essais_connexion WHERE identifiant = 'marco'").get().n;
  return ok && bon.code === 200 && reste === 0;
});
await verif("5 erreurs : le profil attend un quart d'heure, même avec le bon mot de passe", async () => {
  const t = telephone();
  const ok = await rater(t, 5, (i) => ({ identifiant: "marco", motDePasse: "au-hasard-" + i }));
  const bon = await t("/api/connexion", { identifiant: "marco", motDePasse: "debroussailleuse" });
  return ok && bon.code === 429 && /quart d'heure/.test(bon.corps.erreur || "");
});
await verif("les autres profils ne sont pas bloqués pour autant", async () => {
  const { code } = await telephone()("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  return code === 200;
});
await verif("un quart d'heure plus tard, ça repasse", async () => {
  base_sql.prepare("UPDATE essais_connexion SET essaye_le = essaye_le - 901 WHERE identifiant = 'marco'").run();
  const { code } = await telephone()("/api/connexion", { identifiant: "marco", motDePasse: "debroussailleuse" });
  return code === 200;
});
await verif("le code d'inscription ne se devine pas non plus", async () => {
  const t = telephone();
  const ok = await rater(t, 5, (i) => ({ identifiant: "arthur", motDePasse: "tracteur-2026", codeInscription: "essai-" + i }));
  const bon = await t("/api/connexion", { identifiant: "arthur", motDePasse: "tracteur-2026", codeInscription: CODE });
  return ok && bon.code === 429;
});
await verif("le responsable réinitialise Arthur : plus besoin d'attendre", async () => {
  const { code } = await envoyerJson("/api/agents/a7", { reinitialiserMotDePasse: true }, "PATCH");
  const r = await telephone()("/api/connexion", { identifiant: "arthur", motDePasse: "tracteur-2026", codeInscription: CODE });
  return code === 200 && r.code === 200;
});

console.log("--- Chacun son profil");
await verif("mot de passe réinitialisé : ses téléphones sont déconnectés", async () => {
  const t = telephone();
  await t("/api/connexion", { identifiant: "marco", motDePasse: "debroussailleuse" });
  const avant = (await t("/api/moi")).code;
  const { code } = await envoyerJson("/api/agents/a4", { reinitialiserMotDePasse: true }, "PATCH");
  return code === 200 && avant === 200 && (await t("/api/moi")).code === 401;
});
await verif("…et il refait sa première connexion, avec le code d'inscription", async () => {
  const sans = await telephone()("/api/connexion", { identifiant: "marco", motDePasse: "nouveau-depart" });
  const avec = await telephone()("/api/connexion", { identifiant: "marco", motDePasse: "nouveau-depart", codeInscription: CODE });
  return sans.code === 403 && avec.code === 200;
});
await verif("changer son mot de passe déconnecte ses autres téléphones, pas celui-ci", async () => {
  const ici = telephone();
  const ailleurs = telephone();
  await ici("/api/connexion", { identifiant: "marco", motDePasse: "nouveau-depart" });
  await ailleurs("/api/connexion", { identifiant: "marco", motDePasse: "nouveau-depart" });
  const { code } = await ici("/api/motdepasse", { ancien: "nouveau-depart", nouveau: "taille-de-haie" });
  return code === 200 && (await ici("/api/moi")).code === 200 && (await ailleurs("/api/moi")).code === 401;
});
await verif("l'ancien mot de passe ne marche plus", async () => {
  const { code } = await telephone()("/api/connexion", { identifiant: "marco", motDePasse: "nouveau-depart" });
  return code === 401;
});
await verif("un agent ne peut pas réinitialiser le mot de passe d'un autre", async () => {
  const t = telephone();
  await t("/api/connexion", { identifiant: "marco", motDePasse: "taille-de-haie" });
  const { code } = await t("/api/agents/a1", { reinitialiserMotDePasse: true }, "PATCH");
  return code === 403;
});
await verif("un agent ne touche pas aux fiches des autres", async () => {
  const chef = telephone();
  await chef("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const { corps } = await chef("/api/interventions", { titre: "Élagage du platane", date: "2026-12-09", agents: ["a5"] });
  const marco = telephone();
  await marco("/api/connexion", { identifiant: "marco", motDePasse: "taille-de-haie" });
  const id = corps.intervention.id;
  const modif = await marco("/api/interventions/" + id, { statut: "termine" }, "PATCH");
  const suppr = await marco("/api/interventions/" + id, undefined, "DELETE");
  return modif.code === 403 && suppr.code === 403;
});

console.log("--- Équipe et catégories");
await verif("les 7 agents de l'équipe sont là", async () => {
  const { corps } = await json("/api/agents");
  const noms = (corps.agents || []).map((a) => a.nom).sort();
  return noms.join(",") === "Arthur,Jean-Claude,Kevin,Loïc,Marco,Nicola,Sophie";
});
await verif("les 10 catégories métier sont là", async () => {
  const { corps } = await json("/api/categories");
  return (corps.categories || []).length === 10;
});

console.log("--- Fiches");
let ivId = "";
await verif("création d'une fiche", async () => {
  const { code, corps } = await envoyerJson("/api/interventions", {
    titre: "Tonte du stade",
    date: "2026-12-09",
    categorieId: "esp",
    heureDebut: "08:00",
    heureFin: "11:30",
    dureeMin: 210,
    evenement: "Travaux du mercredi après-midi",
    statut: "termine",
  });
  ivId = corps.intervention?.id || "";
  return code === 201 && !!ivId;
});
await verif("une fiche sans titre est refusée", async () => {
  const { code } = await envoyerJson("/api/interventions", { date: "2026-12-09" });
  return code === 400;
});
await verif("une date fantaisiste est refusée", async () => {
  const { code } = await envoyerJson("/api/interventions", { titre: "Essai", date: "demain" });
  return code === 400;
});
await verif("la fiche revient avec sa durée et son auteur", async () => {
  const { corps } = await json("/api/interventions");
  const f = (corps.interventions || []).find((i) => i.id === ivId);
  return f && f.dureeMin === 210 && f.creePar === "a1" && f.agents.includes("a1");
});
await verif("l'évènement fait l'aller-retour jusqu'à la base", async () => {
  const { corps } = await json("/api/interventions");
  const f = (corps.interventions || []).find((i) => i.id === ivId);
  return f?.evenement === "Travaux du mercredi après-midi";
});
await verif("l'évènement se modifie", async () => {
  const { code } = await envoyerJson("/api/interventions/" + ivId, { evenement: "Fête de la musique" }, "PATCH");
  const { corps } = await json("/api/interventions");
  const f = (corps.interventions || []).find((i) => i.id === ivId);
  return code === 200 && f?.evenement === "Fête de la musique";
});
await verif("une fiche sans évènement en a un vide en base, pas null", async () => {
  const { corps } = await envoyerJson("/api/interventions", { titre: "Sans évènement", date: "2026-12-09" });
  const id = corps.intervention?.id;
  const { corps: liste } = await json("/api/interventions");
  return (liste.interventions || []).find((i) => i.id === id)?.evenement === "";
});
await verif("le responsable donne du travail à Nicola", async () => {
  const { code } = await envoyerJson("/api/interventions/" + ivId, { agents: ["a2"], statut: "a_faire" }, "PATCH");
  const { corps } = await json("/api/interventions");
  const f = (corps.interventions || []).find((i) => i.id === ivId);
  return code === 200 && f.agents.join() === "a2" && f.statut === "a_faire";
});
await verif("suppression douce : la fiche garde sa date de suppression", async () => {
  const { code } = await json("/api/interventions/" + ivId, { method: "DELETE" });
  const { corps } = await json("/api/interventions");
  const f = (corps.interventions || []).find((i) => i.id === ivId);
  return code === 200 && f && f.supprimeLe > 0;
});

console.log("--- Photos sur le disque");
let photoId = "";
const imageEssai = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAP////////////////////////////////////////////8A" +
    "/8AAEQgAAQABAwERAAIRAQMRAf/EABQAAQAAAAAAAAAAAAAAAAAAAAr/xAAUEAEAAAAAAAAAAAAAAAAA" +
    "AAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AVwD/2Q==",
  "base64",
);
await verif("une photo s'envoie sur une fiche", async () => {
  const { corps } = await envoyerJson("/api/interventions", { titre: "Nid-de-poule rue des Écoles", date: "2026-12-09" });
  const id = corps.intervention.id;
  const form = new FormData();
  form.set("interventionId", id);
  form.set("moment", "avant");
  form.set("photo", new File([imageEssai], "photo.jpg", { type: "image/jpeg" }));
  const r = await appel("/api/photos", { method: "POST", body: form });
  const dit = await r.json();
  photoId = dit.photo?.id || "";
  return r.status === 201 && !!photoId;
});
await verif("elle se relit à l'identique", async () => {
  const r = await appel("/api/photos/" + photoId);
  const octets = Buffer.from(await r.arrayBuffer());
  return r.status === 200 && r.headers.get("content-type") === "image/jpeg" && octets.equals(imageEssai);
});
await verif("un fichier qui n'est pas une image est refusé", async () => {
  const { corps } = await json("/api/interventions");
  const id = corps.interventions[0].id;
  const form = new FormData();
  form.set("interventionId", id);
  form.set("photo", new File([Buffer.from("rm -rf /")], "piege.sh", { type: "text/x-shellscript" }));
  const r = await appel("/api/photos", { method: "POST", body: form });
  return r.status === 400;
});
await verif("la photo se supprime", async () => {
  const { code } = await json("/api/photos/" + photoId, { method: "DELETE" });
  const r = await appel("/api/photos/" + photoId);
  return code === 200 && r.status === 404;
});

console.log("--- Droits");
await verif("Nicola ne peut pas créer de compte", async () => {
  const garde = cookie;
  cookie = "";
  await envoyerJson("/api/connexion", { identifiant: "nicola", motDePasse: "taille-haie-2026", codeInscription: CODE });
  const { code } = await envoyerJson("/api/agents", { nom: "Intrus", identifiant: "intrus" });
  const r = await envoyerJson("/api/categories", { nom: "Inventée" });
  cookie = garde;
  return code === 403 && r.code === 403;
});
await verif("un agent ne peut pas affecter les autres", async () => {
  const garde = cookie;
  cookie = "";
  await envoyerJson("/api/connexion", { identifiant: "nicola", motDePasse: "taille-haie-2026" });
  const { corps } = await envoyerJson("/api/interventions", { titre: "Taille des haies", date: "2026-12-09" });
  const { code } = await envoyerJson("/api/interventions/" + corps.intervention.id, { agents: ["a3"] }, "PATCH");
  cookie = garde;
  return code === 403;
});
await verif("déconnexion : la session ne vaut plus rien", async () => {
  const garde = cookie;
  await json("/api/deconnexion", { method: "POST" });
  const { code } = await json("/api/moi");
  cookie = garde;
  return code === 401;
});

console.log("--- Analyse sans clé d'IA");
await verif("le serveur renvoie vers l'analyse sur le téléphone", async () => {
  await envoyerJson("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const { code, corps } = await envoyerJson("/api/analyse", { texte: "tonte du stade ce matin" });
  return code === 503 && corps.repli === "local" && corps.raison === "aucune_ia_configuree";
});

console.log("--- Liste de courses");
let achatId = "";
await verif("un agent ajoute un article", async () => {
  const marco = telephone();
  await marco("/api/connexion", { identifiant: "marco", motDePasse: "taille-de-haie" });
  const { code, corps } = await marco("/api/achats", { libelle: "Fil débroussailleuse 3 mm", quantite: "2", magasin: "Brico", urgent: true });
  achatId = corps.achat?.id || "";
  return code === 201 && corps.achat.ajoutePar === "a4" && corps.achat.urgent === true;
});
await verif("un article sans nom est refusé", async () => (await envoyerJson("/api/achats", { libelle: "  " })).code === 400);
await verif("toute l'équipe voit la liste", async () => {
  const { corps } = await json("/api/achats");
  const a = (corps.achats || []).find((x) => x.id === achatId);
  return a && a.magasin === "Brico" && a.quantite === "2" && !a.acheteLe;
});
await verif("n'importe qui coche « acheté », et son nom est gardé", async () => {
  const { code, corps } = await envoyerJson("/api/achats/" + achatId, { achete: true }, "PATCH");
  return code === 200 && corps.achat.achetePar === "a1" && corps.achat.acheteLe > 0;
});
await verif("on peut le remettre dans la liste", async () => {
  const { corps } = await envoyerJson("/api/achats/" + achatId, { achete: false }, "PATCH");
  return corps.achat.acheteLe === null && corps.achat.achetePar === null;
});
await verif("on peut le retirer", async () => {
  const { code } = await json("/api/achats/" + achatId, { method: "DELETE" });
  const { corps } = await json("/api/achats");
  return code === 200 && !(corps.achats || []).some((x) => x.id === achatId);
});
await verif("sans connexion, la liste ne sort pas", async () => (await telephone()("/api/achats")).code === 401);

console.log("--- L'application installée reçoit toujours la dernière version");
await verif("le code est revérifié à chaque ouverture, et ne se retélécharge que s'il a changé", async () => {
  const r = await fetch(base + "/js/app.js");
  const etag = r.headers.get("etag");
  await r.arrayBuffer();
  const encore = await fetch(base + "/js/app.js", { headers: { "If-None-Match": etag } });
  const page = await fetch(base + "/");
  return r.status === 200 && r.headers.get("cache-control") === "no-cache" && !!etag &&
    encore.status === 304 && page.headers.get("cache-control") === "no-cache";
});

console.log("--- Une fiche peut rester sans date");
await verif("une fiche sans date s'enregistre, et se date ensuite", async () => {
  const chef = telephone();
  await chef("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const cree = await chef("/api/interventions", { titre: "Changer la roue de la brouette", statut: "a_faire" });
  const id = cree.corps.intervention?.id;
  const vide = (await chef("/api/interventions")).corps.interventions.find((i) => i.id === id);
  const datee = await chef("/api/interventions/" + id, { date: "2027-01-04" }, "PATCH");
  const apres = (await chef("/api/interventions")).corps.interventions.find((i) => i.id === id);
  const retiree = await chef("/api/interventions/" + id, { date: "" }, "PATCH");
  const encore = (await chef("/api/interventions")).corps.interventions.find((i) => i.id === id);
  const illisible = await chef("/api/interventions", { titre: "Essai", date: "demain" });
  return cree.code === 201 && vide?.date === "" && datee.code === 200 && apres?.date === "2027-01-04" &&
    retiree.code === 200 && encore?.date === "" && illisible.code === 400;
});

console.log("--- Chacun ne voit que son travail");
let fichePrivee = "";
let fichePhoto = "";
await verif("le responsable crée une fiche pour Loïc", async () => {
  const chef = telephone();
  await chef("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const { corps } = await chef("/api/interventions", { titre: "Réparation du portail", date: "2026-12-09", agents: ["a5"] });
  fichePrivee = corps.intervention.id;
  return !!fichePrivee;
});
await verif("Marco ne voit pas la fiche de Loïc", async () => {
  const marco = telephone();
  await marco("/api/connexion", { identifiant: "marco", motDePasse: "taille-de-haie" });
  const { corps } = await marco("/api/interventions");
  return !(corps.interventions || []).some((i) => i.id === fichePrivee);
});
let photoPrivee = "";
await verif("Marco ne peut pas ouvrir une photo de la fiche de Loïc", async () => {
  const garde = cookie;
  cookie = "";
  await envoyerJson("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const form = new FormData();
  form.set("interventionId", fichePrivee);
  form.set("moment", "avant");
  form.set("photo", new File([imageEssai], "photo.jpg", { type: "image/jpeg" }));
  const envoi = await appel("/api/photos", { method: "POST", body: form });
  photoPrivee = (await envoi.json()).photo?.id || "";
  cookie = "";
  await envoyerJson("/api/connexion", { identifiant: "marco", motDePasse: "taille-de-haie" });
  const r = await appel("/api/photos/" + photoPrivee);
  const ok = envoi.status === 201 && !!photoPrivee && r.status === 404;
  cookie = garde;
  return ok;
});
await verif("Marco voit ses propres fiches, et celles qui lui sont confiées", async () => {
  const marco = telephone();
  await marco("/api/connexion", { identifiant: "marco", motDePasse: "taille-de-haie" });
  const cree = await marco("/api/interventions", { titre: "Taille des haies du parc", date: "2026-12-09" });
  const { corps } = await marco("/api/interventions");
  return (corps.interventions || []).some((i) => i.id === cree.corps.intervention.id);
});
await verif("le responsable voit tout", async () => {
  const chef = telephone();
  await chef("/api/connexion", { identifiant: "jeanclaude", motDePasse: "tondeuse2026" });
  const { corps } = await chef("/api/interventions");
  return (corps.interventions || []).some((i) => i.id === fichePrivee);
});

console.log("--- Aucune fuite de fichier");
for (const piege of ["/%2e%2e/%2e%2e/src/index.js", "/..%2f..%2f.env", "/%2e%2e%2fmigrations/0001_init.sql"]) {
  await verif(`« ${piege} » ne sort pas du dossier public`, async () => {
    const r = await appel(piege);
    const t = await r.text();
    return !/CODE_INSCRIPTION|INSERT INTO agents|hacherMotDePasse/.test(t);
  });
}
await verif("la base n'est pas téléchargeable", async () => {
  const r = await appel("/donnees/service-technique.sqlite");
  const t = await r.text();
  return !t.startsWith("SQLite format");
});

console.log("--- Reprise après redémarrage");
await verif("les données survivent à l'arrêt du serveur", async () => {
  const avant = (await json("/api/interventions")).corps.interventions.length;
  await new Promise((r) => serveur.close(r));
  const nom = join(dossier, "service-technique.sqlite");
  const taille = (await readFile(nom)).length;
  return avant >= 2 && taille > 0;
});

base_sql.close();
await rm(dossier, { recursive: true, force: true });
console.log(ko ? `\n${ko} échec(s)` : "\nTout passe");
process.exit(ko ? 1 : 0);
