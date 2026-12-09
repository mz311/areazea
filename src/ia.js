/**
 * Cascade d'IA pour transformer une dictée en fiche d'intervention.
 *
 * Principe : plusieurs fournisseurs, essayés dans l'ordre, et **bascule
 * automatique dès qu'un quota est atteint**. Un fournisseur qui répond
 * « trop de requêtes » est mis de côté jusqu'à sa remise à zéro (minute ou
 * journée) : les dictées suivantes passent directement au suivant, sans
 * attendre un nouvel échec. Quand tous sont épuisés, l'application retombe
 * sur son analyse locale, qui tourne sur le téléphone sans aucune limite.
 *
 * Plusieurs clés pour un même fournisseur sont acceptées, séparées par des
 * virgules : elles sont essayées l'une après l'autre avant de déclarer le
 * fournisseur épuisé.
 *
 * Confidentialité : les noms des agents ne sont JAMAIS envoyés (anonymiser()).
 * Le tier gratuit de Google réutilise les requêtes pour améliorer ses
 * produits : retirer « gemini » de IA_ORDRE si la collectivité le refuse.
 */

const MODELES = {
  groq: "llama-3.3-70b-versatile",
  gemini: "gemini-2.0-flash",
  claude: "claude-haiku-5-5",
};

/** Plafonds journaliers connus des offres gratuites, marge de sécurité incluse. */
const PLAFOND_JOUR = { groq: 950, gemini: 1400, claude: 0 }; // 0 = pas de plafond appliqué

const PAUSE_PANNE = 300; // 5 min de mise de côté après une panne (≠ quota)

export const maintenant = () => Math.floor(Date.now() / 1000);
const jourUTC = () => new Date().toISOString().slice(0, 10);
/** Prochaine remise à zéro journalière (minuit UTC). */
const minuitProchain = () => {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
};

