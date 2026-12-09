-- Service technique — schéma initial
-- Aucune donnée d'exemple : seules les catégories métier et l'équipe réelle sont créées.

CREATE TABLE agents (
  id            TEXT PRIMARY KEY,
  nom           TEXT NOT NULL,
  identifiant   TEXT NOT NULL UNIQUE,      -- sert à la connexion (ex. "nicolas")
  role          TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('agent', 'responsable')),
  actif         INTEGER NOT NULL DEFAULT 1,
  mdp_hash      TEXT,                      -- NULL = mot de passe pas encore choisi
  mdp_salt      TEXT,
  mdp_a_changer  INTEGER NOT NULL DEFAULT 1, -- oblige le choix d'un mot de passe personnel
  cree_le       INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,          -- on ne stocke jamais le jeton en clair
  agent_id      TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  cree_le       INTEGER NOT NULL,
  expire_le     INTEGER NOT NULL
);
CREATE INDEX idx_sessions_agent ON sessions(agent_id);

CREATE TABLE categories (
  id            TEXT PRIMARY KEY,
  emoji         TEXT NOT NULL DEFAULT '📌',
  nom           TEXT NOT NULL,
  couleur       TEXT NOT NULL DEFAULT '#0D5C4F',
  rang          INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE interventions (
  id            TEXT PRIMARY KEY,
  titre         TEXT NOT NULL,
  categorie_id  TEXT REFERENCES categories(id),
  description   TEXT NOT NULL DEFAULT '',
  lieu          TEXT NOT NULL DEFAULT '',
  date          TEXT NOT NULL,             -- AAAA-MM-JJ
  heure_debut   TEXT NOT NULL DEFAULT '',
  heure_fin     TEXT NOT NULL DEFAULT '',
  duree_min     INTEGER,
  statut        TEXT NOT NULL DEFAULT 'a_faire' CHECK (statut IN ('a_faire', 'en_cours', 'termine')),
  priorite      TEXT NOT NULL DEFAULT 'normal' CHECK (priorite IN ('faible', 'normal', 'urgent')),
  materiel      TEXT NOT NULL DEFAULT '',
  observations  TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT 'manuel',
  cree_par      TEXT REFERENCES agents(id),
  cree_le       INTEGER NOT NULL,
  modifie_le    INTEGER NOT NULL,
  supprime_le   INTEGER                    -- suppression douce, pour la synchronisation
);
CREATE INDEX idx_iv_date ON interventions(date);
CREATE INDEX idx_iv_statut ON interventions(statut);
CREATE INDEX idx_iv_modifie ON interventions(modifie_le);

-- Affectations : une intervention peut concerner plusieurs agents
CREATE TABLE affectations (
  intervention_id TEXT NOT NULL REFERENCES interventions(id) ON DELETE CASCADE,
  agent_id        TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  PRIMARY KEY (intervention_id, agent_id)
);
CREATE INDEX idx_aff_agent ON affectations(agent_id);

-- Photos : le fichier est dans R2, la base ne garde que la référence
CREATE TABLE photos (
  id              TEXT PRIMARY KEY,
  intervention_id TEXT NOT NULL REFERENCES interventions(id) ON DELETE CASCADE,
  moment          TEXT NOT NULL CHECK (moment IN ('avant', 'apres')),
  cle_r2          TEXT NOT NULL,
  cree_le         INTEGER NOT NULL
);
CREATE INDEX idx_photos_iv ON photos(intervention_id);

-- Catégories métier (structure, pas des données : modifiables dans l'application)
INSERT INTO categories (id, emoji, nom, couleur, rang) VALUES
  ('bat', '🏢', 'Bâtiments communaux', '#5B6B8C', 1),
  ('esp', '🌳', 'Espaces verts', '#2E7D32', 2),
  ('voi', '🚧', 'Voirie et signalisation', '#C77700', 3),
  ('evt', '🎪', 'Événements et manifestations', '#7B4FA0', 4),
  ('mat', '🔧', 'Entretien du matériel', '#6D5D4B', 5),
  ('pro', '🧹', 'Propreté et nettoyage', '#00838F', 6),
  ('ecl', '💡', 'Éclairage et installations électriques', '#B08900', 7),
  ('plo', '💧', 'Plomberie et sanitaires', '#1F5FA8', 8),
  ('man', '📦', 'Manutention et logistique', '#8D5A3B', 9),
  ('div', '📋', 'Divers', '#607D8B', 10);

-- L'équipe. Aucun mot de passe : chacun le choisit à sa première connexion
-- (voir « Première connexion » dans le README).
INSERT INTO agents (id, nom, identifiant, role, actif, mdp_a_changer, cree_le) VALUES
  ('a1', 'Jean-Claude', 'jeanclaude', 'responsable', 1, 1, unixepoch()),
  ('a2', 'Nicolas',     'nicolas',    'agent',       1, 1, unixepoch()),
  ('a3', 'Kevin',       'kevin',      'agent',       1, 1, unixepoch()),
  ('a4', 'Marco',       'marco',      'agent',       1, 1, unixepoch()),
  ('a5', 'Loïc',        'loic',       'agent',       1, 1, unixepoch()),
  ('a6', 'Sophie',      'sophie',     'agent',       1, 1, unixepoch()),
  ('a7', 'Arthur',      'arthur',     'agent',       1, 1, unixepoch());
