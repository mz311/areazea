// Analyse locale : phrases réelles de chantier, telle qu'un agent les dicte.
// Lancer avec : npm test
import { analyserLocalement, ficheComplete, formaterDuree, isoAujourdhui, iso, ajouterJours, aujourdhui } from "../public/js/analyse-locale.js";
import { LIEUX } from "../public/js/lieux.js";

const CATEGORIES = [
  { id: "bat", nom: "Bâtiments communaux" }, { id: "esp", nom: "Espaces verts" },
  { id: "voi", nom: "Voirie et signalisation" }, { id: "evt", nom: "Événements et manifestations" },
  { id: "mat", nom: "Entretien du matériel" }, { id: "pro", nom: "Propreté et nettoyage" },
  { id: "ecl", nom: "Éclairage et installations électriques" }, { id: "plo", nom: "Plomberie et sanitaires" },
  { id: "man", nom: "Manutention et logistique" }, { id: "div", nom: "Divers" },
];
const AGENTS = [
  { id: "a1", nom: "Jean-Claude" }, { id: "a2", nom: "Nicola" }, { id: "a3", nom: "Kevin" },
  { id: "a4", nom: "Marco" }, { id: "a5", nom: "Loïc" }, { id: "a6", nom: "Sophie" }, { id: "a7", nom: "Arthur" },
];
const options = { categories: CATEGORIES, agents: AGENTS, moiId: "a3", lieuxConnus: ["École Jean-Moulin", "Salle des fêtes"] };

let ko = 0;
const dire = (phrase, fiche = {}) => analyserLocalement(phrase, fiche, options);
function verif(titre, condition, vu) {
  console.log(`${condition ? "✓" : "✗ ÉCHEC"} ${titre}${condition ? "" : "  → vu : " + JSON.stringify(vu)}`);
  if (!condition) ko++;
}

console.log("--- Une dictée complète, comme sur le terrain");
let r = dire("Ce matin j'ai tondu le terrain de football avec la tondeuse autoportée, de 8 h à 11 h 30, c'est terminé.");
verif("catégorie espaces verts", r.fiche.categorieId === "esp", r.fiche.categorieId);
verif("lieu reconnu", /football/i.test(r.fiche.lieu || ""), r.fiche.lieu);
verif("horaires lus", r.fiche.heureDebut === "08:00" && r.fiche.heureFin === "11:30", [r.fiche.heureDebut, r.fiche.heureFin]);
verif("durée calculée (3 h 30)", r.fiche.dureeMin === 210, formaterDuree(r.fiche.dureeMin));
verif("statut terminé", r.fiche.statut === "termine", r.fiche.statut);
verif("date du jour", r.fiche.date === isoAujourdhui(), r.fiche.date);
verif("matériel détecté", /tondeuse/i.test(r.fiche.materiel || ""), r.fiche.materiel);
verif("titre en style fiche", /^Tonte/.test(r.fiche.titre || ""), r.fiche.titre);
verif("agent qui parle affecté", r.fiche.agents.includes("a3"), r.fiche.agents);
verif("fiche complète, aucune IA nécessaire", ficheComplete(r.fiche), r.fiche);
verif("aucune question à poser", r.question === null, r.question);

console.log("\n--- Langage de chantier pour les durées");
verif("toute la matinée", (() => { const f = dire("J'ai désherbé les allées du cimetière toute la matinée").fiche; return f.heureDebut === "08:00" && f.heureFin === "12:00" && f.dureeMin === 240; })(), dire("J'ai désherbé les allées du cimetière toute la matinée").fiche);
verif("tout l'après-midi", (() => { const f = dire("On a monté le podium tout l'après-midi").fiche; return f.heureDebut === "13:30" && f.dureeMin === 210; })(), dire("On a monté le podium tout l'après-midi").fiche.dureeMin);
verif("toute la journée = 7 h", dire("J'ai taillé les haies toute la journée").fiche.dureeMin === 420, dire("J'ai taillé les haies toute la journée").fiche.dureeMin);
verif("trois quarts d'heure", dire("J'ai débouché les WC de l'école, trois quarts d'heure").fiche.dureeMin === 45, dire("J'ai débouché les WC de l'école, trois quarts d'heure").fiche.dureeMin);
verif("un quart d'heure", dire("J'ai changé une ampoule, un quart d'heure").fiche.dureeMin === 15, dire("J'ai changé une ampoule, un quart d'heure").fiche.dureeMin);
verif("une heure et demie", dire("J'ai nettoyé la place, une heure et demie").fiche.dureeMin === 90, dire("J'ai nettoyé la place, une heure et demie").fiche.dureeMin);
verif("pendant deux heures", dire("J'ai ramassé les feuilles pendant deux heures").fiche.dureeMin === 120, dire("J'ai ramassé les feuilles pendant deux heures").fiche.dureeMin);
verif("demi-heure", dire("J'ai arrosé les massifs, une demi-heure").fiche.dureeMin === 30, dire("J'ai arrosé les massifs, une demi-heure").fiche.dureeMin);

