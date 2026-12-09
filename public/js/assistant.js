/**
 * L'assistant — il vient vous parler au lieu d'attendre les questions.
 *
 * Tout est calculé sur l'appareil, à partir des fiches déjà chargées :
 * gratuit, instantané, et ça marche sans réseau. Aucune IA n'est appelée.
 *
 * Ce fichier ne contient que du calcul, sans affichage, pour être testable.
 */

const JOUR = 86400;
const isoDuJour = (d) => d.toISOString().slice(0, 10);
const joursEntre = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

const heures = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${String(m).padStart(2, "0")}` : h ? `${h} h` : `${m} min`;
};
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

/** Lundi de la semaine d'une date ISO. */
export function lundiDe(iso) {
  const d = new Date(iso + "T00:00:00Z");
  const jour = (d.getUTCDay() + 6) % 7; // lundi = 0
  d.setUTCDate(d.getUTCDate() - jour);
  return isoDuJour(d);
}

/**
 * Fabrique les messages de l'assistant.
 *
 * @param {object} e
 * @param {Array}  e.interventions  fiches vivantes (non supprimées)
 * @param {Array}  e.agents         [{id, nom, role}]
 * @param {object} e.moi            l'agent connecté
 * @param {string} e.aujourdhui     date ISO
 * @param {number} e.maintenant     horodatage en secondes
 * @param {Array}  e.rappels        [{id, texte, date}] notes personnelles
 * @param {object} e.vus            { idDuMessage: horodatage } messages écartés
 * @returns {Array} messages triés, le plus important d'abord
 */
export function messages({
  interventions = [],
  agents = [],
  moi = {},
  aujourdhui = isoDuJour(new Date()),
  maintenant = Math.floor(Date.now() / 1000),
  rappels = [],
  vus = {},
} = {}) {
  const sortie = [];
  const ajouter = (m) => sortie.push(m);
  const nomDe = (id) => agents.find((a) => a.id === id)?.nom || "quelqu’un";
  const vivantes = interventions.filter((i) => !i.supprimeLe);
  const miennes = vivantes.filter((i) => i.agents?.includes(moi.id));
  const responsable = moi.role === "responsable" || moi.estResponsable;

  /* --- Ce qu'on vient de me donner ------------------------------- */

  const donnees = miennes.filter(
    (i) => i.statut !== "termine" && i.creePar && i.creePar !== moi.id && (i.modifieLe || 0) > (vus.travailDonne || 0),
  );
  if (donnees.length) {
    const qui = [...new Set(donnees.map((i) => nomDe(i.creePar)))];
    ajouter({
      id: "travailDonne",
      ton: "nouveau",
      titre: donnees.length > 1 ? `${donnees.length} nouveaux travaux pour vous` : "Nouveau travail pour vous",
      texte: `${qui.join(" et ")} vous ${donnees.length > 1 ? "a confié ces interventions" : "a confié « " + donnees[0].titre + " »"}.`,
      fiches: donnees.map((i) => i.id),
      aller: "#accueil",
      poids: 100,
    });
  }

  /* --- Ce qui traîne --------------------------------------------- */

  const enCoursAnciennes = miennes.filter((i) => i.statut === "en_cours" && joursEntre(i.date, aujourdhui) >= 1);
  if (enCoursAnciennes.length) {
    const vieille = enCoursAnciennes.sort((a, b) => a.date.localeCompare(b.date))[0];
    const j = joursEntre(vieille.date, aujourdhui);
    ajouter({
      id: "enCoursOubliee",
      ton: "attention",
      titre: enCoursAnciennes.length > 1 ? `${enCoursAnciennes.length} interventions restées en cours` : "Une intervention est restée en cours",
      texte: `« ${vieille.titre} » est en cours depuis ${j === 1 ? "hier" : pluriel(j, "jour", "jours")}. Elle est terminée ?`,
      fiches: enCoursAnciennes.map((i) => i.id),
      poids: 90,
    });
  }

  const enRetard = miennes.filter((i) => i.statut === "a_faire" && joursEntre(i.date, aujourdhui) >= 1);
  if (enRetard.length) {
    ajouter({
      id: "enRetard",
      ton: "attention",
      titre: `${pluriel(enRetard.length, "intervention en retard", "interventions en retard")}`,
      texte:
        enRetard.length === 1
          ? `« ${enRetard[0].titre} » était prévue le ${enRetard[0].date.split("-").reverse().join("/")}.`
          : "Elles étaient prévues avant aujourd’hui et ne sont pas commencées.",
      fiches: enRetard.map((i) => i.id),
      poids: 85,
    });
  }

  /* --- Urgent ----------------------------------------------------- */

  const urgentes = miennes.filter((i) => i.priorite === "urgent" && i.statut !== "termine");
  if (urgentes.length) {
    ajouter({
      id: "urgent",
      ton: "urgent",
      titre: urgentes.length > 1 ? `${urgentes.length} interventions urgentes` : "Une intervention urgente",
      texte: urgentes.length === 1 ? `« ${urgentes[0].titre} » est marquée urgente.` : "À traiter en priorité.",
      fiches: urgentes.map((i) => i.id),
      poids: 110,
    });
  }

  /* --- Aujourd'hui ------------------------------------------------ */

  const duJour = miennes.filter((i) => i.date === aujourdhui && i.statut !== "termine");
  if (duJour.length) {
    ajouter({
      id: "aujourdhui",
      ton: "info",
      titre: `${pluriel(duJour.length, "intervention prévue", "interventions prévues")} aujourd’hui`,
      texte: duJour
        .slice(0, 3)
        .map((i) => (i.heureDebut ? `${i.heureDebut} ${i.titre}` : i.titre))
        .join(" · "),
      fiches: duJour.map((i) => i.id),
      poids: 70,
    });
  }

  /* --- Fiches à compléter ----------------------------------------- */

  const incompletes = miennes.filter((i) => i.statut === "termine" && !i.dureeMin && !i.heureFin && joursEntre(i.date, aujourdhui) <= 7);
  if (incompletes.length) {
    ajouter({
      id: "sansDuree",
      ton: "info",
      titre: `${pluriel(incompletes.length, "fiche sans durée", "fiches sans durée")}`,
      texte: "Sans le temps passé, les statistiques du service sont fausses. Deux minutes à compléter.",
      fiches: incompletes.map((i) => i.id),
      poids: 40,
    });
  }

  /* --- Les rappels que vous m'avez demandés ------------------------ */

  for (const r of rappels) {
    if (r.date && r.date > aujourdhui) continue;
    ajouter({
      id: "rappel:" + r.id,
      ton: "rappel",
      titre: "Vous m’avez demandé de vous rappeler",
      texte: r.texte,
      rappel: r.id,
      poids: 80,
    });
  }

  /* --- Pour le responsable ----------------------------------------- */

  if (responsable) {
    const sansPersonne = vivantes.filter((i) => i.statut !== "termine" && !(i.agents || []).length);
    if (sansPersonne.length) {
      ajouter({
        id: "sansAgent",
        ton: "attention",
        titre: `${pluriel(sansPersonne.length, "intervention sans personne", "interventions sans personne")}`,
        texte: "Personne ne s’en occupe pour l’instant.",
        fiches: sansPersonne.map((i) => i.id),
        aller: "#equipe",
        poids: 88,
      });
    }

    const lundi = lundiDe(aujourdhui);
    const actifs = agents.filter((a) => a.actif !== false && a.id !== moi.id);
    const inoccupes = actifs.filter(
      (a) => !vivantes.some((i) => i.agents?.includes(a.id) && i.statut !== "termine" && i.date >= lundi),
    );
    if (inoccupes.length && actifs.length) {
      ajouter({
        id: "inoccupes",
        ton: "info",
        titre: inoccupes.length > 1 ? `${inoccupes.length} agents sans travail prévu` : `${inoccupes[0].nom} n’a rien de prévu`,
        texte: `${inoccupes.map((a) => a.nom).join(", ")} ${inoccupes.length > 1 ? "n’ont" : "n’a"} aucune intervention cette semaine.`,
        aller: "#equipe",
        poids: 60,
      });
    }

    const semaine = vivantes.filter((i) => i.statut === "termine" && i.date >= lundi);
    if (semaine.length >= 3) {
      const total = semaine.reduce((s, i) => s + (i.dureeMin || 0), 0);
      ajouter({
        id: "bilanSemaine",
        ton: "bilan",
        titre: "Depuis lundi",
        texte: `${pluriel(semaine.length, "intervention terminée", "interventions terminées")} par le service${total ? `, ${heures(total)} de travail` : ""}.`,
        aller: "#statistiques",
        poids: 30,
      });
    }
  }

  /* --- Bilan de la journée ----------------------------------------- */

  const faitesAujourdhui = miennes.filter((i) => i.statut === "termine" && i.date === aujourdhui);
  if (faitesAujourdhui.length) {
    const total = faitesAujourdhui.reduce((s, i) => s + (i.dureeMin || 0), 0);
    ajouter({
      id: "bilanJour",
      ton: "bilan",
      titre: "Votre journée",
      texte: `${pluriel(faitesAujourdhui.length, "intervention terminée", "interventions terminées")}${total ? `, ${heures(total)} de travail` : ""}.`,
      poids: 20,
    });
  }

  // Les messages écartés ne reviennent pas, sauf les rappels et sauf si la
  // situation a changé (travailDonne compare sa propre date plus haut).
  const gardes = sortie.filter((m) => m.id === "travailDonne" || !(m.id in vus) || (m.rappel && !vus[m.id]));

  if (!gardes.length) {
    return [
      {
        id: "calme",
        ton: "calme",
        titre: "Rien à signaler",
        texte: vivantes.length
          ? "Tout est à jour. Je vous préviens dès qu’il y a du nouveau."
          : "Enregistrez votre première intervention, je prendrai le relais ensuite.",
        poids: 0,
      },
    ];
  }
  return gardes.sort((a, b) => b.poids - a.poids);
}

/**
 * Comprend « rappelle-moi de … » dicté ou tapé.
 * Rend { texte, date } ou null si ce n'est pas un rappel.
 */
export function lireRappel(phrase, aujourdhui = isoDuJour(new Date())) {
  const brut = String(phrase || "").trim();
  const m = brut.match(/^(?:rappelle[-\s]?moi|rappel|note)\s*(?:de|d’|d'|que|:)?\s*(.+)$/i);
  if (!m) return null;
  let texte = m[1].trim();
  let date = aujourdhui;
  const dans = (jours) => {
    const d = new Date(aujourdhui + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + jours);
    return isoDuJour(d);
  };
  const quand = [
    // « après-demain » en premier : sinon la règle « demain » l'attraperait.
    [/\bapr[eè]s[-\s]?demain\b/i, 2],
    [/\bdemain\b/i, 1],
    [/\bdans (\d+) jours?\b/i, null],
    [/\bla semaine prochaine\b/i, 7],
    [/\blundi prochain\b/i, 7],
  ];
  for (const [regle, jours] of quand) {
    const t = texte.match(regle);
    if (!t) continue;
    date = dans(jours ?? Number(t[1]));
    texte = texte.replace(regle, " ").replace(/\s+/g, " ").trim();
    break;
  }
  texte = texte.replace(/^(de|d’|d')\s+/i, "").trim();
  if (!texte) return null;
  return { texte: texte.charAt(0).toUpperCase() + texte.slice(1), date };
}
