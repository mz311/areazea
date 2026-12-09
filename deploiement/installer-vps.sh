#!/usr/bin/env bash
# Installe l'application sur un VPS Debian/Ubuntu, à côté de ce qui y tourne
# déjà (ton serveur FiveM n'est pas touché).
#
#   sudo bash deploiement/installer-vps.sh st-montberon.duckdns.org
#
# Sans nom de domaine, l'application est installée et écoute en local ; tu
# brancheras nginx plus tard.
set -euo pipefail

DOMAINE="${1:-}"
DEST=/opt/service-technique
DONNEES=/var/lib/service-technique
UTILISATEUR=service-technique
PORT=8787

dire() { printf "\n\033[1m==> %s\033[0m\n" "$1"; }
[ "$(id -u)" = 0 ] || { echo "À lancer avec sudo."; exit 1; }

dire "1/8 · Node 22 ou plus récent"
besoin_node=1
if command -v node >/dev/null 2>&1; then
  v=$(node -p 'process.versions.node.split(".")[0]')
  [ "$v" -ge 22 ] && besoin_node=0 && echo "Node $(node -v) convient."
fi
if [ "$besoin_node" = 1 ]; then
  echo "Installation de Node 22…"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

dire "2/8 · Compte de service"
id "$UTILISATEUR" >/dev/null 2>&1 || useradd --system --home "$DONNEES" --shell /usr/sbin/nologin "$UTILISATEUR"
install -d -o "$UTILISATEUR" -g "$UTILISATEUR" -m 750 "$DONNEES"

dire "3/8 · Copie du code dans $DEST"
SOURCE=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$DEST"
# On ne copie pas les données ni le .env déjà en place.
tar -C "$SOURCE" --exclude=.git --exclude=node_modules --exclude=donnees --exclude=.env -cf - . | tar -C "$DEST" -xf -
chown -R root:root "$DEST"

dire "4/8 · Code d'inscription et clés d'IA"
if [ -f "$DEST/.env" ]; then
  echo "Le fichier .env existe déjà, je n'y touche pas."
else
  cp "$DEST/.env.exemple" "$DEST/.env"
  # Les valeurs peuvent venir de l'environnement (installation sans terminal) :
  #   sudo CODE_INSCRIPTION=... bash deploiement/installer-vps.sh mon.domaine
  CODE="${CODE_INSCRIPTION:-}"
  GROQ="${GROQ_API_KEY:-}"
  GEMINI="${GEMINI_API_KEY:-}"
  if [ -z "$CODE" ]; then
    if [ -r /dev/tty ]; then
      echo
      echo "Le code d'inscription est le mot de passe commun que chaque agent tape"
      echo "la première fois, avant de choisir le sien. Invente-le maintenant et"
      echo "donne-le à l'équipe de la main à la main."
      printf "Code d'inscription : "
      read -r CODE </dev/tty
      echo
      echo "Clés d'IA : facultatives. Sans aucune clé, l'application analyse les"
      echo "dictées directement sur le téléphone, gratuitement et sans limite."
      printf "Clé Groq (gratuite, console.groq.com/keys ; Entrée pour passer) : "
      read -r GROQ </dev/tty
      printf "Clé Gemini (gratuite, aistudio.google.com/apikey ; Entrée pour passer) : "
      read -r GEMINI </dev/tty
    else
      echo "Pas de terminal pour poser les questions. Relance en donnant le code :"
      echo "  sudo CODE_INSCRIPTION=ton-code bash $0 ${DOMAINE:-mon.domaine}"
      exit 1
    fi
  fi
  [ -n "$CODE" ] || { echo "Le code d'inscription est obligatoire."; exit 1; }

  python3 - "$DEST/.env" "$CODE" "$GROQ" "$GEMINI" "$DONNEES" "$PORT" <<'PY'
import sys
fichier, code, groq, gemini, donnees, port = sys.argv[1:7]
valeurs = {"CODE_INSCRIPTION": code, "GROQ_API_KEY": groq, "GEMINI_API_KEY": gemini,
           "DONNEES": donnees, "PORT": port, "HOTE": "127.0.0.1"}
lignes = []
for ligne in open(fichier, encoding="utf-8").read().split("\n"):
    nom = ligne.split("=", 1)[0] if "=" in ligne and not ligne.startswith("#") else None
    lignes.append(f"{nom}={valeurs[nom]}" if nom in valeurs else ligne)
