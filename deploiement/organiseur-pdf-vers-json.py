import json, re, sys, unicodedata

# Transforme un organiseur (tableur exporté en PDF) en fichier d'import JSON.
#
#   pdftotext -bbox-layout Organiseur_Nicolas.pdf organiseur.xml
#   python3 deploiement/organiseur-pdf-vers-json.py nicolas organiseur.xml 5 \
#     deploiement/imports/organiseur-nicolas.json 11/12/2026
#
# Le 1er argument est le gabarit de colonnes (voir GABARITS plus bas), le 3e le
# nombre de pages de tableau (les pages suivantes, le
# calendrier, sont ignorées) ; le dernier est la date donnée aux fiches encore
# à faire, qui n'ont pas de date dans l'organiseur.

W = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>')
ENT = {"&apos;": "'", "&amp;": "&", "&quot;": '"', "&lt;": "<", "&gt;": ">"}

def dec(s):
    for k, v in ENT.items():
        s = s.replace(k, v)
    return s

# Chaque organiseur est exporté à une échelle différente : on décrit où tombent
# ses colonnes (en points), à partir de quelle hauteur commencent les données,
# et l'écart maximal entre deux lignes d'une même cellule.
GABARITS = {
    "nicolas": {
        "haut": 70, "interligne": 4.0,
        "cols": [("action", 0, 104), ("lieu", 104, 128.5), ("evenement", 128.5, 158),
                 ("demande", 158, 176), ("refus", 176, 197), ("prevu", 197, 212),
                 ("fin", 212, 228), ("immediat", 228, 245), ("journee", 245, 260),
                 ("semaine", 260, 272), ("commandes", 272, 320), ("commentaire", 320, 372)],
    },
    "loic": {
        "haut": 78, "interligne": 5.0,
        # La première ligne du tableau est à la même hauteur que l'en-tête :
        # on écarte, dans cette bande, tout ce qui n'est pas la colonne Action.
        "entetes": (86, 145),
        "cols": [("action", 0, 112), ("lieu", 112, 200), ("evenement", 200, 236),
                 ("demande", 236, 260), ("prevu", 260, 290), ("fin", 290, 316),
                 ("immediat", 316, 338), ("journee", 338, 366), ("semaine", 366, 400),
                 ("commandes", 400, 480), ("commentaire", 480, 560)],
    },
}
GABARIT = GABARITS["nicolas"]

def col(x):
    for n, a, b in GABARIT["cols"]:
        if a <= x < b:
            return n
    return None

def rows(path, pages_max):
    xml = open(path).read()
    out = []
    for pno, page in enumerate(xml.split('<page ')[1:][:pages_max], 1):
        ws = [(float(a), float(b), dec(e)) for a, b, c, d, e in W.findall(page)]
        ws = [w for w in ws if w[1] > GABARIT["haut"]]   # sous l'en-tête
        if "entetes" in GABARIT:
            y, xmin = GABARIT["entetes"]
            # Dans la bande de l'en-tête on ne garde que la colonne Action, et
            # seulement sur la première page : la ligne figée du tableur s'y
            # répète ensuite d'une page à l'autre.
            ws = [w for w in ws if w[1] >= y or (w[0] < xmin and pno == 1)]
        if not ws:
            continue
        ws.sort(key=lambda w: (round(w[1], 1), w[0]))
        lignes, cur, y = [], [], None
        for w in ws:
            if y is None or abs(w[1] - y) < 0.6:
                cur.append(w); y = w[1] if y is None else y
            else:
                lignes.append((y, cur)); cur = [w]; y = w[1]
        lignes.append((y, cur))
        bloc = []
        prev = None
        for yy, mots in lignes:
            if prev is not None and yy - prev > GABARIT["interligne"] and bloc:
                out.append(bloc); bloc = []
            bloc.append((yy, mots)); prev = yy
        if bloc:
            out.append(bloc)
    return out

def cellules(bloc):
    d = {}
    for yy, mots in bloc:
        for x, _, t in mots:
            c = col(x)
            if c:
                d.setdefault(c, []).append(t)
    return {k: " ".join(v).strip() for k, v in d.items()}

def decouper(bloc):
    """Plusieurs dates de fin dans un même bloc = plusieurs lignes du tableau
    serrées l'une contre l'autre : on recoupe à la hauteur de chaque date."""
    ancres = [yy for yy, mots in bloc if any(col(x) == "fin" for x, _, _ in mots)]
    if len(ancres) < 2:
        return [bloc]
    morceaux = []
    for i, a in enumerate(ancres):
        debut = -1e9 if i == 0 else a - 0.5
        fin = 1e9 if i == len(ancres) - 1 else ancres[i + 1] - 0.5
        morceaux.append([(yy, m) for yy, m in bloc if debut <= yy < fin])
    return [m for m in morceaux if m]


