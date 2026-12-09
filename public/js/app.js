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
  modifierAgent, modifierIntervention, supprimerIntervention, supprimerPhoto, surveillerReseau,
  synchroniser, viderFile,
} from "./donnees.js";
import {
  JOURS, MOIS, PRIORITES, STATUTS, ajouterJours, analyserLocalement, aujourdhui, ecartMinutes,
  ficheComplete, ficheVide, formaterDate, formaterDateLongue, formaterDuree, initiales, iso,
  isoAujourdhui, majuscule, nettoyerFicheIA, normaliser, pad, parseISO,
} from "./analyse-locale.js";
import { messages as messagesAssistant, lireRappel } from "./assistant.js";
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
  r.innerHTML = `<div class="message">${esc(texte)}</div>`;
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
      <textarea id="saisieTexte" rows="3" placeholder="${esc(exemple)}"
        style="width:100%;font-size:16px;padding:10px;border-radius:10px;border:1px solid var(--bord)"></textarea>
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
    <h3 style="font-size:19px;margin-bottom:10px">${esc(titre)}</h3>
    <div style="font-size:16px;margin-bottom:16px">${html}</div>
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
  Etat.categories.find((c) => c.id === id) || { id: "?", emoji: "❔", nom: "Sans catégorie", couleur: "#888" };
const nomAgent = (id) => (Etat.agents.find((a) => a.id === id) || {}).nom || "Agent retiré";
const lieuxConnus = () =>
  [...new Set(Etat.interventions.map((i) => (i.lieu || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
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
        informer("Micro autorisé", "<p style='margin:0'>Le micro fonctionne, mais ce navigateur ne sait pas transformer la voix en texte. Utilisez <b>Chrome</b> (Android) ou <b>Safari</b> (iPhone), ou la touche 🎤 de votre clavier.</p>");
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
     <p style="margin:0">En attendant, la touche 🎤 de votre clavier fonctionne toujours.</p>`,
  );
}

/* ------------------------------------------------------------------ *
 * Saisie vocale
 * ------------------------------------------------------------------ */

const Voix = { ouvert: false, fiche: null, deduits: [], question: null, historique: [], occupe: false, moteur: null, saisie: "", clavier: false };

function ouvrirVoix() {
  Object.assign(Voix, { ouvert: true, fiche: null, deduits: [], question: null, historique: [], occupe: false, moteur: null, saisie: "" });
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
  if (f.heureDebut || f.heureFin) p.push(`Horaires : de ${f.heureDebut || "?"} à ${f.heureFin || "?"}`);
  if (f.dureeMin) p.push("Durée : " + formaterDuree(f.dureeMin));
  if (f.agents?.length) p.push("Agents : " + f.agents.map(nomAgent).join(", "));
  if (f.statut) p.push("Statut : " + STATUTS[f.statut]);
  if (f.priorite === "urgent") p.push("Priorité urgente");
  if (f.materiel) p.push("Matériel : " + f.materiel);
  const manque = [];
  if (!f.titre) manque.push("le titre");
  if (!f.categorieId) manque.push("la catégorie");
  if (!f.lieu) manque.push("le lieu");
  if (!f.date) manque.push("la date");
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
  return `<div class="bandeau ${ia ? "info" : ""}">
    <span aria-hidden="true">${ia ? "✨" : "📴"}</span>
    <span>${ia
      ? "<b>Analyse sur l’appareil.</b> L’IA n’est appelée qu’en renfort, si la fiche reste incomplète."
      : "<b>Analyse sur l’appareil.</b> Gratuite, illimitée, même sans réseau."}</span></div>`;
}

const boutonMicro = (grand, cible, suite) =>
  `<button class="${grand ? "micro-grand" : "micro-petit"}" data-micro data-action="micro" data-cible="${cible}" data-suite="${suite}" aria-label="Parler">🎤</button>`;

function ligneRelecture(cle, libelle, controle, manquant) {
  const deduit = Voix.deduits.includes(cle);
  return `<div class="relecture-ligne"><div class="k">${libelle}${
    manquant ? '<span class="drapeau manquant">manquant</span>' : deduit ? '<span class="drapeau deduit">déduit</span>' : ""
  }</div><div class="v">${controle}</div></div>`;
}

function dessinerVoix() {
  if (!Voix.ouvert) return;
  const f = Voix.fiche;
  let corps = "";

  if (Voix.occupe) {
    corps = `<div class="occupe"><span class="tourne"></span>Je prépare la fiche…</div>`;
  } else if (!f && modeClavier()) {
    corps = `<ol class="guide">
        <li><span class="num">1</span>Touchez la zone verte ci-dessous</li>
        <li><span class="num">2</span>Touchez la touche 🎤 de votre clavier et racontez votre intervention</li>
        <li><span class="num">3</span>Touchez « Préparer la fiche »</li>
      </ol>
      <label class="sr" for="zoneVoix">Ce que vous avez fait</label>
      <textarea id="zoneVoix" class="zone-dictee" placeholder="Ex. Aujourd’hui j’ai tondu le stade de 8 h à 11 h 30, c’est terminé.">${esc(Voix.saisie)}</textarea>
      <p class="note">iPhone : la touche 🎤 est en bas à droite du clavier (sinon Réglages › Général › Clavier › Dictée). Android : 🎤 en haut à droite.</p>
      <button class="btn primaire bloc" data-action="analyser">Préparer la fiche</button>
      <div class="exemple" style="margin-top:14px">Dites quoi, où, quand, combien de temps, et si c’est terminé. Vous vérifiez tout avant d’enregistrer.</div>
      <p class="moteur">${esc(noteMoteur())}</p>
      <button class="btn signal bloc" data-action="autoriser-micro" style="margin-top:6px">🎙️ Autoriser le micro du téléphone</button>`;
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
      <p style="text-align:center"><button class="lien" data-action="clavier-oui">Le micro ne marche pas ? Utiliser le micro du clavier</button>${estApple ? '<br><span class="note">Sur iPhone : touchez la zone de texte, puis le 🎤 en bas à droite de votre clavier.</span>' : ""}</p>`;
  } else {
    const optCats =
      `<option value="">— choisir —</option>` +
      Etat.categories.map((c) => `<option value="${esc(c.id)}" ${f.categorieId === c.id ? "selected" : ""}>${esc(c.emoji)} ${esc(c.nom)}</option>`).join("");
    const optStatuts =
      `<option value="">— choisir —</option>` +
      Object.entries(STATUTS).map(([k, v]) => `<option value="${k}" ${f.statut === k ? "selected" : ""}>${v}</option>`).join("");
    const optPrios = Object.entries(PRIORITES).map(([k, v]) => `<option value="${k}" ${f.priorite === k ? "selected" : ""}>${v}</option>`).join("");
    const manque = [];
    if (!f.titre) manque.push("titre");
    if (!f.categorieId) manque.push("catégorie");
    if (!f.date) manque.push("date");
    if (!f.statut) manque.push("statut");

    corps = `
      ${Voix.question
        ? `<div class="question"><div class="rond" aria-hidden="true">?</div><p>${esc(Voix.question)}</p>
           <button class="btn-icone" data-action="dire-question" aria-label="Lire la question">🔊</button></div>`
        : `<div class="question"><div class="rond" aria-hidden="true">✓</div><p>Vérifiez la fiche puis enregistrez.</p></div>`}
      <div class="reponse">
        ${modeClavier() ? "" : boutonMicro(false, "zoneVoix", "analyser")}
        <textarea id="zoneVoix" placeholder="Répondez ou corrigez : « Non, c’était à la mairie »">${esc(Voix.saisie)}</textarea>
        <button class="btn primaire petit" data-action="analyser">Envoyer</button>
      </div>
      ${modeClavier()
        ? `<p class="note" style="margin-bottom:12px">Touchez la zone de texte puis 🎤 sur votre clavier pour répondre.</p>`
        : `<p class="etat-micro note" id="etatMicro" style="margin-bottom:12px">Touchez le micro pour répondre ou corriger</p>`}
      <div class="entete-section" style="align-items:center">
        <h3 style="font-size:17px">Fiche détectée</h3>
        <button class="btn petit" data-action="dire-fiche">🔊 Relire la fiche</button>
      </div>
      <div class="relecture" id="formRelecture">
        ${ligneRelecture("titre", "Titre", `<input type="text" name="titre" value="${esc(f.titre || "")}">`, !f.titre)}
        ${ligneRelecture("categorieId", "Catégorie", `<select name="categorieId">${optCats}</select>`, !f.categorieId)}
        ${ligneRelecture("lieu", "Lieu", `<input type="text" name="lieu" list="listeLieux" value="${esc(f.lieu || "")}" placeholder="Non renseigné">`, !f.lieu)}
        ${ligneRelecture("date", "Date", `<input type="date" name="date" value="${esc(f.date || "")}">`, !f.date)}
        ${ligneRelecture("heureDebut", "Début", `<input type="time" name="heureDebut" value="${esc(f.heureDebut || "")}">`, false)}
        ${ligneRelecture("heureFin", "Fin", `<input type="time" name="heureFin" value="${esc(f.heureFin || "")}">`, false)}
        ${ligneRelecture("dureeMin", "Durée", `<span id="dureeAffichee">${f.dureeMin ? esc(formaterDuree(f.dureeMin)) : '<span class="note">Non renseignée</span>'}</span>`, false)}
        ${ligneRelecture("statut", "Statut", `<select name="statut">${optStatuts}</select>`, !f.statut)}
        ${ligneRelecture("priorite", "Priorité", `<select name="priorite">${optPrios}</select>`, false)}
        ${ligneRelecture("agents", "Agents", f.agents?.length ? esc(f.agents.map(nomAgent).join(", ")) : '<span class="note">Vous</span>', false)}
        ${f.materiel ? ligneRelecture("materiel", "Matériel", `<input type="text" name="materiel" value="${esc(f.materiel)}">`, false) : ""}
        ${ligneRelecture("description", "Description", `<span class="note">${esc(f.description || "—")}</span>`, false)}
      </div>
      ${manque.length ? `<p class="note">Il manque : <b>${esc(manque.join(", "))}</b>. Répondez à la voix ou complétez ci-dessus.</p>` : ""}
      ${Voix.historique.length
        ? `<details><summary class="note">Ce que vous avez dit (${Voix.historique.length})</summary>
           <ul class="note">${Voix.historique.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></details>`
        : ""}
      <p class="moteur">${esc(noteMoteur())}${Voix.moteur && Voix.moteur !== "appareil" ? ` · renfort : ${esc(Voix.moteur)}` : ""}</p>
      <datalist id="listeLieux">${lieuxConnus().map((l) => `<option value="${esc(l)}">`).join("")}</datalist>`;
  }

  const enregistrable = f && f.titre && f.categorieId && f.date && f.statut;
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true" aria-labelledby="titreVoix">
    <div class="feuille-tete">
      <button class="btn-icone" data-action="fermer-voix" aria-label="Fermer">✕</button>
      <h2 id="titreVoix">Ajouter avec la voix</h2>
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
      if (champ.name === "heureDebut" || champ.name === "heureFin") {
        if (Voix.fiche.heureDebut && Voix.fiche.heureFin) Voix.fiche.dureeMin = ecartMinutes(Voix.fiche.heureDebut, Voix.fiche.heureFin);
        $("#dureeAffichee").textContent = Voix.fiche.dureeMin ? formaterDuree(Voix.fiche.dureeMin) : "Non renseignée";
      }
      const v = Voix.fiche;
      const ok = !!(v.titre && v.categorieId && v.date && v.statut);
      $$('[data-action="voix-enregistrer"],[data-action="voix-suivante"]').forEach((b) => (b.disabled = !ok));
    });
  }
  const zone = $("#zoneVoix");
  if (zone) zone.addEventListener("input", () => (Voix.saisie = zone.value));
}

