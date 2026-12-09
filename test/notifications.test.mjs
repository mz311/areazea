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
await verif("sans rien à dire, rien n'est envoyé", async () => {
  faux.recus = [];
  const r = await tourDeRonde(env, fauxWebpush, new Date("2026-12-09T09:30:00Z"));
  return r.envoyes === 0 && faux.recus.length === 0;
});

await verif("le chef donne du travail à Nicola, son téléphone sonne", async () => {
  faux.recus = [];
  const { corps } = await poster("chef", "/api/interventions", {
    titre: "Fuite d’eau à l’école",
    date: "2026-12-09",
    priorite: "urgent",
    agents: ["a2"],
  });
  if (!corps.intervention) return false;
  const r = await tourDeRonde(env, fauxWebpush, new Date("2026-12-09T09:30:00Z"));
  const m = faux.recus[0];
  return r.envoyes === 1 && m && m.endpoint === "https://push.exemple/nicola" && /urgent/i.test(m.titre + m.texte);
});

await verif("la même chose n'est pas renvoyée au tour suivant", async () => {
  faux.recus = [];
  const r = await tourDeRonde(env, fauxWebpush, new Date("2026-12-09T09:35:00Z"));
  return r.envoyes <= 1 && !faux.recus.some((m) => /urgent/i.test(m.titre));
});

await verif("le chef, lui, n'est pas prévenu : il n'a pas de téléphone abonné", () => faux.recus.every((m) => m.endpoint.includes("nicola")));

await verif("rien ne part à 5 h du matin", async () => {
  faux.recus = [];
  const r = await tourDeRonde(env, fauxWebpush, new Date("2026-12-10T04:00:00Z"));
  return r.envoyes === 0 && r.raison === "heure_calme";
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