console.log("\n--- Dates relatives");
verif("hier", dire("Hier j'ai réparé la porte de la classe 2").fiche.date === iso(ajouterJours(aujourdhui(), -1)), dire("Hier j'ai réparé la porte").fiche.date);
verif("demain", dire("Demain il faut poser les panneaux de déviation").fiche.date === iso(ajouterJours(aujourdhui(), 1)), dire("Demain il faut poser les panneaux").fiche.date);
verif("avant-hier", dire("Avant-hier on a vidangé la tondeuse").fiche.date === iso(ajouterJours(aujourdhui(), -2)), dire("Avant-hier on a vidangé la tondeuse").fiche.date);

console.log("\n--- Statut et priorité");
verif("à faire", dire("Il faudra remplacer le panneau stop arraché route de Lyon").fiche.statut === "a_faire", dire("Il faudra remplacer le panneau").fiche.statut);
verif("en cours", dire("J'ai commencé la peinture du couloir, pas encore terminé").fiche.statut === "en_cours", dire("pas encore terminé").fiche.statut);
verif("urgent", dire("Fuite d'eau urgente dans le local technique du gymnase").fiche.priorite === "urgent", dire("Fuite d'eau urgente").fiche.priorite);
verif("au plus vite = urgent", dire("Il faut sécuriser la barrière au plus vite").fiche.priorite === "urgent", dire("au plus vite").fiche.priorite);
verif("ça peut attendre = faible", dire("Il faudrait élaguer les platanes, ça peut attendre").fiche.priorite === "faible", dire("ça peut attendre").fiche.priorite);

console.log("\n--- Catégories métier");
const cat = (p) => dire(p).fiche.categorieId;
verif("fuite → plomberie", cat("Réparation d'une fuite sous l'évier") === "plo", cat("Réparation d'une fuite sous l'évier"));
verif("ampoule → éclairage", cat("J'ai remplacé les ampoules du gymnase") === "ecl", cat("J'ai remplacé les ampoules du gymnase"));
verif("nid-de-poule → voirie", cat("Rebouchage des nids de poule rue des Écoles") === "voi", cat("Rebouchage des nids de poule"));
verif("podium → événements", cat("Montage du podium pour le marché de Noël") === "evt", cat("Montage du podium pour le marché de Noël"));
verif("dépôt sauvage → propreté", cat("Ramassage d'un dépôt sauvage chemin du Moulin") === "pro", cat("Ramassage d'un dépôt sauvage"));
verif("déménagement → manutention", cat("Déménagement du mobilier de la médiathèque") === "man", cat("Déménagement du mobilier"));
verif("vidange → matériel", cat("Vidange du tracteur aux ateliers") === "mat", cat("Vidange du tracteur"));

console.log("\n--- Lieux");
const lieu = (p) => dire(p).fiche.lieu;
verif("orthographe de l'historique réutilisée", lieu("J'ai repeint le couloir de l'école Jean-Moulin") === "École Jean-Moulin", lieu("école Jean-Moulin"));
verif("voie nommée", /rue des Écoles/i.test(lieu("Rebouchage rue des Écoles") || ""), lieu("Rebouchage rue des Écoles"));
verif("lieu communal type", /monument aux morts/i.test(lieu("Nettoyage du monument aux morts") || ""), lieu("Nettoyage du monument aux morts"));
verif("déchetterie reconnue", /déchetterie/i.test(lieu("J'ai porté les gravats à la déchetterie") || ""), lieu("déchetterie"));

console.log("\n--- Corrections à la voix");
const premier = dire("J'ai tondu le stade ce matin");
const corrige = analyserLocalement("Non, c'était à la salle des fêtes", premier.fiche, options);
verif("lieu corrigé", corrige.fiche.lieu === "Salle des fêtes", corrige.fiche.lieu);
verif("le reste est conservé", corrige.fiche.categorieId === "esp" && corrige.fiche.date === isoAujourdhui(), corrige.fiche);

