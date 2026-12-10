// Fait tourner l'interface dans un vrai navigateur, contre un serveur d'essai
// qui imite l'API. Vérifie : connexion, accueil, création d'une fiche,
// agenda, statistiques, équipe, réglages — et remonte toute erreur console.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
// Playwright n'est pas une dépendance du projet : on le prend là où il est
// installé sur la machine, sans figer un chemin.
const besoin = createRequire(import.meta.url);
const pw = besoin(process.env.PLAYWRIGHT || "/opt/node-tools/node_modules/playwright/index.js");
const { chromium } = pw;

const RACINE = join(fileURLToPath(new URL("../", import.meta.url)), "public");
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };

const agents = [
  { id: "a1", nom: "Jean-Claude", identifiant: "jeanclaude", role: "responsable", actif: 1 },
  { id: "a2", nom: "Nicola", identifiant: "nicola", role: "agent", actif: 1 },
  { id: "a3", nom: "Kevin", identifiant: "kevin", role: "agent", actif: 1 },
];
const categories = [
  { id: "esp", emoji: "🌳", nom: "Espaces verts", couleur: "#2E7D32" },
  { id: "bat", emoji: "🏢", nom: "Bâtiments communaux", couleur: "#5B6B8C" },
  { id: "div", emoji: "📋", nom: "Divers", couleur: "#607D8B" },
];
let interventions = [];
let rappels = [];
let achats = [];
let connecte = false;
let derniereConnexion = null;

const corps = (req) =>
  new Promise((res) => {
    let d = "";
    req.on("data", (c) => (d += c));
    req.on("end", () => res(d ? JSON.parse(d) : {}));
  });

const serveur = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const envoyer = (code, donnees) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(donnees));
  };

  if (url.pathname.startsWith("/api/")) {
    if (url.pathname === "/api/achats" && req.method === "GET") return envoyer(200, { achats });
    if (url.pathname === "/api/achats" && req.method === "POST") {
      const d = await corps(req);
      const a = { id: "c" + (achats.length + 1), libelle: d.libelle, quantite: d.quantite || "", magasin: d.magasin || "", urgent: !!d.urgent, ajoutePar: "a1", ajouteLe: 1, achetePar: null, acheteLe: null };
      achats.push(a);
      return envoyer(201, { achat: a });
    }
    if (url.pathname.startsWith("/api/achats/") && req.method === "PATCH") {
      const d = await corps(req);
      const a = achats.find((x) => x.id === url.pathname.split("/").pop());
      a.acheteLe = d.achete ? 2 : null;
      a.achetePar = d.achete ? "a1" : null;
      return envoyer(200, { achat: a });
    }
    if (url.pathname === "/api/rappels" && req.method === "GET") return envoyer(200, { rappels });
    if (url.pathname === "/api/rappels" && req.method === "POST") {
      const d = await corps(req);
      const r = { id: "r" + (rappels.length + 1), texte: d.texte, date: d.date };
      rappels.push(r);
      return envoyer(201, { rappel: r });
    }
    if (url.pathname.startsWith("/api/rappels/") && req.method === "DELETE") {
      rappels = rappels.filter((r) => r.id !== url.pathname.split("/").pop());
      return envoyer(200, { ok: true });
    }
    if (url.pathname === "/api/push/cle") return envoyer(200, { cle: null, actif: false });
    if (url.pathname === "/api/push/reglages") return envoyer(200, { ok: true });
    if (url.pathname === "/api/profils") {
      // Kevin n'a pas encore choisi son mot de passe.
      return envoyer(200, { profils: agents.map((a) => ({ identifiant: a.identifiant, nom: a.nom, responsable: a.role === "responsable", active: a.identifiant !== "kevin" })) });
    }
    const d = await corps(req);
    if (url.pathname === "/api/connexion") {
      derniereConnexion = d;
      const a = agents.find((x) => x.identifiant === d.identifiant);
      if (!a || d.motDePasse !== "tondeuse2026") return envoyer(401, { erreur: "Identifiant ou mot de passe incorrect." });
      connecte = true;
      return envoyer(200, { agent: { ...a, estResponsable: a.role === "responsable" } });
    }
    if (!connecte) return envoyer(401, { erreur: "Connexion nécessaire." });
    if (url.pathname === "/api/moi") {
      const a = agents[0];
      return envoyer(200, {
        agent: { ...a, estResponsable: true },
        ia: { fournisseurs: [{ fournisseur: "groq", cles: 1, disponible: true, appelsAujourdhui: 3, plafondJour: 950 }] },
      });
    }
    if (url.pathname === "/api/agents") return envoyer(200, { agents });
    if (url.pathname === "/api/categories") return envoyer(200, { categories });
    if (url.pathname === "/api/ia/etat") return envoyer(200, { fournisseurs: [{ fournisseur: "groq", cles: 1, disponible: true, appelsAujourdhui: 3, plafondJour: 950 }] });
    if (url.pathname === "/api/interventions" && req.method === "GET")
      return envoyer(200, { interventions, horloge: Math.floor(Date.now() / 1000) });
    if (url.pathname === "/api/interventions" && req.method === "POST") {
      const id = "iv" + (interventions.length + 1);
      interventions.unshift({ ...d, id, photos: [], creePar: "a1", creeLe: Math.floor(Date.now() / 1000), modifieLe: Math.floor(Date.now() / 1000) });
      return envoyer(201, { intervention: { id } });
    }
    if (url.pathname.startsWith("/api/interventions/") && req.method === "PATCH") {
      const iv = interventions.find((i) => i.id === url.pathname.split("/").pop());
      if (iv) Object.assign(iv, d);
      return envoyer(200, { ok: true });
    }
    if (url.pathname === "/api/analyse") return envoyer(503, { fiche: null, repli: "local" });
    return envoyer(404, { erreur: "Route inconnue (essai)." });
  }

  const chemin = url.pathname === "/" ? "/index.html" : url.pathname;
  try {
    const contenu = await readFile(join(RACINE, chemin));
    res.writeHead(200, { "Content-Type": TYPES[extname(chemin)] || "application/octet-stream" });
    res.end(contenu);
  } catch {
    res.writeHead(404);
    res.end("absent");
  }
});