/** Retire les noms et prénoms connus avant tout envoi à un tiers. */
export function anonymiser(texte, noms = []) {
  let out = String(texte ?? "");
  for (const nom of noms) {
    for (const mot of String(nom).split(/\s+/).filter((m) => m.length > 2)) {
      out = out.replace(new RegExp(`\\b${mot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "un agent");
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Erreurs : on distingue « quota atteint » (on met de côté) d'une
 * panne passagère (on réessaiera bientôt).
 * ------------------------------------------------------------------ */

class ErreurQuota extends Error {
  constructor(fournisseur, repriseLe, motif) {
    super(`${fournisseur} : quota atteint (${motif})`);
    this.quota = true;
    this.repriseLe = repriseLe;
    this.motif = motif;
  }
}

/**
 * Combien de temps avant que ce fournisseur redevienne utilisable.
 * On respecte l'en-tête Retry-After quand il est fourni ; sinon on devine
 * d'après le message : un plafond journalier attend minuit UTC, un plafond
 * par minute attend 90 secondes.
 */
function repriseApres429(reponse, corpsTexte) {
  const entete = reponse.headers.get("Retry-After") || reponse.headers.get("retry-after");
  if (entete) {
    const secondes = Number(entete);
    if (Number.isFinite(secondes) && secondes > 0) {
      return { repriseLe: maintenant() + Math.min(secondes, 86_400), motif: secondes > 600 ? "quota_jour" : "quota_minute" };
    }
    const date = Date.parse(entete);
    if (!Number.isNaN(date)) return { repriseLe: Math.floor(date / 1000), motif: "quota_minute" };
  }
  const bas = String(corpsTexte || "").toLowerCase();
  if (/per ?day|daily|par jour|quota exceeded|free[- ]tier|tokens per day|tpd|rpd/.test(bas)) {
    return { repriseLe: minuitProchain(), motif: "quota_jour" };
  }
  return { repriseLe: maintenant() + 90, motif: "quota_minute" };
}

function invite({ texte, categories, lieux, aujourdhui, fiche }) {
  return `Tu aides un agent technique municipal à remplir une fiche d'intervention à partir de ce qu'il dit à l'oral (transcription automatique, erreurs possibles).

AUJOURD'HUI : ${aujourdhui}
CATÉGORIES (identifiant : nom)
${categories.map((c) => `${c.id} : ${c.nom}`).join("\n")}
LIEUX DÉJÀ CONNUS (réutilise l'orthographe exacte s'il s'agit du même lieu) : ${lieux.join(" ; ") || "aucun"}
FICHE ACTUELLE (null = inconnu) : ${JSON.stringify(fiche || {})}

CE QUE DIT L'AGENT : « ${texte} »

RÈGLES
1. N'invente jamais une information absente : laisse null.
2. Dates au format AAAA-MM-JJ, heures en HH:MM sur 24 h.
3. dureeMin en minutes ; calcule-la si début et fin sont connus.
4. « toute la matinée » = 08:00→12:00, « tout l'après-midi » = 13:30→17:00, « toute la journée » = 420 min, « un quart d'heure » = 15, « une demi-heure » = 30, « trois quarts d'heure » = 45, « une heure et demie » = 90.
5. statut : "termine", "en_cours" ou "a_faire". priorite : "faible", "normal" ou "urgent" ("normal" par défaut).
6. titre court et clair, style fiche. description : reformulation fidèle, sans ajout.
7. question : UNE question courte sur l'information manquante la plus utile (lieu, puis date, puis durée, puis statut), ou null.
8. N'identifie aucune personne : ignore les noms.

Réponds UNIQUEMENT avec cet objet JSON, sans texte autour :
{"titre":null,"categorieId":null,"description":null,"lieu":null,"date":null,"heureDebut":null,"heureFin":null,"dureeMin":null,"statut":null,"priorite":"normal","materiel":null,"observations":null,"deduits":[],"question":null}`;
}

/** Extrait le premier objet JSON d'une réponse, même entourée de texte ou de ```json. */
function lireJson(txt) {
  if (!txt) return null;
  const sansClotures = String(txt).replace(/```(?:json)?/gi, "");
  const debut = sansClotures.indexOf("{");
  const fin = sansClotures.lastIndexOf("}");
  if (debut < 0 || fin <= debut) return null;
  try {
    return JSON.parse(sansClotures.slice(debut, fin + 1));
  } catch {
    return null;
  }
}

async function requete(url, options, ms = 12_000) {
  const stop = new AbortController();
  const minuteur = setTimeout(() => stop.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: stop.signal });
  } finally {
    clearTimeout(minuteur);
  }
}

/**
 * Appelle un fournisseur avec UNE clé.
 * Lève ErreurQuota si le quota est atteint, une Error simple sinon.
 */
const appels = {
  async groq(cle, texteInvite) {
    const r = await requete("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cle}` },
      body: JSON.stringify({
        model: MODELES.groq,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: texteInvite }],
      }),
    });
    if (r.status === 429) {
      const t = await r.text().catch(() => "");
      const { repriseLe, motif } = repriseApres429(r, t);
      throw new ErreurQuota("groq", repriseLe, motif);
    }
    if (!r.ok) throw new Error(`groq ${r.status}`);
    const d = await r.json();
    return lireJson(d?.choices?.[0]?.message?.content);
  },

  async gemini(cle, texteInvite) {
    const r = await requete(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODELES.gemini}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cle },
        body: JSON.stringify({
          contents: [{ parts: [{ text: texteInvite }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      },
    );
    if (r.status === 429 || r.status === 403) {
      const t = await r.text().catch(() => "");
      // 403 chez Google = clé invalide OU quota du projet : on met de côté
      // longuement plutôt que de marteler.
      if (r.status === 403 && !/quota|rate/i.test(t)) throw new Error("gemini 403 (clé refusée)");
      const { repriseLe, motif } = repriseApres429(r, t);
      throw new ErreurQuota("gemini", repriseLe, motif);
    }
    if (!r.ok) throw new Error(`gemini ${r.status}`);
    const d = await r.json();
    return lireJson(d?.candidates?.[0]?.content?.parts?.[0]?.text);
  },

  async claude(cle, texteInvite) {
    const r = await requete("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": cle, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODELES.claude,
        max_tokens: 1024,
        temperature: 0,
        messages: [{ role: "user", content: texteInvite }],
      }),
    });
    if (r.status === 429 || r.status === 529) {
      const t = await r.text().catch(() => "");
      const { repriseLe, motif } = repriseApres429(r, t);
      throw new ErreurQuota("claude", repriseLe, motif);
    }
    if (!r.ok) throw new Error(`claude ${r.status}`);
    const d = await r.json();
    return lireJson(d?.content?.[0]?.text);
  },
};

