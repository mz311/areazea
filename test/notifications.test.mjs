// L'envoi réel : le serveur choisit le bon agent, chiffre la notification et
// l'envoie à l'adresse de son téléphone — vérifié avec un faux service de
// notification qui note ce qu'il reçoit.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tourDeRonde } from "../src/notifications.js";

const dossier = await mkdtemp(join(tmpdir(), "st-notif-"));
const PORT = 9400 + Math.floor(Math.random() * 300);
process.env.DONNEES = dossier;
process.env.PORT = String(PORT);
process.env.HOTE = "127.0.0.1";
process.env.DERRIERE_PROXY = "0";
process.env.SANS_HTTPS = "1";
process.env.CODE_INSCRIPTION = "code";
delete process.env.VAPID_PUBLIQUE;
delete process.env.VAPID_PRIVEE;

const { demarrer } = await import("../src/serveur-node.js");
const journal = console.log;
console.log = () => {};
const serveur = await demarrer();
console.log = journal;

const base = `http://127.0.0.1:${PORT}`;
let ko = 0;
const verif = async (titre, condition) => {
  let ok = false;
  try {
    ok = typeof condition === "function" ? await condition() : condition;
  } catch (e) {
    ok = false;
    titre += ` (${e.message})`;
  }
  console.log(`${ok ? "✓" : "✗ ÉCHEC"} ${titre}`);
  if (!ok) ko++;
};

const cookies = {};
const appel = async (qui, chemin, options = {}) => {
  const r = await fetch(base + chemin, {
    ...options,
    headers: { ...(options.headers || {}), ...(cookies[qui] ? { Cookie: cookies[qui] } : {}) },
  });
  const pose = (r.headers.getSetCookie?.() || []).find((c) => c.startsWith("st_session="));
  if (pose) cookies[qui] = pose.split(";")[0];
  return { code: r.status, corps: await r.json().catch(() => ({})) };
};
const poster = (qui, chemin, donnees, methode = "POST") =>
  appel(qui, chemin, { method: methode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(donnees) });

await poster("chef", "/api/connexion", { identifiant: "jeanclaude", motDePasse: "mdp-du-chef", codeInscription: "code" });
await poster("nicola", "/api/connexion", { identifiant: "nicola", motDePasse: "mdp-de-nicola", codeInscription: "code" });

console.log("--- La clé publique");
await verif("sans clés configurées, le serveur le dit", async () => {
  const { corps } = await appel("nicola", "/api/push/cle");
  return corps.actif === false && corps.cle === null;
});

// Clés propres à cet essai.
const webpush = await import("web-push");
const cles = webpush.generateVAPIDKeys();
const env = {
  DB: null,
  VAPID_PUBLIQUE: cles.publicKey,
  VAPID_PRIVEE: cles.privateKey,
  VAPID_CONTACT: "mailto:essai@localhost",
  FUSEAU: "Europe/Paris",
};
// On récupère la base ouverte par le serveur.
const { DatabaseSync } = await import("node:sqlite");
const brute = new DatabaseSync(join(dossier, "service-technique.sqlite"));
env.DB = {
  prepare: (sql) => {
    const faire = (m, a) => {
      const o = brute.prepare(sql);
      if (m === "all") return { results: o.all(...a) };
      if (m === "first") return o.get(...a) ?? null;
      return o.run(...a);
    };
    const st = {
      _args: [],
      bind(...a) {
        return { ...st, _args: a, bind: st.bind };
      },
      async all() {
        return faire("all", this._args);
      },
      async first() {
        return faire("first", this._args);
      },
      async run() {
        return faire("run", this._args);
      },
    };
    return st;
  },
};