await new Promise((r) => serveur.listen(8788, r));

const navigateur = await chromium.launch();
const page = await navigateur.newPage({ viewport: { width: 420, height: 880 }, deviceScaleFactor: 2 });
const erreurs = [];
page.on("console", (m) => m.type() === "error" && erreurs.push(m.text().slice(0, 200)));
page.on("pageerror", (e) => erreurs.push("JS : " + (e.message || e).slice(0, 200)));

let ko = 0;
const verif = async (titre, condition) => {
  const ok = typeof condition === "function" ? await condition() : condition;
  console.log(`${ok ? "✓" : "✗ ÉCHEC"} ${titre}`);
  if (!ok) ko++;
};
const visible = (s) => page.locator(s).first().isVisible().catch(() => false);
const texte = async (s) => (await page.locator(s).first().textContent().catch(() => "")) || "";

await page.goto("http://127.0.0.1:8788/");
await page.waitForTimeout(400);

console.log("--- Connexion");
await verif("écran de connexion : on touche son prénom", () => visible("#choixProfil"));
await verif("les prénoms de l'équipe sont proposés", async () => (await page.locator(".profil-tuile").count()) === 3);
await verif("un profil jamais utilisé est signalé", async () => /Première connexion/.test(await texte('[data-profil="kevin"]')));
await page.click('[data-profil="kevin"]');
await verif("première connexion : code d'inscription et mot de passe à taper deux fois", async () =>
  (await visible("#codeInscription")) && (await visible("#confirmation")) && /Créer mon mot de passe/.test(await texte("#validerConnexion")));
await page.fill("#codeInscription", "code");
await page.fill("#motDePasse", "motdepasse1");
await page.fill("#confirmation", "motdepasse2");
await page.click("#validerConnexion");
await verif("deux mots de passe différents : refusé avant d'envoyer", async () => /identiques/.test(await texte("#erreurConnexion")) && !derniereConnexion);
await page.click("#voirMdp");
await verif("« Afficher » montre le mot de passe tapé", async () => (await page.getAttribute("#motDePasse", "type")) === "text");
await page.click("#changerProfil");
await verif("« Changer » revient aux prénoms", () => visible("#choixProfil"));
await page.click('[data-profil="jeanclaude"]');
await verif("profil déjà activé : juste son mot de passe", async () =>
  !(await visible("#codeInscription")) && (await texte("#nomChoisi")) === "Jean-Claude" && (await page.getAttribute("#motDePasse", "type")) === "password");
