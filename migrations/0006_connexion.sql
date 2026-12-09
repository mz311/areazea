-- Connexion par profil.

-- « Rester connecté » : une session longue, prolongée à chaque usage. Sans,
-- elle s'arrête au bout de quelques heures (téléphone prêté, ordinateur commun).
ALTER TABLE sessions ADD COLUMN longue INTEGER NOT NULL DEFAULT 1;

-- Essais ratés : au bout de 5 en un quart d'heure sur un même profil, il faut
-- attendre. Personne ne peut deviner le mot de passe d'un autre en essayant.
CREATE TABLE IF NOT EXISTS essais_connexion (
  identifiant TEXT NOT NULL,
  essaye_le   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_essais_connexion ON essais_connexion (identifiant, essaye_le);