console.log("--- Abonnement d'un téléphone");
await verif("un abonnement incomplet est refusé", async () => {
  const { code } = await poster("nicola", "/api/push/abonnement", { abonnement: { endpoint: "https://x" } });
  return code === 400;
});
const faux = { recus: [] };
const fauxWebpush = {
  setVapidDetails: () => {},
  sendNotification: async (abo, charge) => {
    faux.recus.push({ endpoint: abo.endpoint, ...JSON.parse(charge) });
    return { statusCode: 201 };
  },
};
await verif("le téléphone de Nicola s'abonne", async () => {
  const { code } = await poster("nicola", "/api/push/abonnement", {
    abonnement: { endpoint: "https://push.exemple/nicola", keys: { p256dh: "cle-p", auth: "cle-a" } },
    appareil: "Android",
  });
  return code === 200;
});

console.log("--- Le tour de ronde");
// Le serveur date les affectations avec la vraie horloge, et les tours de cet
// essai se jouent à des heures fixes : on recale l'affectation sur l'essai.
const recaler = (ivId, quand) =>
  brute.prepare("UPDATE affectations SET affecte_le = ? WHERE intervention_id = ?").run(Math.floor(Date.parse(quand) / 1000), ivId);
const tour = (quand) => tourDeRonde(env, fauxWebpush, new Date(quand));
const mission = async (qui, donnees, quand) => {
  const { corps } = await poster(qui, "/api/interventions", { date: "2026-12-09", ...donnees });
  if (corps.intervention) recaler(corps.intervention.id, quand);
  return corps.intervention;
};

await verif("sans rien à dire, rien n'est envoyé", async () => {
  faux.recus = [];
  const r = await tour("2026-12-09T09:30:00Z");
  return r.envoyes === 0 && faux.recus.length === 0;
});

let fuite;
await verif("le chef donne une mission urgente à Nicola, son téléphone sonne", async () => {
  faux.recus = [];
  fuite = await mission("chef", { titre: "Fuite d’eau à l’école", priorite: "urgent", agents: ["a2"] }, "2026-12-09T09:29:00Z");
  if (!fuite) return false;
  const r = await tour("2026-12-09T09:30:00Z");
  const m = faux.recus[0];
  return r.envoyes === 1 && m && m.endpoint === "https://push.exemple/nicola" && m.titre === "Mission urgente pour vous";
});
await verif("la notification dit quoi et qui l'a confiée", () => /« Fuite d’eau à l’école »/.test(faux.recus[0]?.texte) && /Jean-Claude/.test(faux.recus[0]?.texte));
await verif("la toucher ouvre la fiche de la mission", () => faux.recus[0]?.aller === "#fiche-" + fuite.id);
await verif("le chef, lui, n'est pas prévenu : il n'a pas de téléphone abonné", () => faux.recus.every((m) => m.endpoint.includes("nicola")));

await verif("au tour suivant, rien ne sonne une deuxième fois (ni la mission, ni l'urgence)", async () => {
  faux.recus = [];
  const r = await tour("2026-12-09T09:35:00Z");
  return r.envoyes === 0 && faux.recus.length === 0;
});

await verif("une deuxième mission le même jour sonne aussi", async () => {
  faux.recus = [];
  await mission("chef", { titre: "Tonte du stade", date: "2026-12-10", heureDebut: "08:00", lieu: "Stade municipal", agents: ["a2"] }, "2026-12-09T10:59:00Z");
  const r = await tour("2026-12-09T11:00:00Z");
  const m = faux.recus[0];
  return r.envoyes === 1 && m.titre === "Nouvelle mission pour vous" && m.texte.startsWith("« Tonte du stade », demain à 8 h, Stade municipal.");
});

await verif("une fiche que Nicola se donne lui-même ne sonne pas", async () => {
  faux.recus = [];
  await mission("nicola", { titre: "Ramassage des feuilles" }, "2026-12-09T11:04:00Z");
  await tour("2026-12-09T11:05:00Z");
  return !faux.recus.some((m) => /Ramassage/.test(m.texte));
});