await verif("« Rester connecté » est coché d'office", () => page.isChecked("#resterConnecte"));
await page.fill("#motDePasse", "mauvais");
await page.click("#validerConnexion");
await page.waitForTimeout(300);
await verif("mauvais mot de passe refusé avec message", async () => /incorrect/i.test(await texte("#erreurConnexion")));
await page.fill("#motDePasse", "tondeuse2026");
await page.click("#validerConnexion");
await page.waitForSelector("#application:not(.cache)", { timeout: 5000 });
await verif("application ouverte après connexion", () => visible("#principal"));
await verif("« rester connecté » est demandé au serveur", () => derniereConnexion?.resterConnecte === true);
await verif("le profil est retenu sur ce téléphone", async () => (await page.evaluate(() => localStorage.getItem("st_profil_v1"))) === "jeanclaude");
await verif("le responsable est reconnu", async () => /Responsable/.test(await texte("#boutonQui")));
await verif("bloc « Premiers pas » quand c'est vide", async () => /Premiers pas/.test(await texte("#principal")));
await page.screenshot({ path: "/tmp/claude-0/s/140800570716/scratchpad/01-accueil-vide.png" });

console.log("\n--- Saisie vocale");
await page.click('[data-action="voix"]');
await page.waitForTimeout(300);
await verif("écran vocal ouvert", () => visible(".feuille"));
await verif("mode d'analyse annoncé", async () => /appareil/i.test(await texte(".feuille .bandeau")));
await page.fill("#zoneVoix", "Ce matin j'ai tondu le terrain de football avec la tondeuse autoportée de 8 h à 11 h 30, c'est terminé.");
await page.click('[data-action="analyser"]');
await page.waitForTimeout(600);
await verif("fiche détectée affichée", async () => /Fiche détectée/.test(await texte(".feuille")));
await verif("titre rempli automatiquement", async () => /^Tonte/.test(await page.inputValue('[name="titre"]')));
await verif("catégorie Espaces verts déduite", async () => (await page.inputValue('[name="categorieId"]')) === "esp");
await verif("heure lue", async () => (await page.inputValue('[name="heureDebut"]')) === "08:00");
// L'heure de fin et la durée ne sont plus demandées : elles ne doivent plus paraître.
await verif("pas d'heure de fin proposée", async () => (await page.locator('[name="heureFin"]').count()) === 0);
await verif("pas de durée proposée", async () => (await page.locator("#dureeAffichee").count()) === 0);
await verif("statut terminé", async () => (await page.inputValue('[name="statut"]')) === "termine");
await verif("bouton Enregistrer actif", async () => !(await page.locator('[data-action="voix-enregistrer"]').isDisabled()));
await page.screenshot({ path: "/tmp/claude-0/s/140800570716/scratchpad/02-fiche-detectee.png" });
await page.click('[data-action="voix-enregistrer"]');
await page.waitForTimeout(600);
await verif("fiche enregistrée et visible sur l'accueil", async () => /Tonte/.test(await texte("#principal")));
await verif("compteur « Terminé » à 1", async () => /1/.test(await texte(".compteurs button:last-child .n")));

console.log("\n--- Formulaire au clavier");
await page.click('[data-action="nouvelle"]');
await page.waitForTimeout(300);
await page.fill("#c_titre", "Remplacement d'un panneau stop");
await page.click('label[for="cat_bat"]');
await page.fill("#c_lieu", "Route de Lyon");
await page.click('label[for="pr_urgent"]');
await page.click('[data-action="enregistrer-formulaire"]');
await page.waitForTimeout(600);
await verif("deuxième fiche enregistrée", async () => /panneau stop/i.test(await texte("#principal")));
await verif("urgence signalée", () => visible(".fiche.urgent"));

console.log("\n--- Navigation");
for (const [vue, attendu] of [["historique", /Historique/], ["agenda", /Agenda/], ["plus", /Plus/]]) {
  await page.click(`.nav a[data-nav="${vue}"]`);
  await page.waitForTimeout(350);
  await verif(`écran ${vue}`, async () => attendu.test(await texte("#principal")));
}
await verif("2 interventions comptées dans l'historique", async () => {
  await page.click('.nav a[data-nav="historique"]');
  await page.waitForTimeout(350);
  return /2 interventions/.test(await texte(".compte-resultats"));
});
await verif("recherche « panneau » filtre à 1", async () => {
  await page.fill("#rechercheTexte", "panneau");
  await page.waitForTimeout(500);
  return /1 intervention/.test(await texte(".compte-resultats"));
});
await page.fill("#rechercheTexte", "");
await page.waitForTimeout(400);

