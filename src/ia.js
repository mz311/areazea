/**
 * Cascade d'IA pour transformer une dictée en fiche d'intervention.
 *
 * Ordre d'essai : Groq (gratuit) → Gemini (gratuit) → Claude (payant).
 * Chaque fournisseur n'est tenté que si sa clé est configurée ; le premier qui
 * répond un JSON exploitable gagne. Si aucun ne répond, l'API renvoie 503 et
 * l'application retombe sur son analyse locale, qui tourne sur le téléphone.
 *
 * Confidentialité : les noms des agents ne sont JAMAIS envoyés aux
 * fournisseurs (voir anonymiser()). L'affectation est faite sur l'appareil.
 * Le tier gratuit de Google réutilise les requêtes pour améliorer ses
 * produits : garder Gemini désactivé si la collectivité ne l'accepte pas.
 */

const MODELES = {
  groq: "llama-3.3-70b-versatile",
  gemini: "gemini-2.0-flash",
  claude: "claude-haiku-5-5",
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

async function avecDelai(promesse, ms = 12_000) {
  const stop = new AbortController();
  const minuteur = setTimeout(() => stop.abort(), ms);
  try {
    return await promesse(stop.signal);
  } finally {
    clearTimeout(minuteur);
  }
}

const fournisseurs = {
  async groq(cle, texteInvite) {
    const r = await avecDelai((signal) =>
      fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cle}` },
        body: JSON.stringify({
          model: MODELES.groq,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: texteInvite }],
        }),
      }),
    );
    if (!r.ok) throw new Error(`groq ${r.status}`);
    const d = await r.json();
    return lireJson(d?.choices?.[0]?.message?.content);
  },

  async gemini(cle, texteInvite) {
    const r = await avecDelai((signal) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELES.gemini}:generateContent`, {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": cle },
        body: JSON.stringify({
          contents: [{ parts: [{ text: texteInvite }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      }),
    );
    if (!r.ok) throw new Error(`gemini ${r.status}`);
    const d = await r.json();
    return lireJson(d?.candidates?.[0]?.content?.parts?.[0]?.text);
  },

  async claude(cle, texteInvite) {
    const r = await avecDelai((signal) =>
      fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "x-api-key": cle, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model: MODELES.claude,
          max_tokens: 1024,
          temperature: 0,
          messages: [{ role: "user", content: texteInvite }],
        }),
      }),
    );
    if (!r.ok) throw new Error(`claude ${r.status}`);
    const d = await r.json();
    return lireJson(d?.content?.[0]?.text);
  },
};

/** L'ordre configuré, limité aux fournisseurs dont la clé existe. */
export function fournisseursDisponibles(env) {
  const cles = { groq: env.GROQ_API_KEY, gemini: env.GEMINI_API_KEY, claude: env.ANTHROPIC_API_KEY };
  const ordre = (env.IA_ORDRE || "groq,gemini,claude").split(",").map((s) => s.trim());
  return ordre.filter((nom) => fournisseurs[nom] && cles[nom]);
}

/**
 * Essaie chaque fournisseur disponible, dans l'ordre.
 * Renvoie { fiche, fournisseur } ou { fiche: null, erreurs } si tous échouent.
 */
export async function analyser(env, contexte) {
  const cles = { groq: env.GROQ_API_KEY, gemini: env.GEMINI_API_KEY, claude: env.ANTHROPIC_API_KEY };
  const texteInvite = invite(contexte);
  const erreurs = [];
  for (const nom of fournisseursDisponibles(env)) {
    try {
      const fiche = await fournisseurs[nom](cles[nom], texteInvite);
      if (fiche && typeof fiche === "object") return { fiche, fournisseur: nom };
      erreurs.push(`${nom} : réponse illisible`);
    } catch (e) {
      erreurs.push(`${nom} : ${e.message || e}`);
    }
  }
  return { fiche: null, erreurs };
}
