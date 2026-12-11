# Services techniques — suivi des interventions

Application de suivi des interventions d'un service technique communal :
dictée vocale, fiches, agenda, statistiques, répartition du travail par le
responsable.

Cette version est **hébergée** : les sept agents se connectent avec leur
identifiant et leur mot de passe, et voient **les mêmes données**.

## Pourquoi cet hébergement

| | |
|---|---|
| Serveur | Cloudflare Workers — offre gratuite : 100 000 requêtes/jour, **aucune mise en veille** |
| Base de données | Cloudflare D1 (SQLite) — gratuit : 5 Go, 100 000 écritures/jour |
| Photos | Cloudflare R2 — gratuit : 10 Go |
| Coût | **0 €/mois** aux volumes d'un service de sept agents |

Pour sept agents et une centaine d'interventions par mois, l'usage réel
représente environ 1 % de ces quotas. Render a été écarté : son offre gratuite
endort le service après 15 minutes et sa base expire au bout de 30 jours — pas
tenable pour des agents sur le terrain.

## Mise en service

À faire une seule fois, après avoir créé un compte Cloudflare gratuit.

```bash
npm install
npx wrangler login

# 1. La base de données. Reporter le database_id affiché dans wrangler.toml
npm run db:creer

# 2. Le stockage des photos
npm run r2:creer

# 3. Le schéma et l'équipe (aucune donnée d'exemple)
npm run db:migrer

# 4. Le code d'inscription, à communiquer aux agents de vive voix
npx wrangler secret put CODE_INSCRIPTION

# 5. En ligne
npm run deploy
```

Essais en local avant déploiement : `npm run db:migrer:local` puis `npm run dev`.

## Première connexion des agents

Les comptes existent (Jean-Claude responsable, Nicola, Kevin, Marco, Loïc,
Sophie, Arthur) mais **sans mot de passe** : personne n'en a choisi un à leur
place, et aucun mot de passe par défaut ne circule.

Chaque agent ouvre l'adresse, touche « Première connexion », saisit son
identifiant (son prénom en minuscules), le mot de passe qu'il choisit, et le
**code d'inscription** du service. Ce code empêche qu'un inconnu réclame le
compte d'un agent avant lui : il se transmet de vive voix, jamais par SMS ni
par courriel.

Le responsable peut réinitialiser un mot de passe oublié (`reinitialiserMotDePasse`
sur `/api/agents/:id`) : l'agent en choisit alors un nouveau à sa prochaine
connexion.

## Les IA, en cascade, avec bascule automatique

