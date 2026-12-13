/**
 * Interface de l'application.
 *
 * Écrans : accueil, historique, agenda, statistiques, équipe, plus.
 * Saisie vocale : micro du navigateur ou du clavier, analyse sur l'appareil,
 * puis cascade d'IA côté serveur seulement si la fiche reste incomplète.
 */

import {
  Etat, Reglages, analyserParServeur, appel, chargerCache, changerMotDePasse, compresser, connexion,
  creerAgent, creerIntervention, deconnexion, enAttente, enregistrerCategorie, envoyerPhoto, etatIA,
  listerProfils, modifierAgent, modifierIntervention, supprimerIntervention, supprimerPhoto, surveillerReseau,
  synchroniser, viderCache, viderFile,
} from "./donnees.js";
import {
  JOURS, MOIS, PRIORITES, STATUTS, ajouterJours, analyserLocalement, aujourdhui,
  ficheComplete, ficheVide, formaterDate, formaterDateLongue, initiales, iso,
  isoAujourdhui, majuscule, nettoyerFicheIA, normaliser, pad, parseISO,
} from "./analyse-locale.js";
import { messages as messagesAssistant, lireRappel } from "./assistant.js";
import { LIEUX } from "./lieux.js";
import { EVENEMENTS } from "./evenements.js";
import { CHOIX_ICONES_CATEGORIE, codeIconeCategorie, icone, iconeCategorie } from "./icones.js";
import {
  activerNotifications, desactiverNotifications, enregistrerServiceWorker, etatNotifications,
} from "./notifications-client.js";

/* ------------------------------------------------------------------ *
 * Outils d'affichage
 * ------------------------------------------------------------------ */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function message(texte, ms = 2600) {
  const r = $("#messages");
  // « ✓ » dans un message veut dire « c'est fait » : il devient une coche dessinée.
  const reussi = texte.includes("✓");
  const propre = texte.replace(/\s*✓\s*$/, "").replace(/\s*✓\s+/g, ". ");
  r.innerHTML = `<div class="message${reussi ? " reussi" : ""}">${reussi ? icone("coche", 18) : ""}<span>${esc(propre)}</span></div>`;
  clearTimeout(message.minuteur);
  message.minuteur = setTimeout(() => (r.innerHTML = ""), ms);
}

function demanderConfirmation(texte, libelle = "Confirmer", danger = true) {
  return new Promise((resoudre) => {
    const r = $("#dialogues");
    r.innerHTML = `<div class="dialogue-fond" role="dialog" aria-modal="true"><div class="dialogue">
      <p>${esc(texte)}</p>
      <div class="actes"><button class="btn" data-d="non">Annuler</button>
      <button class="btn ${danger ? "danger" : "primaire"}" data-d="oui">${esc(libelle)}</button></div></div></div>`;
    const fini = (v) => {
      r.innerHTML = "";
      resoudre(v);
    };
    $("[data-d=non]", r).onclick = () => fini(false);
    $("[data-d=oui]", r).onclick = () => fini(true);
    $("[data-d=oui]", r).focus();
  });
}

/** Demande une phrase, au clavier ou à la voix si le micro est disponible. */
function demanderTexte(question, exemple = "") {
  return new Promise((resoudre) => {
    const r = $("#dialogues");
    r.innerHTML = `<div class="dialogue-fond" role="dialog" aria-modal="true"><div class="dialogue">
      <p>${esc(question)}</p>
      <textarea id="saisieTexte" rows="3" placeholder="${esc(exemple)}"></textarea>
      <div class="actes"><button class="btn" data-d="non">Annuler</button>
      <button class="btn primaire" data-d="oui">Noter</button></div></div></div>`;
    const fini = (v) => {
      r.innerHTML = "";
      resoudre(v);
    };
    const champ = $("#saisieTexte", r);
    $("[data-d=non]", r).onclick = () => fini(null);
    $("[data-d=oui]", r).onclick = () => fini(champ.value.trim() || null);
    champ.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        fini(champ.value.trim() || null);
      }
    });
    champ.focus();
  });
}

function informer(titre, html) {
  const r = $("#dialogues");
  r.innerHTML = `<div class="dialogue-fond" role="dialog" aria-modal="true"><div class="dialogue">
    <h3>${esc(titre)}</h3>
    <div class="dialogue-texte">${html}</div>
    <div class="actes"><button class="btn primaire" data-d="ok">J’ai compris</button></div></div></div>`;
  $("[data-d=ok]", r).onclick = () => (r.innerHTML = "");
  $("[data-d=ok]", r).focus();
}

const fermerFeuille = () => ($("#feuilles").innerHTML = "");

/* ------------------------------------------------------------------ *
 * Accès à l'état
 * ------------------------------------------------------------------ */

const moi = () => Etat.moi || { id: null, nom: "?", role: "agent", estResponsable: false };
const estResponsable = () => !!moi().estResponsable;
const categorie = (id) =>
  Etat.categories.find((c) => c.id === id) || { id: "?", emoji: "", nom: "Sans catégorie", couleur: "#7A8580" };
/** La catégorie en petite tuile colorée, avec son icône de métier. */
const tuileCat = (c, taille = 40) =>
  `<span class="tuile-cat" style="--c:${esc(c.couleur || "#7A8580")};--t:${taille}px" aria-hidden="true">${icone(iconeCategorie(c), Math.round(taille * 0.56))}</span>`;
/** Lien de retour en tête d'un écran secondaire. */
const retour = (vue, libelle) =>
  `<button class="retour-vue" data-action="aller" data-vue="${vue}">${icone("retour", 20)}${libelle}</button>`;
