-- Rappels personnels et notifications envoyées sur le téléphone.

-- « Rappelle-moi de … » : une note qui revient à la date voulue.
CREATE TABLE IF NOT EXISTS rappels (
  id         TEXT PRIMARY KEY,
  agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  texte      TEXT NOT NULL,
  date       TEXT NOT NULL,              -- AAAA-MM-JJ : le jour où il revient
  heure      TEXT NOT NULL DEFAULT '',   -- HH:MM, vide = au prochain passage
  fait_le    INTEGER,
  cree_le    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rappels_agent ON rappels (agent_id, date);

-- Un abonnement par téléphone : c'est l'adresse à laquelle le service de
-- notifications du téléphone accepte de recevoir un message pour cet agent.
CREATE TABLE IF NOT EXISTS abonnements_push (
  endpoint   TEXT PRIMARY KEY,
  agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  appareil   TEXT NOT NULL DEFAULT '',
  cree_le    INTEGER NOT NULL,
  vu_le      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS abonnements_agent ON abonnements_push (agent_id);

-- Ce qui a déjà été envoyé, pour ne pas répéter la même chose chaque heure.
CREATE TABLE IF NOT EXISTS notifications_envoyees (
  agent_id   TEXT NOT NULL,
  cle        TEXT NOT NULL,              -- identifiant du message + son jour
  envoye_le  INTEGER NOT NULL,
  PRIMARY KEY (agent_id, cle)
);

-- Réglages de notification par agent.
ALTER TABLE agents ADD COLUMN notifications INTEGER NOT NULL DEFAULT 1;
ALTER TABLE agents ADD COLUMN heure_bilan TEXT NOT NULL DEFAULT '17:00';