function ficheVersIntervention(f) {
  return {
    titre: f.titre || "",
    categorieId: f.categorieId || "div",
    description: f.description || "",
    lieu: f.lieu || "",
    date: f.date || isoAujourdhui(),
    heureDebut: f.heureDebut || "",
    heureFin: f.heureFin || "",
    dureeMin: f.dureeMin || null,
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
  titre: "", categorieId: "", description: "", lieu: "", date: isoAujourdhui(), heureDebut: "", heureFin: "",
  dureeMin: null, statut: "a_faire", priorite: "normal", materiel: "", observations: "",
  agents: [moi().id], photos: [], source: "manuel",
});

function blocPhotos(moment, libelle) {
  const iv = Formulaire.iv;
  const posees = (iv.photos || []).filter((p) => p.moment === moment);
  const attente = Formulaire.photosEnAttente[moment];
  return `<fieldset><legend>${libelle}</legend><div class="photos">
    ${posees.map((p) => `<div class="photo"><img src="${esc(p.url)}" alt="${libelle}" data-action="agrandir" data-src="${esc(p.url)}">
      ${Formulaire.nouvelle ? "" : `<button type="button" data-action="photo-supprimer" data-id="${esc(p.id)}" aria-label="Retirer la photo">✕</button>`}</div>`).join("")}
    ${attente.map((_, i) => `<div class="photo" style="display:grid;place-items:center"><span class="note">en attente ${i + 1}</span></div>`).join("")}
    <label class="photo-ajout">📷<br>Ajouter<input type="file" accept="image/*" capture="environment" multiple data-photo="${moment}"></label>
  </div>${Formulaire.nouvelle ? '<p class="note">Les photos seront envoyées après l’enregistrement.</p>' : ""}</fieldset>`;
}

