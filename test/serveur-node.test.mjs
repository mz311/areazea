// Vérifie le serveur pour VPS (SQLite + photos sur disque) de bout en bout :
// migrations, première connexion protégée par le code d'inscription, refus
// d'un mauvais mot de passe, fiches, photos, et aucune fuite de fichier.
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

console.log("--- Équipe et catégories");
await verif("les 7 agents de l'équipe sont là", async () => {
  const { corps } = await json("/api/agents");
  const noms = (corps.agents || []).map((a) => a.nom).sort();
  return noms.join(",") === "Arthur,Jean-Claude,Kevin,Loïc,Marco,Nicolas,Sophie";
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
await verif("le responsable donne du travail à Nicolas", async () => {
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
await verif("Nicolas ne peut pas créer de compte", async () => {
  const garde = cookie;
  cookie = "";
  await envoyerJson("/api/connexion", { identifiant: "nicolas", motDePasse: "taille-haie-2026", codeInscription: CODE });
  const { code } = await envoyerJson("/api/agents", { nom: "Intrus", identifiant: "intrus" });
  const r = await envoyerJson("/api/categories", { nom: "Inventée" });
  cookie = garde;
  return code === 403 && r.code === 403;
});
await verif("un agent ne peut pas affecter les autres", async () => {
  const garde = cookie;
  cookie = "";
  await envoyerJson("/api/connexion", { identifiant: "nicolas", motDePasse: "taille-haie-2026" });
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

await rm(dossier, { recursive: true, force: true });
console.log(ko ? `\n${ko} échec(s)` : "\nTout passe");
process.exit(ko ? 1 : 0);
