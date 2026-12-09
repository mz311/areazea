-- Le prénom exact est Nicola, pas Nicolas. Pour les installations déjà en
-- service : on corrige le nom et l'identifiant de connexion, sans toucher au
-- mot de passe déjà choisi ni aux fiches, qui sont liées par l'identifiant
-- interne « a2 ».
UPDATE agents SET nom = 'Nicola', identifiant = 'nicola'
 WHERE id = 'a2' AND identifiant = 'nicolas';
