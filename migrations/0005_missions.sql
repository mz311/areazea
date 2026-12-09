-- Quand et par qui chaque agent a été mis sur une intervention. C'est ce qui
-- permet de prévenir son téléphone dès qu'on lui confie une mission, une seule
-- fois par mission. Les affectations déjà en place restent sans date : elles ne
-- seront pas annoncées comme nouvelles.
ALTER TABLE affectations ADD COLUMN affecte_le INTEGER;
ALTER TABLE affectations ADD COLUMN affecte_par TEXT;
CREATE INDEX IF NOT EXISTS idx_aff_recentes ON affectations (agent_id, affecte_le);
