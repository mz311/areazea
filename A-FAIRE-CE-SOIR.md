# Mise en ligne — la marche à suivre

## 1. Réserver le nom (2 min, depuis le téléphone ou le PC)

- `duckdns.org` → « sign in with Google »
- dans la case du bas, taper **st-montberon** → « add domain »
- dans « current ip », mettre l'**adresse IP publique du VPS** → « update ip »

L'IP du VPS, si tu ne l'as pas sous la main : en SSH, `curl ifconfig.me`

## 2. Installer (une ligne, en SSH sur le VPS)

```bash
git clone -b claude/optimistic-curie-8csda3 https://github.com/mz311/areazea.git && cd areazea && sudo bash deploiement/installer-vps.sh st-montberon.duckdns.org
```

Le script pose **une seule question** : le code d'inscription. C'est le mot de
passe commun que chaque agent tapera la première fois, avant de choisir le sien.
Invente-le à ce moment-là et note-le.

Les clés d'IA, il demande aussi : appuie sur Entrée pour passer. L'application
analyse les dictées sur le téléphone, gratuitement et sans limite. Tu pourras en
ajouter plus tard.

Ton serveur FiveM n'est pas touché : nginx sépare les sites par nom de domaine.

## 3. Donner l'adresse à l'équipe

**https://st-montberon.duckdns.org**

Chacun l'ouvre sur son téléphone et « Ajouter à l'écran d'accueil » pour l'avoir
comme une application.

**Pour recevoir les missions en notification** (Android comme iPhone) : dans
l'application, **Plus → L'assistant → Activer les notifications**, puis accepter.
Sur iPhone, il faut d'abord l'avoir ajoutée à l'écran d'accueil (bouton Partager
→ « Sur l'écran d'accueil ») et l'ouvrir depuis son icône : Apple ne permet les
notifications qu'à ce moment-là (iOS 16.4 ou plus récent). Dès que Jean-Claude
confie une mission, le téléphone de l'agent sonne dans les secondes qui suivent ;
entre 20 h et 7 h, rien ne part : la notification attend 7 h.

| Prénom | Identifiant |
|---|---|
| Jean-Claude (responsable) | `jeanclaude` |
| Nicola | `nicola` |
| Kevin | `kevin` |
| Marco | `marco` |
| Loïc | `loic` |
| Sophie | `sophie` |
| Arthur | `arthur` |

Première connexion : identifiant + le **code d'inscription** + le mot de passe
qu'il choisit. Ensuite, juste identifiant et mot de passe.

Si quelqu'un oublie son mot de passe : Jean-Claude va dans **Plus → Agents**,
« réinitialiser », et la personne refait sa première connexion avec le code.

## En cas de pépin

```bash
journalctl -u service-technique -n 50     # ce que dit le serveur
systemctl restart service-technique       # redémarrer
sudo certbot --nginx -d st-montberon.duckdns.org   # si le HTTPS a raté
```

Colle-moi la sortie, je corrige.

## À ne pas oublier

- retirer de `~/.ssh/authorized_keys` sur le VPS la clé envoyée dans la
  conversation (la ligne qui finit par `claude@zapx`), elle n'est plus secrète
- sauvegarde, une fois de temps en temps : `sudo bash deploiement/sauvegarde.sh`
