// L'assistant : ce qu'il dit, quand, et ce qui mérite une notification.
import { messages, lireRappel, lundiDe } from "../public/js/assistant.js";
import { aEnvoyer, heureLisible, heureLocale, jourLisible, messageMissions, momentCalme } from "../src/notifications.js";

let ko = 0;
const verif = (titre, condition) => {
  let ok = false;
  try {
    ok = typeof condition === "function" ? condition() : condition;
  } catch (e) {
    ok = false;
    titre += ` (${e.message})`;
  }
  console.log(`${ok ? "✓" : "✗ ÉCHEC"} ${titre}`);
  if (!ok) ko++;
};

const AUJ = "2026-12-09"; // un mercredi
const agents = [
  { id: "a1", nom: "Jean-Claude", role: "responsable", actif: true },
  { id: "a2", nom: "Nicola", role: "agent", actif: true },
  { id: "a3", nom: "Kevin", role: "agent", actif: true },
];
const nicola = { id: "a2", nom: "Nicola", role: "agent" };
const chef = { id: "a1", nom: "Jean-Claude", role: "responsable", estResponsable: true };
const fiche = (p) => ({
  id: Math.random().toString(36).slice(2),
  titre: "Travail",
  date: AUJ,
  statut: "a_faire",
  priorite: "normale",
  agents: ["a2"],
  creePar: "a2",
  modifieLe: 1000,
  ...p,
});
const ids = (liste) => liste.map((m) => m.id);

console.log("--- Quand il n'y a rien");
{
  const m = messages({ interventions: [], agents, moi: nicola, aujourdhui: AUJ });
  verif("un seul message, apaisant", () => m.length === 1 && m[0].id === "calme");
  verif("il invite à saisir la première fiche", () => /première intervention/i.test(m[0].texte));
}

console.log("--- Le responsable vous donne du travail");
{
  const m = messages({
    interventions: [fiche({ titre: "Changer l’ampoule du gymnase", creePar: "a1", modifieLe: 5000 })],
    agents,
    moi: nicola,
    aujourdhui: AUJ,
  });
  verif("il le signale en premier", () => m[0].id === "travailDonne");
  verif("il dit qui, et quoi", () => /Jean-Claude/.test(m[0].texte) && /ampoule/.test(m[0].texte));
  verif("rien de tel pour une fiche qu'on s'est donnée soi-même", () => {
    const seul = messages({ interventions: [fiche({ creePar: "a2" })], agents, moi: nicola, aujourdhui: AUJ });
    return !ids(seul).includes("travailDonne");
  });
  verif("une fiche déjà vue ne revient pas", () => {
    const vu = messages({
      interventions: [fiche({ creePar: "a1", modifieLe: 5000 })],
      agents,
      moi: nicola,
      aujourdhui: AUJ,
      vus: { travailDonne: 9000 },
    });
    return !ids(vu).includes("travailDonne");
  });
}

console.log("--- Ce qui traîne");
{
  const m = messages({
    interventions: [fiche({ titre: "Tonte du stade", statut: "en_cours", date: "2026-12-07" })],
    agents,
    moi: nicola,
    aujourdhui: AUJ,
  });
  const x = m.find((y) => y.id === "enCoursOubliee");
  verif("une fiche en cours depuis deux jours est signalée", () => !!x && /2 jours/.test(x.texte));
  verif("elle ne l'est pas le jour même", () => {
    const today = messages({ interventions: [fiche({ statut: "en_cours" })], agents, moi: nicola, aujourdhui: AUJ });
    return !ids(today).includes("enCoursOubliee");
  });
  const r = messages({ interventions: [fiche({ date: "2026-12-05", titre: "Élagage" })], agents, moi: nicola, aujourdhui: AUJ });
  verif("une fiche à faire dont la date est passée est en retard", () => ids(r).includes("enRetard"));
}

console.log("--- Urgences et journée");
{
  const m = messages({
    interventions: [
      fiche({ titre: "Fuite d’eau école", priorite: "urgent" }),
      fiche({ titre: "Balayage", date: AUJ, heureDebut: "08:00" }),
    ],
    agents,
    moi: nicola,
    aujourdhui: AUJ,
  });
  verif("l'urgence passe avant le reste", () => m[0].id === "urgent");
  verif("le programme du jour est là aussi", () => ids(m).includes("aujourdhui"));
  verif("il cite l'heure et le titre", () => /08:00 Balayage/.test(m.find((x) => x.id === "aujourdhui").texte));
}

