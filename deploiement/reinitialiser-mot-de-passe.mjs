// Réinitialise le mot de passe d'un agent depuis le serveur — utile surtout si
// le responsable a oublié le sien (pour les agents, il le fait lui-même dans
// Plus → Agents). La personne refait sa première connexion avec le code
// d'inscription, et ses téléphones encore connectés sont déconnectés.
//
//   sudo -u service-technique node --experimental-sqlite \
//     /opt/service-technique/deploiement/reinitialiser-mot-de-passe.mjs jeanclaude
import { DatabaseSync } from "node:sqlite";
import path from "node:path";

const identifiant = String(process.argv[2] || "").trim().toLowerCase();
if (!identifiant) {
  console.error("Indiquez l'identifiant : reinitialiser-mot-de-passe.mjs jeanclaude");
  process.exit(1);
}
const fichier = path.join(process.env.DONNEES || "/var/lib/service-technique", "service-technique.sqlite");
const db = new DatabaseSync(fichier);
const a = db.prepare("SELECT id, nom FROM agents WHERE identifiant = ?").get(identifiant);
if (!a) {
  console.error(`Aucun agent « ${identifiant} ».`);
  process.exit(1);
}
db.prepare("UPDATE agents SET mdp_hash = NULL, mdp_salt = NULL, mdp_a_changer = 1 WHERE id = ?").run(a.id);
db.prepare("DELETE FROM sessions WHERE agent_id = ?").run(a.id);
db.prepare("DELETE FROM essais_connexion WHERE identifiant = ?").run(identifiant);
console.log(`Mot de passe de ${a.nom} réinitialisé : première connexion à refaire avec le code d'inscription.`);
