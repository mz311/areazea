/**
 * Les icônes de l'application : un seul trait, une seule épaisseur, dessinées
 * sur une grille de 24. Elles prennent la couleur du texte qui les entoure.
 *
 * Remplacent les émojis, qui changent d'allure d'un téléphone à l'autre et
 * donnent à l'outil un air de jouet.
 */

const TRACES = {
  /* --- Navigation ------------------------------------------------- */
  accueil: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v10.5a1 1 0 0 0 1 1H10v-6h4v6h3.5a1 1 0 0 0 1-1V9"/>',
  historique: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 4v4.5H8"/><path d="M12 7.5V12l3 2"/>',
  agenda: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/>',
  plus: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  micro: '<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5v4"/>',
  clavier: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>',

  /* --- Actions ---------------------------------------------------- */
  ajout: '<path d="M12 5v14M5 12h14"/>',
  fermer: '<path d="M6 6l12 12M18 6 6 18"/>',
  retour: '<path d="M15 5.5 8.5 12l6.5 6.5"/>',
  suite: '<path d="M9 5.5 15.5 12 9 18.5"/>',
  coche: '<path d="M5 12.5 9.5 17 19 7"/>',
  crayon: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M14.5 7.5l2 2"/>',
  poubelle: '<path d="M4 7h16M9.5 7V4.5h5V7"/><path d="M6.5 7l1 13h9l1-13"/><path d="M10 11v5.5M14 11v5.5"/>',
  recherche: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.8-4.8"/>',
  filtre: '<path d="M4 5.5h16M7 12h10M10 18.5h4"/>',
  telecharger: '<path d="M12 4v11M7 10.5l5 5 5-5"/><path d="M4.5 20h15"/>',
  imprimer: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/>',
  synchro: '<path d="M20 11a8 8 0 0 0-14.3-4.6L4 8"/><path d="M4 3.5V8h4.5"/><path d="M4 13a8 8 0 0 0 14.3 4.6L20 16"/><path d="M20 20.5V16h-4.5"/>',
  envoyer: '<path d="M21 3 10 14"/><path d="M21 3l-6.5 18-4.5-7-7-4.5z"/>',
  ecouter: '<path d="M4 9.5v5h3.5L13 19V5L7.5 9.5z"/><path d="M16.5 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>',
  photo: '<path d="M3.5 8.5a2 2 0 0 1 2-2h2l1.8-2.5h5.4l1.8 2.5h2a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.6"/>',
  sortir: '<path d="M14.5 4H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3.5"/><path d="M10 16.5 14.5 12 10 7.5"/><path d="M14.5 12H3.5"/>',
  cle: '<circle cx="8" cy="15.5" r="4.5"/><path d="M11.2 12.3 20 3.5M16.5 7l3 3M14 9.5l2 2"/>',

  /* --- Informations ----------------------------------------------- */
  lieu: '<path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  horloge: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  equipe: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M15.5 4.6a3.5 3.5 0 0 1 0 6.8M17.5 14a6.5 6.5 0 0 1 4 6"/>',
  personne: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  stats: '<path d="M3.5 20.5h17"/><path d="M6.5 20.5V12M11 20.5V5.5M15.5 20.5v-6M20 20.5V9"/>',
  etiquette: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1 1 0 0 1 0 1.4l-7.3 7.3a1 1 0 0 1-1.4 0z"/><circle cx="8" cy="8" r="1.5"/>',
  reglages: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  alerte: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.2h.01"/>',
  cloche: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.8 2H4.2z"/><path d="M10 21h4"/>',
  courrier: '<path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5"/><path d="M5.8 5h12.4l2.3 8.5v5.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-5.5z"/>',
  bilan: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.8 2.8L16.3 9.5"/>',
  feuille: '<path d="M5 19c0-8.5 5.5-14 15-14 0 9.5-5.5 15-14 15z"/><path d="M5 19l7.5-7.5"/>',
  hors_ligne: '<path d="M3 3l18 18"/><path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 4-2.6M19 13a10 10 0 0 0-2.4-1.8M2 9.5a15 15 0 0 1 4.5-2.9M22 9.5A15 15 0 0 0 10.5 5"/><path d="M12 20h.01"/>',
  attente: '<path d="M6.5 3.5h11M6.5 20.5h11"/><path d="M8 3.5c0 4.5 4 5.5 4 8.5s-4 4-4 8.5M16 3.5c0 4.5-4 5.5-4 8.5s4 4 4 8.5"/><path d="M9.5 18.5h5"/>',
  materiel: '<path d="M14.7 6.3a4 4 0 0 0-5.3 5.3L4 17l3 3 5.4-5.4a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.6-.4-.4-2.6z"/>',
  ia: '<path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  telephone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',

  /* --- Les catégories du métier ----------------------------------- */
  // Espaces verts : un arbre
  esp: '<path d="M12 21.5V15"/><path d="M12 3a5 5 0 0 0-4.7 6.7A4.3 4.3 0 0 0 8.5 18h7a4.3 4.3 0 0 0 1.2-8.3A5 5 0 0 0 12 3z"/><path d="M12 15l-2.5-2.5M12 13.5l2-2"/>',
  // Bâtiments communaux : la mairie, son fronton et ses colonnes
  bat: '<path d="M3 9.5 12 4l9 5.5z"/><path d="M5 9.5V18M9.7 9.5V18M14.3 9.5V18M19 9.5V18"/><path d="M3 21h18M4 18h16"/>',
  // Voirie : le cône de chantier
  voi: '<path d="M9.8 4h4.4l4.6 15H5.2z"/><path d="M8 11h8M6.6 15.5h10.8"/><path d="M3 19h18"/>',
  // Eau et réseaux : la goutte
  eau: '<path d="M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3z"/><path d="M9 14.5a3 3 0 0 0 3 3"/>',
  // Événements : le chapiteau et son fanion
  evt: '<path d="M12 6V2.5l3 1.2-3 1.3"/><path d="M3 19 12 6l9 13z"/><path d="M12 6v13M9.5 19l2.5-5 2.5 5"/>',
  // Véhicules et matériel : le tracteur
  veh: '<circle cx="7" cy="16" r="3.5"/><circle cx="18" cy="17" r="2.5"/><path d="M4 12.5V6.5h6.5l2 6h7v3.5"/><path d="M10.5 12.5h2M12.5 6.5h2.5"/>',
  // Propreté : le balai
  pro: '<path d="M18.5 3 12 14.5"/><path d="M4.5 14.5h15v3h-15z"/><path d="M6.5 17.5V21M10 17.5V21M14 17.5V21M17.5 17.5V21"/>',
  // Écoles : le toit et l'horloge du préau
  eco: '<path d="M4 20.5V10l8-5.5 8 5.5v10.5"/><path d="M2.5 20.5h19"/><circle cx="12" cy="11" r="2.2"/><path d="M10 20.5V16h4v4.5"/>',
  // Éclairage et électricité : l'ampoule
  ecl: '<path d="M9.5 17.5h5M10.3 20.5h3.4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2v1.6h5v-1.6c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/><path d="M10.5 10.5 12 12l1.5-1.5"/>',
  // Manutention et logistique : le carton
  man: '<path d="M12 3 20.5 7.5v9L12 21l-8.5-4.5v-9z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/><path d="M7.8 5.3l8.4 4.5v3"/>',
  // Cimetière : la stèle
  cim: '<path d="M7 20.5V9a5 5 0 0 1 10 0v11.5"/><path d="M4 20.5h16"/><path d="M12 9v6M9.8 11h4.4"/>',
  // Divers : la planchette à pince
  div: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4"/><path d="M8.5 10h7M8.5 13.5h7M8.5 17h4"/>',
};

