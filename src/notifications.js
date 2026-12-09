/**
 * Les notifications poussées sur les téléphones.
 *
 * Le serveur regarde toutes les cinq minutes ce que l'assistant aurait à dire
 * à chaque agent, et n'envoie que ce qui mérite de faire vibrer un téléphone :
 * un travail qu'on vient de lui confier, une urgence, un retard, un rappel
 * qu'il a demandé, et le bilan de sa journée à l'heure qu'il a choisie.
 *
 * Chaque message n'est envoyé qu'une fois par jour et par agent. Rien entre
 * 20 h et 7 h, ni le week-end avant 8 h.
 */

import { messages } from "../public/js/assistant.js";

const JOUR_SILENCIEUX_AVANT = 7;
const SOIR_SILENCIEUX_APRES = 20;

/** Ce qui mérite de faire vibrer un téléphone, et avec quelle insistance. */
const A_POUSSER = {
  travailDonne: { urgence: "haute" },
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
export function aEnvoyer({ messagesAssistant, dejaEnvoyes = new Set(), instant, heureBilan = "17:00", jour }) {
  if (momentCalme(instant)) return [];
  const sortie = [];
  for (const m of messagesAssistant) {
    const regle = estRappel(m.id) ? { urgence: "haute" } : A_POUSSER[m.id];
    if (!regle) continue;
    if (regle.heureVoulue && instant.hhmm < heureBilan) continue;
    const cle = `${m.id}|${jour}`;
    if (dejaEnvoyes.has(cle)) continue;
    sortie.push({ ...m, cle, urgence: regle.urgence });
  }
  // Un seul message à la fois : on garde le plus important, pour ne pas
  // bombarder quelqu'un qui ouvre rarement l'application.
  return sortie.sort((a, b) => b.poids - a.poids).slice(0, 1);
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

  for (const agent of agents) {
    if (!agent.notifications) continue;

    const abos = await db.prepare("SELECT * FROM abonnements_push WHERE agent_id = ?").bind(agent.id).all();
    if (!(abos.results || []).length) continue;

    const rap = await db
      .prepare("SELECT id, texte, date FROM rappels WHERE agent_id = ? AND fait_le IS NULL AND date <= ?")
      .bind(agent.id, instant.iso)
      .all();

    const envoyesDuJour = await db
      .prepare("SELECT cle FROM notifications_envoyees WHERE agent_id = ? AND envoye_le > ?")
      .bind(agent.id, maintenant - 36 * 3600)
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
      dejaEnvoyes: new Set((envoyesDuJour.results || []).map((l) => l.cle)),
      instant,
      heureBilan: agent.heure_bilan || "17:00",
      jour: instant.iso,
    });

    for (const m of choisis) {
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
            { urgency: m.urgence === "haute" ? "high" : "normal", TTL: 6 * 3600 },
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
      if (unEnvoiReussi) {
        await db
          .prepare("INSERT OR REPLACE INTO notifications_envoyees (agent_id, cle, envoye_le) VALUES (?, ?, ?)")
          .bind(agent.id, m.cle, maintenant)
          .run();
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
