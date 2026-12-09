/**
 * Comptes et sessions.
 *
 * Les mots de passe ne sont jamais stockés : seul un dérivé PBKDF2-SHA256
 * (210 000 itérations, sel aléatoire de 16 octets) est conservé. Les jetons de
 * session sont stockés hachés, pour qu'une fuite de la base ne permette pas de
 * se connecter. Tout tient dans l'API Web Crypto disponible sur Workers.
 */

const ITERATIONS = 210_000;
const COOKIE = "st_session";
// « Rester connecté » : six mois, prolongés à chaque usage. Sinon : 12 heures.
const DUREE_SESSION = 180 * 24 * 3600;
const DUREE_COURTE = 12 * 3600;
// Au bout de 5 essais ratés en un quart d'heure sur un profil, on attend.
const ESSAIS_MAX = 5;
const ATTENTE_ESSAIS = 15 * 60;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const octetsAleatoires = (n) => crypto.getRandomValues(new Uint8Array(n));

export const maintenant = () => Math.floor(Date.now() / 1000);

/** Comparaison à temps constant : ne révèle pas où deux valeurs diffèrent. */
function memeChaine(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function deriver(motDePasse, selHex) {
  const cle = await crypto.subtle.importKey("raw", enc.encode(motDePasse), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: Uint8Array.from(selHex.match(/../g).map((h) => parseInt(h, 16))), iterations: ITERATIONS },
    cle,
    256,
  );
  return hex(bits);
}

export async function hacherMotDePasse(motDePasse) {
  const sel = hex(octetsAleatoires(16));
  return { hash: await deriver(motDePasse, sel), sel };
}

export async function verifierMotDePasse(motDePasse, hash, sel) {
  if (!hash || !sel) return false;
  return memeChaine(await deriver(motDePasse, sel), hash);
}

export async function hacherJeton(jeton) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(jeton)));
}

/** Règles minimales : 8 caractères. Volontairement simples, pour des agents de terrain. */
export function motDePasseValide(mdp) {
  return typeof mdp === "string" && mdp.length >= 8 && mdp.length <= 200;
}

export async function ouvrirSession(db, agentId, longue = true) {
  const jeton = hex(octetsAleatoires(32));
  const t = maintenant();
  await db
    .prepare("INSERT INTO sessions (token_hash, agent_id, cree_le, expire_le, longue) VALUES (?, ?, ?, ?, ?)")
    .bind(await hacherJeton(jeton), agentId, t, t + (longue ? DUREE_SESSION : DUREE_COURTE), longue ? 1 : 0)
    .run();
  return jeton;
}

/**
 * « Rester connecté » : à chaque ouverture de l'application, la session repart
 * pour six mois (une fois par jour au plus). Renvoie vrai si elle a été
 * prolongée : il faut alors renvoyer le cookie au téléphone.
 */
export async function prolongerSession(db, jeton) {
  if (!jeton) return false;
  const h = await hacherJeton(jeton);
  const s = await db.prepare("SELECT expire_le, longue FROM sessions WHERE token_hash = ?").bind(h).first();
  const t = maintenant();
  if (!s || !s.longue || s.expire_le < t) return false;
  if (s.expire_le - t > DUREE_SESSION - 24 * 3600) return false;
  await db.prepare("UPDATE sessions SET expire_le = ? WHERE token_hash = ?").bind(t + DUREE_SESSION, h).run();
  return true;
}

/* --- Essais ratés ---------------------------------------------------- */

export async function tropDEssais(db, identifiant) {
  const r = await db
    .prepare("SELECT COUNT(*) AS n FROM essais_connexion WHERE identifiant = ? AND essaye_le > ?")
    .bind(identifiant, maintenant() - ATTENTE_ESSAIS)
    .first();
  return (r?.n || 0) >= ESSAIS_MAX;
}

export async function noterEssaiRate(db, identifiant) {
  const t = maintenant();
  await db.batch([
    db.prepare("INSERT INTO essais_connexion (identifiant, essaye_le) VALUES (?, ?)").bind(identifiant, t),
    db.prepare("DELETE FROM essais_connexion WHERE essaye_le < ?").bind(t - 86400),
  ]);
}

export async function oublierEssais(db, identifiant) {
  await db.prepare("DELETE FROM essais_connexion WHERE identifiant = ?").bind(identifiant).run();
}

export async function fermerSession(db, jeton) {
  if (!jeton) return;
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hacherJeton(jeton)).run();
}

export function jetonDuCookie(request) {
  const brut = request.headers.get("Cookie") || "";
  for (const morceau of brut.split(";")) {
    const [nom, ...reste] = morceau.trim().split("=");
    if (nom === COOKIE) return reste.join("=");
  }
  return null;
}

export function enteteCookie(jeton, supprimer = false, securise = true, longue = true) {
  // « Secure » par défaut : le cookie ne part qu'en HTTPS. On ne le retire que
  // pour un essai en clair sur le réseau local (SANS_HTTPS=1), jamais en
  // service réel : sans lui, le jeton de session passe en clair.
  const base = `${COOKIE}=${supprimer ? "" : jeton}; Path=/; HttpOnly;${securise ? " Secure;" : ""} SameSite=Lax`;
  if (supprimer) return `${base}; Max-Age=0`;
  // Sans « rester connecté », pas de durée : le cookie s'efface à la fermeture
  // du navigateur (et la session, côté serveur, au bout de 12 heures).
  return longue ? `${base}; Max-Age=${DUREE_SESSION}` : base;
}

/** L'agent connecté, ou null. Nettoie au passage les sessions expirées. */
export async function agentConnecte(db, request) {
  const jeton = jetonDuCookie(request);
  if (!jeton) return null;
  const ligne = await db
    .prepare(
      `SELECT a.id, a.nom, a.identifiant, a.role, a.actif, a.mdp_a_changer,
              a.notifications, a.heure_bilan, s.expire_le
         FROM sessions s JOIN agents a ON a.id = s.agent_id
        WHERE s.token_hash = ?`,
    )
    .bind(await hacherJeton(jeton))
    .first();
  if (!ligne) return null;
  if (ligne.expire_le < maintenant()) {
    await fermerSession(db, jeton);
    return null;
  }
  if (!ligne.actif) return null;
  return {
    id: ligne.id,
    nom: ligne.nom,
    identifiant: ligne.identifiant,
    role: ligne.role,
    motDePasseAChanger: !!ligne.mdp_a_changer,
    estResponsable: ligne.role === "responsable",
    notifications: ligne.notifications === undefined ? true : !!ligne.notifications,
    heureBilan: ligne.heure_bilan || "17:00",
  };
}

/**
 * Première connexion : l'agent choisit son mot de passe lui-même, mais doit
 * fournir le code d'inscription du service (secret CODE_INSCRIPTION) pour que
 * personne d'autre ne puisse réclamer son compte avant lui.
 */
export async function definirPremierMotDePasse(db, agent, motDePasse) {
  const { hash, sel } = await hacherMotDePasse(motDePasse);
  await db
    .prepare("UPDATE agents SET mdp_hash = ?, mdp_salt = ?, mdp_a_changer = 0 WHERE id = ?")
    .bind(hash, sel, agent.id)
    .run();
}

export { COOKIE, DUREE_COURTE, DUREE_SESSION, ESSAIS_MAX, memeChaine };
