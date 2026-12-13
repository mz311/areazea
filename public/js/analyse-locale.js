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
    : "Sans date";
export const formaterDateLongue = (s) =>
  s ? parseISO(s).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "Sans date";
export const initiales = (n) =>
  String(n || "?")
    .split(/[\s-]+/)
    .filter(Boolean)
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
/** « ZONE 4 - rue Jean Mermoz » → « rue Jean Mermoz ». */
export const libelleCourt = (l) => (l.includes(" - ") ? l.slice(l.indexOf(" - ") + 3) : l);

/** La rue de la liste de la commune qui correspond à ce nom, ou null. */
export function lieuDuService(nom, lieuxService = []) {
  const k = normaliser(nom);
  return lieuxService.find((l) => normaliser(l) === k || normaliser(libelleCourt(l)) === k) || null;
}

export function analyserLocalement(texte, fiche = {}, options = {}) {
  const { lieuxConnus = [], lieuxService = [], agents = [], moiId = null, categories = [] } = options;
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
  // Les semaines : « avant la semaine prochaine » = d'ici vendredi (ou aujourd'hui le week-end).
  const lundiCetteSemaine = ajouterJours(t, -((t.getDay() + 6) % 7));
  const weekEnd = t.getDay() === 0 || t.getDay() === 6;
  // Les mois : « fin du mois » = dernier jour ouvré, « le mois prochain » =
  // premier jour ouvré du mois suivant, « dans 2 mois » = même jour, 2 mois plus tard.
  // Jour ouvré : ni samedi, ni dimanche, ni 1er janvier.
  const ouvreApres = (d) => {
    while (d.getDay() === 0 || d.getDay() === 6 || (d.getMonth() === 0 && d.getDate() === 1)) d = ajouterJours(d, 1);
    return d;
  };
  const ouvreAvant = (d) => (d.getDay() === 6 ? ajouterJours(d, -1) : d.getDay() === 0 ? ajouterJours(d, -2) : d);
  const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12 };
  const dansMois = n.match(/\bdans (\d{1,2}|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze) mois\b/);
  if (/(avant|d ici) (le|la) (mois prochain|fin du mois)|fin du mois|fin de ce mois/.test(n))
    date = ouvreAvant(new Date(t.getFullYear(), t.getMonth() + 1, 0));
  else if (/\b(le |au |pour le |courant du |dans le )?mois (prochain|suivant)\b/.test(n))
    date = ouvreApres(new Date(t.getFullYear(), t.getMonth() + 1, 1));
  else if (dansMois) {
    const k = NOMBRES[dansMois[1]] || +dansMois[1];
    const jour = Math.min(t.getDate(), new Date(t.getFullYear(), t.getMonth() + k + 1, 0).getDate());
    date = ouvreApres(new Date(t.getFullYear(), t.getMonth() + k, jour));
  } else if (/avant (la|cette) semaine (prochaine|suivante)|avant lundi prochain/.test(n)) date = weekEnd ? t : ajouterJours(lundiCetteSemaine, 4);
  else if (/semaine (prochaine|suivante)/.test(n)) date = ajouterJours(lundiCetteSemaine, 7);
  else if (/\b(cette semaine|dans la semaine|d ici vendredi|d ici la fin de la semaine)\b/.test(n)) date = weekEnd ? t : ajouterJours(lundiCetteSemaine, 4);
  else if (/apres demain/.test(n)) date = ajouterJours(t, 2);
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

  /* Statut — d'après ce qui est dit, puis d'après le temps du verbe.
   *
   *   « j'ai tondu le stade »          → terminé
   *   « je suis en train de tondre »   → en cours
   *   « je fais un mur en placo »      → en cours (présent : c'est maintenant)
   *   « demain je dois tondre »        → à faire (futur, ou date à venir)
   *
   * Les mots explicites l'emportent toujours sur le temps du verbe, et une
   * date à venir l'emporte sur un présent : « lundi je refais le mur ».
   */
  const DIT_EN_COURS = /pas (encore )?(termine|fini)|en cours|on continue|a terminer|reste a faire|on reprendra|on finira|j ai commence|on a commence|je commence|j attaque|je suis dessus|je m en occupe/;
  const DIT_TERMINE = /termine|fini|acheve|c est fait|c est regle|c est bon|boucle/;
  const DIT_A_FAIRE = /a faire|il faut|il faudra|faudrait|prevoir|prevu|programme|a prevoir|on doit|je dois|je devrai|on devra|il faudrait|a planifier|au programme/;
  // « je vais tondre » = futur, mais « je vais bien » ou « ça va » non.
  const FUTUR_PROCHE = /\b(je vais|on va|nous allons|il va falloir)\s+\w+(er|ir|re|oir)\b/;
  const EN_TRAIN = /\ben train de\b/;
  const PASSE = /\b(j ai|on a|nous avons|j avais)\b/;
  // Présent de la première personne avec un verbe de métier : « je pose »,
  // « je refais », « on monte le chapiteau ».
  const PRESENT_METIER = new RegExp(
    "\\b(je|j|on|nous)\\s+(re)?(" + VERBES.map(([d_]) => d_).join("|") + ")\\w*",
  );
  // Les verbes de tous les jours, qui ne donnent pas de titre mais disent
  // qu'on est en train de le faire : « je fais un mur en placo ».
  const PRESENT_COURANT =
    /\b(je (re)?(fais|mets|monte|coule|creuse|construis|bricole|travaille|continue|termine|finis|avance|charge|decharge)|on (re)?(fait|met|coule|creuse|construit|bricole|travaille|continue|charge|decharge)|nous (faisons|mettons))\b/;
  const futurParLaDate = d.date && d.date > isoAujourdhui();

  if (EN_TRAIN.test(n) || DIT_EN_COURS.test(n)) d.statut = "en_cours";
  else if (DIT_TERMINE.test(n)) d.statut = "termine";
  else if (DIT_A_FAIRE.test(n) || FUTUR_PROCHE.test(n)) d.statut = "a_faire";
  else if (futurParLaDate) {
    // « demain, tonte du stade » : personne ne raconte au passé un jour à venir.
    d.statut = "a_faire";
    deduits.add("statut");
  } else if (PASSE.test(n)) {
    d.statut = "termine";
    deduits.add("statut");
  } else if (PRESENT_METIER.test(n) || PRESENT_COURANT.test(n)) {
    d.statut = "en_cours";
    deduits.add("statut");
  }

  /* Priorité
   *
   * Au-delà du mot « urgent », certaines situations le sont par nature : une
   * fuite, un câble à nu, un arbre en travers de la route, une vitre cassée
   * dans une école. L'application met urgent d'elle-même et le signale comme
   * déduit ; l'agent ou le responsable peut toujours le baisser d'un geste.
   */
  const DIT_URGENT = /urgent|urgence|en priorite|dangereux|danger|des que possible|au plus vite|risque|tout de suite|immediat/;
  const DIT_PAS_URGENT = /pas urgent|quand on aura le temps|pas presse|ca peut attendre|des qu on pourra|sans urgence|a l occasion/;
  // Les participes passés s'accordent (« cassée », « inondées ») : on accepte
  // la terminaison, sinon la règle rate une fois sur deux.
  const SITUATIONS_URGENTES = [
    /\bfuite/,                                      // eau, gaz, carburant
    /\b(gaz|monoxyde)\b/,
    /\b(cable|fil|prise|tableau electrique|compteur)\b.{0,30}\b(a nu|nus?|denude\w*|arrache\w*|coupe\w*|qui pend|hs)\b/,
    /\b(court circuit|electrocution|etincelle|depart de feu|incendie|fumee)/,
    /\barbre\b.{0,40}\b(tombe\w*|en travers|sur la route|sur la chaussee|couche\w*|deracine\w*)\b/,
    /\bbranche\w*\b.{0,40}\b(tombe\w*|en travers|menace\w*|prete\w* a tomber|sur la route)\b/,
    /\b(panneau|stop|feu tricolore|signalisation)\b.{0,40}\b(arrache\w*|tombe\w*|casse\w*|par terre|renverse\w*)\b/,
    /\b(route|chaussee|rue|trottoir|pont)\b.{0,40}\b(bloque\w*|barre\w*|effondre\w*|affaisse\w*|inonde\w*)\b/,
    /\b(nid de poule|trou)\b.{0,40}\b(dangereux|profond\w*|accident|moto|velo)\b/,
    /\b(vitre|vitrage|fenetre|porte|serrure|baie)\b.{0,30}\b(casse\w*|brise\w*|fracture\w*|force\w*|defonce\w*)\b/,
    /\b(ecole|creche|cantine|gymnase|mairie)\b.{0,40}\b(fuite|panne|casse\w*|inonde\w*|sans eau|sans electricite|sans chauffage)\b/,
    /\b(plus d eau|sans eau|sans chauffage|sans electricite|panne de chauffage|coupure d eau|plus de chauffage)\b/,
    /\b(verglas|plaque de glace|glissant)\b/,
    /\b(egout|canalisation|regard|avaloir|bouche d egout)\b.{0,30}\b(bouche\w*|deborde\w*|refoule\w*)\b/,
    /\b(animal mort|carcasse|nid de frelons|frelons asiatiques|essaim)\b/,
    /\b(degat des eaux|inondation|debordement|effondrement)\b/,
    /\b(est|sont) (inonde\w*|effondre\w*|bloque\w*|casse\w*|arrache\w*)\b/,
  ];


  if (DIT_PAS_URGENT.test(n)) d.priorite = "faible";
  else if (DIT_URGENT.test(n)) d.priorite = "urgent";
  else if (SITUATIONS_URGENTES.some((regle) => regle.test(n))) {
    d.priorite = "urgent";
    deduits.add("priorite");
  }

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
    // D'abord les rues de la commune (on les range dans leur zone), puis l'historique.
    const deService = [...lieuxService]
      .sort((a, b) => libelleCourt(b).length - libelleCourt(a).length)
      .find((l) => n.includes(" " + normaliser(libelleCourt(l)) + " "));
    const connu = deService || [...lieuxConnus].sort((a, b) => b.length - a.length).find((l) => n.includes(" " + normaliser(l) + " "));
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
    const deService = lieuDuService(lieu, lieuxService);
    const dejaVu = lieuxConnus.find((l) => normaliser(l) === normaliser(lieu));
    d.lieu = deService || dejaVu || majuscule(lieu);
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
      let objet = m[2].split(/\s+(?:et\s+j['’]ai|j['’]ai|on a|ce matin|cet après-midi|aujourd['’]hui|hier|de \d|à \d|depuis|pendant|ça a|c['’]est|le travail|(?:avant |pour |d['’]ici )?(?:le |la |la fin du |cette |dans )?(?:mois|semaine) (?:prochaine?|suivante?)|(?:d['’]ici |avant )?la fin du mois|cette semaine|dans (?:\d+|un|une|deux|trois|quatre|cinq|six) mois)\b|[,.;!?]/i)[0].trim();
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
  // Une fiche à faire peut rester sans date : on ne la réclame pas.
  else if (!d.date && d.statut !== "a_faire") question = "Quel jour a eu lieu l’intervention ?";
  else if (d.statut === "termine" && !d.dureeMin && !(d.heureDebut && d.heureFin)) question = "Combien de temps a duré l’intervention ?";
  else if (!d.statut) question = "Le travail est-il terminé, en cours ou à faire ?";

  return { fiche: d, deduits: [...deduits], question };
}

/** Une fiche est complète quand elle peut être enregistrée sans rien demander. */
export const ficheComplete = (f) => !!(f && f.titre && f.categorieId && (f.date || f.statut === "a_faire") && f.statut && f.lieu);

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
