#!/usr/bin/env bash
# Met l'application à jour sur le VPS, sans toucher aux réglages (.env) ni aux
# données. À lancer depuis le dossier cloné :
#   cd ~/areazea/areazea && bash deploiement/mettre-a-jour.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "À lancer en root (ou avec sudo)."; exit 1; }
cd "$(dirname "$0")/.."
git pull --ff-only
tar --exclude=.git --exclude=node_modules --exclude=donnees --exclude=.env -cf - . | tar -C /opt/service-technique -xf -
chown -R root:root /opt/service-technique
chown root:service-technique /opt/service-technique/.env
( cd /opt/service-technique && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 ) || true
systemctl restart service-technique
sleep 2
systemctl is-active --quiet service-technique && echo "À jour, le service tourne." \
  || { journalctl -u service-technique -n 30 --no-pager; exit 1; }