# Trois lignes du tableau sont trop serrées pour être recoupées automatiquement :
# on indique ici où les couper, avec le lieu de chacune.
SEPARATIONS = {
    "Installer alarme porte ouverte simultané dans wc préau (pour écinomie significative d'énergie (à faire valider) Installer un des doubles cordelettes ou crochers sur les rideaux du chalet": [
        ("Installer alarme porte ouverte simultané dans wc préau (pour écinomie significative d'énergie) (à faire valider)", "Ecole maternelle"),
        ("Installer un des doubles cordelettes ou crochets sur les rideaux du chalet", "Ecole maternelle"),
    ],
    "Projet: installer une TV 120 x 80 sous préau. voir besoin avec le directeur de l'école. TV sous préau avec coffret anti-vandale. Éclairage détecteur de mouvements portails entre cuisine et école fonctionne pas": [
        ("Projet : installer une TV 120 x 80 sous préau, voir besoin avec le directeur de l'école. TV sous préau avec coffret anti-vandale.", "Ecole élémentaire"),
        ("Éclairage détecteur de mouvements portails entre cuisine et école fonctionne pas", "Ecole élémentaire"),
    ],
    "Arrêtoir volet WC 1er étage Poser double prise élec.(2) Mme Sandkoul": [
        ("Arrêtoir volet WC 1er étage", "Mairie"),
        ("Poser double prise élec. (2) Mme Sandkoul", "Ecole maternelle"),
    ],
}

def sansaccent(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")

# Catégories de l'application (migrations/0001_init.sql), par mots-clés.
REGLES = [
    ("plo", "robinet|wc |wc$|sanitaire|fuite|plomberie|evier|lavabo|chasse d|douche|urinoir|siphon|chauffe-eau|cuvette|toilette|eau chaude|canalisation"),
    ("ecl", "eclairage|luminaire|neon|ampoule|prise |prises|electri|tableau elec|disjoncteur|lampe|projecteur|guirlande|detecteur de mouvement|interrupteur"),
    ("esp", "tonte|taille|haie|elagage|arbre|arbuste|plantation|massif|pelouse|terrain|gazon|desherb|jardin|tracage|arrosage|feuilles|broyage"),
    ("voi", "voirie|panneau|signalisation|trottoir|chaussee|nid de poule|barriere|borne|regard|caniveau|miroir|marquage"),
    ("pro", "nettoy|nettoiement|propret|balay|lavage|menage|poubelle|encombrant|souffler|curage|demouss"),
    ("mat", "tracteur|tondeuse|vehicule|engin|outil|entretien du materiel|revision|brouette|remorque|nacelle|debroussailleuse|batterie"),
    ("evt", "ceremonie|manifestation|fete|marche de noel|deco de noel|decoration de noel|sapin|podium|chapiteau|commemoration|stand|vin d honneur"),
    ("man", "apporter|transporter|livrer|demenage|deplacer|ranger|rangement|stocker|charger|decharger|manutention|distribuer|recuperer"),
    ("bat", "portail|portillon|verrou|grille|banc|porte|fenetre|serrure|mur|plafond|peinture|cloison|toiture|gouttiere|vitre|placard|poignee|charniere|vmc|chauffage|radiateur|carrelage|plancher|sol |volet|store|rideau|etagere|meuble|cle |clef"),
]

def categorie(txt):
    t = sansaccent(txt)
    for cat, motifs in REGLES:
        if re.search(motifs, t):
            return cat
    return "div"

def nettoyer(s):
    return re.sub(r"\s+", " ", s or "").strip()

def dates(s):
    return re.findall(r"\d{2}/\d{2}/\d{4}", s or "")

def convertir(lignes, aujourdhui):
    sorties = []
    for l in lignes:
        titre = nettoyer(l.get("action"))
        if not titre:
            continue
        for part, lieu in SEPARATIONS.get(titre, [(titre, nettoyer(l.get("lieu")))]):
            fin = dates(l.get("fin"))
            prevu = dates(l.get("prevu"))
            demande = dates(l.get("demande"))
            # Une date de fin d'action = travail terminé ; sinon il reste à faire.
            statut = "termine" if fin else "a_faire"
            date = (fin or prevu or demande or [aujourdhui])[0]
            notes = [nettoyer(l.get(k)) for k in ("evenement", "commandes", "commentaire", "refus")]
            notes = [n for n in notes if n]
            fiche = {
                "titre": part[:200],
                "date": date,
                "lieu": lieu[:120],
                "categorieId": categorie(part + " " + lieu),
                "statut": statut,
            }
            if notes:
                fiche["observations"] = " — ".join(notes)
            sorties.append(fiche)
    return sorties

if __name__ == "__main__":
    gabarit, src, pages_max, dest, aujourdhui = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], sys.argv[5]
    GABARIT = GABARITS[gabarit]
    lignes = [cellules(b) for bloc in rows(src, pages_max) for b in decouper(bloc)]
    fiches = convertir(lignes, aujourdhui)
    with open(dest, "w") as f:
        json.dump(fiches, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(len(fiches), "fiches")