function dessinerFormulaire() {
  const iv = Formulaire.iv;
  const h = iv.dureeMin ? Math.floor(iv.dureeMin / 60) : "";
  const m = iv.dureeMin ? iv.dureeMin % 60 : "";
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true" aria-labelledby="titreForm">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">✕</button>
      <h2 id="titreForm">${Formulaire.nouvelle ? "Nouvelle intervention" : "Modifier l’intervention"}</h2></div>
    <form class="feuille-corps" id="formIntervention" novalidate>
      <div class="champ"><label for="c_titre">Titre *</label>
        <input type="text" id="c_titre" name="titre" value="${esc(iv.titre)}" placeholder="Ex. Réparation de la porte de la classe 2" required></div>
      <fieldset><legend>Catégorie *</legend><div class="seg choix-cat">
        ${Etat.categories.map((c) => `<input type="radio" name="categorieId" id="cat_${esc(c.id)}" value="${esc(c.id)}" ${iv.categorieId === c.id ? "checked" : ""}>
          <label for="cat_${esc(c.id)}">${esc(c.emoji)} ${esc(c.nom)}</label>`).join("")}
      </div></fieldset>
      <div class="champ"><label for="c_lieu">Lieu ou bâtiment</label>
        <input type="text" id="c_lieu" name="lieu" list="listeLieux2" value="${esc(iv.lieu)}" placeholder="Ex. École Jean-Moulin">
        <datalist id="listeLieux2">${lieuxConnus().map((l) => `<option value="${esc(l)}">`).join("")}</datalist></div>
      <div class="champ"><label for="c_date">Date *</label><input type="date" id="c_date" name="date" value="${esc(iv.date)}"></div>
      <div class="deux">
        <div class="champ"><label for="c_hd">Début</label><input type="time" id="c_hd" name="heureDebut" value="${esc(iv.heureDebut)}"></div>
        <div class="champ"><label for="c_hf">Fin</label><input type="time" id="c_hf" name="heureFin" value="${esc(iv.heureFin)}"></div>
      </div>
      <div class="champ"><span class="lab">Durée</span><div class="deux">
        <label><span class="sr">Heures</span><input type="number" min="0" max="99" name="dureeH" value="${h}" placeholder="heures" inputmode="numeric"></label>
        <label><span class="sr">Minutes</span><input type="number" min="0" max="59" step="5" name="dureeM" value="${m}" placeholder="minutes" inputmode="numeric"></label></div>
        <span class="aide">Calculée automatiquement à partir des heures de début et de fin.</span></div>
      <fieldset><legend>Statut</legend><div class="seg">
        ${Object.entries(STATUTS).map(([k, v]) => `<input type="radio" name="statut" id="st_${k}" value="${k}" ${iv.statut === k ? "checked" : ""}>
          <label for="st_${k}"><span class="point ${k}"></span>${v}</label>`).join("")}
      </div></fieldset>
      <fieldset><legend>Priorité</legend><div class="seg">
        ${Object.entries(PRIORITES).map(([k, v]) => `<input type="radio" name="priorite" id="pr_${k}" value="${k}" ${iv.priorite === k ? "checked" : ""}>
          <label for="pr_${k}">${k === "urgent" ? "🔴 " : ""}${v}</label>`).join("")}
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
  f.addEventListener("input", (e) => {
    if (e.target.name === "heureDebut" || e.target.name === "heureFin") {
      const dm = ecartMinutes(f.heureDebut.value, f.heureFin.value);
      if (dm != null) {
        f.dureeH.value = Math.floor(dm / 60);
        f.dureeM.value = dm % 60;
      }
    }
  });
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
  iv.date = f.date.value;
  iv.heureDebut = f.heureDebut.value;
  iv.heureFin = f.heureFin.value;
  const H = parseInt(f.dureeH.value || "0", 10);
  const M = parseInt(f.dureeM.value || "0", 10);
  iv.dureeMin = H || M ? H * 60 + M : null;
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
  if (!iv.date) return message("Indiquez une date.");
  if (!iv.agents.length) iv.agents = [moi().id];
  const champs = {
    titre: iv.titre, categorieId: iv.categorieId, description: iv.description, lieu: iv.lieu, date: iv.date,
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
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">✕</button><h2 id="titreDetail">Intervention</h2></div>
    <div class="feuille-corps">
      <div class="tete-detail">
        <div class="badge-cat" style="background:${esc(c.couleur)}22">${esc(c.emoji)}</div>
        <div><h3>${esc(iv.titre)}</h3><div class="note">${esc(c.nom)}</div>
          <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">
            <span class="pastille ${iv.statut}">${STATUTS[iv.statut]}</span>
            ${iv.priorite === "urgent" ? '<span class="pastille urgent">Urgent</span>' : ""}
            ${iv.source === "voix" ? '<span class="pastille neutre">🎤 Voix</span>' : ""}
            ${iv.enAttente ? '<span class="pastille neutre">⏳ à envoyer</span>' : ""}
          </div></div></div>
      ${modifiable
        ? `<div class="statut-rapide" role="group" aria-label="Changer le statut">
            ${Object.entries(STATUTS).map(([k, v]) => `<button class="${k}" aria-pressed="${iv.statut === k}" data-action="statut" data-id="${esc(iv.id)}" data-s="${k}">${v}</button>`).join("")}
           </div>`
        : ""}
      <dl class="dl">
        ${ligne("Date", esc(formaterDateLongue(iv.date)))}
        ${ligne("Horaires", iv.heureDebut || iv.heureFin ? esc(`${iv.heureDebut || "?"} → ${iv.heureFin || "?"}`) : "")}
        ${ligne("Durée", iv.dureeMin ? esc(formaterDuree(iv.dureeMin)) : "")}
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

const VUES = ["accueil", "historique", "agenda", "statistiques", "equipe", "plus", "categories", "agents"];

/* --- L'assistant -------------------------------------------------- */

const Assistant = {
  rappels: [],
  ecartes: {},           // messages mis de côté : { id: horodatage }
  notifications: "inactif",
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

const TONS = {
  urgent: { fond: "#B3261E", emoji: "🔴" },
  nouveau: { fond: "var(--primary)", emoji: "📬" },
  attention: { fond: "#B26A00", emoji: "⏰" },
  rappel: { fond: "#5B4B8A", emoji: "🔔" },
  info: { fond: "var(--primary)", emoji: "📋" },
  bilan: { fond: "#3A6B5F", emoji: "✅" },
  calme: { fond: "#6B7B78", emoji: "🌿" },
};

function carteAssistant() {
  const liste = Assistant.messages();
  const m = liste[0];
  const ton = TONS[m.ton] || TONS.info;
  const autres = liste.length - 1;
  return `<div class="carte assistant" style="border-left:5px solid ${ton.fond}">
    <div style="display:flex;gap:10px;align-items:flex-start">
      <span style="font-size:22px;line-height:1.2" aria-hidden="true">${ton.emoji}</span>
      <div style="flex:1;min-width:0">
        <h3 style="margin:0 0 4px">${esc(m.titre)}</h3>
        <p style="margin:0 0 10px">${esc(m.texte)}</p>
        <div class="outils" style="margin:0">
          ${m.fiches?.length ? `<button class="btn petit" data-action="assistant-voir" data-id="${esc(m.fiches[0])}">Voir</button>` : ""}
          ${m.aller ? `<button class="btn petit" data-action="aller" data-vue="${esc(m.aller.replace("#", ""))}">Ouvrir</button>` : ""}
          ${m.rappel ? `<button class="btn petit" data-action="rappel-fait" data-id="${esc(m.rappel)}">C’est fait</button>` : ""}
          ${m.ton === "calme" ? "" : `<button class="btn petit discret" data-action="assistant-ecarter" data-id="${esc(m.id)}">Plus tard</button>`}
        </div>
        ${autres > 0 ? `<p class="note" style="margin:10px 0 0">${autres} autre${autres > 1 ? "s" : ""} point${autres > 1 ? "s" : ""} à voir plus bas.</p>` : ""}
      </div>
    </div>
    ${autres > 0 ? `<ul class="menu" style="margin-top:12px">${liste.slice(1, 4).map((x) => `
      <li><button data-action="${x.fiches?.length ? "assistant-voir" : "aller"}" ${x.fiches?.length ? `data-id="${esc(x.fiches[0])}"` : `data-vue="${esc((x.aller || "#accueil").replace("#", ""))}"`}>
        <span class="ico">${(TONS[x.ton] || TONS.info).emoji}</span>
        <span class="tx">${esc(x.titre)}<small>${esc(x.texte)}</small></span><span class="chev">›</span></button></li>`).join("")}</ul>` : ""}
  </div>`;
}
const vueCourante = () => {
  const h = location.hash.replace("#", "");
  return VUES.includes(h) ? h : "accueil";
};

function ficheHTML(iv) {
  const c = categorie(iv.categorieId);
  return `<li><button class="fiche ${iv.priorite === "urgent" && iv.statut !== "termine" ? "urgent" : ""}" data-action="detail" data-id="${esc(iv.id)}">
    <span class="badge-cat" style="background:${esc(c.couleur)}22" aria-hidden="true">${esc(c.emoji)}</span>
    <span style="flex:1;min-width:0">
      <span class="t">${esc(iv.titre)}</span>
      <span class="m"><span>${esc(formaterDate(iv.date))}${iv.heureDebut ? " · " + esc(iv.heureDebut) : ""}</span>
        ${iv.lieu ? `<span>📍 ${esc(iv.lieu)}</span>` : ""}${iv.dureeMin ? `<span>⏱ ${esc(formaterDuree(iv.dureeMin))}</span>` : ""}</span>
      <span class="m" style="margin-top:6px"><span class="pastille ${iv.statut}">${STATUTS[iv.statut]}</span>
        ${iv.priorite === "urgent" ? '<span class="pastille urgent">Urgent</span>' : ""}
        ${iv.source === "voix" ? '<span class="pastille neutre">🎤</span>' : ""}
        ${iv.enAttente ? '<span class="pastille neutre">⏳</span>' : ""}</span>
    </span></button></li>`;
}

function premiersPas() {
  if (vivantes().length) return "";
  return `<div class="carte" style="background:var(--primary-soft);border-color:var(--primary)">
    <h3>Premiers pas</h3>
    <p class="note" style="margin-top:0">L’application est vide : aucune intervention d’exemple. Tout ce que vous saisirez sera le travail réel du service.</p>
    <ol style="margin:0 0 12px;padding-left:22px;font-size:15px">
      <li>Adaptez les catégories à votre commune dans <b>Plus › Catégories</b>.</li>
      <li>Enregistrez votre première intervention à la voix ou au clavier.</li>
      ${estResponsable() ? "<li>Répartissez le travail depuis <b>Plus › Équipe</b>.</li>" : ""}
    </ol></div>`;
}

function vueAccueil() {
  const liste = vivantes();
  const compte = (s) => liste.filter((i) => i.statut === s).length;
  const mesFiches = liste
    .filter((i) => i.agents?.includes(moi().id) && i.statut !== "termine")
    .sort((a, b) => (b.priorite === "urgent") - (a.priorite === "urgent") || a.date.localeCompare(b.date));
  const prevues = liste
    .filter((i) => i.statut !== "termine")
    .sort((a, b) => (b.priorite === "urgent") - (a.priorite === "urgent") || a.date.localeCompare(b.date))
    .slice(0, 6);
  const recentes = liste
    .filter((i) => i.statut === "termine")
    .sort((a, b) => b.date.localeCompare(a.date) || (b.modifieLe || 0) - (a.modifieLe || 0))
    .slice(0, 6);
  const heure = new Date().getHours();

  return `${premiersPas()}
    ${carteAssistant()}
    <div class="bonjour"><div class="date">${esc(majuscule(formaterDateLongue(isoAujourdhui())))}</div>
      <h2>${heure < 18 ? "Bonjour" : "Bonsoir"} ${esc(moi().nom.split(" ")[0])}</h2></div>
    <button class="voix-hero" data-action="voix"><span class="disque" aria-hidden="true">🎤</span>
      <span><strong>Ajouter avec la voix</strong><span>Racontez ce que vous avez fait, la fiche se remplit toute seule.</span></span></button>
    <div class="actions-ligne"><button class="btn primaire" data-action="nouvelle">＋ Nouvelle intervention</button></div>
    <div class="compteurs" role="group" aria-label="Interventions par statut">
      ${["a_faire", "en_cours", "termine"].map((s) => `<button data-action="filtre-statut" data-s="${s}">
        <span class="n">${compte(s)}</span><span class="l"><span class="point ${s}"></span>${STATUTS[s]}</span></button>`).join("")}
    </div>
    ${mesFiches.length
      ? `<section style="margin-bottom:22px"><div class="entete-section"><h3>Mon travail · ${mesFiches.length}</h3>
         ${estResponsable() ? '<button class="lien" data-action="aller" data-vue="equipe">Équipe</button>' : ""}</div>
         <ul class="liste">${mesFiches.slice(0, 6).map(ficheHTML).join("")}</ul>
         ${mesFiches.length > 6 ? `<button class="lien" data-action="mon-travail">Voir mes ${mesFiches.length} interventions ›</button>` : ""}</section>`
      : vivantes().length
        ? `<div class="vide" style="margin-bottom:22px">Rien ne vous est assigné pour le moment.</div>`
        : ""}
    <div class="duo">
      <section><div class="entete-section"><h3>Prévues et en cours${estResponsable() ? " · équipe" : ""}</h3>
        <button class="lien" data-action="aller" data-vue="agenda">Agenda</button></div>
        ${prevues.length ? `<ul class="liste">${prevues.map(ficheHTML).join("")}</ul>` : '<div class="vide">Rien de prévu pour le moment.</div>'}</section>
      <section><div class="entete-section"><h3>Terminées récemment</h3>
        <button class="lien" data-action="aller" data-vue="historique">Tout voir</button></div>
        ${recentes.length ? `<ul class="liste">${recentes.map(ficheHTML).join("")}</ul>`
          : '<div class="vide">Aucune intervention terminée.<br><button class="btn signal" data-action="voix" style="margin-top:10px">🎤 Enregistrer la première</button></div>'}</section>
    </div>`;
}

/* --- Historique ---------------------------------------------------- */

const Filtres = { q: "", du: "", au: "", cat: "", lieu: "", agent: "", statut: "", prio: "", ouverts: false };

function filtrees() {
  const mots = normaliser(Filtres.q).split(" ").filter(Boolean);
  return vivantes()
    .filter((i) => {
      if (Filtres.du && i.date < Filtres.du) return false;
      if (Filtres.au && i.date > Filtres.au) return false;
      if (Filtres.cat && i.categorieId !== Filtres.cat) return false;
      if (Filtres.lieu && !normaliser(i.lieu).includes(normaliser(Filtres.lieu))) return false;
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
    .sort((a, b) => b.date.localeCompare(a.date) || (b.heureDebut || "").localeCompare(a.heureDebut || ""));
}

function jetonsActifs() {
  const j = [];
  if (Filtres.du || Filtres.au) j.push(["periode", `📅 ${Filtres.du ? formaterDate(Filtres.du) : "…"} → ${Filtres.au ? formaterDate(Filtres.au) : "…"}`]);
  if (Filtres.cat) j.push(["cat", `${categorie(Filtres.cat).emoji} ${categorie(Filtres.cat).nom}`]);
  if (Filtres.lieu) j.push(["lieu", `📍 ${Filtres.lieu}`]);
  if (Filtres.agent) j.push(["agent", `👷 ${nomAgent(Filtres.agent)}`]);
  if (Filtres.statut) j.push(["statut", STATUTS[Filtres.statut]]);
  if (Filtres.prio) j.push(["prio", `Priorité ${PRIORITES[Filtres.prio].toLowerCase()}`]);
  if (Filtres.q) j.push(["q", `« ${Filtres.q} »`]);
  return j;
}

function vueHistorique() {
  const liste = filtrees();
  const groupes = {};
  liste.forEach((i) => {
    const k = i.date.slice(0, 7);
    (groupes[k] = groupes[k] || []).push(i);
  });
  const jetons = jetonsActifs();
  const choix = (nom, options, valeur, libelle) => `<div class="champ"><label for="f_${nom}">${libelle}</label>
    <select id="f_${nom}" data-filtre="${nom}"><option value="">Tous</option>
    ${options.map(([v, l]) => `<option value="${esc(v)}" ${valeur === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`;
  const total = liste.reduce((s, i) => s + (+i.dureeMin || 0), 0);

  return `<h2 class="titre-vue">Historique</h2>
    <div class="recherche"><input type="search" id="rechercheTexte" value="${esc(Filtres.q)}" placeholder="Rechercher : école, fuite, tonte…" aria-label="Rechercher">
      <button class="btn-icone" data-action="bascule-filtres" aria-expanded="${Filtres.ouverts}" aria-label="Filtres">⚙️</button></div>
    <div class="filtres ${Filtres.ouverts ? "" : "cache"}">
      <div class="deux">
        <div class="champ"><label for="f_du">Du</label><input type="date" id="f_du" data-filtre="du" value="${esc(Filtres.du)}"></div>
        <div class="champ"><label for="f_au">Au</label><input type="date" id="f_au" data-filtre="au" value="${esc(Filtres.au)}"></div></div>
      <div class="deux">${choix("cat", Etat.categories.map((c) => [c.id, c.emoji + " " + c.nom]), Filtres.cat, "Catégorie")}
        ${choix("lieu", lieuxConnus().map((l) => [l, l]), Filtres.lieu, "Lieu")}</div>
      <div class="trois">${choix("agent", Etat.agents.map((a) => [a.id, a.nom]), Filtres.agent, "Agent")}
        ${choix("statut", Object.entries(STATUTS), Filtres.statut, "Statut")}
        ${choix("prio", Object.entries(PRIORITES), Filtres.prio, "Priorité")}</div>
    </div>
    ${jetons.length
      ? `<div class="filtres-actifs">${jetons.map(([k, l]) => `<button data-action="retirer-filtre" data-k="${k}" aria-label="Retirer le filtre ${esc(l)}">${esc(l)} ✕</button>`).join("")}
         <button class="lien" data-action="vider-filtres">Tout effacer</button></div>`
      : ""}
    <div class="compte-resultats">${liste.length} intervention${liste.length > 1 ? "s" : ""} · ${esc(formaterDuree(total))} au total</div>
    ${liste.length
      ? Object.entries(groupes).map(([k, arr]) => `<div class="tete-mois">${esc(majuscule(MOIS[+k.slice(5) - 1]))} ${esc(k.slice(0, 4))}</div>
         <ul class="liste">${arr.map(ficheHTML).join("")}</ul>`).join("")
      : '<div class="vide">Aucune intervention ne correspond. Essayez d’enlever un filtre.</div>'}
    ${liste.length
      ? `<div class="outils"><button class="btn petit" data-action="export-csv">⬇️ Tableur (CSV)</button>
         <button class="btn petit" data-action="imprimer">🖨️ Imprimer / PDF</button></div>`
      : ""}`;
}

/* --- Agenda -------------------------------------------------------- */

const Cal = { mode: "mois", ref: aujourdhui() };
const duJour = (dateISO) => vivantes().filter((i) => i.date === dateISO).sort((a, b) => (a.heureDebut || "99").localeCompare(b.heureDebut || "99"));
const classeBarre = (i) => (i.priorite === "urgent" && i.statut !== "termine" ? "urg" : i.categorieId === "evt" ? "evt" : i.statut);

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
        data-action="cal-jour" data-d="${ds}" aria-label="${esc(formaterDateLongue(ds))} : ${items.length} intervention${items.length > 1 ? "s" : ""}">
        <span class="num">${d.getDate()}</span>
        ${items.slice(0, 3).map((i) => `<span class="barre ${classeBarre(i)}"></span>`).join("")}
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
        ${items.length ? `<ul class="liste">${items.map(ficheHTML).join("")}</ul>` : '<div class="note">—</div>'}</div>`;
    }
  } else {
    const ds = iso(r);
    const items = duJour(ds);
    titre = formaterDateLongue(ds);
    corps = items.length
      ? `<ul class="liste">${items.map(ficheHTML).join("")}</ul>`
      : `<div class="vide">Aucune intervention ce jour-là.<br><button class="btn primaire" data-action="nouvelle-le" data-d="${ds}" style="margin-top:10px">＋ Programmer une intervention</button></div>`;
  }

  return `<h2 class="titre-vue">Agenda</h2>
    <div class="modes" role="group" aria-label="Vue">
      ${[["jour", "Jour"], ["semaine", "Semaine"], ["mois", "Mois"]].map(([k, l]) => `<button aria-pressed="${Cal.mode === k}" data-action="cal-mode" data-m="${k}">${l}</button>`).join("")}</div>
    <div class="barre-cal"><button class="btn-icone" data-action="cal-nav" data-n="-1" aria-label="Précédent">‹</button>
      <h3>${esc(majuscule(titre))}</h3>
      <button class="btn petit" data-action="cal-aujourdhui">Aujourd’hui</button>
      <button class="btn-icone" data-action="cal-nav" data-n="1" aria-label="Suivant">›</button></div>
    ${corps}
    <div class="legende"><span><span class="point a_faire"></span>Programmé</span><span><span class="point en_cours"></span>En cours</span>
      <span><span class="point termine"></span>Terminé</span>
      <span><span class="point" style="background:var(--event)"></span>Événement</span>
      <span><span class="point" style="background:var(--urgent)"></span>Urgent</span></div>`;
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

function barresH(lignes, format = (v) => v) {
  const max = Math.max(1, ...lignes.map((l) => l[1]));
  return lignes
    .map(([l, v, c]) => `<div class="barre-h"><span class="lab" title="${esc(l)}">${esc(l)}</span>
      <span class="piste"><span class="remplissage" style="width:${(v / max) * 100}%${c ? ";background:" + esc(c) : ""}"></span></span>
      <span class="val">${esc(format(v))}</span></div>`)
    .join("");
}

function agregats(liste) {
  const parCat = Etat.categories
    .map((c) => {
      const l = liste.filter((i) => i.categorieId === c.id);
      return { c, n: l.length, min: l.reduce((s, i) => s + (+i.dureeMin || 0), 0) };
    })
    .filter((x) => x.n);
  const parLieu = {};
  liste.forEach((i) => {
    const k = i.lieu || "Non précisé";
    parLieu[k] = parLieu[k] || { n: 0, min: 0 };
    parLieu[k].n++;
    parLieu[k].min += +i.dureeMin || 0;
  });
  const parAgent = Etat.agents
    .map((a) => {
      const l = liste.filter((i) => i.agents?.includes(a.id));
      return { a, n: l.length, min: l.reduce((s, i) => s + (+i.dureeMin || 0), 0) };
    })
    .filter((x) => x.n);
  const t = aujourdhui();
  const mois = [];
  for (let k = 11; k >= 0; k--) {
    const d = new Date(t.getFullYear(), t.getMonth() - k, 1);
    const cle = iso(d).slice(0, 7);
    mois.push({ cle, libelle: MOIS[d.getMonth()].slice(0, 3), n: vivantes().filter((i) => i.date.startsWith(cle)).length });
  }
  return { parCat, parLieu: Object.entries(parLieu).sort((a, b) => b[1].n - a[1].n), parAgent, mois };
}

function vueStatistiques() {
  if (!estResponsable()) return `<h2 class="titre-vue">Statistiques</h2><div class="vide">Les statistiques sont réservées au responsable.</div>`;
  const liste = listeStats();
  const A = agregats(liste);
  const totalMin = liste.reduce((s, i) => s + (+i.dureeMin || 0), 0);
  const L = 560;
  const H = 190;
  const largeur = L / 12;
  const maxMois = Math.max(1, ...A.mois.map((m) => m.n));
  const svg = `<svg viewBox="0 0 ${L} ${H + 26}" role="img" aria-label="Interventions par mois sur 12 mois">
    ${A.mois.map((m, k) => {
      const h = (m.n / maxMois) * (H - 24);
      return `<rect x="${k * largeur + 8}" y="${H - h}" width="${largeur - 16}" height="${h}" rx="5" fill="var(--primary)"></rect>
        <text x="${k * largeur + largeur / 2}" y="${H - h - 6}" text-anchor="middle" font-size="16" font-weight="700" fill="var(--ink)">${m.n || ""}</text>
        <text x="${k * largeur + largeur / 2}" y="${H + 18}" text-anchor="middle" font-size="15" fill="var(--muted)">${m.libelle}</text>`;
    }).join("")}
    <line x1="0" y1="${H}" x2="${L}" y2="${H}" stroke="var(--line)"></line></svg>`;
  const parStatut = (s) => liste.filter((i) => i.statut === s).length;

  return `<h2 class="titre-vue">Statistiques</h2>
    <div class="modes" role="group" aria-label="Période">
      ${[["12m", "12 mois"], ["annee", "Cette année"], ["tout", "Tout"]].map(([k, l]) => `<button aria-pressed="${Stats.periode === k}" data-action="stats-periode" data-p="${k}">${l}</button>`).join("")}</div>
    <div class="kpis">
      <div class="kpi"><div class="n">${liste.length}</div><div class="l">interventions</div></div>
      <div class="kpi"><div class="n">${esc(formaterDuree(totalMin))}</div><div class="l">heures travaillées</div></div>
      <div class="kpi"><div class="n">${parStatut("termine")}</div><div class="l">terminées</div></div>
      <div class="kpi"><div class="n">${parStatut("a_faire") + parStatut("en_cours")}</div><div class="l">en attente ou en cours</div></div>
    </div>
    <div class="carte"><h3>Interventions par mois</h3><div class="graphe">${svg}</div></div>
    <div class="duo">
      <div class="carte"><h3>Répartition par catégorie</h3>${barresH(A.parCat.slice().sort((a, b) => b.n - a.n).map((x) => [x.c.emoji + " " + x.c.nom, x.n, x.c.couleur]))}</div>
      <div class="carte"><h3>Heures par type d’intervention</h3>${barresH(A.parCat.slice().sort((a, b) => b.min - a.min).map((x) => [x.c.emoji + " " + x.c.nom, x.min, x.c.couleur]), formaterDuree)}</div>
      <div class="carte"><h3>Interventions par lieu</h3>${barresH(A.parLieu.slice(0, 10).map(([l, v]) => [l, v.n]))}</div>
      <div class="carte"><h3>Heures par agent</h3>${barresH(A.parAgent.slice().sort((a, b) => b.min - a.min).map((x) => [x.a.nom, x.min]), formaterDuree)}</div>
    </div>
    <div class="carte"><h3>Exporter</h3>
      <p class="note" style="margin-top:0">Le fichier CSV s’ouvre dans Excel ou LibreOffice. « Imprimer » produit un PDF depuis le navigateur, sans rien installer.</p>
      <div class="outils" style="margin:0"><button class="btn" data-action="export-csv-stats">📊 Tableur (CSV)</button>
        <button class="btn" data-action="imprimer">🖨️ Imprimer / PDF</button></div></div>`;
}

/* --- Équipe et répartition ----------------------------------------- */

function vueEquipe() {
  if (!estResponsable())
    return `<button class="lien" data-action="aller" data-vue="accueil">‹ Accueil</button>
      <div class="vide">La répartition du travail est réservée au responsable.</div>`;
  const mois = isoAujourdhui().slice(0, 7);
  const actifs = Etat.agents.filter((a) => a.actif);
  const sansAgent = vivantes().filter((i) => i.statut !== "termine" && !i.agents?.length);

  return `<button class="lien" data-action="aller" data-vue="plus">‹ Plus</button>
    <h2 class="titre-vue">Équipe et répartition</h2>
    <p class="note" style="margin-top:0">Vous voyez toutes les fiches de l’équipe. « Donner du travail » crée une intervention à faire, déjà affectée à l’agent : elle apparaît aussitôt dans son « Mon travail ».</p>
    ${sansAgent.length
      ? `<div class="carte" style="border-color:var(--todo)"><h3>⚠️ ${sansAgent.length} intervention${sansAgent.length > 1 ? "s" : ""} sans agent</h3>
         <ul class="liste">${sansAgent.slice(0, 5).map(ficheHTML).join("")}</ul></div>`
      : ""}
    ${actifs.map((a) => {
      const siennes = vivantes().filter((i) => i.agents?.includes(a.id));
      const aFaire = siennes.filter((i) => i.statut === "a_faire");
      const enCours = siennes.filter((i) => i.statut === "en_cours");
      const terminees = siennes.filter((i) => i.statut === "termine");
      const urgentes = aFaire.concat(enCours).filter((i) => i.priorite === "urgent").length;
      const minutesMois = siennes.filter((i) => i.date.startsWith(mois)).reduce((s, i) => s + (+i.dureeMin || 0), 0);
      const ouvertes = [...enCours, ...aFaire].sort((x, y) => x.date.localeCompare(y.date)).slice(0, 5);
      return `<div class="carte">
        <div class="entete-section" style="align-items:center"><h3>${esc(a.nom)}${a.role === "responsable" ? " · responsable" : ""}</h3>
          <button class="btn petit primaire" data-action="donner-travail" data-a="${esc(a.id)}">＋ Donner du travail</button></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          <span class="pastille a_faire">${aFaire.length} à faire</span>
          <span class="pastille en_cours">${enCours.length} en cours</span>
          <span class="pastille termine">${terminees.length} terminée${terminees.length > 1 ? "s" : ""}</span>
          ${urgentes ? `<span class="pastille urgent">${urgentes} urgente${urgentes > 1 ? "s" : ""}</span>` : ""}
          <span class="note">⏱ ${esc(formaterDuree(minutesMois))} ce mois</span></div>
        ${ouvertes.length ? `<ul class="liste">${ouvertes.map(ficheHTML).join("")}</ul>` : '<div class="vide">Rien d’assigné pour le moment.</div>'}
        ${siennes.length ? `<button class="lien" data-action="historique-agent" data-a="${esc(a.id)}">Voir les ${siennes.length} fiche${siennes.length > 1 ? "s" : ""} de ${esc(a.nom.split(" ")[0])} ›</button>` : ""}
      </div>`;
    }).join("")}
    <button class="btn bloc" data-action="aller" data-vue="agents">👷 Gérer les agents et les rôles</button>`;
}

/* --- Plus, agents, catégories -------------------------------------- */

function vuePlus() {
  const v = Reglages.valeurs;
  const ligneIA = Etat.ia.length
    ? Etat.ia.map((f) => `<tr><td>${esc(f.fournisseur)}${f.cles > 1 ? ` (${f.cles} clés)` : ""}</td>
        <td class="${f.disponible ? "ok" : "attente"}">${f.disponible ? "disponible" : "au quota" + (f.repriseLe ? " jusqu’à " + new Date(f.repriseLe * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "")}
        ${f.plafondJour ? `<br><span class="note">${f.appelsAujourdhui}/${f.plafondJour} aujourd’hui</span>` : ""}</td></tr>`).join("")
    : `<tr><td>Aucune IA configurée</td><td class="plus-tard">analyse sur l’appareil</td></tr>`;

  return `<h2 class="titre-vue">Plus</h2>
    <ul class="menu">
      ${estResponsable()
        ? `<li><button data-action="aller" data-vue="equipe"><span class="ico">👥</span><span class="tx">Équipe et répartition<small>Toutes les fiches, donner du travail</small></span><span class="chev">›</span></button></li>
           <li><button data-action="aller" data-vue="statistiques"><span class="ico">📊</span><span class="tx">Statistiques et rapports<small>Graphiques, export, impression</small></span><span class="chev">›</span></button></li>
           <li><button data-action="aller" data-vue="categories"><span class="ico">🏷️</span><span class="tx">Catégories<small>${Etat.categories.length} catégories</small></span><span class="chev">›</span></button></li>
           <li><button data-action="aller" data-vue="agents"><span class="ico">👷</span><span class="tx">Agents et comptes<small>${Etat.agents.length} agents</small></span><span class="chev">›</span></button></li>`
        : ""}
      <li><button data-action="nouvelle"><span class="ico">＋</span><span class="tx">Nouvelle intervention<small>Saisie au clavier</small></span><span class="chev">›</span></button></li>
      <li><button data-action="changer-mdp"><span class="ico">🔑</span><span class="tx">Changer mon mot de passe<small>${esc(moi().nom)} · ${moi().estResponsable ? "responsable" : "agent technique"}</small></span><span class="chev">›</span></button></li>
      <li><button data-action="deconnexion"><span class="ico">🚪</span><span class="tx">Se déconnecter<small>Les données restent sur le serveur</small></span><span class="chev">›</span></button></li>
    </ul>

    <div class="carte"><h3>Affichage</h3>
      <div class="seg">${[["auto", "Automatique"], ["light", "Clair"], ["dark", "Sombre"]].map(([k, l]) => `
        <input type="radio" name="theme" id="th_${k}" value="${k}" ${v.theme === k ? "checked" : ""} data-reglage="theme">
        <label for="th_${k}">${l}</label>`).join("")}</div>
      <label class="bascule"><input type="checkbox" data-reglage="terrain" ${v.terrain ? "checked" : ""}>
        <span>Mode terrain<small class="note" style="display:block">Textes et boutons agrandis, utilisable avec des gants</small></span></label>
      <label class="bascule"><input type="checkbox" data-reglage="soleil" ${v.soleil ? "checked" : ""}>
        <span>Grand soleil<small class="note" style="display:block">Contraste maximal, lisible en plein jour</small></span></label>
      <label class="bascule"><input type="checkbox" data-reglage="lireQuestions" ${v.lireQuestions ? "checked" : ""}>
        <span>Lire à voix haute les questions</span></label>
      <label class="bascule"><input type="checkbox" data-reglage="dicteeClavier" ${v.dicteeClavier ? "checked" : ""}>
        <span>Dicter avec le micro du clavier</span></label>
      <button class="btn petit" data-action="autoriser-micro" style="margin-top:10px">🎙️ Autoriser le micro du téléphone</button></div>

    <div class="carte"><h3>Analyse des dictées</h3>
      <p class="note" style="margin-top:0">L’analyse tourne d’abord <b>sur l’appareil</b> : gratuite, illimitée, sans réseau. L’IA n’est appelée qu’en renfort, si la fiche reste incomplète. Quand une IA atteint son quota, le serveur bascule automatiquement sur la suivante.</p>
      <label class="bascule"><input type="checkbox" data-reglage="sansIA" ${v.sansIA ? "checked" : ""}>
        <span>Ne jamais utiliser l’IA<small class="note" style="display:block">Tout reste sur l’appareil : aucun quota, aucune donnée envoyée.</small></span></label>
      <table class="tableau" style="margin-top:10px">${ligneIA}</table></div>

    <div class="carte"><h3>L’assistant</h3>
      <p class="note" style="margin-top:0">Il vous prévient tout seul : un travail que le responsable vient de vous confier, une intervention en retard ou restée en cours, une urgence, le bilan de votre journée — et les rappels que vous lui demandez.</p>
      ${Assistant.notifications === "actif"
        ? `<p class="ok" style="margin:0 0 10px">🔔 Notifications activées sur ce téléphone.</p>
           <button class="btn petit" data-action="notifs-couper">Ne plus recevoir sur ce téléphone</button>`
        : Assistant.notifications === "refuse"
          ? `<p class="attente" style="margin:0 0 10px">Les notifications sont bloquées dans les réglages du téléphone. Autorisez-les pour cette application, puis revenez ici.</p>`
          : Assistant.notifications === "impossible"
            ? `<p class="note" style="margin:0 0 10px">Ce navigateur ne sait pas recevoir de notifications. Sur iPhone, ajoutez d’abord l’application à l’écran d’accueil (bouton Partager › Sur l’écran d’accueil), puis rouvrez-la depuis l’icône.</p>`
            : `<button class="btn" data-action="notifs-activer">🔔 Recevoir les rappels sur ce téléphone</button>`}
      <label style="display:block;margin-top:12px">Bilan de la journée à
        <input type="time" data-reglage-serveur="heureBilan" value="${esc(moi().heureBilan || "17:00")}" style="margin-left:6px"></label>
      <p class="note">Rien n’est envoyé avant 7 h ni après 20 h.</p>
      ${Assistant.rappels.length
        ? `<h3 style="margin-top:16px">Vos rappels</h3><ul class="menu">${Assistant.rappels.map((r) => `
            <li><button data-action="rappel-fait" data-id="${esc(r.id)}"><span class="ico">🔔</span>
              <span class="tx">${esc(r.texte)}<small>${esc(formaterDate(r.date))}</small></span><span class="chev">✓</span></button></li>`).join("")}</ul>`
        : ""}
      <button class="btn petit" data-action="rappel-nouveau" style="margin-top:10px">＋ Me rappeler quelque chose</button></div>

    <div class="carte"><h3>Données et synchronisation</h3>
      <table class="tableau">
        <tr><td>Interventions</td><td>${vivantes().length}</td></tr>
        <tr><td>Connexion</td><td class="${Etat.enLigne ? "ok" : "attente"}">${Etat.enLigne ? "en ligne" : "hors ligne"}</td></tr>
        <tr><td>En attente d’envoi</td><td class="${enAttente() ? "attente" : "ok"}">${enAttente() || "rien"}</td></tr>
        <tr><td>Dernière synchronisation</td><td>${Etat.synchroniseLe ? esc(new Date(Etat.synchroniseLe * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })) : "—"}</td></tr>
      </table>
      <div class="outils" style="margin-bottom:0"><button class="btn petit" data-action="synchroniser">🔄 Synchroniser</button>
        <button class="btn petit" data-action="export-csv">⬇️ Exporter en CSV</button></div>
      <p class="note">Les fiches saisies hors réseau sont gardées sur l’appareil et envoyées dès que la connexion revient.</p></div>`;
}

function vueCategories() {
  if (!estResponsable()) return '<div class="vide">Réservé au responsable.</div>';
  return `<button class="lien" data-action="aller" data-vue="plus">‹ Plus</button><h2 class="titre-vue">Catégories</h2>
    <ul class="menu">${Etat.categories.map((c) => {
      const n = vivantes().filter((i) => i.categorieId === c.id).length;
      return `<li><button data-action="modifier-categorie" data-id="${esc(c.id)}"><span class="ico">${esc(c.emoji)}</span>
        <span class="tx">${esc(c.nom)}<small>${n} intervention${n > 1 ? "s" : ""}</small></span>
        <span class="point" style="background:${esc(c.couleur)};width:14px;height:14px"></span><span class="chev">›</span></button></li>`;
    }).join("")}</ul>
    <button class="btn primaire bloc" data-action="modifier-categorie">＋ Ajouter une catégorie</button>`;
}

function vueAgents() {
  if (!estResponsable()) return '<div class="vide">Réservé au responsable.</div>';
  return `<button class="lien" data-action="aller" data-vue="plus">‹ Plus</button><h2 class="titre-vue">Agents et comptes</h2>
    <ul class="menu">${Etat.agents.map((a) => `<li><button data-action="modifier-agent" data-id="${esc(a.id)}">
      <span class="avatar">${esc(initiales(a.nom))}</span>
      <span class="tx">${esc(a.nom)}<small>${a.role === "responsable" ? "Responsable" : "Agent technique"}${a.actif ? "" : " · désactivé"} · identifiant : ${esc(a.identifiant)}</small></span>
      <span class="chev">›</span></button></li>`).join("")}</ul>
    <button class="btn primaire bloc" data-action="modifier-agent">＋ Ajouter un agent</button>
    <div class="carte" style="margin-top:14px"><h3>Droits par rôle</h3>
      <p class="note" style="margin:0"><b>Agent technique</b> : consulte les interventions, en ajoute, modifie les siennes, ajoute des photos, utilise la voix.<br>
      <b>Responsable</b> : tout voir et modifier, gérer les agents et les catégories, répartir le travail, statistiques et rapports.</p></div>
    <div class="carte"><h3>Mot de passe oublié</h3>
      <p class="note" style="margin:0">Ouvrez la fiche de l’agent et touchez « Réinitialiser le mot de passe » : il en choisira un nouveau à sa prochaine connexion, avec le code d’inscription du service.</p></div>`;
}

/* --- Feuilles de réglage ------------------------------------------- */

function ouvrirFormCategorie(id) {
  const c = id ? Etat.categories.find((x) => x.id === id) : { id: "", emoji: "📌", nom: "", couleur: "#0D5C4F" };
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">✕</button>
      <h2>${id ? "Modifier la catégorie" : "Nouvelle catégorie"}</h2></div>
    <div class="feuille-corps"><form id="formCategorie" onsubmit="return false">
      <div class="champ"><label for="cat_emoji">Icône (un émoji)</label>
        <input type="text" id="cat_emoji" name="emoji" value="${esc(c.emoji)}" maxlength="4" style="font-size:26px;width:90px"></div>
      <div class="champ"><label for="cat_nom">Nom</label><input type="text" id="cat_nom" name="nom" value="${esc(c.nom)}" placeholder="Ex. Déneigement"></div>
      <div class="champ"><label for="cat_couleur">Couleur</label><input type="color" id="cat_couleur" name="couleur" value="${esc(c.couleur)}"></div>
    </form></div>
    <div class="feuille-pied"><button class="btn" data-action="fermer-feuille">Annuler</button>
      <button class="btn primaire" data-action="enregistrer-categorie" data-id="${esc(id || "")}">Enregistrer</button></div></div></div>`;
}

function ouvrirFormAgent(id) {
  const a = id ? Etat.agents.find((x) => x.id === id) : { id: "", nom: "", identifiant: "", role: "agent", actif: true };
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">✕</button>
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
      <label class="bascule"><input type="checkbox" name="actif" ${a.actif ? "checked" : ""}> <span>Compte actif</span></label>
      ${id ? `<button type="button" class="btn danger bloc" data-action="reinitialiser-mdp" data-id="${esc(id)}" style="margin-top:14px">Réinitialiser le mot de passe</button>` : ""}
    </form></div>
    <div class="feuille-pied"><button class="btn" data-action="fermer-feuille">Annuler</button>
      <button class="btn primaire" data-action="enregistrer-agent" data-id="${esc(id || "")}">Enregistrer</button></div></div></div>`;
}

function ouvrirFormMotDePasse() {
  $("#feuilles").innerHTML = `<div class="feuille-fond"><div class="feuille" role="dialog" aria-modal="true">
    <div class="feuille-tete"><button class="btn-icone" data-action="fermer-feuille" aria-label="Fermer">✕</button><h2>Changer mon mot de passe</h2></div>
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
    Début: i.heureDebut, Fin: i.heureFin, "Durée (min)": i.dureeMin || "",
    Durée: i.dureeMin ? formaterDuree(i.dureeMin) : "", Agents: (i.agents || []).map(nomAgent).join(", "),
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
    equipe: vueEquipe, plus: vuePlus, categories: vueCategories, agents: vueAgents,
  }[vue]();

  $$(".nav a").forEach((a) => {
    const nv = a.dataset.nav;
    const actif = nv === vue || (nv === "plus" && ["statistiques", "categories", "agents", "equipe"].includes(vue));
    if (actif) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });

  const u = moi();
  $("#boutonQui").innerHTML = `<span class="avatar">${esc(initiales(u.nom))}</span>${esc(u.estResponsable ? "Responsable" : "Agent")}`;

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
  r.innerHTML = `<div class="hors-ligne">${
    Etat.enLigne
      ? `⏳ ${attente} saisie${attente > 1 ? "s" : ""} en attente d’envoi`
      : `📴 Hors ligne — vos saisies sont gardées sur l’appareil${attente ? ` (${attente} en attente)` : ""}`
  }</div>`;
  document.body.classList.add("decale");
}

/* ------------------------------------------------------------------ *
 * Actions
 * ------------------------------------------------------------------ */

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
        await creerIntervention(ficheVersIntervention(Voix.fiche));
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
        message("C’est bon : vous recevrez les rappels sur ce téléphone ✓", 4000);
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
  dessiner();
  window.scrollTo(0, 0);
});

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

$("#basculePremiere").addEventListener("click", () => {
  const bloc = $("#blocCode");
  const premiere = bloc.classList.toggle("cache") === false;
  $("#motDePasse").setAttribute("autocomplete", premiere ? "new-password" : "current-password");
  $("#validerConnexion").textContent = premiere ? "Choisir mon mot de passe" : "Se connecter";
  $("#basculePremiere").textContent = premiere ? "J’ai déjà un mot de passe" : "Première connexion ? Choisir mon mot de passe";
  erreurConnexion("");
});

$("#formConnexion").addEventListener("submit", async (e) => {
  e.preventDefault();
  const bouton = $("#validerConnexion");
  bouton.disabled = true;
  erreurConnexion("");
  try {
    await connexion({
      identifiant: $("#identifiant").value.trim().toLowerCase(),
      motDePasse: $("#motDePasse").value,
      codeInscription: $("#blocCode").classList.contains("cache") ? undefined : $("#codeInscription").value,
    });
    montrerApplication();
  } catch (err) {
    erreurConnexion(err.reseau ? "Pas de connexion. Vérifiez le réseau." : err.message);
  } finally {
    bouton.disabled = false;
  }
});

surveillerReseau(() => {
  afficherReseau();
  if (Etat.moi) dessiner();
});

(async function demarrer() {
  Reglages.charger();
  reglagesParDefautSelonAppareil();
  Assistant.charger();
  Voix.clavier = Reglages.valeurs.dicteeClavier;
  appliquerReglages();

  // On affiche d'abord ce qui est en cache : l'application s'ouvre même sans
  // réseau, puis se met à jour en arrière-plan.
  const avaitSession = chargerCache();
  if (avaitSession) montrerApplication();
  try {
    await synchroniser({ complet: true });
    montrerApplication();
    const etat = await etatIA();
    Etat.ia = etat.fournisseurs || Etat.ia;
    // L'assistant : ses rappels, et l'état des notifications sur ce téléphone.
    await enregistrerServiceWorker();
    Assistant.notifications = await etatNotifications();
    await Assistant.rafraichirRappels();
    dessiner();
  } catch (err) {
    if (err.reseau && avaitSession) {
      afficherReseau();
      message("Hors ligne : affichage des dernières données connues.", 4000);
      viderFile().then(afficherReseau);
    } else if (!avaitSession) {
      $("#ecranConnexion").classList.remove("cache");
      $("#application").classList.add("cache");
    }
  }
})();
