// Test de la bascule entre IA : quota, panne, plusieurs clés, mémoire des états.
// Fausse base D1 (SQLite en mémoire) + faux réseau.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { analyser, etatCascade, fournisseursConfigures, repriseApres429 } from "../src/ia.js";

// Lancer avec : npm test  (depuis la racine du dépôt)

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(readFileSync("migrations/0001_init.sql", "utf8"));
sqlite.exec(readFileSync("migrations/0002_ia_etat.sql", "utf8"));

// Imitation de l'interface D1 (prepare/bind/all/first/run)
const db = {
  prepare(sql) {
    let args = [];
    const stmt = {
      bind(...a) { args = a; return stmt; },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
      async first() { return sqlite.prepare(sql).get(...args) ?? null; },
      async run() { sqlite.prepare(sql).run(...args); return { success: true }; },
    };
    return stmt;
  },
};

const FICHE = { titre: "Tonte du stade", categorieId: "esp", statut: "termine" };
let journal = [];
let comportement = {};

globalThis.fetch = async (url, options) => {
  const nom = url.includes("groq") ? "groq" : url.includes("googleapis") ? "gemini" : "claude";
  const cle = (options.headers.Authorization || options.headers["x-goog-api-key"] || options.headers["x-api-key"] || "").replace("Bearer ", "");
  journal.push(`${nom}/${cle}`);
  const c = comportement[nom];
  const rep = typeof c === "function" ? c(cle) : c;
  if (rep === "429-minute") return new Response("rate limit reached per minute", { status: 429, headers: { "Retry-After": "30" } });
  if (rep === "429-jour") return new Response("rate limit exceeded: requests per day (RPD)", { status: 429 });
  if (rep === "panne") return new Response("boom", { status: 500 });
  if (rep === "ok" && nom === "groq") return Response.json({ choices: [{ message: { content: JSON.stringify(FICHE) } }] });
  if (rep === "ok" && nom === "gemini") return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(FICHE) }] } }] });
  if (rep === "ok") return Response.json({ content: [{ text: JSON.stringify(FICHE) }] });
  return new Response("non configuré", { status: 404 });
};

const contexte = { texte: "j'ai tondu le stade", categories: [{ id: "esp", nom: "Espaces verts" }], lieux: [], aujourdhui: "2026-12-09", fiche: null };
const env = { GROQ_API_KEY: "g1", GEMINI_API_KEY: "m1", ANTHROPIC_API_KEY: "c1" };
const essai = (r) => r.essais.map((e) => `${e.fournisseur}:${e.resultat}${e.motif ? "(" + e.motif + ")" : ""}`).join(" → ");
let ko = 0;
const verif = (titre, condition, vu) => { console.log(`${condition ? "✓" : "✗ ÉCHEC"} ${titre}${condition ? "" : "  → vu : " + vu}`); if (!condition) ko++; };

console.log("--- 1. Groq répond : on ne touche pas aux autres");
comportement = { groq: "ok", gemini: "ok", claude: "ok" };
journal = [];
let r = await analyser(env, db, contexte);
verif("fiche remplie par groq", r.fournisseur === "groq" && r.fiche.titre === "Tonte du stade", essai(r));
verif("une seule requête réseau", journal.length === 1, journal.join(", "));

console.log("\n--- 2. Groq au quota minute : bascule immédiate sur Gemini");
comportement = { groq: "429-minute", gemini: "ok", claude: "ok" };
journal = [];
r = await analyser(env, db, contexte);
verif("c'est gemini qui répond", r.fournisseur === "gemini", essai(r));
verif("groq marqué quota_minute", r.essais[0].motif === "quota_minute", essai(r));

console.log("\n--- 3. Dictée suivante : groq est ignoré sans appel réseau");
journal = [];
r = await analyser(env, db, contexte);
verif("gemini répond encore", r.fournisseur === "gemini", essai(r));
verif("groq ignoré, pas rappelé", !journal.some((j) => j.startsWith("groq")), journal.join(", "));
verif("marqué « ignoré »", r.essais[0].resultat === "ignoré", essai(r));

