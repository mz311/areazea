#!/usr/bin/env bash
# Sauvegarde la base et les photos dans une archive datée.
#   sudo bash deploiement/sauvegarde.sh /root/sauvegardes
set -euo pipefail
DONNEES=${DONNEES:-/var/lib/service-technique}
DEST=${1:-/root/sauvegardes}
mkdir -p "$DEST"
NOM="$DEST/service-technique-$(date +%Y-%m-%d-%H%M).tar.gz"
# La base est copiée proprement, même si quelqu'un est en train d'écrire.
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
sqlite3 "$DONNEES/service-technique.sqlite" ".backup '$TMP/service-technique.sqlite'" 2>/dev/null \
  || cp "$DONNEES/service-technique.sqlite" "$TMP/service-technique.sqlite"
tar -czf "$NOM" -C "$TMP" service-technique.sqlite -C "$DONNEES" photos 2>/dev/null \
  || tar -czf "$NOM" -C "$TMP" service-technique.sqlite
echo "Sauvegarde : $NOM"
# On garde les 30 dernières.
ls -1t "$DEST"/service-technique-*.tar.gz 2>/dev/null | tail -n +31 | xargs -r rm -f
