/**
 * Service technique — serveur Node pour un VPS ordinaire.
 *
 * Même code métier que la version Cloudflare (src/index.js) : seuls la base de
 * données et le rangement des photos changent.
 *   base    : SQLite, dans un fichier sur le disque (node:sqlite, intégré)
 *   photos  : un dossier sur le disque
 * Aucune dépendance à installer.
 *
 *   node --experimental-sqlite src/serveur-node.js
 *
 * Réglages par variables d'environnement (voir .env.exemple) :
 *   PORT, DONNEES, CODE_INSCRIPTION, GROQ_API_KEY, GEMINI_API_KEY,
 *   ANTHROPIC_API_KEY, IA_ORDRE, DERRIERE_PROXY
 */

import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import travailleur from "./index.js";
import { tourDeRonde } from "./notifications.js";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.join(ICI, "..");
const PAGES = path.join(RACINE, "public");

/* ------------------------------------------------------------------ *
 * Réglages
 * ------------------------------------------------------------------ */

/** Lit .env s'il existe, sans écraser l'environnement déjà posé. */
async function lireFichierEnv(fichier) {
  const texte = await fs.readFile(fichier, "utf8").catch(() => null);
  if (!texte) return;
  for (const ligne of texte.split("\n")) {
    const l = ligne.trim();
    if (!l || l.startsWith("#")) continue;
    const i = l.indexOf("=");
    if (i < 1) continue;
    const nom = l.slice(0, i).trim();
    let valeur = l.slice(i + 1).trim();
    if (/^(".*"|'.*')$/s.test(valeur)) valeur = valeur.slice(1, -1);
    if (process.env[nom] === undefined) process.env[nom] = valeur;
  }
}

/* ------------------------------------------------------------------ *
 * Base de données : l'interface de D1, par-dessus SQLite
 * ------------------------------------------------------------------ */