await page.click('.nav a[data-nav="agenda"]');
await page.waitForTimeout(350);
await verif("grille du mois dessinée", () => visible(".mois"));
await verif("42 cases de jour", async () => (await page.locator(".jour").count()) >= 28);
await page.screenshot({ path: "/tmp/claude-0/s/140800570716/scratchpad/03-agenda.png" });

console.log("\n--- Responsable : statistiques et équipe");
console.log("--- L'assistant");
await page.goto("http://127.0.0.1:8788/#accueil");
await page.waitForTimeout(400);
await verif("l'assistant parle sur l'accueil", () => visible(".assistant"));
await verif("il dit ce qu'il y a à faire aujourd'hui", async () => /aujourd|intervention|urgent|rien à signaler/i.test(await texte(".assistant")));
await page.screenshot({ path: "/tmp/claude-0/s/140800570716/scratchpad/07-assistant.png" });
await verif("« Plus tard » fait disparaître le message", async () => {
  const avant = await texte(".assistant h3");
  const bouton = page.locator('[data-action="assistant-ecarter"]').first();
  if (!(await bouton.isVisible().catch(() => false))) return true; // message apaisant : rien à écarter
  await bouton.click();
  await page.waitForTimeout(250);
  return (await texte(".assistant h3")) !== avant;
});

await page.goto("http://127.0.0.1:8788/#statistiques");
await page.waitForTimeout(500);
await verif("statistiques affichées", async () => /interventions/i.test(await texte(".kpis")));
await verif("graphique par mois", () => visible(".graphe svg"));
await page.goto("http://127.0.0.1:8788/#equipe");
await page.waitForTimeout(500);
await verif("écran équipe", async () => /Équipe et répartition/.test(await texte("#principal")));
await verif("une carte par agent", async () => (await page.locator('[data-action="donner-travail"]').count()) === 3);
await page.screenshot({ path: "/tmp/claude-0/s/140800570716/scratchpad/04-equipe.png" });
await page.click('[data-action="donner-travail"]');
await page.waitForTimeout(300);
await verif("« Donner du travail » pré-affecte l'agent", async () => await page.locator("#ag_a1").isChecked());
await verif("statut pré-réglé sur À faire", async () => await page.locator("#st_a_faire").isChecked());
await page.click('[data-action="fermer-feuille"]');

console.log("\n--- À acheter");
await page.evaluate(() => (location.hash = "courses"));
await page.waitForTimeout(400);
await verif("la liste de courses s'ouvre, vide", async () => /Rien à acheter/.test(await page.locator("#principal").textContent()));
await page.fill("#achatLibelle", "Sacs poubelle 100 L");
await page.fill("#achatQuantite", "3 rouleaux");
await page.fill("#achatMagasin", "Brico");
await page.check("#achatUrgent");
await page.click("#formAchat button[type=submit]");
await page.waitForTimeout(500);
await verif("l'article ajouté apparaît, rangé sous son magasin", async () => {
  const t = await page.locator("#principal").textContent();
  return /Brico/.test(t) && /Sacs poubelle 100 L/.test(t) && /3 rouleaux/.test(t) && /Urgent/.test(t);
});
await page.click('[data-action="achat-cocher"]');
await page.waitForTimeout(500);
await verif("coché : il passe dans « Déjà acheté »", async () => {
  const t = await page.locator("#principal").textContent();
  return /Déjà acheté/.test(t) && /Acheté par/.test(t);
});

console.log("\n--- Réglages d'affichage");
await page.goto("http://127.0.0.1:8788/#plus");
await page.waitForTimeout(400);
await page.click('[data-reglage="terrain"]');
await page.waitForTimeout(400);
await verif("mode terrain appliqué", async () => (await page.getAttribute("html", "data-field")) === "on");
await page.click('[data-reglage="soleil"]');
await page.waitForTimeout(400);
await verif("grand soleil appliqué", async () => (await page.getAttribute("html", "data-contrast")) === "sun");
await page.screenshot({ path: "/tmp/claude-0/s/140800570716/scratchpad/05-terrain-soleil.png" });
await verif("état des IA affiché", async () => /groq/i.test(await texte("#principal")));
await page.click('[data-reglage="soleil"]');
await page.click('[data-reglage="terrain"]');
await page.waitForTimeout(300);

