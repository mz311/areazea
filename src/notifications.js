/**
 * Les notifications poussées sur les téléphones.
 *
 * Une mission qu'on vient de confier à un agent part tout de suite : le serveur
 * fait un tour dès qu'une fiche change, et une seule notification par mission.
 *
 * Toutes les cinq minutes, il regarde aussi ce que l'assistant aurait à dire à
 * chaque agent, et n'envoie que ce qui mérite de faire vibrer un téléphone :
 * une urgence, un retard, un rappel qu'il a demandé, et le bilan de sa journée
 * à l'heure qu'il a choisie. Chacun de ces messages part une fois par jour.
 *
 * Rien entre 20 h et 7 h : ce qui arrive pendant ce temps part à 7 h.
 */

import { messages } from "../public/js/assistant.js";

const JOUR_SILENCIEUX_AVANT = 7;
const SOIR_SILENCIEUX_APRES = 20;

/** Une mission confiée la veille au soir est encore annoncée le matin à 7 h. */
const FENETRE_MISSION = 36 * 3600;

/**
 * Ce qui mérite de faire vibrer un téléphone, et avec quelle insistance.
 * « travailDonne » n'y est pas : les missions confiées partent une par une,
 * dès qu'elles sont données (voir messageMissions).
 */
const A_POUSSER = {
  urgent: { urgence: "haute" },
  enRetard: { urgence: "normale" },
  enCoursOubliee: { urgence: "normale" },
  sansAgent: { urgence: "normale" },
  bilanJour: { urgence: "basse", heureVoulue: true },
};
const estRappel = (id) => id.startsWith("rappel:");