L'analyse d'une dictée (« ce matin j'ai tondu le stade, fini à 11 h 30 ») est
tentée dans cet ordre, et la première qui répond gagne :

1. **Groq** — gratuit, environ 1 000 requêtes/jour, très rapide ;
2. **Gemini** — gratuit, le plus fin des offres gratuites ;
3. **Claude** — payant, quelques euros par mois, le plus fiable ;
4. **l'analyse locale**, sur le téléphone — gratuite, **illimitée**, sans
   réseau : le filet qui ne lâche jamais.

**Quand une IA n'a plus de quota, on passe à la suivante sans attendre.** Le
serveur retient quelle IA est épuisée et jusqu'à quand :

- une limite **par minute** (en-tête `Retry-After`) met l'IA de côté le temps
  indiqué, puis elle revient d'elle-même ;
- une limite **journalière** la met de côté jusqu'à minuit UTC ;
- une **panne** ou un délai dépassé la met de côté 5 minutes ;
- les dictées suivantes **ignorent** l'IA épuisée : aucune requête perdue,
  aucune seconde d'attente pour l'agent ;
- un compteur journalier anticipe les plafonds connus (Groq : 950 appels, marge
  comprise) avant même de se faire refuser ;
- quand **toutes** sont épuisées, la réponse dit `repli: "local"` et donne
  l'heure de la prochaine reprise : l'application analyse sur le téléphone et
  l'agent n'est jamais bloqué.

`GET /api/ia/etat` renvoie à tout moment qui est disponible, qui est au quota,
pourquoi et jusqu'à quand.

Les clés sont facultatives : sans aucune clé, l'application fonctionne avec la
seule analyse locale. On en pose une avec
`npx wrangler secret put GROQ_API_KEY` (idem `GEMINI_API_KEY`,
`ANTHROPIC_API_KEY`). L'ordre se change avec `IA_ORDRE` dans `wrangler.toml`.

**Plusieurs clés pour une même IA** : les séparer par des virgules dans le
secret (`g_cle1,g_cle2`). Elles sont essayées l'une après l'autre avant de
déclarer le fournisseur épuisé — deux comptes Groq gratuits doublent le quota
journalier.

### Tests

`npm test` vérifie la bascule sans toucher au réseau ni à une vraie base :
quota par minute, quota journalier, panne, plusieurs clés, mémoire des états,
lecture de `Retry-After`, repli local.

### Deux précautions, à lire avant d'activer une IA

- **Le tier gratuit de Google réutilise les requêtes** pour améliorer ses
  produits. Pour une collectivité, c'est une décision à prendre sciemment :
  retirer `gemini` de `IA_ORDRE` si elle n'est pas acceptée.
- **Les noms des agents ne sont jamais envoyés** : le serveur les remplace par
  « un agent » avant tout appel (`anonymiser()` dans `src/ia.js`). L'affectation
  des fiches se fait côté application, à partir de données qui ne sortent pas.

## Sécurité

- Mots de passe stockés en dérivé **PBKDF2-SHA256, 210 000 itérations**, sel
  aléatoire par compte. Aucun mot de passe en clair, nulle part.
- Jetons de session **stockés hachés** : une copie de la base ne permet pas de
  se connecter. Cookie `HttpOnly`, `Secure`, `SameSite=Lax`, 30 jours.
- Message d'échec identique que l'identifiant existe ou non.
- Droits : un agent consulte tout, modifie ses fiches ; le responsable modifie
  tout, gère les comptes, affecte le travail et accède aux statistiques.
- Suppression **douce** (`supprime_le`) : rien n'est perdu, et la
  synchronisation entre téléphones reste cohérente.
- Aucun secret dans le dépôt : tout passe par `wrangler secret put`.

## Structure

```
migrations/0001_init.sql   schéma, catégories métier, équipe
migrations/0002_ia_etat.sql mémoire des quotas d'IA
src/index.js               routes de l'API et service des pages
src/auth.js                mots de passe, sessions, droits
src/ia.js                  cascade d'IA, bascule sur quota, anonymisation
test/cascade.test.mjs      tests de la bascule entre IA
public/index.html          écran de connexion (interface complète : étape 2)
wrangler.toml              configuration de l'hébergement
```

## Mettre en ligne sur ton propre VPS

L'application tourne sur un VPS Debian ou Ubuntu ordinaire, à côté de ce qui y
est déjà installé (un serveur de jeu, un autre site : nginx les sépare par nom
de domaine). Rien à installer d'autre que Node : la base est un fichier SQLite
et les photos sont rangées dans un dossier.

```bash
git clone https://github.com/mz311/areazea.git
cd areazea
sudo bash deploiement/installer-vps.sh st-montberon.duckdns.org
```

Le script installe Node 22 si besoin, crée un compte de service sans droits,
copie le code dans `/opt/service-technique`, demande le code d'inscription et
les clés d'IA (facultatives), pose le service systemd, branche nginx et obtient
un certificat HTTPS gratuit. Sans nom de domaine, il installe tout et écoute en
local ; relance-le avec le domaine quand il pointera sur le VPS.

Ensuite :

```
journalctl -u service-technique -f          # journaux
systemctl restart service-technique         # redémarrer
sudo bash deploiement/sauvegarde.sh         # archive datée de la base + photos
```

Les données vivent dans `/var/lib/service-technique` : c'est le seul dossier à
sauvegarder. Le `.env` qui contient le code d'inscription et les clés n'est
jamais mis dans git.

Pour essayer sur ta machine avant :

```bash
CODE_INSCRIPTION=essai SANS_HTTPS=1 npm run vps
```

### Un nom de domaine gratuit

Le plus simple et immédiat : **DuckDNS**. Gratuit, sans compte à payer, et
Let's Encrypt accepte ces noms, donc le HTTPS marche.

1. Va sur `duckdns.org`, connecte-toi avec un compte Google ou GitHub.
2. Tape le nom voulu, par exemple `st-montberon`, puis « add domain ».
3. Dans la case « current ip », mets l'adresse IP publique du VPS, et « update ip ».
4. Lance l'installation avec ce nom :

```bash
sudo bash deploiement/installer-vps.sh st-montberon.duckdns.org
```

Si l'IP du VPS ne change jamais, il n'y a rien d'autre à faire. Si elle peut
changer, DuckDNS donne sur la même page une ligne à mettre dans le cron.

Autres possibilités gratuites :

- **eu.org** : un vrai nom court (`montberon.eu.org`), contrôle complet du DNS,
  réservé au non-commercial. Les demandes sont relues à la main : compte
  plusieurs jours, parfois plus.
- **afraid.org (FreeDNS)** : beaucoup de domaines partagés au choix. Attention,
  ces domaines appartiennent à des particuliers qui peuvent les retirer.
- **no-ip.com** : trois noms gratuits, mais il faut confirmer le compte tous les
  trente jours sous peine de perdre le nom.

À savoir quand même : pour une commune, un vrai `.fr` coûte une dizaine d'euros
par an et ne dépend de personne. Un nom en `.duckdns.org` est parfait pour
démarrer et pour l'usage interne du service, mais il reste hébergé chez un tiers
bénévole.

### Les deux hébergements possibles

Le même code métier sert les deux ; seuls la base et le rangement des photos
changent.

| | VPS (`src/serveur-node.js`) | Cloudflare (`src/index.js`) |
|---|---|---|
| base | SQLite, un fichier | D1 |
| photos | un dossier du disque | R2 |
| mise en ligne | `deploiement/installer-vps.sh` | `npm run deploy` |
| sauvegarde | à toi (script fourni) | Cloudflare |

## Reprendre un organiseur existant

Les agents tenaient leur suivi dans un tableur. On le reprend sans ressaisie.

1. Exporter l'organiseur en PDF, puis en extraire la position des mots :
   `pdftotext -bbox-layout Organiseur_Nicolas.pdf organiseur.xml`
2. Le convertir en liste de fiches (le 2e argument est le nombre de pages de
   tableau, les pages de calendrier sont ignorées ; le dernier est la date
   donnée aux fiches encore à faire, qui n'en portent pas) :
   `python3 deploiement/organiseur-pdf-vers-json.py organiseur.xml 5 deploiement/imports/organiseur-nicolas.json 11/12/2026`
3. Relire le JSON, puis l'importer au nom de l'agent :
   `node --experimental-sqlite deploiement/importer-organiseur.mjs deploiement/imports/organiseur-nicolas.json nicola`

Chaque organiseur a ses propres colonnes : le 1er argument choisit le gabarit
(`nicolas`, `loic`), décrit en tête du script.

Quand un organiseur déjà importé est renvoyé à jour, on n'importe que ses
lignes nouvelles (voir `organiseur-loic-complement.json`) : les libellés de
l'import précédent ont parfois été corrigés à la main, et la même ligne
réécrite autrement ferait un doublon.

Une ligne qui porte une date de fin d'action est importée comme terminée, les
autres comme « à faire ». La catégorie est devinée d'après les mots du titre et
du lieu, et reste modifiable dans l'application. Relancer l'import ne crée pas
de doublon : une fiche de même titre, même date et même agent est ignorée.

## L'assistant

L'application ne se contente pas d'attendre : elle vient vous parler. Sur
l'accueil, une carte dit ce qui compte maintenant, et le téléphone reçoit une
notification même quand l'application est fermée.

Ce qu'il surveille, pour chacun :

- un travail que le responsable vient de vous confier
- une intervention urgente qui n'est pas commencée
- une fiche restée « en cours » depuis hier, ou en retard sur sa date
- les fiches terminées sans durée, qui faussent les statistiques
- le bilan de votre journée, à l'heure que vous choisissez
- pour le responsable : les interventions dont personne ne s'occupe, et les
  agents qui n'ont rien de prévu cette semaine

Et les rappels que vous lui demandez : **Plus › Me rappeler quelque chose**, ou
dicté — « rappelle-moi de commander du grillage demain » comprend le quoi et le
quand.

Règles de politesse : **un seul message à la fois** (le plus important), jamais
deux fois le même dans la journée, et **rien avant 7 h ni après 20 h**.

Tout le raisonnement se fait sur l'appareil et sur votre serveur, sans IA et
sans rien envoyer dehors. Les notifications passent par le service du téléphone
(Google ou Apple), qui ne reçoit que le texte du message, chiffré.

### Activer sur un téléphone

- **Android** : ouvrir l'application, **Plus › Recevoir les rappels sur ce
  téléphone**, et accepter.
- **iPhone** : il faut d'abord **Partager › Sur l'écran d'accueil**, puis
  rouvrir l'application depuis l'icône. Apple n'autorise les notifications que
  pour les applications installées ainsi.

Les clés de notification sont créées à l'installation, propres à votre serveur.

## État d'avancement

**Étape 1 — faite.** Base de données, comptes et mots de passe, sessions, API
des interventions (lecture, création, modification, suppression douce,
affectations), gestion des agents et des catégories, cascade d'IA avec bascule
automatique sur quota, écran de connexion, configuration de déploiement.

**Étape 2 — faite.** Interface complète branchée sur l'API : dictée vocale avec
remplissage automatique de la fiche, saisie au clavier, historique et recherche,
agenda, statistiques, équipe et « Donner du travail » pour le responsable,
« Mon travail » pour chaque agent, export CSV et impression (PDF), mode terrain
et mode grand soleil, photos envoyées vers R2 (`POST /api/photos`) avec
compression dans le navigateur.

Elle marche aussi **hors réseau** : les fiches sont gardées sur l'appareil, le
bandeau indique combien sont en attente, et tout part dès le retour du réseau.

**Hébergement sur un VPS — fait.** Version Node du serveur
(`src/serveur-node.js`) : SQLite à la place de D1, photos sur le disque à la
place de R2, migrations jouées au démarrage, service systemd, nginx et HTTPS
automatique. Voir « Mettre en ligne sur ton propre VPS » plus haut.

**Assistant et notifications — fait.** Voir « L'assistant » plus haut.

Tests : `npm test` enchaîne l'analyse locale, la cascade d'IA, l'assistant, un
parcours complet dans un vrai navigateur, le serveur VPS de bout en bout et
l'envoi réel des notifications.

## API

| Méthode | Route | Qui |
|---|---|---|
| POST | `/api/connexion` | tous |
| POST | `/api/deconnexion` | connecté |
| GET | `/api/moi` | connecté |
| POST | `/api/motdepasse` | connecté |
| GET | `/api/agents` | connecté |
| POST | `/api/agents` · PATCH `/api/agents/:id` | responsable |
| GET | `/api/categories` | connecté |
| POST | `/api/categories` | responsable |
| GET | `/api/interventions?depuis=<horodatage>` | connecté |
| POST | `/api/interventions` | connecté |
| PATCH · DELETE | `/api/interventions/:id` | auteur, agent affecté, responsable |
| GET | `/api/photos/:id` | connecté |
| GET | `/api/ia/etat` | connecté |
| POST | `/api/analyse` | connecté |