console.log("\n--- Observations et agents cités");
const obs = dire("J'ai réparé le portail de l'école, attention la serrure est à changer").fiche;
verif("observation détectée", /serrure/i.test(obs.observations || ""), obs.observations);
const equipe = dire("Avec Marco et Sophie on a installé les tables et chaises à la salle des fêtes").fiche;
verif("agents cités affectés", ["a4", "a6"].every((x) => equipe.agents.includes(x)), equipe.agents);

console.log("\n--- Questions posées quand il manque l'essentiel");
verif("demande le lieu", /Où/.test(dire("J'ai tondu").question || ""), dire("J'ai tondu").question);
verif("demande la durée", /Combien de temps/.test(dire("J'ai tondu le stade aujourd'hui, c'est fini").question || ""), dire("J'ai tondu le stade aujourd'hui, c'est fini").question);


/* ------------------------------------------------------------------ *
 * Le temps du verbe dit où en est le travail
 * ------------------------------------------------------------------ */

console.log("--- Terminé, en cours, ou à faire");
{
  const st = (phrase) => dire(phrase).fiche.statut;
  const doit = (phrase, attendu) => verif(`« ${phrase} » → ${attendu}`, st(phrase) === attendu, st(phrase));

  // Passé : c'est fait.
  doit("j'ai tondu le stade ce matin", "termine");
  doit("on a réparé le banc du parc", "termine");
  doit("réparation de la fuite, c'est fini", "termine");

  // Présent : c'est en cours.
  doit("je fais un mur en placo à la salle des fêtes", "en_cours");
  doit("je pose le grillage du stade", "en_cours");
  doit("on monte le chapiteau sur la place", "en_cours");
  doit("je suis en train de tondre le terrain de foot", "en_cours");
  doit("la fuite au gymnase, je m'en occupe", "en_cours");
  doit("je commence la peinture du préau", "en_cours");

  // Futur : c'est à faire.
  doit("demain je dois tondre le stade", "a_faire");
  doit("je vais réparer le portail de l'école", "a_faire");
  doit("il faudra repeindre les bancs", "a_faire");
  doit("demain tonte du stade", "a_faire");

  // Ce qui est dit l'emporte sur le temps du verbe.
  doit("je fais le mur en placo, pas encore fini", "en_cours");
  doit("j'ai commencé la taille des haies", "en_cours");
  doit("j'ai nettoyé la cour, ça va mieux", "termine");

  // Sans le moindre indice, on ne devine pas : l'application posera la question.
  doit("intervention au gymnase", null);
}

console.log("--- L'urgence reconnue d'elle-même");
{
  const pr = (phrase) => dire(phrase).fiche.priorite;
  const urgent = (phrase) => verif(`« ${phrase} » → urgent`, pr(phrase) === "urgent", pr(phrase));
  const normal = (phrase) => verif(`« ${phrase} » → normal`, pr(phrase) === "normal", pr(phrase));

  // Dit explicitement.
  urgent("réparation du portail, c'est urgent");
  urgent("intervention au plus vite sur le lampadaire");

  // Urgent par nature, sans que le mot soit prononcé.
  urgent("fuite d'eau au gymnase");
  urgent("il y a une fuite de gaz rue des Écoles");
  urgent("un arbre est tombé en travers de la route de Toulouse");
  urgent("le panneau stop est arraché au carrefour");
  urgent("un câble électrique à nu derrière la salle des fêtes");
  urgent("la vitre de l'école est cassée");
  urgent("l'école est sans chauffage ce matin");
  urgent("la rue est inondée vers le lavoir");
  urgent("un nid de frelons asiatiques au city-stade");
  urgent("l'avaloir est bouché et ça déborde");
  urgent("verglas sur la route du cimetière");

  // Travail ordinaire : surtout pas d'urgence inventée.
  normal("tonte du terrain de football");
  normal("j'ai taillé les haies du cimetière");
  normal("arrosage des massifs du centre-bourg");
  normal("remplacement d'une ampoule à la mairie");
  normal("j'ai posé le grillage du stade");
  normal("rangement de l'atelier");
  normal("installation des tables pour la fête de l'école");

  // Ce qui est dit l'emporte sur la déduction.
  verif("« fuite mais pas urgent » reste faible", pr("petite fuite au robinet du cimetière, pas urgent") === "faible", pr("petite fuite au robinet du cimetière, pas urgent"));

  // L'urgence déduite est signalée comme telle, pour que l'agent la voie.
  const d = dire("fuite d'eau au gymnase");
  verif("l'urgence déduite est marquée comme déduite", d.deduits.includes("priorite"), d.deduits);
  const e = dire("réparation du portail, c'est urgent");
  verif("l'urgence dite n'est pas marquée déduite", !e.deduits.includes("priorite"), e.deduits);
}

