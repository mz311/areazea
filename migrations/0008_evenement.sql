-- Un chantier groupé ou une manifestation : « Travaux du mercredi après-midi »,
-- « Fête de la musique »… Repris de l'organiseur tenu au tableur.
ALTER TABLE interventions ADD COLUMN evenement TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_interventions_evenement ON interventions (evenement);