function ouvrirBase(fichier) {
  const brute = new DatabaseSync(fichier);
  brute.exec("PRAGMA journal_mode = WAL");
  brute.exec("PRAGMA foreign_keys = ON");
  brute.exec("PRAGMA busy_timeout = 5000");

  const preparer = (sql) => {
    const faire = (methode, args) => {
      const ordre = brute.prepare(sql);
      if (methode === "all") return { results: ordre.all(...args), success: true };
      if (methode === "first") return ordre.get(...args) ?? null;
      const r = ordre.run(...args);
      return { success: true, meta: { changes: Number(r.changes ?? 0) } };
    };
    const statement = {
      _args: [],
      bind(...args) {
        // D1 rend un nouvel ordre ; on garde la même forme.
        return { ...statement, _args: args, bind: statement.bind };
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
      // Utilisé par batch() : exécute sans passer par une promesse.
      _executer() {
        return faire("run", this._args);
      },
    };
    return statement;
  };

  return {
    prepare: preparer,
    async batch(ordres) {
      brute.exec("BEGIN");
      try {
        const sorties = ordres.map((o) => o._executer());
        brute.exec("COMMIT");
        return sorties;
      } catch (e) {
        brute.exec("ROLLBACK");
        throw e;
      }
    },
    brute,
  };
}

/** Applique les fichiers de migrations/ qui n'ont pas encore été joués. */
async function migrer(db) {
  db.brute.exec("CREATE TABLE IF NOT EXISTS migrations (nom TEXT PRIMARY KEY, joue_le INTEGER)");
  const faites = new Set(db.brute.prepare("SELECT nom FROM migrations").all().map((l) => l.nom));
  const dossier = path.join(RACINE, "migrations");
  const fichiers = (await fs.readdir(dossier)).filter((f) => f.endsWith(".sql")).sort();
  for (const f of fichiers) {
    if (faites.has(f)) continue;
    const sql = await fs.readFile(path.join(dossier, f), "utf8");
    db.brute.exec("BEGIN");
    try {
      db.brute.exec(sql);
      db.brute.prepare("INSERT INTO migrations (nom, joue_le) VALUES (?, ?)").run(f, Math.floor(Date.now() / 1000));
      db.brute.exec("COMMIT");
      console.log("migration appliquée :", f);
    } catch (e) {
      db.brute.exec("ROLLBACK");
      throw new Error(`migration ${f} : ${e.message}`);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Photos : l'interface de R2, par-dessus un dossier
 * ------------------------------------------------------------------ */

function ouvrirPhotos(dossier) {
  const chemin = (cle) => {
    // Une clé est toujours « id/moment/id.jpg », fabriquée par le serveur.
    // On vérifie quand même qu'elle ne sort pas du dossier.
    const abs = path.resolve(dossier, cle);
    if (!abs.startsWith(path.resolve(dossier) + path.sep)) throw new Error("clé de photo refusée");
    return abs;
  };
  return {
    async put(cle, corps, options = {}) {
      const f = chemin(cle);
      await fs.mkdir(path.dirname(f), { recursive: true });
      const octets = corps instanceof ReadableStream ? Buffer.from(await new Response(corps).arrayBuffer()) : Buffer.from(corps);
      await fs.writeFile(f, octets);
      const type = options.httpMetadata?.contentType || "image/jpeg";
      await fs.writeFile(f + ".type", type, "utf8");
    },
    async get(cle) {
      const f = chemin(cle);
      if (!(await fs.stat(f).catch(() => null))) return null;
      const type = (await fs.readFile(f + ".type", "utf8").catch(() => "")) || "image/jpeg";
      return { body: Readable.toWeb(createReadStream(f)), httpMetadata: { contentType: type } };
    },
    async delete(cle) {
      const f = chemin(cle);
      await fs.rm(f, { force: true });
      await fs.rm(f + ".type", { force: true });
    },
  };
}

/* ------------------------------------------------------------------ *
 * Pages statiques
 * ------------------------------------------------------------------ */

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

async function servirPage(requete) {
  const url = new URL(requete.url);
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const abs = path.resolve(PAGES, "." + rel);
  const dedans = abs === path.resolve(PAGES) || abs.startsWith(path.resolve(PAGES) + path.sep);
  const info = dedans ? await fs.stat(abs).catch(() => null) : null;
  const fichier = info?.isFile() ? abs : path.join(PAGES, "index.html"); // application d'une seule page
  const type = TYPES[path.extname(fichier)] || "application/octet-stream";
  // Le code (page, scripts, styles) est revérifié à chaque ouverture : sinon
  // l'application installée sur l'écran d'accueil d'un iPhone garde
  // longtemps l'ancienne version. Le téléphone ne retélécharge que ce qui a
  // changé, grâce à l'empreinte (ETag). Les images restent en cache une heure.
  const code = /\.(html|js|mjs|css|webmanifest|json)$/.test(fichier);
  const cache = code ? "no-cache" : "public, max-age=3600";
  const stat = fichier === abs ? info : await fs.stat(fichier);
  const etag = `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
  if (requete.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": cache } });
  return new Response(Readable.toWeb(createReadStream(fichier)), {
    headers: { "Content-Type": type, "Cache-Control": cache, ETag: etag },
  });
}

/* ------------------------------------------------------------------ *
 * Pont entre node:http et Request/Response
 * ------------------------------------------------------------------ */

function versRequest(req, securise) {
  const hote = req.headers.host || "localhost";
  const url = new URL(req.url, `${securise ? "https" : "http"}://${hote}`);
  const avecCorps = !["GET", "HEAD"].includes(req.method);
  return new Request(url, {
    method: req.method,
    headers: req.headers,
    body: avecCorps ? Readable.toWeb(req) : undefined,
    duplex: avecCorps ? "half" : undefined,
  });
}

async function repondre(res, reponse) {
  const entetes = {};
  for (const [k, v] of reponse.headers) {
    if (k.toLowerCase() === "set-cookie") continue;
    entetes[k] = v;
  }
  const cookies = reponse.headers.getSetCookie?.() || [];
  if (cookies.length) entetes["Set-Cookie"] = cookies;
  res.writeHead(reponse.status, entetes);
  if (!reponse.body) return res.end();
  for await (const morceau of reponse.body) res.write(morceau);
  res.end();
}

/* ------------------------------------------------------------------ *
 * Démarrage
 * ------------------------------------------------------------------ */

export async function demarrer() {
  await lireFichierEnv(path.join(RACINE, ".env"));

  const donnees = path.resolve(process.env.DONNEES || path.join(RACINE, "donnees"));
  await fs.mkdir(donnees, { recursive: true });
  const db = ouvrirBase(path.join(donnees, "service-technique.sqlite"));
  await migrer(db);

  const env = {
    ...process.env,
    DB: db,
    PHOTOS: ouvrirPhotos(path.join(donnees, "photos")),
    ASSETS: { fetch: servirPage },
  };

  if (!process.env.CODE_INSCRIPTION) {
    console.warn("⚠ CODE_INSCRIPTION n'est pas posé : personne ne pourra créer son mot de passe.");
  }

  // Derrière nginx, c'est nginx qui porte le HTTPS : on le lui dit pour que le
  // cookie de session garde son attribut Secure.
  const securise = process.env.DERRIERE_PROXY !== "0";

  // Appelé quand une fiche change : l'assistant fait un tour tout de suite, pour
  // qu'une mission confiée arrive sur le téléphone sans attendre.
  let tourBientot = () => {};

  const serveur = createServer(async (req, res) => {
    try {
      const reponse = (await travailleur.fetch(versRequest(req, securise), env)) ?? new Response("", { status: 500 });
      await repondre(res, reponse);
      if (req.method !== "GET" && req.url.startsWith("/api/interventions") && reponse.status < 300) tourBientot();
    } catch (e) {
      console.error("erreur serveur", e?.stack || e);
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ erreur: "Erreur du serveur. Réessayez." }));
    }
  });

  // L'assistant : toutes les cinq minutes, il regarde s'il a quelque chose à
  // dire à quelqu'un, et le pousse sur son téléphone.
  let webpush = null;
  if (process.env.VAPID_PUBLIQUE && process.env.VAPID_PRIVEE) {
    // web-push est un module CommonJS : ses fonctions sont des exports
    // nommés, il n'a pas d'export « default ».
    webpush = await import("web-push");
    // Un seul tour à la fois : sinon deux tours pourraient envoyer la même chose.
    let enCours = false;
    let encoreUnTour = false;
    const tour = async () => {
      if (enCours) {
        encoreUnTour = true;
        return;
      }
      enCours = true;
      try {
        const r = await tourDeRonde(env, webpush);
        if (r.envoyes) console.log(`assistant : ${r.envoyes} notification(s) envoyée(s)`);
        if (r.echecs?.length) console.warn("assistant, envois ratés :", r.echecs.join(" ; "));
      } catch (e) {
        console.error("assistant", e?.stack || e);
      } finally {
        enCours = false;
      }
      if (encoreUnTour) {
        encoreUnTour = false;
        await tour();
      }
    };
    // Plusieurs fiches envoyées d'un coup (retour du réseau) : un seul tour.
    let minuterie = null;
    tourBientot = () => {
      if (minuterie) return;
      minuterie = setTimeout(() => {
        minuterie = null;
        tour();
      }, 1500);
      minuterie.unref?.();
    };
    setInterval(tour, 5 * 60 * 1000).unref?.();
    setTimeout(tour, 20_000).unref?.();
    console.log("Assistant : notifications actives.");
  } else {
    console.log("Assistant : pas de clés VAPID, les notifications ne partiront pas (l'assistant reste visible dans l'application).");
  }

  const port = Number(process.env.PORT) || 8787;
  const hote = process.env.HOTE || "127.0.0.1";
  await new Promise((ok) => serveur.listen(port, hote, ok));
  console.log(`Service technique en écoute sur http://${hote}:${port}`);
  console.log(`Données : ${donnees}`);
  return serveur;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  demarrer().catch((e) => {
    console.error(e?.stack || e);
    process.exit(1);
  });
}