open(fichier, "w", encoding="utf-8").write("\n".join(lignes))
PY
fi
# Clés des notifications : propres à cette installation, générées une fois.
if ! grep -q "^VAPID_PRIVEE=." "$DEST/.env" 2>/dev/null; then
  ( cd "$DEST" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 )
  node -e '
    const wp = require("'"$DEST"'/node_modules/web-push");
    const k = wp.generateVAPIDKeys();
    const fs = require("fs"); const f = "'"$DEST"'/.env";
    let s = fs.readFileSync(f, "utf8");
    const poser = (nom, val) => {
      s = new RegExp("^" + nom + "=.*$", "m").test(s)
        ? s.replace(new RegExp("^" + nom + "=.*$", "m"), nom + "=" + val)
        : s.trimEnd() + "\n" + nom + "=" + val + "\n";
    };
    poser("VAPID_PUBLIQUE", k.publicKey);
    poser("VAPID_PRIVEE", k.privateKey);
    fs.writeFileSync(f, s);
  ' && echo "Clés de notification créées."
fi

chown root:"$UTILISATEUR" "$DEST/.env"
chmod 640 "$DEST/.env"

# Si une installation précédente a laissé des fichiers appartenant à root,
# le service, qui ne tourne pas en root, ne pourrait plus écrire.
chown -R "$UTILISATEUR":"$UTILISATEUR" "$DONNEES"

dire "5/8 · Service systemd"
# Le chemin de Node varie (paquet Debian, nvm, /usr/local) : on écrit celui
# qui existe vraiment sur cette machine, sinon le service ne démarre pas.
NODE=$(command -v node)
sed "s|^ExecStart=.*|ExecStart=$NODE --experimental-sqlite src/serveur-node.js|" \
  "$DEST/deploiement/service-technique.service" > /etc/systemd/system/service-technique.service
chmod 644 /etc/systemd/system/service-technique.service
echo "Node utilisé : $NODE"
systemctl daemon-reload
systemctl enable --now service-technique
sleep 2
systemctl is-active --quiet service-technique || { journalctl -u service-technique -n 30 --no-pager; exit 1; }
echo "Service démarré."

dire "6/8 · Vérification en local"
code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/api/moi" || true)
[ "$code" = "401" ] && echo "L'API répond (401 sans session : c'est normal)." \
  || { echo "Réponse inattendue : $code"; journalctl -u service-technique -n 30 --no-pager; exit 1; }

if [ -z "$DOMAINE" ]; then
  dire "Installé"
  echo "L'application écoute sur http://127.0.0.1:$PORT (local uniquement)."
  echo "Relance ce script avec ton nom de domaine pour brancher nginx et le HTTPS :"
  echo "  sudo bash $DEST/deploiement/installer-vps.sh st-montberon.duckdns.org"
  exit 0
fi

dire "7/8 · nginx pour $DOMAINE"
command -v nginx >/dev/null 2>&1 || apt-get install -y nginx
# Pare-feu actif (fréquent à côté d'un serveur de jeu) : le site a besoin du
# port 80 pour le certificat et du 443 pour l'application. Rien d'autre ne change.
if command -v ufw >/dev/null 2>&1 && LC_ALL=C ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null
  echo "Pare-feu : ports 80 et 443 ouverts pour le site (le reste n'est pas touché)."
fi
sed "s/DOMAINE/$DOMAINE/g" "$DEST/deploiement/nginx.conf.exemple" \
  > /etc/nginx/sites-available/service-technique
ln -sf /etc/nginx/sites-available/service-technique /etc/nginx/sites-enabled/service-technique
nginx -t && systemctl reload nginx
echo "nginx sert $DOMAINE. Les autres sites du VPS ne sont pas touchés."

dire "8/8 · HTTPS (Let's Encrypt, gratuit)"
echo "Le domaine $DOMAINE doit déjà pointer sur ce VPS (enregistrement A)."
command -v certbot >/dev/null 2>&1 || apt-get install -y certbot python3-certbot-nginx
certbot --nginx -d "$DOMAINE" --non-interactive --agree-tos --register-unsafely-without-email --redirect \
  || { echo; echo "certbot n'a pas abouti. Vérifie que $DOMAINE pointe sur ce VPS et que les ports"; \
       echo "80 et 443 sont ouverts (pare-feu de l'hébergeur compris), puis relance :"; \
       echo "  sudo certbot --nginx -d $DOMAINE"; }

dire "C'est en ligne"
echo "Adresse : https://$DOMAINE"
echo
echo "Chaque agent l'ouvre sur son téléphone, touche son prénom, tape le code"
echo "d'inscription, puis choisit son propre mot de passe. Ensuite, avec"
echo "« Rester connecté », l'application s'ouvre directement."
echo
echo "Journaux    : journalctl -u service-technique -f"
echo "Redémarrer  : systemctl restart service-technique"
echo "Sauvegarde  : $DONNEES (base SQLite + photos)"