console.log("\n--- 4. Gemini tombe au quota journalier : bascule sur Claude");
comportement = { groq: "429-minute", gemini: "429-jour", claude: "ok" };
r = await analyser(env, db, contexte);
verif("claude prend le relais", r.fournisseur === "claude", essai(r));
const etat = await etatCascade(env, db);
const g = etat.find((f) => f.fournisseur === "gemini");
verif("gemini bloqué jusqu'à minuit UTC", g.motif === "quota_jour" && g.repriseLe > Math.floor(Date.now() / 1000) + 60, JSON.stringify(g));

console.log("\n--- 5. Toutes au quota : repli local annoncé");
comportement = { groq: "429-minute", gemini: "429-jour", claude: "429-jour" };
r = await analyser(env, db, contexte);
verif("aucune fiche", r.fiche === null, essai(r));
verif("toutes épuisées signalé", r.tousEpuises === true, JSON.stringify(r.tousEpuises));

console.log("\n--- 6. Plusieurs clés : la deuxième sauve la mise");
const sqlite2 = new DatabaseSync(":memory:");
sqlite2.exec(readFileSync("migrations/0002_ia_etat.sql", "utf8"));
const db2 = { prepare(sql) { let a = []; const s = { bind(...x) { a = x; return s; }, async all() { return { results: sqlite2.prepare(sql).all(...a) }; }, async first() { return sqlite2.prepare(sql).get(...a) ?? null; }, async run() { sqlite2.prepare(sql).run(...a); return {}; } }; return s; } };
comportement = { groq: (cle) => (cle === "g1" ? "429-jour" : "ok") };
journal = [];
r = await analyser({ GROQ_API_KEY: "g1, g2", IA_ORDRE: "groq" }, db2, contexte);
verif("réussi avec la 2e clé", r.fournisseur === "groq" && r.essais.at(-1).cle === 2, essai(r) + " / " + journal.join(", "));

console.log("\n--- 7. Panne (500) : mise de côté courte, pas jusqu'à minuit");
const sqlite3 = new DatabaseSync(":memory:");
sqlite3.exec(readFileSync("migrations/0002_ia_etat.sql", "utf8"));
const db3 = { prepare(sql) { let a = []; const s = { bind(...x) { a = x; return s; }, async all() { return { results: sqlite3.prepare(sql).all(...a) }; }, async first() { return sqlite3.prepare(sql).get(...a) ?? null; }, async run() { sqlite3.prepare(sql).run(...a); return {}; } }; return s; } };
comportement = { groq: "panne", gemini: "ok" };
r = await analyser({ GROQ_API_KEY: "g1", GEMINI_API_KEY: "m1" }, db3, contexte);
verif("gemini prend le relais", r.fournisseur === "gemini", essai(r));
const e3 = (await etatCascade({ GROQ_API_KEY: "g1", GEMINI_API_KEY: "m1" }, db3)).find((f) => f.fournisseur === "groq");
const dans = e3.repriseLe - Math.floor(Date.now() / 1000);
verif("reprise dans ~5 min", e3.motif === "panne" && dans > 200 && dans < 400, `${dans} s`);

console.log("\n--- 8. Lecture de Retry-After");
const h = (entetes, corps) => repriseApres429(new Response(corps, { status: 429, headers: entetes }), corps);
verif("Retry-After: 30 → minute", h({ "Retry-After": "30" }, "").motif === "quota_minute", "");
verif("Retry-After: 3600 → jour", h({ "Retry-After": "3600" }, "").motif === "quota_jour", "");
verif("message « per day » → jour", h({}, "requests per day exceeded").motif === "quota_jour", "");
verif("message vague → minute", h({}, "too many requests").motif === "quota_minute", "");

console.log("\n--- 9. Fournisseurs configurés");
verif("sans clé : aucun", fournisseursConfigures({}).length === 0, "");
verif("clés vides ignorées", fournisseursConfigures({ GROQ_API_KEY: "  ", GEMINI_API_KEY: "m" }).join() === "gemini", fournisseursConfigures({ GROQ_API_KEY: "  ", GEMINI_API_KEY: "m" }).join());

console.log(ko ? `\n${ko} test(s) en échec` : "\nTous les tests passent");
process.exit(ko ? 1 : 0);