/** Icône en ligne. `taille` en pixels ; la couleur suit le texte. */
export function icone(nom, taille = 22, classe = "") {
  const trace = TRACES[nom] || TRACES.etiquette;
  return `<svg class="ico-svg ${classe}" width="${taille}" height="${taille}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${trace}</svg>`;
}

/**
 * Icône d'une catégorie : celle que le responsable a choisie, sinon celle des
 * dix catégories d'origine, sinon une icône reconnue au nom, sinon l'étiquette.
 */
const PAR_MOT = [
  [/vert|jardin|parc|arbre|tonte|fleur/i, "esp"],
  [/b[aâ]timent|mairie|salle|local/i, "bat"],
  [/voirie|route|rue|chauss|signal/i, "voi"],
  [/[ée]clairage|[ée]lectri|lumi[eè]re|lampadaire/i, "ecl"],
  [/eau|r[ée]seau|assainiss|plomb|sanitaire/i, "eau"],
  [/[ée]v[ée]nement|f[eê]te|manifest|march[ée]/i, "evt"],
  [/manutention|logistique|transport|d[ée]m[ée]nag|livraison/i, "man"],
  [/v[ée]hicule|engin|garage|tracteur/i, "veh"],
  [/mat[ée]riel|outil|atelier|m[ée]canique/i, "materiel"],
  [/propret|nettoy|d[ée]chet|poubelle/i, "pro"],
  [/[ée]cole|cantine|cr[eè]che|p[ée]riscol/i, "eco"],
  [/cimeti/i, "cim"],
];

/** Les dix catégories créées à l'installation (migrations/0001_init.sql). */
const PAR_ID = {
  bat: "bat", esp: "esp", voi: "voi", evt: "evt", mat: "materiel",
  pro: "pro", ecl: "ecl", plo: "eau", man: "man", div: "div",
};

/**
 * Icônes qu'on peut choisir pour une catégorie. Le choix est rangé dans le
 * champ « emoji » de la catégorie sous la forme « ico:code » (8 caractères
 * au plus, la limite du serveur).
 */
export const CHOIX_ICONES_CATEGORIE = {
  esp: "esp", bat: "bat", voi: "voi", ecl: "ecl", eau: "eau", evt: "evt", mat: "materiel",
  pro: "pro", man: "man", veh: "veh", eco: "eco", cim: "cim", div: "div", eti: "etiquette",
};

export function iconeCategorie(cat) {
  if (!cat) return "etiquette";
  const choisie = /^ico:(\w+)$/.exec(cat.emoji || "");
  if (choisie && CHOIX_ICONES_CATEGORIE[choisie[1]]) return CHOIX_ICONES_CATEGORIE[choisie[1]];
  if (PAR_ID[cat.id]) return PAR_ID[cat.id];
  const trouve = PAR_MOT.find(([motif]) => motif.test(cat.nom || ""));
  return trouve ? trouve[1] : "etiquette";
}

/** Le code « ico:… » de l'icône affichée aujourd'hui pour une catégorie. */
export function codeIconeCategorie(cat) {
  const nom = iconeCategorie(cat);
  const code = Object.keys(CHOIX_ICONES_CATEGORIE).find((k) => CHOIX_ICONES_CATEGORIE[k] === nom) || "eti";
  return "ico:" + code;
}

export const icones = Object.keys(TRACES);