let portail;
await verif("le chef ajoute Nicola sur une fiche existante : ça sonne", async () => {
  faux.recus = [];
  portail = await mission("chef", { titre: "Réparer le portail" }, "2026-12-09T11:08:00Z");
  const { code } = await poster("chef", `/api/interventions/${portail.id}`, { agents: ["a1", "a2"] }, "PATCH");
  recaler(portail.id, "2026-12-09T11:09:00Z");
  const r = await tour("2026-12-09T11:10:00Z");
  return code === 200 && r.envoyes === 1 && /Réparer le portail/.test(faux.recus[0].texte);
});

await verif("la fiche modifiée ensuite, sans changer l'équipe, ne resonne pas", async () => {
  faux.recus = [];
  await poster("chef", `/api/interventions/${portail.id}`, { titre: "Réparer le portail de l’école", agents: ["a1", "a2"] }, "PATCH");
  const r = await tour("2026-12-09T11:15:00Z");
  return r.envoyes === 0;
});

await verif("rien ne part à 5 h du matin", async () => {
  faux.recus = [];
  const r = await tour("2026-12-10T04:00:00Z");
  return r.envoyes === 0 && r.raison === "heure_calme";
});

await verif("une mission donnée à 21 h 30 attend 7 h le lendemain", async () => {
  faux.recus = [];
  await mission("chef", { titre: "Saler la côte", date: "2026-12-10", agents: ["a2"] }, "2026-12-09T20:30:00Z");
  const soir = await tour("2026-12-09T20:35:00Z");
  const matin = await tour("2026-12-10T06:00:00Z");
  return soir.envoyes === 0 && matin.envoyes === 1 && /Saler la côte/.test(faux.recus[0].texte);
});

console.log("--- Rappels");
await verif("« rappelle-moi » crée un rappel", async () => {
  const { code, corps } = await poster("nicola", "/api/rappels", { texte: "Commander du grillage", date: "2026-12-09" });
  return code === 201 && !!corps.rappel.id;
});
await verif("le rappel est poussé sur le téléphone", async () => {
  faux.recus = [];
  const r = await tourDeRonde(env, fauxWebpush, new Date("2026-12-09T14:00:00Z"));
  return r.envoyes === 1 && /grillage/i.test(faux.recus[0].texte);
});
await verif("et il ne revient pas le lendemain", async () => {
  faux.recus = [];
  await tourDeRonde(env, fauxWebpush, new Date("2026-12-10T09:00:00Z"));
  return !faux.recus.some((m) => /grillage/i.test(m.texte));
});

console.log("--- Agent qui ne veut rien recevoir");
await verif("réglage respecté", async () => {
  await poster("nicola", "/api/push/reglages", { notifications: false });
  faux.recus = [];
  await poster("chef", "/api/interventions", { titre: "Autre urgence", date: "2026-12-11", priorite: "urgent", agents: ["a2"] });
  const r = await tourDeRonde(env, fauxWebpush, new Date("2026-12-11T09:00:00Z"));
  return r.envoyes === 0;
});
await verif("l'heure du bilan se règle", async () => {
  const { code } = await poster("nicola", "/api/push/reglages", { heureBilan: "18:30", notifications: true });
  const { corps } = await appel("nicola", "/api/moi");
  return code === 200 && corps.agent.heureBilan === "18:30";
});

console.log("--- Téléphone qui a désinstallé l'application");
await verif("un abonnement mort est oublié", async () => {
  const mort = {
    setVapidDetails: () => {},
    sendNotification: async () => {
      const e = new Error("Gone");
      e.statusCode = 410;
      throw e;
    },
  };
  await tourDeRonde(env, mort, new Date("2026-12-11T09:30:00Z"));
  const reste = brute.prepare("SELECT COUNT(*) AS n FROM abonnements_push").get().n;
  return reste === 0;
});

await new Promise((r) => serveur.close(r));
await rm(dossier, { recursive: true, force: true });
console.log(ko ? `\n${ko} échec(s)` : "\nTout passe");
process.exit(ko ? 1 : 0);