const nomAgent = (id) => (Etat.agents.find((a) => a.id === id) || {}).nom || "Agent retiré";
const lieuxConnus = () =>
  [...new Set(Etat.interventions.map((i) => (i.lieu || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
/** Lieux proposés à la saisie : les rues de la commune, puis ceux déjà utilisés. */
const lieuxProposes = () => [...new Set([...LIEUX, ...lieuxConnus()])];

/** Les evenements de la liste, plus ceux que les agents ont tapes eux-memes. */
const evenementsConnus = () => [...new Set(vivantes().map((i) => i.evenement).filter(Boolean))].sort();
const evenementsProposes = () => [...new Set([...EVENEMENTS, ...evenementsConnus()])];
const peutModifier = (iv) => estResponsable() || iv.agents?.includes(moi().id) || iv.creePar === moi().id;
const vivantes = () => Etat.interventions.filter((i) => !i.supprimeLe);

/* ------------------------------------------------------------------ *
 * Réglages d'affichage
 * ------------------------------------------------------------------ */

function appliquerReglages() {
  const r = document.documentElement;
  const v = Reglages.valeurs;
  if (v.soleil) {
    r.setAttribute("data-contrast", "sun");
    r.setAttribute("data-theme", "light");
  } else {
    r.removeAttribute("data-contrast");
    if (v.theme === "auto") r.removeAttribute("data-theme");
    else r.setAttribute("data-theme", v.theme);
  }
  if (v.terrain) r.setAttribute("data-field", "on");
  else r.removeAttribute("data-field");
}

/* ------------------------------------------------------------------ *
 * Micro : dictée du navigateur, sinon micro du clavier
 * ------------------------------------------------------------------ */

const Reconnaissance = window.SpeechRecognition || window.webkitSpeechRecognition || null;

const Micro = {
  etat: "repos",
  cible: null,
  rec: null,
  arretParAgent: false,
  casse: false,
  auFini: null,
  disponible() {
    return !!Reconnaissance && !this.casse;
  },
  joindre(a, b) {
    a = (a || "").trim();
    b = (b || "").trim();
    return a && b ? a + " " + b : a || b;
  },
  demarrer(zone, auFini) {
    this.cible = zone;
    this.auFini = auFini;
    this.arretParAgent = false;
    if (!this.disponible()) return passerAuClavier();
    try {
      const rec = new Reconnaissance();
      this.rec = rec;
      rec.lang = "fr-FR";
      rec.interimResults = true;
      rec.continuous = true;
      const base = (zone?.value || "").trim();
      rec.onresult = (e) => {
        let t = "";
        for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
        if (this.cible) {
          this.cible.value = this.joindre(base, t);
          Voix.saisie = this.cible.value;
        }
      };
      let demarre = false;
      rec.onstart = rec.onaudiostart = () => (demarre = true);
      setTimeout(() => {
        if (!demarre && this.rec === rec) {
          try {
            rec.abort();
          } catch {
            /* déjà arrêté */
          }
          this.rec = null;
          this.casse = true;
          this.definirEtat("repos");
          passerAuClavier("Le micro ne répond pas ici. Utilisez le micro de votre clavier.");
        }
      }, 3500);
      rec.onerror = (e) => {
        if (["not-allowed", "service-not-allowed", "audio-capture"].includes(e.error)) {
          demarre = true;
          this.casse = true;
          passerAuClavier("Le micro est bloqué ici. Utilisez le micro de votre clavier.");
        } else if (e.error === "no-speech") message("Je n’ai rien entendu. Réessayez.");
        else if (e.error !== "aborted") message("Erreur du micro : " + e.error);
      };
      rec.onend = () => {
        this.rec = null;
        const parAgent = this.arretParAgent;
        this.definirEtat("repos");
        const suite = this.auFini;
        this.auFini = null;
        if (parAgent && suite) suite();
      };
      rec.start();
      this.definirEtat("ecoute");
    } catch {
      this.definirEtat("repos");
      message("Le micro n’a pas démarré.");
    }
  },
  arreter() {
    this.arretParAgent = true;
    if (this.rec) {
      try {
        this.rec.stop();
      } catch {
        this.definirEtat("repos");
      }
    } else this.definirEtat("repos");
  },
  definirEtat(e) {
    this.etat = e;
    $$("[data-micro]").forEach((b) => {
      const actif = e === "ecoute";
      b.classList.toggle("actif", actif);
      b.setAttribute("aria-label", actif ? "Arrêter l’écoute" : "Parler");
    });
    const t = $("#etatMicro");
    if (t) t.textContent = { repos: "Touchez pour parler", ecoute: "Je vous écoute… touchez pour terminer" }[e] || "";
  },
};

/**
 * iPhone et iPad : Safari sait transformer la voix en texte, mais il coupe au
 * bout d'une minute, redemande l'autorisation à chaque fois et se perd dès
 * qu'il y a du bruit — c'est-à-dire dehors, justement. Le micro du clavier
 * d'Apple, lui, marche toujours. On le propose donc d'emblée sur iPhone, et
 * l'agent peut revenir à l'autre dans Plus s'il le préfère.
 */
const estApple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function reglagesParDefautSelonAppareil() {
  if (estApple && Reglages.valeurs.dicteeClavier === false && !Reglages.valeurs.choixDictee) {
    Reglages.definir("dicteeClavier", true);
  }
}

function modeClavier() {
  return !!(Voix.clavier || Reglages.valeurs.dicteeClavier || !Micro.disponible());
}

function passerAuClavier(texte) {
  Voix.clavier = true;
  Reglages.definir("dicteeClavier", true);
  if (Voix.ouvert) {
    dessinerVoix();
    $("#zoneVoix")?.focus();
  }
  if (texte) message(texte, 4500);
}

function direAVoixHaute(texte) {
  try {
    if (!("speechSynthesis" in window)) return message("Lecture à voix haute indisponible ici.");
    const u = new SpeechSynthesisUtterance(texte);
    u.lang = "fr-FR";
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch {
    /* synthèse indisponible : sans conséquence */
  }
}

function demanderMicro() {
  if (!navigator.mediaDevices?.getUserMedia) return aideMicroBloque();
  navigator.mediaDevices
    .getUserMedia({ audio: true })
    .then((flux) => {
      flux.getTracks().forEach((t) => t.stop());
      Micro.casse = false;
      if (Micro.disponible()) {
        Voix.clavier = false;
        Reglages.definir("dicteeClavier", false);
        if (Voix.ouvert) dessinerVoix();
        else dessiner();
        message("Micro autorisé ✓ Touchez le micro jaune pour parler.", 4000);
      } else {
        informer("Micro autorisé", "<p style='margin:0'>Le micro fonctionne, mais ce navigateur ne sait pas transformer la voix en texte. Utilisez <b>Chrome</b> (Android) ou <b>Safari</b> (iPhone), ou la touche micro de votre clavier.</p>");
      }
    })
    .catch((e) => {
      if (e?.name === "NotFoundError") informer("Aucun micro détecté", "<p style='margin:0'>Le téléphone n’indique aucun micro. Vérifiez qu’aucune autre application ne l’utilise.</p>");
      else aideMicroBloque();
    });
}

function aideMicroBloque() {
  informer(
    "Le téléphone n’a pas donné accès au micro",
    `<p style="margin:0 0 10px"><b>Si vous avez touché « Refuser » :</b><br>
     iPhone : Réglages › Safari › Microphone › Autoriser.<br>
     Android : dans Chrome, touchez l’icône à gauche de l’adresse › Autorisations › Micro.</p>
     <p style="margin:0">En attendant, la touche ${icone("micro", 16, "en-ligne")} de votre clavier fonctionne toujours.</p>`,
  );
}

/* ------------------------------------------------------------------ *
 * Saisie vocale
 * ------------------------------------------------------------------ */

const Voix = { ouvert: false, fiche: null, deduits: [], question: null, historique: [], occupe: false, moteur: null, saisie: "", clavier: false, photos: { avant: [], apres: [] } };

function ouvrirVoix() {
  Object.assign(Voix, { ouvert: true, fiche: null, deduits: [], question: null, historique: [], occupe: false, moteur: null, saisie: "", photos: { avant: [], apres: [] } });
  dessinerVoix();
  if (modeClavier()) $("#zoneVoix")?.focus();
}

function fermerVoix() {
  if (Micro.etat !== "repos") Micro.arreter();
  Voix.ouvert = false;
  Micro.auFini = null;
  fermerFeuille();
}

/**
 * Analyse ce qui vient d'être dit : l'appareil d'abord (gratuit, illimité),
 * le serveur ensuite si la fiche reste incomplète et que l'IA est autorisée.
 */
async function analyser(texte) {
  texte = (texte || "").trim();
  if (!texte) return message("Dites ou tapez d’abord ce que vous avez fait.");
  Voix.occupe = true;
  Voix.saisie = "";
  dessinerVoix();

  const precedente = Voix.fiche || ficheVide();
  precedente._deduits = Voix.deduits;
  let resultat = analyserLocalement(texte, precedente, {
    lieuxConnus: lieuxConnus(),
    lieuxService: LIEUX,
    agents: Etat.agents,
    moiId: moi().id,
    categories: Etat.categories,
  });
  Voix.moteur = "appareil";

  if (!Reglages.valeurs.sansIA && Etat.enLigne && !ficheComplete(resultat.fiche)) {
    try {
      const r = await analyserParServeur(texte, precedente);
      if (r.fiche) {
        resultat = {
          fiche: nettoyerFicheIA(r.fiche, precedente, { agents: Etat.agents, categories: Etat.categories }),
          deduits: Array.isArray(r.fiche.deduits) ? r.fiche.deduits : [],
          question: r.fiche.question || null,
        };
        Voix.moteur = r.fournisseur || "ia";
      } else if (r.repriseLe) {
        Voix.moteur = "appareil";
      }
    } catch {
      /* l'analyse de l'appareil fait l'affaire */
    }
  }

  Voix.historique.push(texte);
  Voix.fiche = resultat.fiche;
  Voix.deduits = resultat.deduits || [];
  Voix.question = resultat.question;
  Voix.occupe = false;
  dessinerVoix();
  if (Voix.question && Reglages.valeurs.lireQuestions) direAVoixHaute(Voix.question);
}

function resumeFiche(f) {
  if (!f) return "";
  const p = [];
  if (f.titre) p.push(f.titre);
  if (f.categorieId) p.push("Catégorie : " + categorie(f.categorieId).nom);
  if (f.lieu) p.push("Lieu : " + f.lieu);
  if (f.date) p.push("Date : " + formaterDateLongue(f.date));
  if (f.heureDebut) p.push("Heure : " + f.heureDebut);
  if (f.agents?.length) p.push("Agents : " + f.agents.map(nomAgent).join(", "));
  if (f.statut) p.push("Statut : " + STATUTS[f.statut]);
  if (f.priorite === "urgent") p.push("Priorité urgente");
  if (f.materiel) p.push("Matériel : " + f.materiel);
  const manque = [];
  if (!f.titre) manque.push("le titre");
  if (!f.categorieId) manque.push("la catégorie");
  if (!f.lieu) manque.push("le lieu");
  if (!f.statut) manque.push("le statut");
  if (manque.length) p.push("Il manque encore " + manque.join(", "));
  return p.join(". ") + ".";
}

function noteMoteur() {
  const iaPossible = !Reglages.valeurs.sansIA && Etat.ia.some((f) => f.disponible);
  const analyse = Reglages.valeurs.sansIA
    ? "Analyse sur l’appareil uniquement (mode sans IA)"
    : iaPossible
      ? "Analyse sur l’appareil, IA en renfort si besoin"
      : "Analyse sur l’appareil (aucune IA disponible)";
  const micro = modeClavier() ? "micro du clavier" : "reconnaissance vocale du navigateur";
  return `${analyse} · Micro : ${micro}`;
}

function bandeauMode() {
  const ia = !Reglages.valeurs.sansIA && Etat.enLigne && Etat.ia.some((f) => f.disponible);
  return `<div class="bandeau discret ${ia ? "info" : ""}">
    ${icone(ia ? "ia" : "telephone", 20)}
    <span>${ia
      ? "<b>Analyse sur l’appareil.</b> L’IA n’est appelée qu’en renfort, si la fiche reste incomplète."
      : "<b>Analyse sur l’appareil.</b> Gratuite, illimitée, même sans réseau."}</span></div>`;
}

const boutonMicro = (grand, cible, suite) =>
  `<button class="${grand ? "micro-grand" : "micro-petit"}" data-micro data-action="micro" data-cible="${cible}" data-suite="${suite}" aria-label="Parler">${icone("micro", grand ? 54 : 24)}</button>`;

function ligneRelecture(cle, libelle, controle, manquant) {
  const deduit = Voix.deduits.includes(cle);
  return `<div class="relecture-ligne"><div class="k">${libelle}${
    manquant ? '<span class="drapeau manquant">manquant</span>' : deduit ? '<span class="drapeau deduit">déduit</span>' : ""
  }</div><div class="v">${controle}</div></div>`;
}

// Aperçu d'une photo pas encore envoyée (une adresse locale par photo, gardée).
const APERCUS = new WeakMap();
function apercuPhoto(blob) {
  if (!APERCUS.has(blob)) APERCUS.set(blob, URL.createObjectURL(blob));
  return APERCUS.get(blob);
}

function dessinerVoix() {
  if (!Voix.ouvert) return;
  const f = Voix.fiche;
  let corps = "";

  if (Voix.occupe) {
    corps = `<div class="occupe"><span class="tourne"></span>Je prépare la fiche…</div>`;
  } else if (!f && modeClavier()) {
    // Le micro du téléphone est utilisable mais pas encore autorisé : le grand
    // rond jaune sert directement à l'autoriser, au lieu d'un bouton en bas.
    const rondMicro = Micro.disponible()
      ? `<div class="scene-micro">
          <button class="micro-grand" data-action="autoriser-micro" aria-label="Autoriser le micro">${icone("micro", 54)}</button>
          <div class="etat-micro">Touchez pour activer le micro</div>
          <div class="aide-micro">Le téléphone vous demandera l’autorisation une seule fois. Sinon, utilisez le micro de votre clavier ci-dessous.</div>
        </div>`
      : "";
    corps = `${rondMicro}<ol class="guide">
        <li><span class="num">1</span>Touchez la zone verte ci-dessous</li>
        <li><span class="num">2</span>Touchez la touche ${icone("micro", 18, "en-ligne")} de votre clavier et racontez votre intervention</li>
        <li><span class="num">3</span>Touchez « Préparer la fiche »</li>
      </ol>
      <label class="sr" for="zoneVoix">Ce que vous avez fait</label>
      <textarea id="zoneVoix" class="zone-dictee" placeholder="Ex. Aujourd’hui j’ai tondu le stade de 8 h à 11 h 30, c’est terminé.">${esc(Voix.saisie)}</textarea>
      <p class="note">iPhone : la touche ${icone("micro", 15, "en-ligne")} est en bas à droite du clavier (sinon Réglages › Général › Clavier › Dictée). Android : en haut à droite.</p>
      <button class="btn primaire bloc" data-action="analyser">Préparer la fiche</button>
      <div class="exemple" style="margin-top:14px">Dites quoi, où, quand, combien de temps, et si c’est terminé. Vous vérifiez tout avant d’enregistrer.</div>
      <p class="moteur">${esc(noteMoteur())}</p>`;
  } else if (!f) {
    corps = `<div class="scene-micro">
        ${boutonMicro(true, "zoneVoix", "analyser")}
        <div class="etat-micro" id="etatMicro">Touchez pour parler</div>
        <div class="aide-micro">Racontez votre intervention comme à un collègue : quoi, où, quand, combien de temps, et si c’est terminé.</div>
      </div>
      <div class="exemple">Exemple : « Aujourd’hui, j’ai tondu le terrain de football et les espaces verts autour de la salle des fêtes. J’ai commencé à 8 h et terminé à 11 h 30. C’est terminé. »</div>
      <div class="champ"><label for="zoneVoix">Ce que vous avez dit</label>
        <textarea id="zoneVoix" placeholder="Le texte apparaît ici. Vous pouvez aussi l’écrire.">${esc(Voix.saisie)}</textarea></div>
      <button class="btn primaire bloc" data-action="analyser">Préparer la fiche</button>
      <p class="moteur">${esc(noteMoteur())}</p>
      <p style="text-align:center"><button class="lien" data-action="clavier-oui">Le micro ne marche pas ? Utiliser le micro du clavier</button>${estApple ? '<br><span class="note">Sur iPhone : touchez la zone de texte, puis le micro en bas à droite de votre clavier.</span>' : ""}</p>`;
  } else {
    const optCats =
      `<option value="">— choisir —</option>` +
      Etat.categories.map((c) => `<option value="${esc(c.id)}" ${f.categorieId === c.id ? "selected" : ""}>${esc(c.nom)}</option>`).join("");
    const optStatuts =
      `<option value="">— choisir —</option>` +
      Object.entries(STATUTS).map(([k, v]) => `<option value="${k}" ${f.statut === k ? "selected" : ""}>${v}</option>`).join("");
    const optPrios = Object.entries(PRIORITES).map(([k, v]) => `<option value="${k}" ${f.priorite === k ? "selected" : ""}>${v}</option>`).join("");
    const manque = [];
    if (!f.titre) manque.push("titre");
    if (!f.categorieId) manque.push("catégorie");
    if (!f.statut) manque.push("statut");

    corps = `
      ${Voix.question
        ? `<div class="question"><div class="rond" aria-hidden="true">?</div><p>${esc(Voix.question)}</p>
           <button class="btn-icone" data-action="dire-question" aria-label="Lire la question">${icone("ecouter", 22)}</button></div>`
        : `<div class="question ok"><div class="rond" aria-hidden="true">${icone("coche", 20)}</div><p>Vérifiez la fiche, puis enregistrez.</p></div>`}
      <div class="reponse">
        ${modeClavier() ? "" : boutonMicro(false, "zoneVoix", "analyser")}
        <textarea id="zoneVoix" placeholder="Répondez ou corrigez : « Non, c’était à la mairie »">${esc(Voix.saisie)}</textarea>
        <button class="btn primaire petit" data-action="analyser">Envoyer</button>
      </div>
      ${modeClavier()
        ? `<p class="note" style="margin-bottom:12px">Touchez la zone de texte, puis le micro de votre clavier pour répondre.</p>`
        : `<p class="etat-micro note" id="etatMicro" style="margin-bottom:12px">Touchez le micro pour répondre ou corriger</p>`}
      <div class="entete-section" style="align-items:center">
        <h3 style="font-size:17px">Fiche détectée</h3>
        <button class="btn petit" data-action="dire-fiche">${icone("ecouter", 18)}Relire</button>
      </div>
      <div class="relecture" id="formRelecture">
        ${ligneRelecture("titre", "Titre", `<input type="text" name="titre" value="${esc(f.titre || "")}">`, !f.titre)}
        ${ligneRelecture("categorieId", "Catégorie", `<select name="categorieId">${optCats}</select>`, !f.categorieId)}
        ${ligneRelecture("lieu", "Lieu", `<input type="text" name="lieu" list="listeLieux" value="${esc(f.lieu || "")}" placeholder="Non renseigné">`, !f.lieu)}
        ${ligneRelecture("date", "Date", `<input type="date" name="date" value="${esc(f.date || "")}"><span class="note">Facultative</span>`, false)}
        ${ligneRelecture("heureDebut", "Heure", `<input type="time" name="heureDebut" value="${esc(f.heureDebut || "")}">`, false)}
        ${ligneRelecture("statut", "Statut", `<select name="statut">${optStatuts}</select>`, !f.statut)}
        ${ligneRelecture("priorite", "Priorité", `<select name="priorite">${optPrios}</select>`, false)}
        ${ligneRelecture("agents", "Agents", f.agents?.length ? esc(f.agents.map(nomAgent).join(", ")) : '<span class="note">Vous</span>', false)}
        ${f.materiel ? ligneRelecture("materiel", "Matériel", `<input type="text" name="materiel" value="${esc(f.materiel)}">`, false) : ""}
        ${ligneRelecture("description", "Description", `<span class="note">${esc(f.description || "—")}</span>`, false)}
      </div>
      ${manque.length ? `<p class="note">Il manque : <b>${esc(manque.join(", "))}</b>. Répondez à la voix ou complétez ci-dessus.</p>` : ""}
      <div class="photos-voix">${["avant", "apres"].map((m) => `<div><div class="k">Photos ${m === "avant" ? "avant" : "après"}</div><div class="photos">
        ${Voix.photos[m].map((blob, i) => `<div class="photo"><img src="${apercuPhoto(blob)}" alt="Photo ${i + 1}">
          <button type="button" data-action="voix-photo-retirer" data-moment="${m}" data-i="${i}" aria-label="Retirer la photo">${icone("fermer", 16)}</button></div>`).join("")}
        <label class="photo-ajout">${icone("photo", 26)}<span>Ajouter</span><input type="file" accept="image/*" capture="environment" multiple data-voix-photo="${m}"></label>
      </div></div>`).join("")}</div>
      ${Voix.historique.length
        ? `<details><summary class="note">Ce que vous avez dit (${Voix.historique.length})</summary>
           <ul class="note">${Voix.historique.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></details>`
        : ""}
      <p class="moteur">${esc(noteMoteur())}${Voix.moteur && Voix.moteur !== "appareil" ? ` · renfort : ${esc(Voix.moteur)}` : ""}</p>
      <datalist id="listeLieux">${lieuxProposes().map((l) => `<option value="${esc(l)}">`).join("")}</datalist>`;
  }

  const enregistrable = f && f.titre && f.categorieId && f.statut;
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true" aria-labelledby="titreVoix">
    <div class="feuille-tete">
      <button class="btn-icone" data-action="fermer-voix" aria-label="Fermer">${icone("fermer", 22)}</button>
      <h2 id="titreVoix">Raconter une intervention</h2>
      ${f ? `<button class="btn petit" data-action="voix-recommencer">Recommencer</button>` : ""}
    </div>
    <div class="feuille-corps">${Voix.occupe ? "" : bandeauMode()}${corps}</div>
    ${f && !Voix.occupe
      ? `<div class="feuille-pied">
          <button class="btn" data-action="voix-detail">Modifier en détail</button>
          <button class="btn" data-action="voix-suivante" ${enregistrable ? "" : "disabled"}>Enregistrer + suivante</button>
          <button class="btn primaire" data-action="voix-enregistrer" ${enregistrable ? "" : "disabled"}>Enregistrer</button>
        </div>`
      : ""}
  </div></div>`;

  Micro.definirEtat(Micro.etat);

  const formulaire = $("#formRelecture");
  if (formulaire) {
    formulaire.addEventListener("input", (e) => {
      const champ = e.target;
      if (!champ.name) return;
      Voix.fiche[champ.name] = champ.value || null;
      Voix.deduits = Voix.deduits.filter((x) => x !== champ.name);
      const v = Voix.fiche;
      const ok = !!(v.titre && v.categorieId && v.statut);
      $$('[data-action="voix-enregistrer"],[data-action="voix-suivante"]').forEach((b) => (b.disabled = !ok));
    });
  }
  const zone = $("#zoneVoix");
  if (zone) zone.addEventListener("input", () => (Voix.saisie = zone.value));
  $$("input[data-voix-photo]").forEach((entree) =>
    entree.addEventListener("change", async () => {
      for (const fichier of entree.files) {
        try {
          Voix.photos[entree.dataset.voixPhoto].push(await compresser(fichier));
        } catch (e) {
          message("Photo refusée : " + e.message, 4000);
        }
      }
      dessinerVoix();
    }),
  );
}

function ficheVersIntervention(f) {
  return {
    titre: f.titre || "",
    categorieId: f.categorieId || "div",
    description: f.description || "",
    lieu: f.lieu || "",
    // Sans date dite : « sans date », sauf un travail terminé, daté du jour.
    date: f.date || (f.statut === "termine" ? isoAujourdhui() : ""),
    heureDebut: f.heureDebut || "",
    // L'heure de fin et la duree ne sont plus demandees aux agents.
    heureFin: "",
    dureeMin: null,
    statut: f.statut || "a_faire",
    priorite: f.priorite || "normal",
    materiel: f.materiel || "",
    observations: f.observations || "",
    agents: f.agents?.length ? f.agents : [moi().id],
    source: "voix",
  };
}

/* ------------------------------------------------------------------ *
 * Formulaire d'intervention
 * ------------------------------------------------------------------ */

const Formulaire = { iv: null, nouvelle: true, photosEnAttente: { avant: [], apres: [] } };

function ouvrirFormulaire(iv, nouvelle) {
  Formulaire.iv = JSON.parse(JSON.stringify(iv));
  Formulaire.nouvelle = nouvelle;
  Formulaire.photosEnAttente = { avant: [], apres: [] };
  dessinerFormulaire();
}

const interventionVide = () => ({
  titre: "", categorieId: "", description: "", lieu: "", evenement: "", date: isoAujourdhui(), heureDebut: "", heureFin: "",
  dureeMin: null, statut: "a_faire", priorite: "normal", materiel: "", observations: "",
  agents: [moi().id], photos: [], source: "manuel",
});

function blocPhotos(moment, libelle) {
  const iv = Formulaire.iv;
  const posees = (iv.photos || []).filter((p) => p.moment === moment);
  const attente = Formulaire.photosEnAttente[moment];
  return `<fieldset><legend>${libelle}</legend><div class="photos">
    ${posees.map((p) => `<div class="photo"><img src="${esc(p.url)}" alt="${libelle}" data-action="agrandir" data-src="${esc(p.url)}">
      ${Formulaire.nouvelle ? "" : `<button type="button" data-action="photo-supprimer" data-id="${esc(p.id)}" aria-label="Retirer la photo">${icone("fermer", 16)}</button>`}</div>`).join("")}
    ${attente.map((_, i) => `<div class="photo" style="display:grid;place-items:center"><span class="note">en attente ${i + 1}</span></div>`).join("")}
    <label class="photo-ajout">${icone("photo", 26)}<span>Ajouter</span><input type="file" accept="image/*" capture="environment" multiple data-photo="${moment}"></label>
  </div>${Formulaire.nouvelle ? '<p class="note">Les photos seront envoyées après l’enregistrement.</p>' : ""}</fieldset>`;
}

function dessinerFormulaire() {
  const iv = Formulaire.iv;
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true" aria-labelledby="titreForm">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">${icone("fermer", 22)}</button>
      <h2 id="titreForm">${Formulaire.nouvelle ? "Nouvelle intervention" : "Modifier l’intervention"}</h2></div>
    <form class="feuille-corps" id="formIntervention" novalidate>
      <div class="champ"><label for="c_titre">Titre *</label>
        <input type="text" id="c_titre" name="titre" value="${esc(iv.titre)}" placeholder="Ex. Réparation de la porte de la classe 2" required></div>
      <fieldset><legend>Catégorie *</legend><div class="seg choix-cat">
        ${Etat.categories.map((c) => `<input type="radio" name="categorieId" id="cat_${esc(c.id)}" value="${esc(c.id)}" ${iv.categorieId === c.id ? "checked" : ""}>
          <label for="cat_${esc(c.id)}">${tuileCat(c, 30)}<span>${esc(c.nom)}</span></label>`).join("")}
      </div></fieldset>
      <div class="champ"><label for="c_lieu">Lieu ou bâtiment</label>
        <input type="text" id="c_lieu" name="lieu" list="listeLieux2" value="${esc(iv.lieu)}" placeholder="Ex. École Jean-Moulin">
        <datalist id="listeLieux2">${lieuxProposes().map((l) => `<option value="${esc(l)}">`).join("")}</datalist></div>
      <div class="champ"><label for="c_evt">Évènement</label>
        <input type="text" id="c_evt" name="evenement" list="listeEvenements" value="${esc(iv.evenement || "")}" placeholder="Ex. Travaux du mercredi après-midi">
        <datalist id="listeEvenements">${evenementsProposes().map((e) => `<option value="${esc(e)}">`).join("")}</datalist>
        <span class="aide">Pour regrouper les tâches d’un même chantier ou d’une manifestation.</span></div>
      <div class="champ"><label for="c_date">Date <span class="note">(facultative)</span></label><input type="date" id="c_date" name="date" value="${esc(iv.date)}"></div>
      <div class="champ"><label for="c_hd">Heure</label><input type="time" id="c_hd" name="heureDebut" value="${esc(iv.heureDebut)}">
        <span class="aide">L’heure à laquelle l’intervention est prévue. Elle apparaît dans la notification.</span></div>
      <fieldset><legend>Statut</legend><div class="seg">
        ${Object.entries(STATUTS).map(([k, v]) => `<input type="radio" name="statut" id="st_${k}" value="${k}" ${iv.statut === k ? "checked" : ""}>
          <label for="st_${k}"><span class="point ${k}"></span>${v}</label>`).join("")}
      </div></fieldset>
      <fieldset><legend>Priorité</legend><div class="seg">
        ${Object.entries(PRIORITES).map(([k, v]) => `<input type="radio" name="priorite" id="pr_${k}" value="${k}" ${iv.priorite === k ? "checked" : ""}>
          <label for="pr_${k}">${v}</label>`).join("")}
      </div></fieldset>
      <fieldset><legend>Agents</legend><div class="jetons">
        ${Etat.agents.filter((a) => a.actif || iv.agents?.includes(a.id)).map((a) => `
          <input type="checkbox" name="agents" id="ag_${esc(a.id)}" value="${esc(a.id)}" ${iv.agents?.includes(a.id) ? "checked" : ""}>
          <label for="ag_${esc(a.id)}">${esc(a.nom)}</label>`).join("")}
      </div>${estResponsable() ? "" : '<p class="note">Seul le responsable affecte les autres agents.</p>'}</fieldset>
      <div class="champ"><label for="c_desc">Description détaillée</label><textarea id="c_desc" name="description">${esc(iv.description)}</textarea></div>
      <div class="champ"><label for="c_mat">Matériel utilisé</label><input type="text" id="c_mat" name="materiel" value="${esc(iv.materiel)}" placeholder="Facultatif"></div>
      <div class="champ"><label for="c_obs">Observations</label><textarea id="c_obs" name="observations" placeholder="Facultatif">${esc(iv.observations)}</textarea></div>
      ${blocPhotos("avant", "Photos avant")}
      ${blocPhotos("apres", "Photos après")}
    </form>
    <div class="feuille-pied"><button class="btn" data-action="fermer-feuille">Annuler</button>
      <button class="btn primaire" data-action="enregistrer-formulaire">Enregistrer</button></div>
  </div></div>`;

  const f = $("#formIntervention");
  f.addEventListener("submit", (e) => e.preventDefault());
  $$("input[data-photo]").forEach((entree) =>
    entree.addEventListener("change", async () => {
      const moment = entree.dataset.photo;
      lireFormulaire();
      for (const fichier of entree.files) {
        try {
          const petite = await compresser(fichier);
          if (Formulaire.nouvelle) Formulaire.photosEnAttente[moment].push(petite);
          else {
            message("Envoi de la photo…");
            await envoyerPhoto(Formulaire.iv.id, moment, petite);
            const aJour = vivantes().find((i) => i.id === Formulaire.iv.id);
            Formulaire.iv.photos = aJour?.photos || Formulaire.iv.photos;
            message("Photo ajoutée ✓");
          }
        } catch (e) {
          message(e.reseau ? "Photo impossible hors ligne : réessayez avec du réseau." : "Photo refusée : " + e.message, 4000);
        }
      }
      dessinerFormulaire();
    }),
  );
}

function lireFormulaire() {
  const f = $("#formIntervention");
  if (!f) return;
  const iv = Formulaire.iv;
  iv.titre = f.titre.value.trim();
  iv.categorieId = (f.querySelector("[name=categorieId]:checked") || {}).value || "";
  iv.lieu = f.lieu.value.trim();
  iv.evenement = f.evenement.value.trim();
  iv.date = f.date.value;
  iv.heureDebut = f.heureDebut.value;
  iv.statut = (f.querySelector("[name=statut]:checked") || {}).value || "a_faire";
  iv.priorite = (f.querySelector("[name=priorite]:checked") || {}).value || "normal";
  iv.agents = $$("[name=agents]:checked", f).map((x) => x.value);
  iv.description = f.description.value;
  iv.materiel = f.materiel.value;
  iv.observations = f.observations.value;
}

async function enregistrerFormulaire() {
  lireFormulaire();
  const iv = Formulaire.iv;
  if (!iv.titre) return message("Indiquez un titre.");
  if (!iv.categorieId) return message("Choisissez une catégorie.");
  if (!iv.agents.length) iv.agents = [moi().id];
  const champs = {
    titre: iv.titre, categorieId: iv.categorieId, description: iv.description, lieu: iv.lieu, date: iv.date,
    evenement: iv.evenement,
    heureDebut: iv.heureDebut, heureFin: iv.heureFin, dureeMin: iv.dureeMin, statut: iv.statut,
    priorite: iv.priorite, materiel: iv.materiel, observations: iv.observations, agents: iv.agents,
    source: iv.source || "manuel",
  };
  try {
    if (Formulaire.nouvelle) {
      const creee = await creerIntervention(champs);
      // Les photos prises avant l'enregistrement partent maintenant.
      for (const moment of ["avant", "apres"]) {
        for (const blob of Formulaire.photosEnAttente[moment]) {
          await envoyerPhoto(creee.id, moment, blob).catch(() => message("Une photo n’a pas pu être envoyée.", 4000));
        }
      }
    } else {
      await modifierIntervention(iv.id, champs);
    }
  } catch (e) {
    return message(e.message || "Enregistrement impossible.", 4000);
  }
  fermerFeuille();
  message(enAttente() ? "Enregistré sur l’appareil — sera envoyé dès le retour du réseau." : Formulaire.nouvelle ? "Intervention enregistrée ✓" : "Modifications enregistrées ✓", 3500);
  dessiner();
  afficherReseau();
}

/* ------------------------------------------------------------------ *
 * Fiche détaillée
 * ------------------------------------------------------------------ */

function ouvrirDetail(id) {
  const iv = vivantes().find((x) => x.id === id);
  if (!iv) return;
  const c = categorie(iv.categorieId);
  const modifiable = peutModifier(iv);
  const ligne = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : "");
  const photos = (moment) => (iv.photos || []).filter((p) => p.moment === moment);
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true" aria-labelledby="titreDetail">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">${icone("fermer", 22)}</button><h2 id="titreDetail">Intervention</h2></div>
    <div class="feuille-corps">
      <div class="tete-detail">
        ${tuileCat(c, 52)}
        <div><p class="sur-titre">${esc(c.nom)}</p><h3>${esc(iv.titre)}</h3>
          <div class="etiquettes">${modifiable ? "" : `<span class="pastille ${iv.statut}">${STATUTS[iv.statut]}</span>`}
            ${iv.priorite === "urgent" ? `<span class="pastille urgent">${icone("alerte", 14)}Urgent</span>` : ""}
            ${iv.source === "voix" ? `<span class="pastille neutre">${icone("micro", 14)}Dictée</span>` : ""}
            ${iv.enAttente ? `<span class="pastille neutre">${icone("attente", 14)}À envoyer</span>` : ""}
          </div></div></div>
      ${modifiable
        ? `<div class="statut-rapide" role="group" aria-label="Changer le statut">
            ${Object.entries(STATUTS).map(([k, v]) => `<button class="${k}" aria-pressed="${iv.statut === k}" data-action="statut" data-id="${esc(iv.id)}" data-s="${k}">${v}</button>`).join("")}
           </div>`
        : ""}
      <dl class="dl">
        ${ligne("Date", esc(formaterDateLongue(iv.date)))}
        ${ligne("Évènement", iv.evenement ? esc(iv.evenement) : "")}
        ${ligne("Heure", iv.heureDebut ? esc(iv.heureDebut) : "")}
        ${ligne("Lieu", esc(iv.lieu))}
        ${ligne("Agents", esc((iv.agents || []).map(nomAgent).join(", ")))}
        ${ligne("Priorité", esc(PRIORITES[iv.priorite]))}
        ${ligne("Description", esc(iv.description))}
        ${ligne("Matériel", esc(iv.materiel))}
        ${ligne("Observations", esc(iv.observations))}
        ${ligne("Saisie", esc(`par ${nomAgent(iv.creePar)}${iv.modifieLe ? ", modifiée le " + new Date(iv.modifieLe * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : ""}`))}
      </dl>
      ${photos("avant").length ? `<h3 style="font-size:16px;margin-bottom:6px">Photos avant</h3><div class="photos" style="margin-bottom:12px">${photos("avant").map((p) => `<div class="photo"><img src="${esc(p.url)}" alt="Photo avant" data-action="agrandir" data-src="${esc(p.url)}"></div>`).join("")}</div>` : ""}
      ${photos("apres").length ? `<h3 style="font-size:16px;margin-bottom:6px">Photos après</h3><div class="photos" style="margin-bottom:12px">${photos("apres").map((p) => `<div class="photo"><img src="${esc(p.url)}" alt="Photo après" data-action="agrandir" data-src="${esc(p.url)}"></div>`).join("")}</div>` : ""}
      ${modifiable ? "" : '<p class="note">Vous pouvez consulter cette intervention. Seuls les agents concernés et le responsable peuvent la modifier.</p>'}
    </div>
    ${modifiable
      ? `<div class="feuille-pied"><button class="btn danger" data-action="supprimer" data-id="${esc(iv.id)}">Supprimer</button>
         <button class="btn primaire" data-action="modifier" data-id="${esc(iv.id)}">Modifier</button></div>`
      : ""}
  </div></div>`;
}

/* ------------------------------------------------------------------ *
 * Écrans
 * ------------------------------------------------------------------ */

/* Ordre d’affichage des statuts : à faire, en cours, terminé. */
const ORDRE_STATUTS = ["a_faire", "en_cours", "termine"];

const VUES = ["accueil", "historique", "agenda", "statistiques", "equipe", "plus", "categories", "agents", "courses"];

/* --- La liste de courses ------------------------------------------ */

// Commune à toute l'équipe : chacun ajoute ce qui manque, celui qui va au
// magasin coche. Gardée sur le téléphone pour la consulter sans réseau.
const Courses = {
  articles: JSON.parse(localStorage.getItem("st_courses_v1") || "[]"),
  ouvert: false,
  async charger() {
    const r = await appel("/api/achats").catch(() => null);
    if (!r) return;
    this.articles = r.achats || [];
    localStorage.setItem("st_courses_v1", JSON.stringify(this.articles));
  },
  restants() {
    return this.articles.filter((a) => !a.acheteLe);
  },
};

function vueCourses() {
  const restants = Courses.restants();
  const achetes = Courses.articles.filter((a) => a.acheteLe).sort((a, b) => b.acheteLe - a.acheteLe).slice(0, 20);
  const magasins = [...new Set(Courses.articles.map((a) => a.magasin).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
  // Rangé par magasin : celui qui fait les courses voit d'un coup ce qu'il prend où.
  const groupes = new Map();
  for (const a of [...restants].sort((x, y) => y.urgent - x.urgent || x.ajouteLe - y.ajouteLe)) {
    const cle = a.magasin || "";
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(a);
  }
  const ordre = [...groupes.keys()].sort((a, b) => (!a) - (!b) || a.localeCompare(b, "fr"));
  const article = (a) => `<li class="article${a.urgent && !a.acheteLe ? " urgent" : ""}${a.acheteLe ? " achete" : ""}">
      <button class="coche-achat" data-action="achat-cocher" data-id="${esc(a.id)}" aria-pressed="${a.acheteLe ? "true" : "false"}"
        aria-label="${a.acheteLe ? "Remettre dans la liste" : "Acheté"} : ${esc(a.libelle)}">${a.acheteLe ? icone("coche", 20) : ""}</button>
      <span class="article-tx">
        <span class="t">${esc(a.libelle)}${a.quantite ? ` <span class="qte">× ${esc(a.quantite)}</span>` : ""}</span>
        <span class="m">${a.urgent && !a.acheteLe ? `<span class="pastille urgent">${icone("alerte", 14)}Urgent</span> ` : ""}${
          a.acheteLe
            ? `Acheté par ${esc(nomAgent(a.achetePar))}, ${esc(formaterDate(new Date(a.acheteLe * 1000).toISOString().slice(0, 10)))}`
            : `Demandé par ${esc(nomAgent(a.ajoutePar))}`}</span>
      </span>
      <button class="icone-seule" data-action="achat-supprimer" data-id="${esc(a.id)}" aria-label="Retirer ${esc(a.libelle)}">${icone("poubelle", 18)}</button>
    </li>`;
  return `${retour("plus", "Plus")}<h2 class="titre-vue">À acheter</h2>
    <form class="carte ajout-achat" id="formAchat" autocomplete="off">
      <div class="champ"><label for="achatLibelle">Ce qu’il faut acheter</label>
        <input id="achatLibelle" type="text" required maxlength="200" placeholder="Ex. : fil de débroussailleuse 3 mm"></div>
      <div class="ligne-champs">
        <div class="champ"><label for="achatQuantite">Quantité</label><input id="achatQuantite" type="text" maxlength="60" placeholder="Ex. : 2"></div>
        <div class="champ"><label for="achatMagasin">Magasin</label><input id="achatMagasin" type="text" maxlength="80" list="listeMagasins" placeholder="Ex. : Brico">
          <datalist id="listeMagasins">${magasins.map((m) => `<option value="${esc(m)}">`).join("")}</datalist></div>
      </div>
      <label class="bascule"><input type="checkbox" id="achatUrgent"><span>Urgent<small>Il en faut vite.</small></span></label>
      <button class="btn primaire bloc" type="submit">${icone("ajout", 20)}Ajouter à la liste</button>
    </form>
    ${restants.length
      ? ordre.map((m) => `<section class="rubrique"><div class="entete-section"><h3>${m ? esc(m) : "Magasin non précisé"}</h3>
          <span class="note">${groupes.get(m).length}</span></div>
          <ul class="liste-achats">${groupes.get(m).map(article).join("")}</ul></section>`).join("")
      : `<p class="vide">Rien à acheter pour l’instant.</p>`}
    ${achetes.length
      ? `<section class="rubrique"><div class="entete-section"><h3>Déjà acheté</h3></div>
          <ul class="liste-achats">${achetes.map(article).join("")}</ul></section>`
      : ""}`;
}

/* --- L'assistant -------------------------------------------------- */

const Assistant = {
  rappels: [],
  ecartes: {},           // messages mis de côté : { id: horodatage }
  notifications: null,   // inconnu tant que le téléphone n'a pas répondu
  charger() {
    try {
      this.ecartes = JSON.parse(localStorage.getItem("st_assistant_v1") || "{}");
    } catch {
      this.ecartes = {};
    }
  },
  ecarter(id) {
    this.ecartes[id] = Math.floor(Date.now() / 1000);
    localStorage.setItem("st_assistant_v1", JSON.stringify(this.ecartes));
  },
  async rafraichirRappels() {
    const r = await appel("/api/rappels").catch(() => null);
    if (r) this.rappels = r.rappels || [];
  },
  messages() {
    return messagesAssistant({
      interventions: vivantes(),
      agents: Etat.agents,
      moi: moi(),
      aujourdhui: isoAujourdhui(),
      rappels: this.rappels,
      vus: this.ecartes,
    });
  },
};

/** Le ton de chaque message de l'assistant donne son icône ; la couleur vient de la feuille de style. */
const TONS = {
  urgent: "alerte",
  nouveau: "courrier",
  attention: "horloge",
  rappel: "cloche",
  info: "agenda",
  bilan: "bilan",
  calme: "feuille",
};
const tonDe = (m) => (TONS[m.ton] ? m.ton : "info");
const cibleMessage = (m) =>
  m.fiches?.length
    ? `data-action="assistant-voir" data-id="${esc(m.fiches[0])}"`
    : `data-action="aller" data-vue="${esc((m.aller || "#accueil").replace("#", ""))}"`;

/** L'assistant sur l'accueil : le point le plus important en grand, les trois suivants en liste. */
function carteAssistant() {
  const liste = Assistant.messages();
  const m = liste[0];
  if (!m) return "";
  const actions = [
    m.fiches?.length ? `<button class="btn petit primaire" data-action="assistant-voir" data-id="${esc(m.fiches[0])}">Voir</button>` : "",
    m.aller ? `<button class="btn petit primaire" data-action="aller" data-vue="${esc(m.aller.replace("#", ""))}">Ouvrir</button>` : "",
    m.rappel ? `<button class="btn petit primaire" data-action="rappel-fait" data-id="${esc(m.rappel)}">${icone("coche", 18)}C’est fait</button>` : "",
    m.ton === "calme" ? "" : `<button class="btn petit discret" data-action="assistant-ecarter" data-id="${esc(m.id)}">Plus tard</button>`,
  ].join("");
  const suite = liste.slice(1, 4);
  return `<section class="assistant ton-${tonDe(m)}" aria-label="L’assistant">
    <div class="assistant-tete">
      <span class="pictogramme" aria-hidden="true">${icone(TONS[tonDe(m)], 22)}</span>
      <div class="assistant-texte"><h3>${esc(m.titre)}</h3><p>${esc(m.texte)}</p></div>
    </div>
    ${actions ? `<div class="assistant-actions">${actions}</div>` : ""}
    ${suite.length ? `<ul class="assistant-suite">${suite.map((x) => `
      <li><button class="ton-${tonDe(x)}" ${cibleMessage(x)}>
        <span class="pictogramme" aria-hidden="true">${icone(TONS[tonDe(x)], 18)}</span>
        <span class="tx"><span class="t">${esc(x.titre)}</span><span class="m">${esc(x.texte)}</span></span>
        ${icone("suite", 18, "chev")}</button></li>`).join("")}</ul>` : ""}
  </section>`;
}
const vueCourante = () => {
  const h = location.hash.replace("#", "");
  return VUES.includes(h) ? h : "accueil";
};

/**
 * Tant que ce téléphone ne reçoit pas les notifications : un bandeau sur
 * l'accueil pour les activer (ou, sur iPhone, dire comment). « Plus tard » le
 * fait disparaître une semaine.
 */
function invitationNotifs() {
  const ecarte = Assistant.ecartes["invitation-notifs"];
  if (ecarte && Date.now() / 1000 - ecarte < 7 * 86400) return "";
  const surIphone = /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone;
  let texte;
  let bouton = "";
  if (Assistant.notifications === "inactif") {
    texte = "Recevez vos nouvelles missions sur ce téléphone, même quand l’application est fermée.";
    bouton = `<button class="btn petit primaire" data-action="notifs-activer">Activer</button>`;
  } else if (Assistant.notifications === "impossible" && surIphone) {
    texte = "Pour recevoir vos missions sur iPhone : bouton Partager, « Sur l’écran d’accueil », puis ouvrez l’application depuis son icône.";
  } else {
    return "";
  }
  return `<div class="bandeau info invitation-notifs">${icone("cloche", 20)}<p>${texte}</p>
    <div class="invitation-actions">${bouton}<button class="btn petit discret" data-action="assistant-ecarter" data-id="invitation-notifs">Plus tard</button></div>
  </div>`;
}

/** Une intervention dans une liste : sa catégorie, son titre, quand, où, son statut. */
function ficheHTML(iv) {
  const c = categorie(iv.categorieId);
  const urgent = iv.priorite === "urgent" && iv.statut !== "termine";
  const quand = [formaterDate(iv.date), iv.heureDebut].filter(Boolean).join(" · ");
  return `<li><button class="fiche${urgent ? " urgent" : ""}" data-action="detail" data-id="${esc(iv.id)}">
    ${tuileCat(c, 44)}
    <span class="fiche-corps">
      <span class="t">${esc(iv.titre)}</span>
      <span class="m">${esc(quand)}${iv.lieu ? ` · ${esc(iv.lieu)}` : ""}</span>
      <span class="etiquettes">
        <span class="pastille ${iv.statut}">${STATUTS[iv.statut]}</span>
        ${urgent ? `<span class="pastille urgent">${icone("alerte", 14)}Urgent</span>` : ""}
        ${iv.source === "voix" ? `<span class="info" title="Dictée à la voix">${icone("micro", 15)}<span class="sr">Dictée à la voix</span></span>` : ""}
        ${iv.enAttente ? `<span class="info attente">${icone("attente", 15)}À envoyer</span>` : ""}
      </span>
    </span>
    ${icone("suite", 18, "chev")}
  </button></li>`;
}

function premiersPas() {
  if (vivantes().length) return "";
  return `<section class="carte premiers-pas">
    <h3>Premiers pas</h3>
    <p>L’application est vide : aucune intervention d’exemple. Ce que vous saisirez sera le travail réel du service.</p>
    <ol class="etapes">
      ${estResponsable() ? "<li>Adaptez les catégories à la commune dans <b>Plus › Catégories</b>.</li>" : ""}
      <li>Racontez votre première intervention avec le bouton jaune.</li>
      ${estResponsable() ? "<li>Répartissez le travail depuis <b>Plus › Équipe</b>.</li>" : ""}
    </ol></section>`;
}

function vueAccueil() {
  const liste = vivantes();
  const compte = (s) => liste.filter((i) => i.statut === s).length;
  const urgentesDabord = (a, b) => (b.priorite === "urgent") - (a.priorite === "urgent") || !a.date - !b.date || a.date.localeCompare(b.date);
  const mesFiches = liste.filter((i) => i.agents?.includes(moi().id) && i.statut !== "termine").sort(urgentesDabord);
  const ouvertes = liste.filter((i) => i.statut !== "termine").sort(urgentesDabord).slice(0, 6);
  const recentes = liste
    .filter((i) => i.statut === "termine")
    .sort((a, b) => b.date.localeCompare(a.date) || (b.modifieLe || 0) - (a.modifieLe || 0))
    .slice(0, 6);
  const heure = new Date().getHours();
  const bloc = (titre, lien, contenu) => `<section class="rubrique">
    <div class="entete-section"><h3>${titre}</h3>${lien}</div>${contenu}</section>`;
  const lienVers = (vue, libelle) => `<button class="lien" data-action="aller" data-vue="${vue}">${libelle}${icone("suite", 16)}</button>`;
  const listeOuVide = (fiches, vide) => (fiches.length ? `<ul class="liste">${fiches.map(ficheHTML).join("")}</ul>` : `<p class="vide">${vide}</p>`);

  return `<div class="bonjour">
      <p class="date">${esc(majuscule(formaterDateLongue(isoAujourdhui())))}</p>
      <h2>${heure < 18 ? "Bonjour" : "Bonsoir"} ${esc(moi().nom.split(" ")[0])}</h2>
    </div>
    <div class="action-principale">
      <button class="voix-hero" data-action="voix">
        <span class="disque" aria-hidden="true">${icone("micro", 30)}</span>
        <span class="tx"><strong>Raconter une intervention</strong>
          <span>Parlez comme à un collègue : la fiche se remplit toute seule.</span></span>
      </button>
      <button class="btn bloc" data-action="nouvelle">${icone("clavier", 20)}Remplir une fiche au clavier</button>
    </div>
    ${premiersPas()}
    ${invitationNotifs()}
    ${Courses.restants().length ? `<button class="raccourci-courses" data-action="aller" data-vue="courses">
      ${icone("materiel", 20)}<span><strong>À acheter</strong> · ${Courses.restants().length} article${Courses.restants().length > 1 ? "s" : ""}${
        Courses.restants().some((a) => a.urgent) ? ", dont urgent" : ""}</span>${icone("suite", 16)}</button>` : ""}
    ${liste.length || Assistant.rappels.length ? carteAssistant() : ""}
    <div class="compteurs" role="group" aria-label="Interventions par statut">
      ${ORDRE_STATUTS.map((s) => `<button class="${s}" data-action="filtre-statut" data-s="${s}">
        <span class="n">${compte(s)}</span><span class="l"><span class="point ${s}" aria-hidden="true"></span>${STATUTS[s]}</span></button>`).join("")}
    </div>
    ${mesFiches.length
      ? bloc(`Mon travail <span class="nb">${mesFiches.length}</span>`, estResponsable() ? lienVers("equipe", "Équipe") : "",
          `<ul class="liste">${mesFiches.slice(0, 6).map(ficheHTML).join("")}</ul>
           ${mesFiches.length > 6 ? `<button class="lien" data-action="mon-travail">Voir mes ${mesFiches.length} interventions${icone("suite", 16)}</button>` : ""}`)
      : liste.length ? bloc("Mon travail", "", `<p class="vide">Rien ne vous est assigné pour le moment.</p>`) : ""}
    <div class="duo">
      ${bloc(`À faire et en cours${estResponsable() ? ' <span class="sous">toute l’équipe</span>' : ""}`, lienVers("agenda", "Agenda"),
        listeOuVide(ouvertes, "Rien de prévu pour le moment."))}
      ${bloc("Terminées récemment", lienVers("historique", "Historique"), listeOuVide(recentes, "Aucune intervention terminée pour l’instant."))}
    </div>`;
}

/* --- Historique ---------------------------------------------------- */

const Filtres = { q: "", du: "", au: "", cat: "", lieu: "", evt: "", agent: "", statut: "", prio: "", ouverts: false };

function filtrees() {
  const mots = normaliser(Filtres.q).split(" ").filter(Boolean);
  return vivantes()
    .filter((i) => {
      if (Filtres.du && i.date < Filtres.du) return false;
      if (Filtres.au && i.date > Filtres.au) return false;
      if (Filtres.cat && i.categorieId !== Filtres.cat) return false;
      if (Filtres.lieu && !normaliser(i.lieu).includes(normaliser(Filtres.lieu))) return false;
      if (Filtres.evt && i.evenement !== Filtres.evt) return false;
      if (Filtres.agent && !i.agents?.includes(Filtres.agent)) return false;
      if (Filtres.statut && i.statut !== Filtres.statut) return false;
      if (Filtres.prio && i.priorite !== Filtres.prio) return false;
      if (mots.length) {
        const botte = normaliser(
          [i.titre, i.description, i.lieu, i.observations, i.materiel, categorie(i.categorieId).nom,
            (i.agents || []).map(nomAgent).join(" "), STATUTS[i.statut]].join(" "),
        );
        if (!mots.every((m) => botte.includes(m))) return false;
      }
      return true;
    })
    // Les fiches sans date d'abord, puis de la plus récente à la plus ancienne.
    .sort((a, b) => !b.date - !a.date || b.date.localeCompare(a.date) || (b.heureDebut || "").localeCompare(a.heureDebut || ""));
}

function jetonsActifs() {
  const j = [];
  if (Filtres.du || Filtres.au) j.push(["periode", `${Filtres.du ? formaterDate(Filtres.du) : "…"} → ${Filtres.au ? formaterDate(Filtres.au) : "…"}`]);
  if (Filtres.cat) j.push(["cat", categorie(Filtres.cat).nom]);
  if (Filtres.lieu) j.push(["lieu", Filtres.lieu]);
  if (Filtres.evt) j.push(["evt", Filtres.evt]);
  if (Filtres.agent) j.push(["agent", nomAgent(Filtres.agent)]);
  if (Filtres.statut) j.push(["statut", STATUTS[Filtres.statut]]);
  if (Filtres.prio) j.push(["prio", `Priorité ${PRIORITES[Filtres.prio].toLowerCase()}`]);
  if (Filtres.q) j.push(["q", `« ${Filtres.q} »`]);
  return j;
}

function vueHistorique() {
  const liste = filtrees();
  // On range par statut (à faire, en cours, terminé) pour ne pas tout mélanger ;
  // à l'intérieur d'un statut, les fiches restent triées par date décroissante.
  const groupes = ORDRE_STATUTS.map((s) => [s, liste.filter((i) => i.statut === s)]).filter(([, arr]) => arr.length);
  const jetons = jetonsActifs();
  const choix = (nom, options, valeur, libelle) => `<div class="champ"><label for="f_${nom}">${libelle}</label>
    <select id="f_${nom}" data-filtre="${nom}"><option value="">Tous</option>
    ${options.map(([v, l]) => `<option value="${esc(v)}" ${valeur === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`;

  const nbFiltres = jetons.filter(([k]) => k !== "q").length;

  return `<h2 class="titre-vue">Historique</h2>
    <div class="recherche">
      <label class="champ-recherche">${icone("recherche", 20)}<span class="sr">Rechercher</span>
        <input type="search" id="rechercheTexte" value="${esc(Filtres.q)}" placeholder="École, fuite, tonte…" enterkeyhint="search"></label>
      <button class="btn-icone cadre${Filtres.ouverts || nbFiltres ? " actif" : ""}" data-action="bascule-filtres" aria-expanded="${Filtres.ouverts}" aria-label="Filtres">${icone("filtre", 22)}${nbFiltres ? `<span class="badge">${nbFiltres}</span>` : ""}</button>
    </div>
    <div class="filtres carte ${Filtres.ouverts ? "" : "cache"}">
      <div class="deux">
        <div class="champ"><label for="f_du">Du</label><input type="date" id="f_du" data-filtre="du" value="${esc(Filtres.du)}"></div>
        <div class="champ"><label for="f_au">Au</label><input type="date" id="f_au" data-filtre="au" value="${esc(Filtres.au)}"></div></div>
      <div class="deux">${choix("cat", Etat.categories.map((c) => [c.id, c.nom]), Filtres.cat, "Catégorie")}
        ${choix("lieu", lieuxConnus().map((l) => [l, l]), Filtres.lieu, "Lieu")}</div>
      <div class="champ-large">${choix("evt", evenementsConnus().map((e) => [e, e]), Filtres.evt, "Évènement")}</div>
      <div class="trois">${choix("agent", Etat.agents.map((a) => [a.id, a.nom]), Filtres.agent, "Agent")}
        ${choix("statut", Object.entries(STATUTS), Filtres.statut, "Statut")}
        ${choix("prio", Object.entries(PRIORITES), Filtres.prio, "Priorité")}</div>
    </div>
    ${jetons.length
      ? `<div class="filtres-actifs">${jetons.map(([k, l]) => `<button data-action="retirer-filtre" data-k="${k}" aria-label="Retirer le filtre ${esc(l)}"><span>${esc(l)}</span>${icone("fermer", 14)}</button>`).join("")}
         <button class="lien" data-action="vider-filtres">Tout effacer</button></div>`
      : ""}
    <p class="compte-resultats">${liste.length} intervention${liste.length > 1 ? "s" : ""}</p>
    ${liste.length
      ? groupes.map(([s, arr]) => `<h3 class="tete-mois"><span class="point ${s}" aria-hidden="true"></span>${esc(STATUTS[s])} <span class="nb">${arr.length}</span></h3>
         <ul class="liste">${arr.map(ficheHTML).join("")}</ul>`).join("")
      : '<p class="vide">Aucune intervention ne correspond. Essayez d’enlever un filtre.</p>'}
    ${liste.length
      ? `<div class="outils"><button class="btn petit" data-action="export-csv">${icone("telecharger", 18)}Tableur (CSV)</button>
         <button class="btn petit" data-action="imprimer">${icone("imprimer", 18)}Imprimer / PDF</button></div>`
      : ""}`;
}

/* --- Agenda -------------------------------------------------------- */

const Cal = { mode: "mois", ref: aujourdhui() };
const duJour = (dateISO) => vivantes().filter((i) => i.date === dateISO).sort((a, b) => (a.heureDebut || "99").localeCompare(b.heureDebut || "99"));
// Une barre par intervention, de la couleur de son statut. L'urgence se lit à
// une icône près du numéro du jour : une couleur de plus se confondrait.
const urgenteOuverte = (i) => i.priorite === "urgent" && i.statut !== "termine";

function vueAgenda() {
  const r = Cal.ref;
  let titre = "";
  let corps = "";
  if (Cal.mode === "mois") {
    titre = `${MOIS[r.getMonth()]} ${r.getFullYear()}`;
    const premier = new Date(r.getFullYear(), r.getMonth(), 1);
    const decalage = (premier.getDay() + 6) % 7;
    const debut = ajouterJours(premier, -decalage);
    let cases = ["L", "M", "M", "J", "V", "S", "D"].map((d) => `<div class="jsem">${d}</div>`).join("");
    for (let k = 0; k < 42; k++) {
      const d = ajouterJours(debut, k);
      const ds = iso(d);
      const items = duJour(ds);
      cases += `<button class="jour ${d.getMonth() !== r.getMonth() ? "hors" : ""} ${ds === isoAujourdhui() ? "aujourdhui" : ""}"
        data-action="cal-jour" data-d="${ds}" aria-label="${esc(formaterDateLongue(ds))} : ${items.length} intervention${items.length > 1 ? "s" : ""}${items.some(urgenteOuverte) ? ", dont de l’urgent" : ""}">
        <span class="tete-jour"><span class="num">${d.getDate()}</span>${items.some(urgenteOuverte) ? `<span class="urg-jour">${icone("alerte", 13)}</span>` : ""}</span>
        ${items.slice(0, 3).map((i) => `<span class="barre ${i.statut}"></span>`).join("")}
        ${items.length > 3 ? `<span class="plus">+${items.length - 3}</span>` : ""}</button>`;
      if (k === 34 && ajouterJours(debut, 35).getMonth() !== r.getMonth()) break;
    }
    corps = `<div class="mois">${cases}</div>`;
  } else if (Cal.mode === "semaine") {
    const k = (r.getDay() + 6) % 7;
    const lundi = ajouterJours(r, -k);
    titre = `Semaine du ${lundi.getDate()} ${MOIS[lundi.getMonth()]}`;
    for (let j = 0; j < 7; j++) {
      const d = ajouterJours(lundi, j);
      const ds = iso(d);
      const items = duJour(ds);
      corps += `<div class="jour-sem"><h4 class="${ds === isoAujourdhui() ? "aujourdhui" : ""}">${esc(majuscule(formaterDateLongue(ds)))}</h4>
        ${items.length ? `<ul class="liste">${items.map(ficheHTML).join("")}</ul>` : '<p class="note rien">Rien de prévu</p>'}</div>`;
    }
  } else {
    const ds = iso(r);
    const items = duJour(ds);
    titre = formaterDateLongue(ds);
    corps = items.length
      ? `<ul class="liste">${items.map(ficheHTML).join("")}</ul>`
      : `<div class="vide">Aucune intervention ce jour-là.<br><button class="btn primaire" data-action="nouvelle-le" data-d="${ds}">${icone("ajout", 20)}Programmer une intervention</button></div>`;
  }

  return `<h2 class="titre-vue">Agenda</h2>
    <div class="modes" role="group" aria-label="Vue">
      ${[["jour", "Jour"], ["semaine", "Semaine"], ["mois", "Mois"]].map(([k, l]) => `<button aria-pressed="${Cal.mode === k}" data-action="cal-mode" data-m="${k}">${l}</button>`).join("")}</div>
    <div class="barre-cal">
      <button class="btn-icone" data-action="cal-nav" data-n="-1" aria-label="Précédent">${icone("retour", 22)}</button>
      <h3>${esc(majuscule(titre))}</h3>
      <button class="btn-icone" data-action="cal-nav" data-n="1" aria-label="Suivant">${icone("suite", 22)}</button>
      <button class="btn petit" data-action="cal-aujourdhui">Aujourd’hui</button></div>
    ${corps}
    <div class="legende"><span><span class="point a_faire"></span>À faire</span><span><span class="point en_cours"></span>En cours</span>
      <span><span class="point termine pale"></span>Terminé</span>
      <span class="urg-legende">${icone("alerte", 15)}Urgent</span></div>`;
}

/* --- Statistiques -------------------------------------------------- */

const Stats = { periode: "12m" };

function listeStats() {
  const t = aujourdhui();
  let du = "";
  if (Stats.periode === "12m") du = iso(new Date(t.getFullYear(), t.getMonth() - 11, 1));
  if (Stats.periode === "annee") du = `${t.getFullYear()}-01-01`;
  return vivantes().filter((i) => !du || i.date >= du);
}

/** Barres horizontales classées : une seule couleur, la valeur au bout de la barre. */
function barresH(lignes, format = (v) => v) {
  if (!lignes.length) return '<p class="vide">Rien sur cette période.</p>';
  const max = Math.max(1, ...lignes.map((l) => l[1]));
  return `<div class="barres">${lignes
    .map(([libelle, v, devant]) => `<div class="barre-h">
      <span class="lab">${devant || ""}<span class="nom" title="${esc(libelle)}">${esc(libelle)}</span></span>
      <span class="zone"><span class="remplissage" style="--p:${(v / max).toFixed(4)}"></span><span class="val">${esc(format(v))}</span></span>
    </div>`)
    .join("")}</div>`;
}

function agregats(liste) {
  const parCat = Etat.categories
    .map((c) => {
      const l = liste.filter((i) => i.categorieId === c.id);
      return { c, n: l.length };
    })
    .filter((x) => x.n);
  const parLieu = {};
  liste.forEach((i) => {
    const k = i.lieu || "Non précisé";
    parLieu[k] = parLieu[k] || { n: 0 };
    parLieu[k].n++;
  });
  const parAgent = Etat.agents
    .map((a) => {
      const l = liste.filter((i) => i.agents?.includes(a.id));
      return { a, n: l.length };
    })
    .filter((x) => x.n);
  const t = aujourdhui();
  const mois = [];
  for (let k = 11; k >= 0; k--) {
    const d = new Date(t.getFullYear(), t.getMonth() - k, 1);
    const cle = iso(d).slice(0, 7);
    mois.push({ cle, mois: d.getMonth(), nomLong: `${MOIS[d.getMonth()]} ${d.getFullYear()}`, n: vivantes().filter((i) => i.date.startsWith(cle)).length });
  }
  return { parCat, parLieu: Object.entries(parLieu).sort((a, b) => b[1].n - a[1].n), parAgent, mois };
}

function vueStatistiques() {
  if (!estResponsable()) return `<h2 class="titre-vue">Statistiques</h2><div class="vide">Les statistiques sont réservées au responsable.</div>`;
  const liste = listeStats();
  const A = agregats(liste);
  const parStatut = (s) => liste.filter((i) => i.statut === s).length;
  const lectureMois = (m) => `${majuscule(m.nomLong)} : ${m.n} intervention${m.n > 1 ? "s" : ""}`;

  return `<h2 class="titre-vue">Statistiques</h2>
    <div class="modes" role="group" aria-label="Période">
      ${[["12m", "12 mois"], ["annee", "Cette année"], ["tout", "Tout"]].map(([k, l]) => `<button aria-pressed="${Stats.periode === k}" data-action="stats-periode" data-p="${k}">${l}</button>`).join("")}</div>
    <div class="kpis">
      <div class="kpi"><div class="l">Interventions</div><div class="n">${liste.length}</div></div>
      <div class="kpi"><div class="l">Terminées</div><div class="n">${parStatut("termine")}</div></div>
      <div class="kpi"><div class="l">À faire ou en cours</div><div class="n">${parStatut("a_faire") + parStatut("en_cours")}</div></div>
    </div>
    <section class="carte"><h3>Interventions par mois</h3>
      <div class="graphe">
        <p class="lecture" aria-live="polite">${esc(lectureMois(A.mois[11]))}</p>
        ${grapheMois(A.mois, lectureMois)}
        <details class="tableau-vue"><summary>Voir les chiffres</summary>
          <table class="tableau">${A.mois.map((m) => `<tr><td>${esc(majuscule(m.nomLong))}</td><td>${m.n}</td></tr>`).join("")}</table></details>
      </div></section>
    <div class="duo">
      <section class="carte"><h3>Interventions par catégorie</h3>${barresH(A.parCat.slice().sort((a, b) => b.n - a.n).map((x) => [x.c.nom, x.n, tuileCat(x.c, 28)]))}</section>
      <section class="carte"><h3>Interventions par lieu</h3>${barresH(A.parLieu.slice(0, 10).map(([l, v]) => [l, v.n]))}</section>
      <section class="carte"><h3>Interventions par agent</h3>${barresH(A.parAgent.slice().sort((a, b) => b.n - a.n).map((x) => [x.a.nom, x.n, `<span class="avatar petit" aria-hidden="true">${esc(initiales(x.a.nom))}</span>`]))}</section>
    </div>
    <section class="carte"><h3>Exporter</h3>
      <p class="note">Le fichier CSV s’ouvre dans Excel ou LibreOffice. « Imprimer » produit un PDF depuis le navigateur, sans rien installer.</p>
      <div class="outils"><button class="btn" data-action="export-csv-stats">${icone("telecharger", 20)}Tableur (CSV)</button>
        <button class="btn" data-action="imprimer">${icone("imprimer", 20)}Imprimer / PDF</button></div></section>`;
}

/**
 * Colonnes des douze derniers mois, dessinées à la largeur réelle de l'écran
 * pour que les textes gardent leur taille. Toucher une colonne affiche son
 * chiffre au-dessus du graphique ; le tableau en dessous les donne tous.
 */
const ABREGES = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
function grapheMois(mois, lecture) {
  const largeur = Math.max(280, Math.min(($("#principal")?.clientWidth || 360) - 64, 680));
  const H = 168;
  const BAS = 26;
  const pas = largeur / 12;
  const epaisseur = Math.min(24, Math.round(pas - 10));
  const max = Math.max(1, ...mois.map((m) => m.n));
  const iMax = mois.reduce((k, m, i) => (m.n > mois[k].n ? i : k), 0);
  const colonne = (m, k) => {
    const h = m.n ? Math.max(4, (m.n / max) * (H - 30)) : 0;
    const x = +(k * pas + (pas - epaisseur) / 2).toFixed(1);
    const y = +(H - h).toFixed(1);
    const r = Math.min(4, h / 2);
    const forme = h
      ? `<path class="col" d="M${x},${H}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + epaisseur - r}A${r},${r} 0 0 1 ${x + epaisseur},${y + r}V${H}Z"></path>`
      : "";
    const valeur = m.n && (k === iMax || k === 11) ? `<text class="val" x="${x + epaisseur / 2}" y="${y - 8}" text-anchor="middle">${m.n}</text>` : "";
    return `<g class="mois-col${k === 11 ? " actif" : ""}" tabindex="0" role="img" aria-label="${esc(lecture(m))}" data-lecture="${esc(lecture(m))}">
      <rect class="cible" x="${(k * pas).toFixed(1)}" y="0" width="${pas.toFixed(1)}" height="${H + BAS}"></rect>${forme}${valeur}
      <text class="axe" x="${(k * pas + pas / 2).toFixed(1)}" y="${H + 19}" text-anchor="middle">${pas >= 46 ? ABREGES[m.mois] : "JFMAMJJASOND"[m.mois]}</text></g>`;
  };
  return `<svg viewBox="0 0 ${largeur} ${H + BAS}" width="${largeur}" height="${H + BAS}" role="group" aria-label="Interventions par mois sur 12 mois">
    <line class="base" x1="0" y1="${H + 0.5}" x2="${largeur}" y2="${H + 0.5}"></line>
    ${mois.map(colonne).join("")}</svg>`;
}

/* --- Équipe et répartition ----------------------------------------- */

function vueEquipe() {
  if (!estResponsable())
    return `${retour("accueil", "Accueil")}<p class="vide">La répartition du travail est réservée au responsable.</p>`;
  const mois = isoAujourdhui().slice(0, 7);
  const actifs = Etat.agents.filter((a) => a.actif);
  const sansAgent = vivantes().filter((i) => i.statut !== "termine" && !i.agents?.length);

  return `${retour("plus", "Plus")}
    <h2 class="titre-vue">Équipe et répartition</h2>
    <p class="intro">Toutes les fiches de l’équipe. « Donner du travail » crée une intervention à faire, déjà confiée à l’agent : elle apparaît aussitôt dans son « Mon travail ».</p>
    ${sansAgent.length
      ? `<section class="carte a-repartir"><h3>${icone("alerte", 20)}${sansAgent.length} intervention${sansAgent.length > 1 ? "s" : ""} sans agent</h3>
         <ul class="liste">${sansAgent.slice(0, 5).map(ficheHTML).join("")}</ul></section>`
      : ""}
    ${actifs.map((a) => {
      const siennes = vivantes().filter((i) => i.agents?.includes(a.id));
      const aFaire = siennes.filter((i) => i.statut === "a_faire");
      const enCours = siennes.filter((i) => i.statut === "en_cours");
      const terminees = siennes.filter((i) => i.statut === "termine");
      const urgentes = aFaire.concat(enCours).filter((i) => i.priorite === "urgent").length;
      const nbMois = siennes.filter((i) => i.date.startsWith(mois)).length;
      const ouvertes = [...enCours, ...aFaire].sort((x, y) => !x.date - !y.date || x.date.localeCompare(y.date)).slice(0, 5);
      return `<section class="carte agent-carte">
        <div class="agent-tete">
          <span class="avatar" aria-hidden="true">${esc(initiales(a.nom))}</span>
          <div class="agent-nom"><h3>${esc(a.nom)}</h3>
            <p class="note">${a.role === "responsable" ? "Responsable" : "Agent technique"} · ${nbMois} intervention${nbMois > 1 ? "s" : ""} ce mois</p></div>
          <button class="btn petit doux" data-action="donner-travail" data-a="${esc(a.id)}">${icone("ajout", 18)}Donner du travail</button>
        </div>
        <div class="etiquettes">
          <span class="pastille a_faire">${aFaire.length} à faire</span>
          <span class="pastille en_cours">${enCours.length} en cours</span>
          <span class="pastille termine">${terminees.length} terminée${terminees.length > 1 ? "s" : ""}</span>
          ${urgentes ? `<span class="pastille urgent">${icone("alerte", 14)}${urgentes} urgente${urgentes > 1 ? "s" : ""}</span>` : ""}</div>
        ${ouvertes.length ? `<ul class="liste">${ouvertes.map(ficheHTML).join("")}</ul>` : '<p class="vide">Rien d’assigné pour le moment.</p>'}
        ${siennes.length ? `<button class="lien" data-action="historique-agent" data-a="${esc(a.id)}">Voir les ${siennes.length} fiche${siennes.length > 1 ? "s" : ""} de ${esc(a.nom.split(" ")[0])}${icone("suite", 16)}</button>` : ""}
      </section>`;
    }).join("")}
    <button class="btn bloc" data-action="aller" data-vue="agents">${icone("personne", 20)}Gérer les agents et les rôles</button>`;
}

/* --- Plus, agents, catégories -------------------------------------- */

function vuePlus() {
  const v = Reglages.valeurs;
  const u = moi();
  const ligneMenu = (attributs, ico, titre, detail) => `<li><button ${attributs}>
      <span class="ico" aria-hidden="true">${icone(ico, 22)}</span>
      <span class="tx">${titre}${detail ? `<small>${detail}</small>` : ""}</span>${icone("suite", 18, "chev")}</button></li>`;
  const bascule = (cle, titre, detail) => `<label class="bascule"><input type="checkbox" data-reglage="${cle}" ${v[cle] ? "checked" : ""}>
      <span>${titre}${detail ? `<small>${detail}</small>` : ""}</span></label>`;
  const ligneIA = Etat.ia.length
    ? Etat.ia.map((f) => `<tr><td>${esc(f.fournisseur)}${f.cles > 1 ? ` (${f.cles} clés)` : ""}</td>
        <td class="${f.disponible ? "ok" : "attente"}">${f.disponible ? "disponible" : "au quota" + (f.repriseLe ? " jusqu’à " + new Date(f.repriseLe * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "")}
        ${f.plafondJour ? `<br><span class="note">${f.appelsAujourdhui}/${f.plafondJour} aujourd’hui</span>` : ""}</td></tr>`).join("")
    : `<tr><td>Aucune IA configurée</td><td class="plus-tard">analyse sur l’appareil</td></tr>`;
  const notifications = {
    actif: `<p class="etat-notifs ok">${icone("cloche", 20)}Ce téléphone reçoit les notifications : nouvelles missions, urgences et rappels.</p>
      <button class="btn petit" data-action="notifs-couper">Ne plus recevoir sur ce téléphone</button>`,
    refuse: `<p class="etat-notifs attente">${icone("alerte", 20)}Les notifications sont bloquées dans les réglages du téléphone. Autorisez-les pour cette application, puis revenez ici.</p>`,
    impossible: `<p class="note">Ce navigateur ne sait pas recevoir de notifications. Sur iPhone, ajoutez d’abord l’application à l’écran d’accueil (bouton Partager › Sur l’écran d’accueil), puis rouvrez-la depuis l’icône.</p>`,
  }[Assistant.notifications] || `<button class="btn primaire" data-action="notifs-activer">${icone("cloche", 20)}Recevoir les notifications sur ce téléphone</button>`;

  return `<h2 class="titre-vue">Plus</h2>
    <div class="profil">
      <span class="avatar grand" aria-hidden="true">${esc(initiales(u.nom))}</span>
      <div><h2>${esc(u.nom)}</h2><p class="note">${u.estResponsable ? "Responsable du service" : "Agent technique"}</p></div>
    </div>

    <ul class="menu">
      ${ligneMenu('data-action="aller" data-vue="courses"', "materiel", "À acheter", Courses.restants().length ? `${Courses.restants().length} article${Courses.restants().length > 1 ? "s" : ""} sur la liste` : "La liste de courses du service")}
    </ul>

    ${estResponsable()
      ? `<h3 class="tete-groupe">Gestion du service</h3>
         <ul class="menu">
           ${ligneMenu('data-action="aller" data-vue="equipe"', "equipe", "Équipe et répartition", "Toutes les fiches, donner du travail")}
           ${ligneMenu('data-action="aller" data-vue="statistiques"', "stats", "Statistiques et rapports", "Graphiques, export, impression")}
           ${ligneMenu('data-action="aller" data-vue="categories"', "etiquette", "Catégories", `${Etat.categories.length} catégories`)}
           ${ligneMenu('data-action="aller" data-vue="agents"', "personne", "Agents et comptes", `${Etat.agents.length} agents`)}
         </ul>`
      : ""}

    <h3 class="tete-groupe">L’assistant</h3>
    <section class="carte">
      <p class="intro">Il vous prévient tout seul : un travail que le responsable vient de vous confier, une intervention en retard ou restée en cours, une urgence, le bilan de votre journée — et les rappels que vous lui demandez.</p>
      ${notifications}
      <div class="ligne-reglage"><label for="heureBilan">Bilan de la journée à</label>
        <input type="time" id="heureBilan" data-reglage-serveur="heureBilan" value="${esc(u.heureBilan || "17:00")}"></div>
      <p class="note">Rien n’est envoyé avant 7 h ni après 20 h.</p>
      ${Assistant.rappels.length
        ? `<h4 class="sous-titre">Vos rappels</h4><ul class="menu">${Assistant.rappels.map((r) => `
            <li><button data-action="rappel-fait" data-id="${esc(r.id)}" aria-label="Marquer comme fait : ${esc(r.texte)}"><span class="ico" aria-hidden="true">${icone("cloche", 20)}</span>
              <span class="tx">${esc(r.texte)}<small>${esc(formaterDate(r.date))}</small></span>${icone("coche", 20, "chev")}</button></li>`).join("")}</ul>`
        : ""}
      <button class="btn petit" data-action="rappel-nouveau">${icone("ajout", 18)}Me rappeler quelque chose</button>
    </section>

    <h3 class="tete-groupe">Affichage</h3>
    <section class="carte">
      <div class="seg seg-plein" role="radiogroup" aria-label="Thème">${[["auto", "Automatique"], ["light", "Clair"], ["dark", "Sombre"]].map(([k, l]) => `
        <input type="radio" name="theme" id="th_${k}" value="${k}" ${v.theme === k ? "checked" : ""} data-reglage="theme">
        <label for="th_${k}">${l}</label>`).join("")}</div>
      ${bascule("terrain", "Mode terrain", "Textes et boutons agrandis, utilisable avec des gants")}
      ${bascule("soleil", "Grand soleil", "Contraste maximal, lisible en plein jour")}
    </section>

    <h3 class="tete-groupe">Dictée</h3>
    <section class="carte">
      ${bascule("dicteeClavier", "Dicter avec le micro du clavier", "Conseillé sur iPhone : on parle avec la touche micro du clavier")}
      ${bascule("lireQuestions", "Lire les questions à voix haute", "")}
      ${bascule("sansIA", "Ne jamais utiliser l’IA", "Tout reste sur l’appareil : aucun quota, aucune donnée envoyée")}
      <button class="btn petit" data-action="autoriser-micro">${icone("micro", 18)}Autoriser le micro du téléphone</button>
      <details class="replie"><summary>Comment les dictées sont analysées</summary>
        <p class="note">L’analyse tourne d’abord <b>sur l’appareil</b> : gratuite, illimitée, sans réseau. L’IA n’est appelée qu’en renfort, si la fiche reste incomplète. Quand une IA atteint son quota, le serveur passe tout seul à la suivante.</p>
        <table class="tableau">${ligneIA}</table></details>
    </section>

    <h3 class="tete-groupe">Données</h3>
    <section class="carte">
      <table class="tableau">
        <tr><td>Interventions</td><td>${vivantes().length}</td></tr>
        <tr><td>Connexion</td><td class="${Etat.enLigne ? "ok" : "attente"}">${Etat.enLigne ? "en ligne" : "hors ligne"}</td></tr>
        <tr><td>En attente d’envoi</td><td class="${enAttente() ? "attente" : "ok"}">${enAttente() || "rien"}</td></tr>
        <tr><td>Dernière synchronisation</td><td>${Etat.synchroniseLe ? esc(new Date(Etat.synchroniseLe * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })) : "—"}</td></tr>
      </table>
      <div class="outils"><button class="btn petit" data-action="synchroniser">${icone("synchro", 18)}Synchroniser</button>
        <button class="btn petit" data-action="export-csv">${icone("telecharger", 18)}Exporter en CSV</button></div>
      <p class="note">Les fiches saisies hors réseau sont gardées sur l’appareil et envoyées dès que la connexion revient.</p>
    </section>

    <h3 class="tete-groupe">Mon compte</h3>
    <ul class="menu">
      ${ligneMenu('data-action="changer-mdp"', "cle", "Changer mon mot de passe", "")}
      ${ligneMenu('class="sortie" data-action="deconnexion"', "sortir", "Se déconnecter", "Les données restent sur le serveur")}
    </ul>`;
}

function vueCategories() {
  if (!estResponsable()) return '<p class="vide">Réservé au responsable.</p>';
  return `${retour("plus", "Plus")}<h2 class="titre-vue">Catégories</h2>
    <p class="intro">Chaque intervention est rangée dans une catégorie. Touchez-en une pour changer son nom, son icône ou sa couleur.</p>
    <ul class="menu">${Etat.categories.map((c) => {
      const n = vivantes().filter((i) => i.categorieId === c.id).length;
      return `<li><button data-action="modifier-categorie" data-id="${esc(c.id)}">${tuileCat(c, 38)}
        <span class="tx">${esc(c.nom)}<small>${n} intervention${n > 1 ? "s" : ""}</small></span>${icone("suite", 18, "chev")}</button></li>`;
    }).join("")}</ul>
    <button class="btn primaire bloc" data-action="modifier-categorie">${icone("ajout", 20)}Ajouter une catégorie</button>`;
}

function vueAgents() {
  if (!estResponsable()) return '<p class="vide">Réservé au responsable.</p>';
  return `${retour("plus", "Plus")}<h2 class="titre-vue">Agents et comptes</h2>
    <ul class="menu">${Etat.agents.map((a) => `<li><button data-action="modifier-agent" data-id="${esc(a.id)}">
      <span class="avatar${a.actif ? "" : " inactif"}" aria-hidden="true">${esc(initiales(a.nom))}</span>
      <span class="tx">${esc(a.nom)}<small>${a.role === "responsable" ? "Responsable" : "Agent technique"}${a.actif ? "" : " · désactivé"} · identifiant : ${esc(a.identifiant)}</small></span>
      ${icone("suite", 18, "chev")}</button></li>`).join("")}</ul>
    <button class="btn primaire bloc" data-action="modifier-agent">${icone("ajout", 20)}Ajouter un agent</button>
    <h3 class="tete-groupe">Droits par rôle</h3>
    <section class="carte"><dl class="dl">
      <div><dt>Agent technique</dt><dd>Consulte les interventions, en ajoute, modifie les siennes, ajoute des photos, utilise la voix.</dd></div>
      <div><dt>Responsable</dt><dd>Voit et modifie tout, gère les agents et les catégories, répartit le travail, statistiques et rapports.</dd></div>
    </dl></section>
    <h3 class="tete-groupe">Mot de passe oublié</h3>
    <section class="carte"><p class="note">Ouvrez la fiche de l’agent et touchez « Réinitialiser le mot de passe » : il en choisira un nouveau à sa prochaine connexion, avec le code d’inscription du service.</p></section>`;
}

/* --- Feuilles de réglage ------------------------------------------- */

/** Les icônes proposées pour une catégorie, et leur nom pour les lecteurs d'écran. */
const NOMS_ICONES = {
  esp: "Arbre", bat: "Mairie", voi: "Cône de chantier", ecl: "Ampoule", eau: "Goutte d’eau", evt: "Chapiteau",
  mat: "Clé à molette", pro: "Balai", man: "Carton", veh: "Tracteur", eco: "École", cim: "Stèle", div: "Planchette", eti: "Étiquette",
};
const TEINTES = ["#2E7D32", "#5B6B8C", "#C77700", "#7B4FA0", "#6D5D4B", "#00838F", "#B08900", "#1F5FA8", "#8D5A3B", "#607D8B", "#C62828", "#24404C"];

function ouvrirFormCategorie(id) {
  const c = id ? Etat.categories.find((x) => x.id === id) : { id: "", emoji: "ico:eti", nom: "", couleur: "#24404C" };
  const actuelle = codeIconeCategorie(c);
  const teintes = TEINTES.includes(c.couleur.toUpperCase()) ? TEINTES : [...TEINTES, c.couleur.toUpperCase()];
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true" aria-labelledby="titreCategorie">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">${icone("fermer", 22)}</button>
      <h2 id="titreCategorie">${id ? "Modifier la catégorie" : "Nouvelle catégorie"}</h2></div>
    <div class="feuille-corps"><form id="formCategorie" onsubmit="return false" style="--c:${esc(c.couleur)}">
      <div class="champ"><label for="cat_nom">Nom</label><input type="text" id="cat_nom" name="nom" value="${esc(c.nom)}" placeholder="Ex. Déneigement"></div>
      <fieldset><legend>Icône</legend><div class="choix-icone">
        ${Object.entries(CHOIX_ICONES_CATEGORIE).map(([code, nom]) => `<input type="radio" name="emoji" id="ic_${code}" value="ico:${code}" ${actuelle === "ico:" + code ? "checked" : ""}>
          <label for="ic_${code}" title="${esc(NOMS_ICONES[code] || nom)}">${icone(nom, 26)}<span class="sr">${esc(NOMS_ICONES[code] || nom)}</span></label>`).join("")}
      </div></fieldset>
      <fieldset><legend>Couleur</legend><div class="choix-couleur">
        ${teintes.map((t, k) => `<input type="radio" name="couleur" id="co_${k}" value="${esc(t)}" ${t === c.couleur.toUpperCase() ? "checked" : ""}>
          <label for="co_${k}" style="--t:${esc(t)}"><span class="sr">Couleur ${esc(t)}</span></label>`).join("")}
      </div></fieldset>
    </form></div>
    <div class="feuille-pied"><button class="btn" data-action="fermer-feuille">Annuler</button>
      <button class="btn primaire" data-action="enregistrer-categorie" data-id="${esc(id || "")}">Enregistrer</button></div></div></div>`;
  $("#formCategorie").addEventListener("change", (e) => {
    if (e.target.name === "couleur") $("#formCategorie").style.setProperty("--c", e.target.value);
  });
}

function ouvrirFormAgent(id) {
  const a = id ? Etat.agents.find((x) => x.id === id) : { id: "", nom: "", identifiant: "", role: "agent", actif: true };
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">${icone("fermer", 22)}</button>
      <h2>${id ? "Modifier l’agent" : "Nouvel agent"}</h2></div>
    <div class="feuille-corps"><form id="formAgent" onsubmit="return false">
      <div class="champ"><label for="ag_nom">Nom affiché</label><input type="text" id="ag_nom" name="nom" value="${esc(a.nom)}"></div>
      ${id ? "" : `<div class="champ"><label for="ag_ident">Identifiant de connexion</label>
        <input type="text" id="ag_ident" name="identifiant" value="${esc(a.identifiant)}" autocapitalize="none" spellcheck="false" placeholder="prénom en minuscules">
        <span class="aide">Lettres, chiffres, point et tiret. L’agent choisira son mot de passe à sa première connexion, avec le code d’inscription.</span></div>`}
      <fieldset><legend>Rôle</legend><div class="seg">
        <input type="radio" name="role" id="ro_agent" value="agent" ${a.role === "agent" ? "checked" : ""}><label for="ro_agent">Agent technique</label>
        <input type="radio" name="role" id="ro_resp" value="responsable" ${a.role === "responsable" ? "checked" : ""}><label for="ro_resp">Responsable</label>
      </div></fieldset>
      <label class="bascule"><input type="checkbox" name="actif" ${a.actif ? "checked" : ""}> <span>Compte actif<small>Un compte désactivé ne peut plus se connecter ; ses fiches restent.</small></span></label>
      ${id ? `<button type="button" class="btn danger bloc" data-action="reinitialiser-mdp" data-id="${esc(id)}" style="margin-top:14px">Réinitialiser le mot de passe</button>` : ""}
    </form></div>
    <div class="feuille-pied"><button class="btn" data-action="fermer-feuille">Annuler</button>
      <button class="btn primaire" data-action="enregistrer-agent" data-id="${esc(id || "")}">Enregistrer</button></div></div></div>`;
}

function ouvrirFormMotDePasse() {
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">${icone("fermer", 22)}</button><h2>Changer mon mot de passe</h2></div>
    <div class="feuille-corps"><form id="formMdp" onsubmit="return false">
      <div class="champ"><label for="mdp_ancien">Mot de passe actuel</label><input type="password" id="mdp_ancien" autocomplete="current-password"></div>
      <div class="champ"><label for="mdp_nouveau">Nouveau mot de passe</label><input type="password" id="mdp_nouveau" autocomplete="new-password">
        <span class="aide">8 caractères au minimum.</span></div>
      <div class="champ"><label for="mdp_confirme">Répéter le nouveau</label><input type="password" id="mdp_confirme" autocomplete="new-password"></div>
    </form></div>
    <div class="feuille-pied"><button class="btn" data-action="fermer-feuille">Annuler</button>
      <button class="btn primaire" data-action="enregistrer-mdp">Enregistrer</button></div></div></div>`;
}

/* ------------------------------------------------------------------ *
 * Exports
 * ------------------------------------------------------------------ */

function exporterCSV(liste, nom) {
  if (!liste.length) return message("Rien à exporter.");
  const lignes = liste.map((i) => ({
    Date: i.date, Titre: i.titre, Catégorie: categorie(i.categorieId).nom, Lieu: i.lieu,
    Évènement: i.evenement || "",
    Heure: i.heureDebut, Agents: (i.agents || []).map(nomAgent).join(", "),
    Statut: STATUTS[i.statut], Priorité: PRIORITES[i.priorite], Matériel: i.materiel,
    Description: i.description, Observations: i.observations, Saisie: i.source === "voix" ? "Voix" : "Manuelle",
  }));
  const colonnes = Object.keys(lignes[0]);
  const guillemets = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = "﻿" + [colonnes.map(guillemets).join(";"), ...lignes.map((l) => colonnes.map((c) => guillemets(l[c])).join(";"))].join("\r\n");
  const lien = document.createElement("a");
  lien.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  lien.download = `interventions-${nom}-${isoAujourdhui()}.csv`;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(lien.href), 4000);
  message("Fichier CSV téléchargé ✓");
}

/* ------------------------------------------------------------------ *
 * Rendu et navigation
 * ------------------------------------------------------------------ */

function dessiner() {
  if (!Etat.moi) return;
  const vue = vueCourante();
  const principal = $("#principal");
  principal.innerHTML = {
    accueil: vueAccueil, historique: vueHistorique, agenda: vueAgenda, statistiques: vueStatistiques,
    equipe: vueEquipe, plus: vuePlus, categories: vueCategories, agents: vueAgents, courses: vueCourses,
  }[vue]();

  $$(".nav a").forEach((a) => {
    const nv = a.dataset.nav;
    const actif = nv === vue || (nv === "plus" && ["statistiques", "categories", "agents", "equipe", "courses"].includes(vue));
    if (actif) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });

  const u = moi();
  $("#boutonQui").innerHTML = `<span class="avatar" aria-hidden="true">${esc(initiales(u.nom))}</span><span class="nom">${esc(u.nom.split(" ")[0])}</span><span class="sr">, ${u.estResponsable ? "Responsable" : "Agent technique"}</span>`;

  const recherche = $("#rechercheTexte");
  if (recherche) {
    recherche.addEventListener("input", () => {
      Filtres.q = recherche.value;
      clearTimeout(dessiner.minuteur);
      dessiner.minuteur = setTimeout(() => {
        const position = recherche.selectionStart;
        dessiner();
        const neuf = $("#rechercheTexte");
        neuf.focus();
        try {
          neuf.setSelectionRange(position, position);
        } catch {
          /* champ recréé : position non restituable */
        }
      }, 250);
    });
  }
  // Le graphique des mois : toucher, survoler ou parcourir au clavier affiche le chiffre.
  const lecture = $(".graphe .lecture");
  $$(".graphe [data-lecture]").forEach((g) => {
    const montrer = () => {
      lecture.textContent = g.dataset.lecture;
      $$(".graphe .mois-col.actif").forEach((x) => x.classList.remove("actif"));
      g.classList.add("actif");
    };
    g.addEventListener("pointerenter", montrer);
    g.addEventListener("focus", montrer);
    g.addEventListener("click", montrer);
  });
  $$("[data-filtre]").forEach((el) =>
    el.addEventListener("change", () => {
      Filtres[el.dataset.filtre] = el.value;
      dessiner();
    }),
  );
}

function aller(vue) {
  if (location.hash !== "#" + vue) location.hash = vue;
  else dessiner();
  window.scrollTo(0, 0);
}

function afficherReseau() {
  const r = $("#reseau");
  const attente = enAttente();
  if (Etat.enLigne && !attente) {
    r.innerHTML = "";
    document.body.classList.remove("decale");
    return;
  }
  r.innerHTML = `<div class="hors-ligne${Etat.enLigne ? " envoi" : ""}" role="status">${
    Etat.enLigne
      ? `${icone("attente", 18)}<span>${attente} saisie${attente > 1 ? "s" : ""} en attente d’envoi</span>`
      : `${icone("hors_ligne", 18)}<span>Hors ligne — vos saisies sont gardées sur l’appareil${attente ? ` (${attente} en attente)` : ""}</span>`
  }</div>`;
  document.body.classList.add("decale");
}

/* ------------------------------------------------------------------ *
 * Actions
 * ------------------------------------------------------------------ */

/* --- Choisir un lieu dans la liste de la commune ------------------ */

// La liste native (datalist) ne marche pas sur tous les téléphones : on affiche
// nous-mêmes les rues, rangées par zone, et on tape pour filtrer.
const sansAccents = (x) => String(x).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
let panneauLieux = null;
function montrerLieux(champ) {
  const saisie = sansAccents(champ.value.trim());
  const trouves = lieuxProposes().filter((l) => !saisie || sansAccents(l).includes(saisie));
  if (!trouves.length) return cacherLieux();
  const parZone = new Map();
  for (const l of trouves.slice(0, 150)) {
    const zone = l.startsWith("ZONE ") && l.includes(" - ") ? l.slice(0, l.indexOf(" - ")) : "Autres lieux";
    if (!parZone.has(zone)) parZone.set(zone, []);
    parZone.get(zone).push(l);
  }
  if (!panneauLieux) {
    panneauLieux = document.createElement("div");
    panneauLieux.className = "panneau-lieux";
    panneauLieux.setAttribute("role", "listbox");
    document.body.appendChild(panneauLieux);
  }
  panneauLieux.innerHTML = [...parZone].map(([zone, items]) => `<p class="zone-lieux">${esc(zone.replace("ZONE ", "Zone "))}</p>` +
    items.map((l) => `<button type="button" class="choix-lieu" data-lieu-choisi="${esc(l)}">${esc(l.includes(" - ") ? l.slice(l.indexOf(" - ") + 3) : l)}</button>`).join("")).join("");
  const r = champ.getBoundingClientRect();
  panneauLieux.style.left = r.left + "px";
  panneauLieux.style.width = r.width + "px";
  panneauLieux.style.top = r.bottom + 4 + "px";
  panneauLieux.dataset.pour = champ.id || champ.name;
  panneauLieux.hidden = false;
  panneauLieux._champ = champ;
}
function cacherLieux() {
  if (panneauLieux) panneauLieux.hidden = true;
}
document.addEventListener("focusin", (e) => {
  if (e.target.name === "lieu" && e.target.tagName === "INPUT") montrerLieux(e.target);
});
document.addEventListener("input", (e) => {
  if (e.target.name === "lieu" && e.target.tagName === "INPUT") montrerLieux(e.target);
});
document.addEventListener("focusout", (e) => {
  if (e.target.name === "lieu") setTimeout(cacherLieux, 180);
});
document.addEventListener("pointerdown", (e) => {
  const b = e.target.closest("[data-lieu-choisi]");
  if (!b || !panneauLieux?._champ) return;
  e.preventDefault();
  const champ = panneauLieux._champ;
  champ.value = b.dataset.lieuChoisi;
  champ.dispatchEvent(new Event("change", { bubbles: true }));
  cacherLieux();
  champ.blur();
});
addEventListener("scroll", cacherLieux, { passive: true });

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  if (el.tagName === "INPUT" && el.type !== "button") return;
  const action = el.dataset.action;
  const id = el.dataset.id;

  switch (action) {
    case "aller":
      aller(el.dataset.vue);
      break;

    /* --- Voix --- */
    case "voix":
      ouvrirVoix();
      break;
    case "fermer-voix":
      fermerVoix();
      break;
    case "voix-photo-retirer":
      Voix.photos[el.dataset.moment].splice(+el.dataset.i, 1);
      dessinerVoix();
      break;
    case "voix-recommencer":
      if (Micro.etat !== "repos") Micro.arreter();
      ouvrirVoix();
      break;
    case "micro": {
      const zone = $("#" + el.dataset.cible);
      if (Micro.etat !== "repos") {
        Micro.arreter();
        break;
      }
      Micro.demarrer(zone, () => {
        const t = $("#zoneVoix")?.value;
        if (t && t.trim()) analyser(t);
      });
      break;
    }
    case "analyser":
      if (Micro.etat !== "repos") {
        Micro.auFini = null;
        Micro.arreter();
      }
      analyser($("#zoneVoix")?.value);
      break;
    case "dire-question":
      direAVoixHaute(Voix.question || "");
      break;
    case "dire-fiche":
      direAVoixHaute(resumeFiche(Voix.fiche));
      break;
    case "autoriser-micro":
      demanderMicro();
      break;
    case "clavier-oui":
      if (Micro.etat !== "repos") {
        Micro.auFini = null;
        Micro.arreter();
      }
      passerAuClavier();
      break;
    case "voix-detail": {
      const brouillon = ficheVersIntervention(Voix.fiche);
      fermerVoix();
      ouvrirFormulaire({ ...interventionVide(), ...brouillon }, true);
      break;
    }
    case "voix-enregistrer":
    case "voix-suivante": {
      try {
        const creee = await creerIntervention(ficheVersIntervention(Voix.fiche));
        for (const moment of ["avant", "apres"]) {
          for (const blob of Voix.photos[moment]) {
            await envoyerPhoto(creee.id, moment, blob).catch(() => message("Une photo n’a pas pu être envoyée.", 4000));
          }
        }
      } catch (err) {
        message(err.message || "Enregistrement impossible.", 4000);
        break;
      }
      if (action === "voix-suivante") {
        ouvrirVoix();
        dessiner();
        message(enAttente() ? "Gardée sur l’appareil ✓ Dictez la suivante." : "Intervention enregistrée ✓ Dictez la suivante.", 3200);
      } else {
        fermerVoix();
        dessiner();
        message(enAttente() ? "Gardée sur l’appareil — envoyée dès le retour du réseau." : "Intervention enregistrée ✓", 3500);
      }
      afficherReseau();
      break;
    }

    /* --- Fiches --- */
    case "nouvelle":
      ouvrirFormulaire(interventionVide(), true);
      break;
    case "nouvelle-le": {
      const iv = interventionVide();
      iv.date = el.dataset.d;
      ouvrirFormulaire(iv, true);
      break;
    }
    case "donner-travail": {
      const iv = interventionVide();
      iv.agents = [el.dataset.a];
      iv.statut = "a_faire";
      ouvrirFormulaire(iv, true);
      break;
    }
    case "detail":
      ouvrirDetail(id);
      break;
    case "modifier":
      ouvrirFormulaire(vivantes().find((x) => x.id === id), false);
      break;
    case "enregistrer-formulaire":
      enregistrerFormulaire();
      break;
    case "fermer-feuille":
      fermerFeuille();
      break;
    case "statut": {
      try {
        await modifierIntervention(id, { statut: el.dataset.s });
        ouvrirDetail(id);
        dessiner();
        afficherReseau();
        message("Statut : " + STATUTS[el.dataset.s]);
      } catch (err) {
        message(err.message || "Changement impossible.", 4000);
      }
      break;
    }
    case "supprimer":
      if (await demanderConfirmation("Supprimer définitivement cette intervention ?", "Supprimer")) {
        try {
          await supprimerIntervention(id);
          fermerFeuille();
          dessiner();
          afficherReseau();
          message("Intervention supprimée");
        } catch (err) {
          message(err.message || "Suppression impossible.", 4000);
        }
      }
      break;
    case "photo-supprimer":
      if (await demanderConfirmation("Retirer cette photo ?", "Retirer")) {
        try {
          await supprimerPhoto(id, Formulaire.iv.id);
          Formulaire.iv.photos = (Formulaire.iv.photos || []).filter((p) => p.id !== id);
          dessinerFormulaire();
        } catch (err) {
          message(err.message || "Suppression impossible.", 4000);
        }
      }
      break;
    case "agrandir": {
      const r = $("#dialogues");
      r.innerHTML = `<div class="visionneuse" role="dialog" aria-label="Photo"><img src="${esc(el.dataset.src || el.getAttribute("src"))}" alt=""></div>`;
      r.firstChild.onclick = () => (r.innerHTML = "");
      break;
    }

    /* --- Historique et filtres --- */
    case "filtre-statut":
      Object.assign(Filtres, { q: "", du: "", au: "", cat: "", lieu: "", agent: "", prio: "", statut: el.dataset.s });
      aller("historique");
      break;
    case "mon-travail":
      Object.assign(Filtres, { q: "", du: "", au: "", cat: "", lieu: "", prio: "", statut: "", agent: moi().id });
      aller("historique");
      break;
    case "historique-agent":
      Object.assign(Filtres, { q: "", du: "", au: "", cat: "", lieu: "", prio: "", statut: "", agent: el.dataset.a });
      aller("historique");
      break;
    case "bascule-filtres":
      Filtres.ouverts = !Filtres.ouverts;
      dessiner();
      break;
    case "retirer-filtre":
      if (el.dataset.k === "periode") {
        Filtres.du = "";
        Filtres.au = "";
      } else Filtres[el.dataset.k] = "";
      dessiner();
      break;
    case "vider-filtres":
      Object.assign(Filtres, { q: "", du: "", au: "", cat: "", lieu: "", agent: "", statut: "", prio: "" });
      dessiner();
      break;

    /* --- Agenda et statistiques --- */
    case "cal-mode":
      Cal.mode = el.dataset.m;
      dessiner();
      break;
    case "cal-aujourdhui":
      Cal.ref = aujourdhui();
      dessiner();
      break;
    case "cal-nav": {
      const n = +el.dataset.n;
      const r = Cal.ref;
      Cal.ref = Cal.mode === "mois" ? new Date(r.getFullYear(), r.getMonth() + n, 1) : ajouterJours(r, Cal.mode === "semaine" ? 7 * n : n);
      dessiner();
      break;
    }
    case "cal-jour":
      Cal.ref = parseISO(el.dataset.d);
      Cal.mode = "jour";
      dessiner();
      break;
    case "stats-periode":
      Stats.periode = el.dataset.p;
      dessiner();
      break;
    case "export-csv":
      exporterCSV(vueCourante() === "historique" ? filtrees() : vivantes(), "liste");
      break;
    case "export-csv-stats":
      exporterCSV(listeStats(), Stats.periode);
      break;
    case "imprimer":
      window.print();
      break;

    /* --- Catégories et agents --- */
    case "modifier-categorie":
      ouvrirFormCategorie(id);
      break;
    case "enregistrer-categorie": {
      const f = $("#formCategorie");
      const nom = f.nom.value.trim();
      if (!nom) return message("Indiquez un nom.");
      try {
        await enregistrerCategorie({ id: id || undefined, nom, emoji: f.emoji.value.trim() || "📌", couleur: f.couleur.value });
        fermerFeuille();
        dessiner();
        message("Catégorie enregistrée ✓");
      } catch (err) {
        message(err.message || "Enregistrement impossible.", 4000);
      }
      break;
    }
    case "modifier-agent":
      ouvrirFormAgent(id);
      break;
    case "enregistrer-agent": {
      const f = $("#formAgent");
      const nom = f.nom.value.trim();
      if (!nom) return message("Indiquez un nom.");
      const role = (f.querySelector("[name=role]:checked") || {}).value || "agent";
      const actif = f.actif.checked;
      try {
        if (id) await modifierAgent(id, { nom, role, actif });
        else {
          const identifiant = f.identifiant.value.trim().toLowerCase();
          if (!identifiant) return message("Indiquez un identifiant de connexion.");
          await creerAgent({ nom, identifiant, role });
          message("Agent créé. Donnez-lui le code d’inscription pour sa première connexion.", 5000);
        }
        fermerFeuille();
        dessiner();
      } catch (err) {
        message(err.message || "Enregistrement impossible.", 4000);
      }
      break;
    }
    case "reinitialiser-mdp":
      if (await demanderConfirmation("Réinitialiser le mot de passe de cet agent ? Il en choisira un nouveau à sa prochaine connexion, avec le code d’inscription.", "Réinitialiser")) {
        try {
          await modifierAgent(id, { reinitialiserMotDePasse: true });
          fermerFeuille();
          message("Mot de passe réinitialisé ✓", 4000);
        } catch (err) {
          message(err.message || "Réinitialisation impossible.", 4000);
        }
      }
      break;
    case "changer-mdp":
      ouvrirFormMotDePasse();
      break;
    case "enregistrer-mdp": {
      const ancien = $("#mdp_ancien").value;
      const nouveau = $("#mdp_nouveau").value;
      if (nouveau.length < 8) return message("8 caractères au minimum.");
      if (nouveau !== $("#mdp_confirme").value) return message("Les deux nouveaux mots de passe diffèrent.");
      try {
        await changerMotDePasse(ancien, nouveau);
        fermerFeuille();
        message("Mot de passe changé ✓");
      } catch (err) {
        message(err.message || "Changement impossible.", 4000);
      }
      break;
    }

    /* --- Compte et synchronisation --- */
    /* --- L'assistant ------------------------------------------- */

    case "assistant-voir":
      ouvrirDetail(id);
      break;

    case "assistant-ecarter":
      Assistant.ecarter(id);
      dessiner();
      break;

    case "notifs-activer":
      message("Demande d’autorisation…");
      try {
        await activerNotifications();
        Assistant.notifications = "actif";
        message("C’est bon : vos missions et rappels arriveront sur ce téléphone ✓", 4000);
      } catch (err) {
        Assistant.notifications = await etatNotifications();
        message(err.message, 6000);
      }
      dessiner();
      break;

    case "notifs-couper":
      await desactiverNotifications();
      Assistant.notifications = "inactif";
      message("Ce téléphone ne recevra plus de notifications.", 3500);
      dessiner();
      break;

    case "rappel-nouveau": {
      const dit = await demanderTexte("Que dois-je vous rappeler ?", "Par exemple : rappelle-moi de commander du grillage demain");
      if (!dit) break;
      const lu = lireRappel(dit, isoAujourdhui()) || { texte: dit.trim(), date: isoAujourdhui() };
      try {
        const r = await appel("/api/rappels", { method: "POST", body: JSON.stringify(lu) });
        Assistant.rappels.push(r.rappel);
        message(`Noté. Je vous le rappelle ${lu.date === isoAujourdhui() ? "aujourd’hui" : "le " + formaterDate(lu.date)}.`, 4000);
        dessiner();
      } catch (err) {
        message(err.reseau ? "Pas de connexion : réessayez plus tard." : err.message, 4000);
      }
      break;
    }

    case "achat-cocher": {
      const a = Courses.articles.find((x) => x.id === id);
      if (!a) break;
      const achete = !a.acheteLe;
      a.acheteLe = achete ? Math.floor(Date.now() / 1000) : null;
      a.achetePar = achete ? moi().id : null;
      dessiner();
      try {
        await appel(`/api/achats/${id}`, { method: "PATCH", body: JSON.stringify({ achete }) });
        await Courses.charger();
      } catch (err) {
        message(err.reseau ? "Pas de réseau : réessayez une fois connecté." : err.message);
        await Courses.charger();
      }
      dessiner();
      break;
    }

    case "achat-supprimer": {
      const a = Courses.articles.find((x) => x.id === id);
      if (!a || !(await demanderConfirmation(`Retirer « ${a.libelle} » de la liste ?`, "Retirer"))) break;
      try {
        await appel(`/api/achats/${id}`, { method: "DELETE" });
        await Courses.charger();
        dessiner();
      } catch (err) {
        message(err.reseau ? "Pas de réseau : réessayez une fois connecté." : err.message);
      }
      break;
    }

    case "rappel-fait": {
      Assistant.rappels = Assistant.rappels.filter((r) => r.id !== id);
      dessiner();
      await appel(`/api/rappels/${id}`, { method: "DELETE" }).catch(() => {});
      break;
    }

    case "synchroniser":
      message("Synchronisation…");
      try {
        await synchroniser({ complet: true });
        dessiner();
        afficherReseau();
        message("À jour ✓");
      } catch (err) {
        message(err.reseau ? "Pas de connexion." : err.message, 4000);
      }
      break;
    case "deconnexion":
      if (enAttente() && !(await demanderConfirmation(`${enAttente()} saisie(s) ne sont pas encore envoyées. Se déconnecter quand même les perdrait. Continuer ?`, "Se déconnecter")))
        break;
      await deconnexion();
      location.reload();
      break;
  }
});

document.addEventListener("change", async (e) => {
  const el = e.target;
  if (el.dataset.reglageServeur === "heureBilan") {
    const heure = el.value;
    try {
      await appel("/api/push/reglages", { method: "POST", body: JSON.stringify({ heureBilan: heure }) });
      if (Etat.moi) Etat.moi.heureBilan = heure;
      message(`Bilan de la journée à ${heure} ✓`);
    } catch (err) {
      message(err.reseau ? "Pas de connexion." : err.message, 4000);
    }
    return;
  }
  if (el.dataset.reglage) {
    const cle = el.dataset.reglage;
    Reglages.definir(cle, el.type === "checkbox" ? el.checked : el.value);
    if (cle === "dicteeClavier") {
      Voix.clavier = el.checked;
      Reglages.definir("choixDictee", true); // l'agent a tranché : on n'y touche plus
    }
    appliquerReglages();
    dessiner();
    if (cle === "terrain") message(el.checked ? "Mode terrain activé" : "Mode terrain désactivé");
    if (cle === "soleil") message(el.checked ? "Mode grand soleil activé" : "Mode grand soleil désactivé");
    if (cle === "sansIA") message(el.checked ? "IA désactivée : analyse sur l’appareil, sans limite" : "IA réactivée en renfort", 3500);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if ($("#dialogues").innerHTML) {
    $("#dialogues").innerHTML = "";
    return;
  }
  if (Voix.ouvert) fermerVoix();
  else fermerFeuille();
});

addEventListener("hashchange", () => {
  if (ficheDemandee()) {
    // Une notification de mission : on va chercher la fiche, puis on l'ouvre.
    synchroniser().catch(() => {}).finally(ouvrirFicheDemandee);
    return;
  }
  dessiner();
  window.scrollTo(0, 0);
  // La liste a pu bouger depuis : un collègue a ajouté ou coché.
  if (vueCourante() === "courses") Courses.charger().then(() => vueCourante() === "courses" && dessiner());
});

// Le service worker demande d'aller quelque part (on a touché une notification).
navigator.serviceWorker?.addEventListener("message", (e) => {
  const cible = e.data?.type === "aller" && typeof e.data.aller === "string" ? e.data.aller : "";
  if (!/^#[\w-]+$/.test(cible)) return;
  if (location.hash !== cible) location.hash = cible;
  else if (ficheDemandee()) synchroniser().catch(() => {}).finally(ouvrirFicheDemandee);
});

/** « #fiche-xxx » : l'adresse qu'ouvre une notification de nouvelle mission. */
function ficheDemandee() {
  const m = /^#fiche-([\w-]+)$/.exec(location.hash);
  return m ? m[1] : null;
}

function ouvrirFicheDemandee() {
  const id = ficheDemandee();
  if (!id) return;
  history.replaceState(null, "", "#accueil");
  dessiner();
  if (vivantes().some((x) => x.id === id)) ouvrirDetail(id);
  else message("Cette intervention n’est plus disponible.", 3500);
}

/* ------------------------------------------------------------------ *
 * Connexion et démarrage
 * ------------------------------------------------------------------ */

function montrerApplication() {
  $("#ecranConnexion").classList.add("cache");
  $("#application").classList.remove("cache");
  appliquerReglages();
  dessiner();
  afficherReseau();
}

function erreurConnexion(texte) {
  const b = $("#erreurConnexion");
  b.textContent = texte || "";
  b.classList.toggle("cache", !texte);
}

/* ------------------------------------------------------------------ *
 * Connexion : chacun touche son prénom, puis tape son mot de passe — ou le
 * choisit, la première fois. Le profil est retenu sur le téléphone.
 * ------------------------------------------------------------------ */

const Connexion = { profils: [], choisi: null, cacheDe: null };
const PROFIL_RETENU = "st_profil_v1";

async function montrerConnexion() {
  $("#ecranConnexion").classList.remove("cache");
  $("#application").classList.add("cache");
  $("#profilsEtat").textContent = "Chargement…";
  try {
    Connexion.profils = (await listerProfils()).profils || [];
    $("#profilsEtat").textContent = Connexion.profils.length ? "" : "Aucun profil pour l’instant.";
  } catch (err) {
    Connexion.profils = [];
    $("#profilsEtat").textContent = err.reseau ? "Pas de connexion. Vérifiez le réseau, puis rouvrez l’application." : err.message;
  }
  dessinerProfils();
  const retenu = localStorage.getItem(PROFIL_RETENU);
  if (retenu && Connexion.profils.some((p) => p.identifiant === retenu)) choisirProfil(retenu);
  else retourProfils();
}

function dessinerProfils() {
  $("#listeProfils").innerHTML = Connexion.profils
    .map((p) => {
      const detail = [p.responsable ? "Responsable" : "", p.active ? "" : "Première connexion"].filter(Boolean).join(" · ");
      return `<button type="button" class="profil-tuile${p.active ? "" : " nouveau"}" data-profil="${esc(p.identifiant)}">
        <span class="avatar" aria-hidden="true">${esc(initiales(p.nom))}</span>
        <span class="nom">${esc(p.nom)}</span>${detail ? `<span class="detail">${detail}</span>` : ""}</button>`;
    })
    .join("");
}

function retourProfils() {
  Connexion.choisi = null;
  $("#formConnexion").classList.add("cache");
  $("#choixProfil").classList.remove("cache");
  erreurConnexion("");
}

function choisirProfil(identifiant) {
  const p = Connexion.profils.find((x) => x.identifiant === identifiant);
  if (!p) return;
  Connexion.choisi = p;
  const premiere = !p.active;
  const chef = Connexion.profils.find((x) => x.responsable && x.identifiant !== p.identifiant);
  $("#choixProfil").classList.add("cache");
  $("#formConnexion").classList.remove("cache");
  $("#identifiant").value = p.identifiant;
  $("#avatarChoisi").textContent = initiales(p.nom);
  $("#nomChoisi").textContent = p.nom;
  $("#sousTitreConnexion").textContent = premiere ? "Première connexion" : "Tapez votre mot de passe.";
  $("#blocCode").classList.toggle("cache", !premiere);
  $("#blocConfirmation").classList.toggle("cache", !premiere);
  $("#aideMdp").classList.toggle("cache", !premiere);
  for (const champ of ["#codeInscription", "#motDePasse", "#confirmation"]) $(champ).value = "";
  $("#motDePasse").setAttribute("autocomplete", premiere ? "new-password" : "current-password");
  $("#libelleMdp").textContent = premiere ? "Choisissez votre mot de passe" : "Mot de passe";
  $("#aideCode").textContent = `Donné par ${chef ? chef.nom : "le responsable"}. Il ne sert qu’une fois : ensuite, ce profil est à vous seul.`;
  $("#validerConnexion").textContent = premiere ? "Créer mon mot de passe" : "Se connecter";
  $("#aideConnexion").textContent = !premiere && chef ? `Mot de passe oublié ? ${chef.nom} peut le réinitialiser.` : "";
  afficherMdp(false);
  erreurConnexion("");
}

function afficherMdp(oui) {
  for (const champ of ["#motDePasse", "#confirmation"]) $(champ).type = oui ? "text" : "password";
  $("#voirMdp").textContent = oui ? "Masquer" : "Afficher";
  $("#voirMdp").setAttribute("aria-pressed", String(oui));
}

$("#listeProfils").addEventListener("click", (e) => {
  const b = e.target.closest("[data-profil]");
  if (!b) return;
  choisirProfil(b.dataset.profil);
  (Connexion.choisi?.active ? $("#motDePasse") : $("#codeInscription")).focus();
});
$("#changerProfil").addEventListener("click", retourProfils);
$("#voirMdp").addEventListener("click", () => afficherMdp($("#motDePasse").type === "password"));

document.addEventListener("submit", async (e) => {
  if (e.target.id !== "formAchat") return;
  e.preventDefault();
  const libelle = $("#achatLibelle").value.trim();
  if (!libelle) return;
  const bouton = e.target.querySelector("button[type=submit]");
  bouton.disabled = true;
  try {
    await appel("/api/achats", {
      method: "POST",
      body: JSON.stringify({ libelle, quantite: $("#achatQuantite").value, magasin: $("#achatMagasin").value, urgent: $("#achatUrgent").checked }),
    });
    await Courses.charger();
    dessiner();
    message("Ajouté à la liste.");
    $("#achatLibelle")?.focus();
  } catch (err) {
    bouton.disabled = false;
    message(err.reseau ? "Pas de réseau : l’article n’est pas ajouté." : err.message);
  }
});

$("#formConnexion").addEventListener("submit", async (e) => {
  e.preventDefault();
  const p = Connexion.choisi;
  if (!p) return;
  const premiere = !p.active;
  const motDePasse = $("#motDePasse").value;
  const code = $("#codeInscription").value.trim();
  if (premiere && !code) return erreurConnexion("Tapez le code d’inscription donné par le responsable.");
  if (premiere && motDePasse.length < 8) return erreurConnexion("Choisissez un mot de passe de 8 caractères au minimum.");
  if (premiere && motDePasse !== $("#confirmation").value) return erreurConnexion("Les deux mots de passe ne sont pas identiques.");
  if (!motDePasse) return erreurConnexion("Tapez votre mot de passe.");

  const bouton = $("#validerConnexion");
  bouton.disabled = true;
  erreurConnexion("");
  try {
    // Ce téléphone gardait les données de quelqu'un d'autre : on les oublie
    // avant d'ouvrir ce profil (ses fiches en attente ne partiront pas au nom d'un autre).
    if (Connexion.cacheDe && Connexion.cacheDe !== p.identifiant) viderCache();
    await connexion({ identifiant: p.identifiant, motDePasse, codeInscription: premiere ? code : undefined, resterConnecte: $("#resterConnecte").checked });
    localStorage.setItem(PROFIL_RETENU, p.identifiant);
    Connexion.cacheDe = p.identifiant;
    montrerApplication();
    ouvrirFicheDemandee();
    preparerAssistant().catch(() => {});
  } catch (err) {
    if (err.reseau) return erreurConnexion("Pas de connexion. Vérifiez le réseau.");
    erreurConnexion(err.statut === 401 ? "Mot de passe incorrect." : err.message);
    // Le profil a pu changer entre-temps : mot de passe réinitialisé par le
    // responsable, ou déjà choisi sur un autre téléphone.
    try {
      Connexion.profils = (await listerProfils()).profils || Connexion.profils;
      dessinerProfils();
      const maj = Connexion.profils.find((x) => x.identifiant === p.identifiant);
      if (maj && maj.active !== p.active) {
        choisirProfil(maj.identifiant);
        erreurConnexion(maj.active
          ? "Ce profil a déjà un mot de passe : tapez-le."
          : "Votre mot de passe a été réinitialisé : choisissez-en un nouveau avec le code d’inscription.");
      }
    } catch {
      /* on garde le message d'erreur */
    }
  } finally {
    bouton.disabled = false;
  }
});

surveillerReseau(() => {
  afficherReseau();
  if (Etat.moi) dessiner();
});

// Les feuilles montent du bas quand elles s'ouvrent, pas à chaque redessin
// (la dictée redessine sa feuille à chaque étape).
let feuilleOuverte = false;
new MutationObserver(() => {
  const fond = $("#feuilles .feuille-fond");
  if (fond && !feuilleOuverte) fond.classList.add("entree");
  feuilleOuverte = !!fond;
}).observe($("#feuilles"), { childList: true });

// Les rapports imprimés portent le logo de la commune et leur date d'édition.
addEventListener("beforeprint", () => {
  $("#dateImpression").textContent = `Édité le ${formaterDateLongue(isoAujourdhui())}${Etat.moi ? " par " + Etat.moi.nom : ""}`;
});

// Les icônes de la barre de navigation et de l'en-tête, dessinées une fois.
$$("[data-icone]").forEach((el) => (el.innerHTML = icone(el.dataset.icone, el.classList.contains("disque") ? 28 : 24)));

/* --- Proposer les notifications a la connexion ----------------- */

/** On ne harcele pas : une relance par semaine au plus, par identifiant. */
const NOTIFS_PROPOSEES = "st_notifs_proposees_v1";
const RELANCE_NOTIFS = 7 * 86400 * 1000;

function propositionNotifs(qui) {
  try {
    return JSON.parse(localStorage.getItem(NOTIFS_PROPOSEES) || "{}")[qui] || 0;
  } catch {
    return 0;
  }
}

function noterPropositionNotifs(qui) {
  try {
    const d = JSON.parse(localStorage.getItem(NOTIFS_PROPOSEES) || "{}");
    d[qui] = Date.now();
    localStorage.setItem(NOTIFS_PROPOSEES, JSON.stringify(d));
  } catch {
    /* Navigation privee : tant pis, on redemandera. */
  }
}

/**
 * A la connexion, si cet appareil n’est pas encore abonne, on propose
 * d’activer les notifications — Android, iPhone, Windows, Mac, peu importe.
 *
 * L’autorisation du navigateur est demandee depuis le bouton de la fenetre,
 * jamais toute seule : Safari et Firefox exigent un geste de l’utilisateur et
 * refusent en silence sinon, et Chrome masque les demandes spontanees. Un refus
 * etant definitif, mieux vaut poser notre propre question d’abord.
 *
 * Les cas « impossible » (iPhone pas encore ajoute a l’ecran d’accueil) et
 * « refuse » (deja refuse dans les reglages) sont ecartes : il n’y a rien a
 * demander, l’ecran « Plus → L’assistant » explique quoi faire.
 */
async function proposerNotifications() {
  if (Assistant.notifications !== "inactif") return;
  const qui = Etat.moi?.identifiant || "?";
  if (Date.now() - propositionNotifs(qui) < RELANCE_NOTIFS) return;
  noterPropositionNotifs(qui);

  const oui = await demanderConfirmation(
    "Recevoir sur cet appareil les missions qu’on vous confie et vos rappels ?",
    "Activer",
    false,
  );
  if (!oui) return;

  message("Demande d’autorisation…");
  try {
    await activerNotifications();
    Assistant.notifications = "actif";
    message("C’est bon : vos missions et rappels arriveront sur cet appareil ✓", 4000);
  } catch (err) {
    Assistant.notifications = await etatNotifications();
    message(err.message, 6000);
  }
  dessiner();
}


/** Une fois connecté : l'état des IA, les rappels, et les notifications de ce téléphone. */
async function preparerAssistant() {
  const etat = await etatIA().catch(() => null);
  if (etat) Etat.ia = etat.fournisseurs || Etat.ia;
  await enregistrerServiceWorker();
  Assistant.notifications = await etatNotifications();
  await Assistant.rafraichirRappels();
  await Courses.charger();
  dessiner();
  // Sans await : la question ne doit pas retarder l'ouverture de l'application.
  proposerNotifications();
}

(async function demarrer() {
  Reglages.charger();
  reglagesParDefautSelonAppareil();
  Assistant.charger();
  Voix.clavier = Reglages.valeurs.dicteeClavier;
  appliquerReglages();

  // On affiche d'abord ce qui est en cache : l'application s'ouvre même sans
  // réseau, puis se met à jour en arrière-plan.
  const avaitSession = chargerCache();
  Connexion.cacheDe = Etat.moi?.identifiant || null;
  if (avaitSession) montrerApplication();
  try {
    await synchroniser({ complet: true });
    montrerApplication();
    ouvrirFicheDemandee();
    await preparerAssistant();
  } catch (err) {
    if (err.reseau && avaitSession) {
      ouvrirFicheDemandee();
      afficherReseau();
      message("Hors ligne : affichage des dernières données connues.", 4000);
      viderFile().then(afficherReseau);
    } else if (!avaitSession || err.statut === 401) {
      // Pas encore connecté, ou session terminée (mot de passe réinitialisé,
      // six mois sans ouvrir l'application) : on choisit son profil.
      montrerConnexion();
    }
  }
})();
