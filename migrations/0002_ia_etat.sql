-- Mémoire des quotas d'IA.
--
-- Quand un fournisseur répond « quota atteint », on note jusqu'à quand il est
-- hors service : les dictées suivantes passent directement au suivant, sans
-- attendre un nouvel échec. Le compteur journalier sert à anticiper les
-- plafonds connus (Groq : ~1 000 appels/jour) avant de se faire refuser.

CREATE TABLE ia_etat (
  fournisseur   TEXT PRIMARY KEY,          -- groq, gemini, claude
  indisponible_jusqu_a INTEGER NOT NULL DEFAULT 0, -- horodatage unix
  motif         TEXT NOT NULL DEFAULT '',  -- quota_minute, quota_jour, panne
  dernier_echec TEXT NOT NULL DEFAULT '',
  maj_le        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE ia_compteur (
  fournisseur   TEXT NOT NULL,
  jour          TEXT NOT NULL,             -- AAAA-MM-JJ (UTC)
  appels        INTEGER NOT NULL DEFAULT 0,
  reussites     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (fournisseur, jour)
);