console.log("--- Les semaines");
{
  const t = aujourdhui();
  const lundi = ajouterJours(t, -((t.getDay() + 6) % 7));
  const finSemaine = t.getDay() === 0 || t.getDay() === 6 ? iso(t) : iso(ajouterJours(lundi, 4));
  const quand = (x) => dire(x).fiche.date;
  verif("« avant la semaine prochaine » : d'ici vendredi, pas la semaine d'après", quand("retracer le stade avant la semaine prochaine") === finSemaine, quand("retracer le stade avant la semaine prochaine"));
  verif("« la semaine prochaine » : le lundi suivant", quand("tonte du parc la semaine prochaine") === iso(ajouterJours(lundi, 7)), quand("tonte du parc la semaine prochaine"));
  verif("« cette semaine » : d'ici vendredi", quand("tonte du parc cette semaine") === finSemaine, quand("tonte du parc cette semaine"));
  const ouvre = (d) => {
    while (d.getDay() === 0 || d.getDay() === 6 || (d.getMonth() === 0 && d.getDate() === 1)) d = ajouterJours(d, 1);
    return d;
  };
  const ouvreAvant = (d) => (d.getDay() === 6 ? ajouterJours(d, -1) : d.getDay() === 0 ? ajouterJours(d, -2) : d);
  const moisPro = iso(ouvre(new Date(t.getFullYear(), t.getMonth() + 1, 1)));
  verif("« le mois prochain » : premier jour ouvré du mois suivant", quand("repeindre le portail le mois prochain") === moisPro, quand("repeindre le portail le mois prochain"));
  verif("« d'ici la fin du mois » : dernier jour ouvré du mois", quand("élaguer la haie d'ici la fin du mois") === iso(ouvreAvant(new Date(t.getFullYear(), t.getMonth() + 1, 0))), quand("élaguer la haie d'ici la fin du mois"));
  const dans2 = new Date(t.getFullYear(), t.getMonth() + 2, Math.min(t.getDate(), new Date(t.getFullYear(), t.getMonth() + 3, 0).getDate()));
  verif("« dans deux mois » : même jour, deux mois plus tard", quand("changer les néons dans deux mois") === iso(ouvre(dans2)), quand("changer les néons dans deux mois"));
  verif("la date ne reste pas dans le titre", !/mois/.test(dire("il faut repeindre le portail le mois prochain").fiche.titre || ""), dire("il faut repeindre le portail le mois prochain").fiche.titre);
  verif("« dans 3 mois » en chiffres", !!quand("vérifier la toiture dans 3 mois"), quand("vérifier la toiture dans 3 mois"));
  const sansDate = dire("il faut changer la roue de la brouette à l'atelier");
  verif("une fiche à faire sans date ne réclame pas de date", !sansDate.fiche.date && !/jour/.test(sansDate.question || ""), sansDate.question);
}

console.log("--- Les rues de la commune, rangées dans leur zone");
const rue = (phrase) => dire(phrase, {}).fiche.lieu;
const avecRues = (phrase) => analyserLocalement(phrase, {}, { ...options, lieuxService: LIEUX }).fiche.lieu;
verif("« rue Jean Mermoz » est rangée dans sa zone", avecRues("tonte rue Jean Mermoz ce matin") === "ZONE 4 - rue Jean Mermoz", avecRues("tonte rue Jean Mermoz ce matin"));
verif("« chemin du Vallon » : zone 3 retrouvée", avecRues("taille de haie chemin du Vallon") === "ZONE 3 - chemin du Vallon", avecRues("taille de haie chemin du Vallon"));
verif("« école maternelle » : la zone 0", avecRues("fuite à l’école maternelle") === "ZONE 0 - Ecole maternelle", avecRues("fuite à l’école maternelle"));
verif("une rue inconnue reste telle quelle", rue("tonte rue des Bouleaux") === "Rue des Bouleaux", rue("tonte rue des Bouleaux"));

console.log(ko ? `\n${ko} test(s) en échec` : "\nTous les tests passent");
process.exit(ko ? 1 : 0);