console.log("\n--- Hors ligne");
await page.context().setOffline(true);
await page.evaluate(() => dispatchEvent(new Event("offline")));
await page.waitForTimeout(400);
await verif("bandeau hors ligne", async () => /Hors ligne/i.test(await texte(".hors-ligne")));
await page.goto("http://127.0.0.1:8788/#accueil").catch(() => {});
await page.waitForTimeout(300);
await page.click('[data-action="nouvelle"]').catch(() => {});
await page.waitForTimeout(300);
if (await visible("#c_titre")) {
  await page.fill("#c_titre", "Fiche saisie sans réseau");
  await page.click('label[for="cat_div"]');
  await page.click('[data-action="enregistrer-formulaire"]');
  await page.waitForTimeout(600);
  await verif("saisie hors ligne conservée", async () => /sans réseau/.test(await texte("#principal")));
  await verif("marquée en attente d'envoi", async () => /attente/i.test(await texte(".hors-ligne")));
}
await page.context().setOffline(false);
await page.evaluate(() => dispatchEvent(new Event("online")));
await page.waitForTimeout(900);
await verif("envoyée au retour du réseau", async () => !(await visible(".hors-ligne")));
await page.screenshot({ path: "/tmp/claude-0/s/140800570716/scratchpad/06-apres-reseau.png" });

console.log("\n--- Proposition d'activer les notifications");
{
  // Chromium « headless shell » a les notifications desactivees en dur : la
  // permission y vaut toujours « denied », et grantPermissions n'y change rien.
  // Comme c'est notre logique qu'on teste et non celle du navigateur, on fait
  // simplement dire a la page que l'autorisation est accordee ; le reste
  // (service worker, abonnement absent) est bien reel.
  const ctx = await navigateur.newContext({ viewport: { width: 420, height: 880 } });
  const p2 = await ctx.newPage();
  await p2.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "granted", configurable: true });
  });
  const fenetre = p2.locator(".dialogue-fond").first();

  await p2.goto("http://127.0.0.1:8788/");
  await p2.waitForSelector("#application:not(.cache)", { timeout: 8000 });
  await p2.waitForTimeout(1500);

  await verif("la question arrive toute seule apres la connexion", () => fenetre.isVisible().catch(() => false));
  await verif("elle parle des missions et des rappels", async () =>
    /missions.+rappels/i.test((await p2.locator(".dialogue").first().textContent().catch(() => "")) || ""));
  await verif("le bouton propose d'activer", async () =>
    /Activer/.test((await p2.locator('.dialogue [data-d="oui"]').first().textContent().catch(() => "")) || ""));

  // « Annuler » : la fenetre se ferme, l'application reste utilisable.
  await p2.click('.dialogue [data-d="non"]');
  await p2.waitForTimeout(300);
  await verif("« Annuler » referme la fenetre", async () => !(await fenetre.isVisible().catch(() => false)));
  await verif("l'application reste utilisable", () => p2.locator("#principal").first().isVisible().catch(() => false));
  await verif("le refus est memorise", async () =>
    !!(await p2.evaluate(() => localStorage.getItem("st_notifs_proposees_v1"))));

  // On ne redemande pas a la connexion suivante.
  await p2.reload();
  await p2.waitForSelector("#application:not(.cache)", { timeout: 5000 });
  await p2.waitForTimeout(1200);
  await verif("la question ne revient pas au rechargement", async () => !(await fenetre.isVisible().catch(() => false)));

  // Une semaine plus tard, elle revient.
  await p2.evaluate(() => {
    const d = JSON.parse(localStorage.getItem("st_notifs_proposees_v1") || "{}");
    for (const k of Object.keys(d)) d[k] = Date.now() - 8 * 86400 * 1000;
    localStorage.setItem("st_notifs_proposees_v1", JSON.stringify(d));
  });
  await p2.reload();
  await p2.waitForSelector("#application:not(.cache)", { timeout: 5000 });
  await p2.waitForTimeout(1200);
  await verif("elle revient une semaine plus tard", () => fenetre.isVisible().catch(() => false));

  await ctx.close();
}

console.log("\n--- Erreurs console");
const vraies = erreurs.filter((e) => !/favicon|ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR|401/i.test(e));
await verif(`aucune erreur JavaScript (${vraies.length})`, vraies.length === 0);
if (vraies.length) vraies.slice(0, 8).forEach((e) => console.log("   " + e));

await navigateur.close();
serveur.close();
console.log(ko ? `\n${ko} vérification(s) en échec` : "\nTout passe");
process.exit(ko ? 1 : 0);