/** Les clés d'un fournisseur : une seule, ou plusieurs séparées par des virgules. */
function clesDe(env, nom) {
  const brut = { groq: env.GROQ_API_KEY, gemini: env.GEMINI_API_KEY, claude: env.ANTHROPIC_API_KEY }[nom];
  return String(brut || "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

/** L'ordre configuré, limité aux fournisseurs dont au moins une clé existe. */
export function fournisseursConfigures(env) {
  const ordre = (env.IA_ORDRE || "groq,gemini,claude").split(",").map((s) => s.trim());
  return ordre.filter((nom) => appels[nom] && clesDe(env, nom).length);
}

/* ------------------------------------------------------------------ *
 * Mémoire des quotas (table ia_etat / ia_compteur)
 * ------------------------------------------------------------------ */

async function lireEtats(db) {
  if (!db) return new Map();
  const r = await db.prepare("SELECT * FROM ia_etat").all().catch(() => ({ results: [] }));
  return new Map((r.results || []).map((l) => [l.fournisseur, l]));
}

async function lireCompteurs(db) {
  if (!db) return new Map();
  const r = await db
    .prepare("SELECT fournisseur, appels, reussites FROM ia_compteur WHERE jour = ?")
    .bind(jourUTC())
    .all()
    .catch(() => ({ results: [] }));
  return new Map((r.results || []).map((l) => [l.fournisseur, l]));
}

async function noterIndisponible(db, nom, repriseLe, motif, details) {
  if (!db) return;
  await db
    .prepare(
      `INSERT INTO ia_etat (fournisseur, indisponible_jusqu_a, motif, dernier_echec, maj_le)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(fournisseur) DO UPDATE SET
         indisponible_jusqu_a = excluded.indisponible_jusqu_a,
         motif = excluded.motif,
         dernier_echec = excluded.dernier_echec,
         maj_le = excluded.maj_le`,
    )
    .bind(nom, repriseLe, motif, String(details || "").slice(0, 200), maintenant())
    .run()
    .catch(() => {});
}

async function noterDisponible(db, nom) {
  if (!db) return;
  await db
    .prepare("UPDATE ia_etat SET indisponible_jusqu_a = 0, motif = '' WHERE fournisseur = ?")
    .bind(nom)
    .run()
    .catch(() => {});
}

async function compter(db, nom, reussi) {
  if (!db) return;
  await db
    .prepare(
      `INSERT INTO ia_compteur (fournisseur, jour, appels, reussites) VALUES (?, ?, 1, ?)
       ON CONFLICT(fournisseur, jour) DO UPDATE SET
         appels = appels + 1, reussites = reussites + excluded.reussites`,
    )
    .bind(nom, jourUTC(), reussi ? 1 : 0)
    .run()
    .catch(() => {});
}

/**
 * État lisible de la cascade, pour l'application et pour le responsable.
 */
export async function etatCascade(env, db) {
  const [etats, compteurs] = await Promise.all([lireEtats(db), lireCompteurs(db)]);
  const t = maintenant();
  return fournisseursConfigures(env).map((nom) => {
    const e = etats.get(nom);
    const c = compteurs.get(nom);
    const plafond = PLAFOND_JOUR[nom] || 0;
    const appelsJour = c?.appels || 0;
    const bloque = e && e.indisponible_jusqu_a > t;
    return {
      fournisseur: nom,
      cles: clesDe(env, nom).length,
      disponible: !bloque && !(plafond && appelsJour >= plafond),
      motif: bloque ? e.motif : plafond && appelsJour >= plafond ? "plafond_local" : "",
      repriseLe: bloque ? e.indisponible_jusqu_a : plafond && appelsJour >= plafond ? minuitProchain() : 0,
      appelsAujourdhui: appelsJour,
      plafondJour: plafond || null,
    };
  });
}

/**
 * Essaie chaque fournisseur disponible, dans l'ordre, et bascule
 * automatiquement au suivant dès qu'un quota est atteint.
 *
 * Renvoie { fiche, fournisseur, essais } ou { fiche: null, essais, tousEpuises }.
 */
export async function analyser(env, db, contexte) {
  const texteInvite = invite(contexte);
  const [etats, compteurs] = await Promise.all([lireEtats(db), lireCompteurs(db)]);
  const t = maintenant();
  const essais = [];
  let epuises = 0;
  const configures = fournisseursConfigures(env);

  for (const nom of configures) {
    // Déjà connu comme épuisé : on ne perd pas de temps à le réessayer.
    const etat = etats.get(nom);
    if (etat && etat.indisponible_jusqu_a > t) {
      essais.push({ fournisseur: nom, resultat: "ignoré", motif: etat.motif, repriseLe: etat.indisponible_jusqu_a });
      epuises++;
      continue;
    }
    // Plafond journalier atteint d'après notre propre compteur : on anticipe.
    const plafond = PLAFOND_JOUR[nom] || 0;
    if (plafond && (compteurs.get(nom)?.appels || 0) >= plafond) {
      essais.push({ fournisseur: nom, resultat: "ignoré", motif: "plafond_local", repriseLe: minuitProchain() });
      epuises++;
      continue;
    }

    // Chaque clé du fournisseur, l'une après l'autre.
    const cles = clesDe(env, nom);
    let quotaDeLaDerniereCle = null;
    for (let i = 0; i < cles.length; i++) {
      try {
        const fiche = await appels[nom](cles[i], texteInvite);
        await compter(db, nom, !!fiche);
        if (fiche && typeof fiche === "object") {
          await noterDisponible(db, nom);
          essais.push({ fournisseur: nom, resultat: "réussi", cle: i + 1 });
          return { fiche, fournisseur: nom, essais };
        }
        essais.push({ fournisseur: nom, resultat: "réponse illisible", cle: i + 1 });
      } catch (e) {
        await compter(db, nom, false);
        if (e instanceof ErreurQuota) {
          quotaDeLaDerniereCle = e;
          essais.push({ fournisseur: nom, resultat: "quota", motif: e.motif, cle: i + 1, repriseLe: e.repriseLe });
          continue; // on tente la clé suivante du même fournisseur
        }
        // Panne, délai dépassé, clé refusée : mise de côté courte, et on
        // passe au fournisseur suivant tout de suite.
        await noterIndisponible(db, nom, maintenant() + PAUSE_PANNE, "panne", e.message);
        essais.push({ fournisseur: nom, resultat: "panne", détail: e.message, cle: i + 1 });
        quotaDeLaDerniereCle = null;
        break;
      }
    }
    // Toutes les clés du fournisseur sont au quota : on le met de côté
    // jusqu'à la reprise la plus proche, puis on bascule.
    if (quotaDeLaDerniereCle) {
      await noterIndisponible(db, nom, quotaDeLaDerniereCle.repriseLe, quotaDeLaDerniereCle.motif, quotaDeLaDerniereCle.message);
      epuises++;
    }
  }

  return { fiche: null, fournisseur: null, essais, tousEpuises: configures.length > 0 && epuises >= configures.length };
}

export { ErreurQuota, PLAFOND_JOUR, minuitProchain, repriseApres429 };
