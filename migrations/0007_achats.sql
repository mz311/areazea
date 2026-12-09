-- La liste de courses du service : ce qu'il faut acheter, et qui l'a acheté.
CREATE TABLE IF NOT EXISTS achats (
  id          TEXT PRIMARY KEY,
  libelle     TEXT NOT NULL,
  quantite    TEXT NOT NULL DEFAULT '',
  magasin     TEXT NOT NULL DEFAULT '',
  urgent      INTEGER NOT NULL DEFAULT 0,
  ajoute_par  TEXT NOT NULL,
  ajoute_le   INTEGER NOT NULL,
  achete_par  TEXT,
  achete_le   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_achats_achete ON achats (achete_le);
