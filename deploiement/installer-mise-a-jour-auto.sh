#!/usr/bin/env bash
# Installe la mise à jour automatique du site : toutes les 5 minutes, le VPS
# regarde s'il y a du nouveau sur GitHub et, si oui, met le site à jour.
# À lancer une seule fois, en root, depuis le dossier cloné :
#   cd ~/areazea/areazea && bash deploiement/installer-mise-a-jour-auto.sh
# Pour l'arrêter : systemctl disable --now st-mise-a-jour.timer
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "À lancer en root (ou avec sudo)."; exit 1; }
DEPOT="$(cd "$(dirname "$0")/.." && pwd)"

cat > /usr/local/bin/st-mise-a-jour <<EOF
#!/usr/bin/env bash
# Met le site à jour seulement si GitHub a du nouveau, et seulement en
# avance rapide : si le VPS a des changements à lui, on ne touche à rien.
set -uo pipefail
cd "$DEPOT" || exit 1
git fetch -q origin || exit 0
branche=\$(git rev-parse --abbrev-ref HEAD)
local=\$(git rev-parse HEAD)
distant=\$(git rev-parse "origin/\$branche" 2>/dev/null) || exit 0
[ "\$local" = "\$distant" ] && exit 0
if ! git merge-base --is-ancestor HEAD "origin/\$branche"; then
  echo "Le VPS a des changements qui ne sont pas sur GitHub : pas de mise à jour automatique."
  exit 0
fi
echo "Nouvelle version \$(git rev-parse --short "origin/\$branche") : mise à jour."
bash deploiement/mettre-a-jour.sh
EOF
chmod 755 /usr/local/bin/st-mise-a-jour

cat > /etc/systemd/system/st-mise-a-jour.service <<'EOF'
[Unit]
Description=Mise à jour automatique du site des services techniques
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/st-mise-a-jour
EOF

cat > /etc/systemd/system/st-mise-a-jour.timer <<'EOF'
[Unit]
Description=Vérifie toutes les 5 minutes s'il y a une nouvelle version du site

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now st-mise-a-jour.timer
systemctl start st-mise-a-jour.service || true
echo "Mise à jour automatique installée (toutes les 5 minutes)."
echo "Journal : journalctl -u st-mise-a-jour -n 20 --no-pager"