console.log("--- Fiches à compléter et bilan");
{
  const m = messages({
    interventions: [
      fiche({ statut: "termine", dureeMin: null, heureFin: "", date: AUJ }),
      fiche({ statut: "termine", dureeMin: 120, date: AUJ }),
    ],
    agents,
    moi: nicola,
    aujourdhui: AUJ,
  });
  verif("il réclame la durée manquante", () => ids(m).includes("sansDuree"));
  const b = m.find((x) => x.id === "bilanJour");
  verif("il fait le bilan de la journée", () => !!b && /2 interventions terminées/.test(b.texte));
  verif("avec le temps passé en heures", () => /2 h/.test(b.texte));
}

console.log("--- Ce que voit le responsable");
{
  const m = messages({
    interventions: [fiche({ agents: [], titre: "Nid-de-poule", creePar: "a1" })],
    agents,
    moi: chef,
    aujourdhui: AUJ,
  });
  verif("une fiche sans personne est signalée", () => ids(m).includes("sansAgent"));
  verif("les agents sans travail de la semaine sont nommés", () => {
    const x = m.find((y) => y.id === "inoccupes");
    return x && /Nicola/.test(x.texte) && /Kevin/.test(x.texte);
  });
  verif("un agent ordinaire ne voit pas ces messages", () => {
    const n = messages({ interventions: [fiche({ agents: [] })], agents, moi: nicola, aujourdhui: AUJ });
    return !ids(n).includes("sansAgent") && !ids(n).includes("inoccupes");
  });
}

console.log("--- « Plus tard »");
{
  const iv = [fiche({ date: "2026-12-05" })];
  const avant = messages({ interventions: iv, agents, moi: nicola, aujourdhui: AUJ });
  const apres = messages({ interventions: iv, agents, moi: nicola, aujourdhui: AUJ, vus: { enRetard: 1 } });
  verif("un message écarté ne revient pas", () => ids(avant).includes("enRetard") && !ids(apres).includes("enRetard"));
  verif("et on retombe sur le message apaisant", () => apres[0].id === "calme");
}

console.log("--- « Rappelle-moi de… »");
{
  verif("sans date : aujourd'hui", () => {
    const r = lireRappel("rappelle-moi de commander du grillage", AUJ);
    return r.texte === "Commander du grillage" && r.date === AUJ;
  });
  verif("demain", () => lireRappel("rappelle moi d'appeler le plombier demain", AUJ).date === "2026-12-10");
  verif("après-demain", () => lireRappel("rappelle-moi de passer à la déchetterie après-demain", AUJ).date === "2026-12-11");
  verif("dans trois jours", () => lireRappel("rappelle-moi de relancer le devis dans 3 jours", AUJ).date === "2026-12-12");
  verif("la semaine prochaine", () => lireRappel("rappelle-moi la visite du camion la semaine prochaine", AUJ).date === "2026-12-16");
  verif("le mot « demain » est retiré du texte", () => lireRappel("rappelle-moi d'appeler le plombier demain", AUJ).texte === "Appeler le plombier");
  verif("une phrase ordinaire n'est pas un rappel", () => lireRappel("tonte du stade ce matin", AUJ) === null);
  const m = messages({ interventions: [], agents, moi: nicola, aujourdhui: AUJ, rappels: [{ id: "r1", texte: "Commander du grillage", date: AUJ }] });
  verif("un rappel du jour est affiché", () => m[0].id === "rappel:r1" && m[0].rappel === "r1");
  const futur = messages({ interventions: [], agents, moi: nicola, aujourdhui: AUJ, rappels: [{ id: "r2", texte: "Plus tard", date: "2026-12-20" }] });
  verif("un rappel à venir ne s'affiche pas encore", () => futur[0].id === "calme");
}

console.log("--- Semaine");
verif("lundi de la semaine d'un mercredi", () => lundiDe("2026-12-09") === "2026-12-07");
verif("lundi reste lundi", () => lundiDe("2026-12-07") === "2026-12-07");
verif("dimanche appartient à la semaine qui commence", () => lundiDe("2026-12-13") === "2026-12-07");

