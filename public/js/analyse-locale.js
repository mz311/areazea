/**
 * Analyse d'une dictée, entièrement sur le téléphone.
 *
 * Gratuite, illimitée, sans réseau et sans qu'aucune donnée ne sorte de
 * l'appareil. C'est le socle : elle passe toujours en premier, et le serveur
 * n'est sollicité (cascade d'IA) que si la fiche reste incomplète.
 */

export const STATUTS = { a_faire: "À faire", en_cours: "En cours", termine: "Terminé" };
export const PRIORITES = { faible: "Faible", normal: "Normale", urgent: "Urgente" };

export const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
export const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS_SIMPLES = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

/* --- Petits outils ------------------------------------------------ */

export const pad = (n) => String(n).padStart(2, "0");
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseISO = (s) => {
  const [a, m, j] = String(s).split("-").map(Number);
  return new Date(a, m - 1, j);
};
export const ajouterJours = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
export const aujourdhui = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
export const isoAujourdhui = () => iso(aujourdhui());
export const normaliser = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’']/g, " ")
    // Les traits d'union deviennent des espaces : « avant-hier »,
    // « après-midi » et « nid-de-poule » se disent des deux façons.
    .replace(/[-–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Vrai si le texte normalisé contient ce mot-clé en début de mot. */
export const contientMot = (texteNormalise, motCle) =>
  new RegExp("(^| )" + motCle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(texteNormalise);
export const majuscule = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
export const enMinutes = (t) => {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
export const ecartMinutes = (a, b) => {
  const x = enMinutes(a);
  const y = enMinutes(b);
  if (x == null || y == null) return null;
  let d = y - x;
  if (d < 0) d += 1440;
  return d;
};
export const formaterDuree = (m) => {
  if (m == null || m === "" || isNaN(m)) return "—";
  m = Math.round(+m);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? `${h} h${r ? " " + pad(r) : ""}` : `${r} min`;
};
export const formaterDate = (s) =>
  s
    ? parseISO(s).toLocaleDateString("fr-FR", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: parseISO(s).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
      })
    : "—";
export const formaterDateLongue = (s) =>
  s ? parseISO(s).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "—";
export const initiales = (n) =>
  String(n || "?")
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/* --- Vocabulaire du service technique ----------------------------- */

export const MOTS_CATEGORIES = {
  bat: ["porte", "fenetre", "serrure", "toiture", "toit", "plafond", "mur", "peinture", "peint", "batiment", "vitre", "carrelage", "plinthe", "volet", "menuiserie", "placo", "cloison"],
  esp: ["tondu", "tonte", "tondre", "haie", "taille", "taill", "pelouse", "gazon", "arbre", "elagu", "massif", "fleur", "plant", "desherb", "debroussaill", "arros", "feuilles", "espaces verts", "souffl"],
  voi: ["nid de poule", "nids de poule", "chaussee", "trottoir", "panneau", "signalisation", "marquage", "route", "voirie", "enrobe", "rebouch", "bitume", "potelet", "barriere", "deneig"],
  evt: ["podium", "chapiteau", "manifestation", "fete", "marche de noel", "ceremonie", "commemoration", "brocante", "barnum", "tables et chaises", "evenement", "concert", "festival", "11 novembre", "14 juillet", "kermesse"],
  mat: ["tondeuse", "vidange", "affut", "debroussailleuse", "tracteur", "vehicule", "camion", "entretien du materiel", "moteur", "pneu", "lame", "graiss"],
  pro: ["nettoy", "ramass", "dechet", "depot sauvage", "poubelle", "balay", "tag", "proprete", "corbeille", "souill"],
  ecl: ["ampoule", "eclairage", "lampadaire", "electri", "prise", "disjoncteur", "neon", "led", "illumination", "guirlande", "tableau electrique", "interrupteur", "projecteur"],
  plo: ["fuite", "robinet", "wc", "toilettes", "sanitaire", "plomberie", "evier", "lavabo", "chasse d eau", "debouch", "canalisation", "tuyau", "chauffe-eau", "chauffe eau"],
  man: ["demenag", "manutention", "transport", "livr", "charg", "mobilier", "carton", "deplace", "logistique"],
  div: [],
};

const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, quinze: 15, vingt: 20, trente: 30, quarante: 40 };

const VERBES = [
  ["tond", "Tonte"], ["repar", "Réparation"], ["nettoy", "Nettoyage"], ["taill", "Taille"], ["repein", "Peinture"],
  ["peint", "Peinture"], ["change", "Remplacement"], ["remplac", "Remplacement"], ["install", "Installation"],
  ["monte", "Montage"], ["demont", "Démontage"], ["debouch", "Débouchage"], ["ramass", "Ramassage"],
  ["desherb", "Désherbage"], ["plant", "Plantation"], ["livr", "Livraison"], ["prepar", "Préparation"],
  ["vide", "Vidage"], ["deneig", "Déneigement"], ["rebouch", "Rebouchage"], ["pose", "Pose"], ["fixe", "Fixation"],
  ["verifi", "Vérification"], ["control", "Contrôle"], ["entret", "Entretien"], ["elagu", "Élagage"],
  ["arros", "Arrosage"], ["balay", "Balayage"], ["souffl", "Soufflage"], ["transport", "Transport"],
  ["demenag", "Déménagement"], ["debroussaill", "Débroussaillage"], ["range", "Rangement"], ["sale", "Salage"],
  ["refai", "Réfection"], ["coup", "Coupe"], ["vidang", "Vidange"], ["sorti", "Sortie"], ["rentr", "Rentrée"],
  ["deplac", "Déplacement"], ["lav", "Lavage"], ["decap", "Décapage"], ["scell", "Scellement"], ["perc", "Perçage"],
  ["visse", "Vissage"], ["cloue", "Clouage"], ["affut", "Affûtage"], ["graiss", "Graissage"], ["remont", "Remontage"],
  ["enleve", "Enlèvement"], ["retire", "Retrait"], ["evacu", "Évacuation"], ["degag", "Dégagement"],
  ["securis", "Sécurisation"], ["balis", "Balisage"], ["cure", "Curage"], ["trait", "Traitement"],
  ["ferme", "Fermeture"], ["ouvre", "Ouverture"], ["bache", "Bâchage"], ["gravill", "Gravillonnage"],
  ["marqu", "Marquage"], ["soud", "Soudure"], ["isol", "Isolation"], ["cable", "Câblage"], ["branch", "Branchement"],
  ["regl", "Réglage"], ["compt", "Comptage"], ["distribu", "Distribution"], ["affich", "Affichage"],
  ["decor", "Décoration"], ["illumin", "Illumination"],
];

/** Lieux communaux fréquents, reconnus sans avoir été saisis une première fois. */
const LIEUX_TYPES = [
  "salle des fêtes", "terrain de football", "terrain de foot", "terrain de tennis", "plateau sportif",
  "salle de sport", "vestiaires", "stade", "école maternelle", "école élémentaire", "école primaire", "école",
  "mairie", "salle du conseil", "cimetière", "monument aux morts", "église", "presbytère", "gymnase", "cantine",
  "cuisine centrale", "crèche", "médiathèque", "bibliothèque", "salle polyvalente", "foyer rural", "ateliers",
  "atelier", "city stade", "city park", "skatepark", "aire de jeux", "halle", "parc", "square", "jardin public",
  "lavoir", "poste", "collège", "centre de loisirs", "maison des associations", "déchetterie",
  "station d’épuration", "château d’eau", "camping", "parking",
];

export const ficheVide = () => ({
  titre: null, categorieId: null, description: null, lieu: null, date: null,
  heureDebut: null, heureFin: null, dureeMin: null, agents: [], statut: null,
  priorite: "normal", materiel: null, observations: null,
});

const motEnNombre = (s) => {
  s = normaliser(s);
  if (/^\d+([.,]\d+)?$/.test(s)) return parseFloat(s.replace(",", "."));
  return NOMBRES[s] ?? null;
};

/**
 * Transforme ce qui a été dit en fiche d'intervention.
 *
 * @param texte   ce que l'agent vient de dire
 * @param fiche   la fiche en cours (corrections successives)
 * @param options { lieuxConnus, agents, moiId, categories }
 */
export function analyserLocalement(texte, fiche = {}, options = {}) {
  const { lieuxConnus = [], agents = [], moiId = null, categories = [] } = options;
  const d = { ...ficheVide(), ...fiche, agents: [...(fiche.agents || [])] };
  const deduits = new Set(fiche._deduits || []);
  const brut = " " + texte + " ";
  const n = " " + normaliser(texte).replace(/[,;.!?]/g, " , ") + " ";
  const correction =
    /^\s*(non|pardon|en fait|plutot|correction|je me suis trompe)/.test(normaliser(texte)) ||
    / ce n etait pas | c etait pas /.test(n);

  /* Date */
  const t = aujourdhui();
  let date = null;
  if (/apres demain/.test(n)) date = ajouterJours(t, 2);
  else if (/avant hier/.test(n)) date = ajouterJours(t, -2);
  else if (/\bhier\b/.test(n)) date = ajouterJours(t, -1);
  else if (/\bdemain\b/.test(n)) date = ajouterJours(t, 1);
  else if (/aujourd hui|ce matin|cet apres midi|ce midi|ce soir|tout a l heure/.test(n)) date = t;
  else {
    const m = n.match(/\b(\d{1,2}|1er|premier)\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(\d{4}))?/);
    if (m) {
      const mi = MOIS_SIMPLES.indexOf(m[2]);
      const jour = /1er|premier/.test(m[1]) ? 1 : +m[1];
      const an = m[3] ? +m[3] : t.getFullYear();
      let dd = new Date(an, mi, jour);
      if (!m[3] && dd - t > 90 * 864e5) dd = new Date(an - 1, mi, jour);
      date = dd;
    } else {
      const j = n.match(/\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b(\s+prochain)?/);
      if (j) {
        const cible = JOURS.indexOf(j[1]);
        if (j[2]) {
          let k = 1;
          while (ajouterJours(t, k).getDay() !== cible) k++;
          date = ajouterJours(t, k);
        } else {
          let k = 0;
          while (ajouterJours(t, -k).getDay() !== cible) k++;
          date = ajouterJours(t, -k);
        }
      }
    }
  }
  if (date) d.date = iso(date);

  /* Durée annoncée */
  let reste = n;
  const regleDuree = /(?:pendant|durant|dure|duree de|en tout|au total|environ|ca a pris|on a mis|j ai mis|mis)\s+(?:environ\s+)?(\d+(?:[.,]\d+)?|une|un|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s*(?:heures?|h)(?:\s*(?:et\s*)?(\d{1,2}|demie|quart))?(?:\s*min(?:utes?)?)?|(?:pendant|durant|environ|en tout)\s+(\d{1,3}|vingt|trente|quarante|quinze|dix)\s*min(?:utes?)?|(?:une?\s+)?demi[- ]heure/;
  const md = reste.match(regleDuree);
  if (md) {
    let minutes = null;
    if (/demi[- ]heure/.test(md[0]) && !md[1] && !md[3]) minutes = 30;
    else if (md[1]) {
      const h = motEnNombre(md[1]);
      let extra = 0;
      if (md[2] === "demie") extra = 30;
      else if (md[2] === "quart") extra = 15;
      else if (md[2]) extra = +md[2];
      minutes = Math.round(h * 60) + extra;
    } else if (md[3]) minutes = motEnNombre(md[3]);
    if (minutes) d.dureeMin = minutes;
    reste = reste.replace(md[0], " ");
  }
  /* Durées dites en langage de chantier */
  if (d.dureeMin == null) {
    if (/toute la matinee|la matinee entiere|toute ma matinee/.test(n)) {
      d.heureDebut = d.heureDebut || "08:00";
      d.heureFin = d.heureFin || "12:00";
    } else if (/tout l apres midi|l apres midi entier|tout mon apres midi/.test(n)) {
      d.heureDebut = d.heureDebut || "13:30";
      d.heureFin = d.heureFin || "17:00";
    } else if (/toute la journee|la journee entiere|toute ma journee/.test(n)) d.dureeMin = 420;
    else if (/trois quarts d heure/.test(n)) d.dureeMin = 45;
    else if (/un quart d heure|\bquart d heure\b/.test(n)) d.dureeMin = 15;
    else if (/une heure et demie|1 h 30|1h30/.test(n)) d.dureeMin = 90;
  }

  /* Horaires. « après-midi » et « avant midi » ne sont pas l'heure « midi » :
     sans ce nettoyage, « tout l'après-midi » donnait un début à 12 h. */
  reste = reste
    .replace(/\b(apres|avant) midi\b/g, " periode ")
    .replace(/tout(e)? (la|l|ma|mon) (matinee|journee|apres midi)\b/g, " periode ")
    .replace(/\b(la|l) (matinee|journee|apres midi) (entiere|entier)\b/g, " periode ");
  const heures = [];
  const regleHeure = /(\d{1,2})\s*(?:heures?|h|:)\s*(\d{2}|et demie|et quart|moins le quart)?|\b(midi|minuit)\b/g;
  let mh;
  while ((mh = regleHeure.exec(reste))) {
    let h;
    let mi = 0;
    if (mh[3]) h = mh[3] === "midi" ? 12 : 0;
    else {
      h = +mh[1];
      if (mh[2] === "et demie") mi = 30;
      else if (mh[2] === "et quart") mi = 15;
      else if (mh[2] === "moins le quart") {
        h -= 1;
        mi = 45;
      } else if (mh[2]) mi = +mh[2];
    }
    const apres = reste.slice(mh.index, mh.index + 40);
    if (/apres midi|du soir/.test(apres) && h < 12) h += 12;
    if (h > 23 || mi > 59) continue;
    const avant = reste.slice(Math.max(0, mh.index - 30), mh.index);
    heures.push({ v: `${pad(h)}:${pad(mi)}`, fin: /(fini|termine|jusqu|arrete)/.test(avant) });
  }
  if (heures.length >= 2) {
    d.heureDebut = heures[0].v;
    d.heureFin = heures[1].v;
  } else if (heures.length === 1) {
    if (heures[0].fin) d.heureFin = heures[0].v;
    else d.heureDebut = heures[0].v;
  }
  if (d.heureDebut && d.heureFin) d.dureeMin = ecartMinutes(d.heureDebut, d.heureFin);

  /* Statut */
  if (/pas (encore )?(termine|fini)|en cours|on continue|a terminer|reste a faire|on reprendra|on finira/.test(n)) d.statut = "en_cours";
  else if (/termine|fini|acheve|c est fait|c est regle|c est bon/.test(n)) d.statut = "termine";
  else if (/a faire|il faut|il faudra|faudrait|prevoir|prevu|programme|a prevoir|on doit|on va/.test(n)) d.statut = "a_faire";
  else if (!d.statut && /\b(j ai|on a|nous avons)\b/.test(n)) {
    d.statut = "termine";
    deduits.add("statut");
  }

  /* Priorité */
  if (/urgent|urgence|en priorite|dangereux|danger|des que possible|au plus vite|risque/.test(n)) d.priorite = "urgent";
  else if (/pas urgent|quand on aura le temps|pas presse|ca peut attendre|des qu on pourra/.test(n)) d.priorite = "faible";

  /* Matériel utilisé */
  if (!d.materiel) {
    const mm = brut.match(/\b(?:avec|à l[’']aide (?:de|du|des|d[’'])|en utilisant)\s+((?:la |le |les |l[’']|un |une |des |du |de la )?[^,.;!?]{3,45})/i);
    if (mm) {
      const mat = mm[1].trim().replace(/\s+(?:et\s+j[’']ai|puis|ensuite|ce matin|cet après-midi|aujourd[’']hui|hier)\b.*$/i, "").replace(/[ ,.]+$/, "");
      if (mat.length > 2 && !/^(lui|elle|eux|moi|nous|vous|ça|cela)/i.test(mat)) d.materiel = majuscule(mat);
    }
  }

  /* Observations */
  if (!d.observations) {
    const mo = brut.match(/\b(?:à noter(?: que)?|attention|problème|remarque|à prévoir|à revoir|à surveiller)\s*:?\s*([^.!?]{5,200})/i);
    if (mo) d.observations = majuscule(mo[1].trim());
  }

  /* Lieu — on privilégie l'orthographe déjà employée dans l'historique */
  const corr = brut.match(/pas\s+(?:à|au|aux|dans|sur)\s+(?:l['’]|la |le |les )?(.+?)[,.]?\s+(?:c['’]était|mais|plutôt|c['’]est)\s+(?:à|au|aux|dans|sur)\s+((?:l['’]|la |le |les )?[^,.!?]+)/i);
  let lieu = null;
  if (corr) lieu = corr[2];
  else {
    const connu = [...lieuxConnus]
      .sort((a, b) => b.length - a.length)
      .find((l) => n.includes(" " + normaliser(l) + " "));
    if (connu) lieu = connu;
    else {
      const voie = brut.match(/\b(rue|avenue|chemin|route|place|impasse|allée|boulevard|quai|parking)\s+[^,.!?]+?(?=\s+(?:et|pour|ce|on|j['’]ai|à\s+\d|de\s+\d)\b|[,.!?]|$)/i);
      if (voie) lieu = voie[0];
      else {
        const type = LIEUX_TYPES.find((p) => n.includes(normaliser(p)));
        if (type) lieu = majuscule(type);
      }
    }
  }
  if (lieu) {
    lieu = lieu.trim().replace(/^(l['’]|la |le |les )/i, "").replace(/[ ,.]+$/, "");
    const dejaVu = lieuxConnus.find((l) => normaliser(l) === normaliser(lieu));
    d.lieu = dejaVu || majuscule(lieu);
  }

  /* Catégorie */
  if (!correction || !d.categorieId) {
    let meilleure = null;
    let score = 0;
    for (const c of categories) {
      const mots = (MOTS_CATEGORIES[c.id] || []).concat(normaliser(c.nom).split(" ").filter((m) => m.length > 4));
      // Le mot-clé doit commencer un mot : sinon « autoportée » compterait
      // pour « porte », et la catégorie Bâtiments gagnerait une tonte.
      const s = mots.reduce((acc, k) => acc + (contientMot(n, k) ? 1 : 0), 0);
      if (s > score) {
        score = s;
        meilleure = c.id;
      }
    }
    if (meilleure) {
      d.categorieId = meilleure;
      deduits.add("categorieId");
    }
  }

  /* Agents cités, et celui qui parle */
  for (const a of agents) {
    const prenom = normaliser(a.nom).split(" ")[0];
    if (prenom.length > 2 && n.includes(" " + prenom + " ") && !d.agents.includes(a.id)) d.agents.push(a.id);
  }
  if (moiId && /\b(j ai|je |on a|nous avons|on |j etais)\b/.test(n) && !d.agents.includes(moiId)) d.agents.push(moiId);

  /* Titre */
  if (!d.titre || !correction) {
    const m = texte.match(/(?:j['’]ai|on a|nous avons|il faut|il faudra|faudrait|faut|prévoir de|on doit|on va|ils ont|il a)\s+(\S+)\s+(.+)/i);
    if (m) {
      const verbe = normaliser(m[1]);
      const nom = (VERBES.find(([debut]) => verbe.startsWith(debut)) || [])[1];
      let objet = m[2].split(/\s+(?:et\s+j['’]ai|j['’]ai|on a|ce matin|cet après-midi|aujourd['’]hui|hier|de \d|à \d|depuis|pendant|ça a|c['’]est|le travail)\b|[,.;!?]/i)[0].trim();
      objet = objet.replace(/^(le |la |les |l['’]|un |une |des |du |de la |de l['’])/i, (x) =>
        ({ "le ": "du ", "la ": "de la ", "les ": "des ", "l'": "de l’", "l’": "de l’", "un ": "d’un ", "une ": "d’une ", "des ": "de ", "du ": "du ", "de la ": "de la ", "de l'": "de l’", "de l’": "de l’" }[x.toLowerCase()] || x),
      );
      d.titre = nom ? (nom + " " + objet).trim().slice(0, 90) : majuscule((m[1] + " " + objet).trim()).slice(0, 90);
    } else if (!d.titre) {
      d.titre = majuscule(texte.replace(/^(aujourd['’]hui|hier|ce matin|cet après-midi|demain)\s*,?\s*/i, "").split(/[.!?]/)[0]).slice(0, 90);
    }
  }
  d.description = correction ? d.description || texte : d.description ? d.description + "\n" + texte : texte;

  /* La question la plus utile */
  let question = null;
  if (!d.lieu) question = "Où a eu lieu l’intervention ?";
  else if (!d.date) question = d.statut === "a_faire" ? "Pour quel jour faut-il la prévoir ?" : "Quel jour a eu lieu l’intervention ?";
  else if (d.statut === "termine" && !d.dureeMin && !(d.heureDebut && d.heureFin)) question = "Combien de temps a duré l’intervention ?";
  else if (!d.statut) question = "Le travail est-il terminé, en cours ou à faire ?";

  return { fiche: d, deduits: [...deduits], question };
}

/** Une fiche est complète quand elle peut être enregistrée sans rien demander. */
export const ficheComplete = (f) => !!(f && f.titre && f.categorieId && f.date && f.statut && f.lieu);

/** Nettoie une fiche venue d'une IA : on ne fait confiance à aucun champ. */
export function nettoyerFicheIA(brut, precedente, { agents = [], categories = [] } = {}) {
  const d = ficheVide();
  const dateOk = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const heureOk = (v) => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
  d.titre = String(brut.titre || "").trim() || precedente.titre || null;
  d.categorieId = categories.some((c) => c.id === brut.categorieId) ? brut.categorieId : precedente.categorieId || null;
  d.description = brut.description ? String(brut.description) : precedente.description || null;
  d.lieu = brut.lieu ? String(brut.lieu).trim() : precedente.lieu || null;
  d.date = dateOk(brut.date) ? brut.date : precedente.date || null;
  d.heureDebut = heureOk(brut.heureDebut) ? brut.heureDebut : null;
  d.heureFin = heureOk(brut.heureFin) ? brut.heureFin : null;
  d.dureeMin = Number.isFinite(+brut.dureeMin) && +brut.dureeMin > 0 ? Math.round(+brut.dureeMin) : null;
  if (d.heureDebut && d.heureFin) d.dureeMin = ecartMinutes(d.heureDebut, d.heureFin);
  d.statut = STATUTS[brut.statut] ? brut.statut : precedente.statut || null;
  d.priorite = PRIORITES[brut.priorite] ? brut.priorite : "normal";
  d.materiel = brut.materiel ? String(brut.materiel) : precedente.materiel || null;
  d.observations = brut.observations ? String(brut.observations) : precedente.observations || null;
  // Les noms n'étant pas envoyés aux IA, l'affectation reste celle d'ici.
  d.agents = [...(precedente.agents || [])];
  return d;
}