export function heureLocale(date = new Date(), fuseau = "Europe/Paris") {
  const f = new Intl.DateTimeFormat("fr-FR", {
    timeZone: fuseau,
    hour: "2-digit",
    minute: "2-digit",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour12: false,
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { iso: `${p.year}-${p.month}-${p.day}`, heure: Number(p.hour), minute: Number(p.minute), hhmm: `${p.hour}:${p.minute}` };
}

export const momentCalme = ({ heure }) => heure < JOUR_SILENCIEUX_AVANT || heure >= SOIR_SILENCIEUX_APRES;

/**
 * Choisit, parmi tout ce que l'assistant dirait, ce qu'on envoie maintenant.
 * Fonction pure : c'est elle qui est testée.
 */
export function aEnvoyer({ messagesAssistant, dejaEnvoyes = new Set(), instant, heureBilan = "17:00", jour, annoncees = new Set() }) {
  if (momentCalme(instant)) return [];
  const sortie = [];
  for (const m of messagesAssistant) {
    const regle = estRappel(m.id) ? { urgence: "haute" } : A_POUSSER[m.id];
    if (!regle) continue;
    if (regle.heureVoulue && instant.hhmm < heureBilan) continue;
    // Une urgence qui vient d'être annoncée comme nouvelle mission ne sonne pas
    // une deuxième fois.
    if (m.id === "urgent" && m.fiches?.length && m.fiches.every((id) => annoncees.has(id))) continue;
    const cle = `${m.id}|${jour}`;
    if (dejaEnvoyes.has(cle)) continue;
    sortie.push({ ...m, cle, urgence: regle.urgence });
  }
  // Un seul message à la fois : on garde le plus important, pour ne pas
  // bombarder quelqu'un qui ouvre rarement l'application.
  return sortie.sort((a, b) => b.poids - a.poids).slice(0, 1);
}

/* ------------------------------------------------------------------ *
 * Les missions qu'on vient de confier
 * ------------------------------------------------------------------ */

const JOURS = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const decaler = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/** « aujourd’hui », « demain », ou « jeudi 10 décembre ». */
export function jourLisible(date, aujourdhui) {
  if (!date) return "";
  if (date === aujourdhui) return "aujourd’hui";
  if (date === decaler(aujourdhui, 1)) return "demain";
  if (date === decaler(aujourdhui, -1)) return "hier";
  return JOURS.format(new Date(date + "T12:00:00Z"));
}

/** « 14:00 » devient « 14 h », « 08:30 » devient « 8 h 30 ». */
export function heureLisible(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
  if (!m) return "";
  return `${Number(m[1])} h${m[2] === "00" ? "" : " " + m[2]}`;
}

const cleMission = (id) => "mission:" + id;

/**
 * La notification d'une ou plusieurs missions qu'on vient de confier à un agent.
 * Fonction pure : c'est elle qui est testée.
 * @param {Array} missions  {id, titre, date, heure_debut, lieu, priorite, affecte_par}
 */
export function messageMissions(missions, { aujourdhui, nomDe = () => "" } = {}) {
  if (!missions?.length) return null;
  const urgentes = missions.filter((m) => m.priorite === "urgent").length;
  const qui = [...new Set(missions.map((m) => nomDe(m.affecte_par)).filter(Boolean))];
  const confiee = missions.length > 1 ? "Confiées" : "Confiée";
  const par = qui.length ? ` ${confiee} par ${qui.join(" et ")}.` : "";
  const cles = missions.map((m) => cleMission(m.id));
  if (missions.length === 1) {
    const m = missions[0];
    const jour = jourLisible(m.date, aujourdhui);
    const heure = heureLisible(m.heure_debut);
    const quand = [jour, heure && `à ${heure}`].filter(Boolean).join(" ");
    const details = [quand, m.lieu].filter(Boolean).join(", ");
    return {
      id: cleMission(m.id),
      titre: urgentes ? "Mission urgente pour vous" : "Nouvelle mission pour vous",
      texte: `« ${m.titre} »${details ? ", " + details : ""}.${par}`,
      aller: "#fiche-" + m.id,
      urgence: "haute",
      cles,
    };
  }
  const titres = missions.slice(0, 3).map((m) => `« ${m.titre} »`);
  const dont = urgentes ? `, dont ${urgentes === 1 ? "une urgente" : `${urgentes} urgentes`}` : "";
  return {
    id: "missions",
    titre: `${missions.length} nouvelles missions pour vous${dont}`,
    texte: `${titres.join(", ")}${missions.length > 3 ? "…" : "."}${par}`,
    aller: "#accueil",
    urgence: "haute",
    cles,
  };
}

/** Les missions confiées à cet agent par quelqu'un d'autre depuis « depuis », pas encore terminées. */
async function missionsConfiees(db, agentId, depuis) {
  const r = await db
    .prepare(
      `SELECT i.id, i.titre, i.date, i.heure_debut, i.lieu, i.priorite, f.affecte_par, f.affecte_le
         FROM affectations f JOIN interventions i ON i.id = f.intervention_id
        WHERE f.agent_id = ? AND f.affecte_le >= ?
          AND (f.affecte_par IS NULL OR f.affecte_par <> f.agent_id)
          AND i.supprime_le IS NULL AND i.statut <> 'termine'
        ORDER BY f.affecte_le, i.date`,
    )
    .bind(agentId, depuis)
    .all();
  return r.results || [];
}

/* ------------------------------------------------------------------ *
 * Lecture des données
 * ------------------------------------------------------------------ */

async function fiches(db) {
  const ivs = await db.prepare("SELECT * FROM interventions WHERE supprime_le IS NULL").all();
  const affs = await db.prepare("SELECT intervention_id, agent_id FROM affectations").all();
  const par = new Map();
  for (const a of affs.results || []) {
    if (!par.has(a.intervention_id)) par.set(a.intervention_id, []);
    par.get(a.intervention_id).push(a.agent_id);
  }
  return (ivs.results || []).map((l) => ({
    id: l.id,
    titre: l.titre,
    date: l.date,
    statut: l.statut,
    priorite: l.priorite,
    dureeMin: l.duree_min,
    heureDebut: l.heure_debut,
    heureFin: l.heure_fin,
    creePar: l.cree_par,
    modifieLe: l.modifie_le,
    agents: par.get(l.id) || [],
  }));
}

/* ------------------------------------------------------------------ *
 * Envoi
 * ------------------------------------------------------------------ */

/**
 * @param {object} env  doit porter DB, VAPID_PUBLIQUE, VAPID_PRIVEE, VAPID_CONTACT
 * @param {object} webpush  le module web-push (injecté, pour les tests)
 */
export async function tourDeRonde(env, webpush, instantRef = new Date()) {
  const db = env.DB;
  if (!env.VAPID_PUBLIQUE || !env.VAPID_PRIVEE) return { envoyes: 0, raison: "pas_de_cles" };

  webpush.setVapidDetails(env.VAPID_CONTACT || "mailto:services-techniques@localhost", env.VAPID_PUBLIQUE, env.VAPID_PRIVEE);

  const instant = heureLocale(instantRef, env.FUSEAU || "Europe/Paris");
  if (momentCalme(instant)) return { envoyes: 0, raison: "heure_calme" };

  const [tousAgents, toutesFiches] = await Promise.all([
    db.prepare("SELECT id, nom, role, actif, notifications, heure_bilan FROM agents WHERE actif = 1").all(),
    fiches(db),
  ]);
  const agents = (tousAgents.results || []).map((a) => ({ ...a, actif: !!a.actif }));
  const maintenant = Math.floor(instantRef.getTime() / 1000);
  let envoyes = 0;
  const echecs = [];

  const nomDe = (id) => agents.find((a) => a.id === id)?.nom || "";

  for (const agent of agents) {
    if (!agent.notifications) continue;

    const abos = await db.prepare("SELECT * FROM abonnements_push WHERE agent_id = ?").bind(agent.id).all();
    if (!(abos.results || []).length) continue;

    const recents = await db
      .prepare("SELECT cle FROM notifications_envoyees WHERE agent_id = ? AND envoye_le > ?")
      .bind(agent.id, maintenant - FENETRE_MISSION)
      .all();
    const dejaEnvoyes = new Set((recents.results || []).map((l) => l.cle));

    /** Envoie à tous les téléphones de l'agent ; vrai si l'un d'eux l'a reçu. */
    const pousser = async (m, duree) => {
      const charge = JSON.stringify({
        titre: m.titre,
        texte: m.texte,
        aller: m.aller || "#accueil",
        urgence: m.urgence,
        id: m.id,
      });
      let unEnvoiReussi = false;
      for (const a of abos.results) {
        try {
          await webpush.sendNotification(
            { endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } },
            charge,
            { urgency: m.urgence === "haute" ? "high" : "normal", TTL: duree },
          );
          unEnvoiReussi = true;
        } catch (e) {
          // 404 ou 410 : le téléphone a désinstallé ou refusé. On oublie.
          if (e?.statusCode === 404 || e?.statusCode === 410) {
            await db.prepare("DELETE FROM abonnements_push WHERE endpoint = ?").bind(a.endpoint).run();
          } else {
            echecs.push(`${agent.nom} : ${e?.statusCode || e?.message || e}`);
          }
        }
      }
      return unEnvoiReussi;
    };
    const noter = (cle) =>
      db
        .prepare("INSERT OR REPLACE INTO notifications_envoyees (agent_id, cle, envoye_le) VALUES (?, ?, ?)")
        .bind(agent.id, cle, maintenant)
        .run();

    // 1. Les missions qu'on vient de lui confier : tout de suite, une seule fois.
    const nouvelles = (await missionsConfiees(db, agent.id, maintenant - FENETRE_MISSION)).filter(
      (m) => !dejaEnvoyes.has(cleMission(m.id)),
    );
    if (nouvelles.length) {
      const m = messageMissions(nouvelles, { aujourdhui: instant.iso, nomDe });
      if (await pousser(m, 12 * 3600)) {
        for (const cle of m.cles) await noter(cle);
        envoyes++;
      }
      // Un message à la fois : le reste attend le tour suivant.
      continue;
    }

    // 2. Ce que l'assistant aurait à lui dire.
    const rap = await db
      .prepare("SELECT id, texte, date FROM rappels WHERE agent_id = ? AND fait_le IS NULL AND date <= ?")
      .bind(agent.id, instant.iso)
      .all();

    const liste = messages({
      interventions: toutesFiches,
      agents,
      moi: { id: agent.id, nom: agent.nom, role: agent.role },
      aujourdhui: instant.iso,
      maintenant,
      rappels: rap.results || [],
      vus: {},
    });

    const choisis = aEnvoyer({
      messagesAssistant: liste,
      dejaEnvoyes,
      instant,
      heureBilan: agent.heure_bilan || "17:00",
      jour: instant.iso,
      annoncees: new Set([...dejaEnvoyes].filter((c) => c.startsWith("mission:")).map((c) => c.slice(8))),
    });

    for (const m of choisis) {
      if (await pousser(m, 6 * 3600)) {
        await noter(m.cle);
        if (m.rappel) {
          await db.prepare("UPDATE rappels SET fait_le = ? WHERE id = ?").bind(maintenant, m.rappel).run();
        }
        envoyes++;
      }
    }
  }

  // Ménage : on ne garde pas l'historique des envois indéfiniment.
  await db.prepare("DELETE FROM notifications_envoyees WHERE envoye_le < ?").bind(maintenant - 7 * 86400).run();

  return { envoyes, echecs };
}