console.log("--- Ce qui fait vibrer le téléphone");
{
  const instant = { iso: AUJ, heure: 9, minute: 30, hhmm: "09:30" };
  const fuite = fiche({ titre: "Fuite", priorite: "urgent", creePar: "a1", modifieLe: 5000 });
  const liste = messages({
    interventions: [fuite],
    agents,
    moi: nicola,
    aujourdhui: AUJ,
  });
  const choisis = aEnvoyer({ messagesAssistant: liste, instant, jour: AUJ });
  verif("un seul message part à la fois", () => choisis.length === 1);
  verif("c'est le plus important", () => choisis[0].id === "urgent" && choisis[0].urgence === "haute");
  verif("il ne repart pas une deuxième fois", () => {
    const encore = aEnvoyer({ messagesAssistant: liste, instant, jour: AUJ, dejaEnvoyes: new Set([`urgent|${AUJ}`]) });
    return !encore.some((m) => m.id === "urgent");
  });
  verif("le travail donné ne passe pas par là : il part tout seul, mission par mission", () =>
    !aEnvoyer({ messagesAssistant: liste, instant, jour: AUJ, dejaEnvoyes: new Set([`urgent|${AUJ}`]) }).some((m) => m.id === "travailDonne"));
  verif("une urgence déjà annoncée comme nouvelle mission ne sonne pas deux fois", () =>
    !aEnvoyer({ messagesAssistant: liste, instant, jour: AUJ, annoncees: new Set([fuite.id]) }).some((m) => m.id === "urgent"));
  verif("rien ne part à 5 h du matin", () => aEnvoyer({ messagesAssistant: liste, instant: { ...instant, heure: 5 }, jour: AUJ }).length === 0);
  verif("rien ne part à 22 h", () => aEnvoyer({ messagesAssistant: liste, instant: { ...instant, heure: 22 }, jour: AUJ }).length === 0);
  verif("le bilan du jour attend l'heure choisie", () => {
    const bilan = messages({ interventions: [fiche({ statut: "termine", dureeMin: 60 })], agents, moi: nicola, aujourdhui: AUJ });
    const tot = aEnvoyer({ messagesAssistant: bilan, instant: { ...instant, hhmm: "09:30" }, heureBilan: "17:00", jour: AUJ });
    const tard = aEnvoyer({ messagesAssistant: bilan, instant: { ...instant, heure: 17, hhmm: "17:05" }, heureBilan: "17:00", jour: AUJ });
    return tot.length === 0 && tard.length === 1 && tard[0].id === "bilanJour";
  });
  verif("une fiche sans durée ne fait pas vibrer le téléphone", () => {
    const l = messages({ interventions: [fiche({ statut: "termine", dureeMin: null, heureFin: "" })], agents, moi: nicola, aujourdhui: AUJ });
    return !aEnvoyer({ messagesAssistant: l, instant, jour: AUJ }).some((m) => m.id === "sansDuree");
  });
  verif("un rappel fait vibrer le téléphone", () => {
    const l = messages({ interventions: [], agents, moi: nicola, aujourdhui: AUJ, rappels: [{ id: "r1", texte: "Grillage", date: AUJ }] });
    const c = aEnvoyer({ messagesAssistant: l, instant, jour: AUJ });
    return c.length === 1 && c[0].rappel === "r1";
  });
}

console.log("--- La notification d'une nouvelle mission");
{
  const nomDe = (id) => agents.find((a) => a.id === id)?.nom || "";
  const une = messageMissions(
    [{ id: "m1", titre: "Fuite d’eau au gymnase", date: AUJ, heure_debut: "14:00", lieu: "Gymnase", priorite: "urgent", affecte_par: "a1" }],
    { aujourdhui: AUJ, nomDe },
  );
  verif("elle dit que c'est urgent", () => une.titre === "Mission urgente pour vous" && une.urgence === "haute");
  verif("elle dit quoi, quand, où et qui l'a confiée", () =>
    une.texte === "« Fuite d’eau au gymnase », aujourd’hui à 14 h, Gymnase. Confiée par Jean-Claude.");
  verif("la toucher ouvre la fiche", () => une.aller === "#fiche-m1" && une.cles.join() === "mission:m1");
  const deux = messageMissions(
    [
      { id: "m2", titre: "Tonte du stade", date: "2026-12-10", priorite: "normale", affecte_par: "a1" },
      { id: "m3", titre: "Panneau stop", date: "2026-12-14", priorite: "normale", affecte_par: "a1" },
    ],
    { aujourdhui: AUJ, nomDe },
  );
  verif("plusieurs d'un coup : une seule notification qui les cite", () =>
    deux.titre === "2 nouvelles missions pour vous" && /Tonte du stade.*Panneau stop/.test(deux.texte) && deux.cles.length === 2);
  verif("demain, lundi 14 décembre", () => jourLisible("2026-12-10", AUJ) === "demain" && jourLisible("2026-12-14", AUJ) === "lundi 14 décembre");
  verif("8 h 30, 14 h", () => heureLisible("08:30") === "8 h 30" && heureLisible("14:00") === "14 h" && heureLisible("") === "");
}

console.log("--- Heure locale");
verif("l'heure est celle de la France, pas celle du serveur", () => {
  const h = heureLocale(new Date("2026-07-14T20:30:00Z"), "Europe/Paris");
  return h.heure === 22 && h.iso === "2026-07-14";
});
verif("minuit en France, la veille en temps universel", () => heureLocale(new Date("2026-07-14T23:30:00Z"), "Europe/Paris").iso === "2026-07-15");
verif("22 h 30 est une heure calme", () => momentCalme({ heure: 22 }) === true);
verif("9 h ne l'est pas", () => momentCalme({ heure: 9 }) === false);

console.log(ko ? `\n${ko} échec(s)` : "\nTout passe");
process.exit(ko ? 1 : 0);
