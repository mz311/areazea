// Importe des interventions déjà faites (liste au format JSON) au nom d'un agent.
// Une fiche déjà importée (même titre, même date, même agent) n'est pas recréée.
//
//   node --experimental-sqlite deploiement/importer-organiseur.mjs fichier.json loic
//
// Sur le VPS : sudo -u service-technique DONNEES=/var/lib/service-technique \
//   node --experimental-sqlite /opt/service-technique/deploiement/importer-organiseur.mjs fichier.json loic
// Format : [{ "titre", "date": "jj/mm/aaaa", "lieu", "categorieId",
//              "statut": "a_faire" | "en_cours" | "termine" (défaut : terminé),
//              "priorite": "normal" | "urgent" (défaut : normal),
//              "observations" }]
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const [fichierJson, identifiant] = process.argv.slice(2);
if (!fichierJson || !identifiant) {
  console.error("Usage : importer-organiseur.mjs fichier.json identifiant");
  process.exit(1);
}
const lignes = JSON.parse(await readFile(fichierJson, "utf8"));
const base = path.join(process.env.DONNEES || "/var/lib/service-technique", "service-technique.sqlite");
const db = new DatabaseSync(base);
db.exec("PRAGMA busy_timeout = 5000");
const agent = db.prepare("SELECT id, nom FROM agents WHERE identifiant = ?").get(identifiant.toLowerCase());
if (!agent) {
  console.error(`Aucun agent « ${identifiant} ».`);
  process.exit(1);
}
const categories = new Set(db.prepare("SELECT id FROM categories").all().map((c) => c.id));
const deja = db.prepare("SELECT id FROM interventions WHERE titre = ? AND date = ? AND cree_par = ?");
const maintenant = Math.floor(Date.now() / 1000);
const STATUTS = new Set(["a_faire", "en_cours", "termine"]);
const PRIORITES = new Set(["normal", "urgent"]);
let crees = 0;
let passes = 0;
db.exec("BEGIN");
try {
  for (const l of lignes) {
    const [j, m, a] = String(l.date || "").split("/");
    const date = `${a}-${m}-${j}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !l.titre) throw new Error(`Ligne invalide : ${JSON.stringify(l)}`);
    const statut = l.statut === undefined ? "termine" : l.statut;
    const priorite = l.priorite === undefined ? "normal" : l.priorite;
    if (!STATUTS.has(statut)) throw new Error(`Statut inconnu « ${statut} » : ${JSON.stringify(l)}`);
    if (!PRIORITES.has(priorite)) throw new Error(`Priorité inconnue « ${priorite} » : ${JSON.stringify(l)}`);
    if (deja.get(l.titre, date, agent.id)) {
      passes++;
      continue;
    }
    const id = randomUUID();
    const categorie = categories.has(l.categorieId) ? l.categorieId : "div";
    const statut = ["a_faire", "en_cours", "termine"].includes(l.statut) ? l.statut : "termine";
    const priorite = ["faible", "normal", "urgent"].includes(l.priorite) ? l.priorite : "normal";
    db.prepare(
      `INSERT INTO interventions (id, titre, categorie_id, lieu, date, statut, priorite, observations, source, cree_par, cree_le, modifie_le)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?, ?)`,
    ).run(id, l.titre.slice(0, 200), categorie, (l.lieu || "").slice(0, 120), date, statut, priorite,
      (l.observations || "").slice(0, 2000), agent.id, maintenant, maintenant);
    db.prepare("INSERT INTO affectations (intervention_id, agent_id) VALUES (?, ?)").run(id, agent.id);
    crees++;
  }
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  console.error(e.message);
  process.exit(1);
}
console.log(`${crees} intervention(s) importée(s) au nom de ${agent.nom}, ${passes} déjà présente(s).`);
