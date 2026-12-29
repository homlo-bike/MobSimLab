import type { Guide } from "./types";

/** The guide to the whole app in French (see `en.ts`). */
export const guideFr: Guide = [
  {
    id: "start",
    title: "Premiers pas",
    body: [
      "MobSimLab vous permet de planifier les transports publics sur une vraie carte : tracez des lignes de bus, de tramway, de métro et de train, vérifiez qu’elles circulent à l’heure, et estimez ce qu’elles coûtent et ce qu’elles rapportent.",
      "La **page des projets** liste les projets que vous pouvez ouvrir. **Nouveau projet** demande un nom, la zone, le point de départ (un réseau vide ou la copie d’un autre projet) et les modes que vous comptez utiliser ; le projet s’ouvre ensuite sur **Créer**. Ouvrez le menu d’un projet (le bouton ⋯, un clic droit, ou un appui long sur téléphone) pour le renommer, le partager, gérer l’accès, le dupliquer, l’archiver ou le supprimer, ou pour **Enregistrer en fichier .mslab**, qui contient tout le projet afin d’en garder une copie ou de le transférer vers un autre MobSimLab.",
      "Les propriétaires et les éditeurs modifient un projet ; les commentateurs ajoutent des commentaires ; les lecteurs regardent seulement. Votre rôle dans chaque projet apparaît sur sa carte.",
    ],
  },
  {
    id: "top-bar",
    title: "La barre du haut",
    body: [
      "**MSL** vous ramène à la page des projets (sur téléphone, c’est la flèche de retour). À côté se trouve le nom du projet : si vous pouvez modifier le projet, cliquez sur le nom pour le changer, puis appuyez sur Entrée ou cliquez ailleurs pour garder le nouveau nom, ou sur Échap pour le laisser tel quel.",
      "Le symbole après le nom indique si votre travail est enregistré. Tout est enregistré peu après chaque modification ; il n’y a pas de bouton Enregistrer. Une **coche verte** signifie enregistré, des **flèches grises** signifient enregistrement en cours, un **avertissement jaune** signifie que la connexion s’est coupée et que vos modifications restent sur cet appareil pendant que MobSimLab continue d’essayer, et une **erreur rouge** signifie que le serveur a refusé la modification : cliquez dessus pour réessayer. Pointez le symbole pour lire le détail.",
      "Les onglets suivent : **Sim Lab**, **Créer**, **Schéma**, **SIG**, **Tableaux** et **Préférences**, plus un onglet pour chaque module que le projet utilise. Sur téléphone, ils se trouvent en bas de l’écran.",
      "À droite se trouvent **Annuler** et **Rétablir** (aussi ⌘Z ou Ctrl+Z, et ⌘⇧Z ou Ctrl+Y), l'**Historique des versions**, les personnes qui ont le projet ouvert, et votre photo, qui ouvre votre menu.",
    ],
  },
  {
    id: "menu",
    title: "Votre menu",
    body: [
      "Cliquez sur votre photo en haut à droite. Votre photo vient de la connexion de votre organisation (Authentik, par exemple) ; quand vous la changez là-bas, MobSimLab affiche la nouvelle dans l’heure ou à votre prochaine connexion. Sans photo, vous voyez vos initiales.",
      "**Réglages utilisateur** affiche votre nom, votre adresse e-mail et votre rôle issus de la connexion, ainsi que votre langue. Son onglet **Réglages de l’application** contient le thème (clair, sombre ou celui de l’appareil), des zones tactiles plus grandes, la réduction des animations et les voies ferrées existantes sur la carte. Les réglages sont enregistrés dans votre compte et vous suivent donc sur d’autres appareils.",
      "**Agents connectés** liste les applications d’IA que vous avez connectées. Les propriétaires et les administrateurs voient aussi **Réglages d’administration** : utilisateurs, règles d’inscription et journal d’audit.",
      "**Guide** ouvre ce texte, **Faire la visite** (dans un projet) désigne tour à tour chaque partie de l’écran, et **À propos de MobSimLab** donne la version, la licence et des liens vers le code source et la documentation.",
    ],
  },
  {
    id: "map",
    title: "La carte",
    body: [
      "Faites glisser pour déplacer, faites défiler ou pincez pour zoomer, et glissez avec le clic droit ou à deux doigts pour tourner et incliner. La zone de **recherche** trouve une ville, une rue, une station ou une adresse.",
      "Le bouton **Couches** liste toutes les couches que la carte peut afficher : les voies, gares, lignes de service, arrêts de bus, dépôts, configurations de rues et régions du projet, les couches de l’outil ouvert, les couches d’aide (bâtiments proches du réseau, rues utilisées par les lignes) et l’imagerie. La couche du haut est dessinée au-dessus : faites glisser une couche par sa poignée pour changer l’ordre, activez-la ou désactivez-la, et ouvrez ses réglages pour son opacité (et, pour l’imagerie, un mode de fusion comme Produit pour l’ombrage du relief). En dessous, le groupe des fonds de carte fonctionne de la même façon, toujours sous les couches : la carte OpenFreeMap (son style se choisit dans ses réglages), ses noms de lieux et de rues, et chaque imagerie aérienne ou satellite. Activez-en autant que nécessaire et triez-les, par exemple l’imagerie aérienne sous la carte avec les noms par-dessus.",
    ],
  },
  {
    id: "street-lines",
    title: "Créer : lignes routières",
    body: [
      "Dans **Créer**, choisissez **Ligne routière** pour tracer sur les rues des lignes de bus, de BHNS, de trolleybus et de car interurbain. Zoomez au niveau des rues ; elles se chargent d’elles-mêmes quand vous déplacez la carte.",
      "Choisissez le mode et donnez un nom à la ligne, puis cliquez sur la carte pour placer des arrêts : l’itinéraire suit les rues que le véhicule peut emprunter, d’un arrêt à l’autre. Faites glisser un arrêt pour le déplacer. Le panneau indique la longueur de la ligne, sa durée de parcours, sa fréquence, son horaire et son dépôt, et liste les problèmes éventuels.",
      "**Dépôts** fait partie de l’outil de ligne routière : placez un dépôt et aménagez ses parkings et ses bâtiments ; les lignes y commencent et y terminent leur journée.",
    ],
  },
  {
    id: "railways",
    title: "Créer : voies ferrées",
    body: [
      "Choisissez **Ligne ferroviaire** pour concevoir à l’échelle des lignes de tramway, de tram-train, de métro, de RER, de TER, de grandes lignes et de grande vitesse : gares, voies, aiguillages et croisements.",
      "Choisissez d’abord le mode : l’écartement, l’entraxe, les rayons de courbe, les pentes, les vitesses et les quais en découlent. Dessinez les gares, puis les voies entre elles, et ajoutez des aiguillages là où les lignes se rejoignent. L’éditeur vérifie le dessin au fur et à mesure par rapport aux règles de conception du mode et montre les hauteurs et les pentes le long de la voie.",
      "Les lignes circulent sur les voies : donnez à chacune ses arrêts, son train et sa fréquence, puis appuyez sur **Lancer la simulation** dans Sim Lab, qui planifie leur horaire. Sim Lab, le Schéma et les Tableaux lisent les lignes planifiées.",
      "D’autres outils des modules du projet, comme les téléphériques, les bacs ou les vélos-cargos, apparaissent à côté de Ligne routière et Ligne ferroviaire.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Tester le système** exécute le projet sur le serveur : une **Simulation complète** sur les années de simulation, ou **Une période** d'une journée. Cochez ce qu'il faut calculer : **Trouver la capacité maximale**, **Estimations de fréquentation**, **Simuler les pointes routières** (les lignes routières dans la circulation, depuis leurs dépôts et retour) et **Compter les conflits de véhicules**.",
      "La console des messages affiche chaque étape pendant son exécution ; regardez ensuite la relecture sur la carte. Les années de simulation se règlent dans **Préférences**, **Calendrier et années**.",
      "**Temps de trajet A → B** planifie des trajets de porte à porte sur votre réseau une fois qu'une simulation complète a tourné : cliquez sur A, puis sur B, et choisissez **Départ à** ou **Arrivée avant**.",
      "Les exécutions sont conservées sous **Simulations enregistrées** avec le scénario qu'elles ont simulé, pour que d'autres puissent les ouvrir. Les Tableaux prennent la fréquentation de la dernière simulation complète avec **Estimations de fréquentation**. Pour en utiliser une plus ancienne, appuyez sur **Afficher dans Tableaux** sous celle-ci.",
    ],
  },
  {
    id: "schematic",
    title: "Schéma",
    body: [
      "L’onglet **Schéma** dessine toutes les lignes du projet sous forme de plan de réseau, avec des tronçons droits et à 45° et des gares communes comme correspondances, et chaque ligne seule en bande de ligne. Les arrêts de lignes différentes portant le même nom et proches l’un de l’autre forment une seule gare. Exportez les plans en images et tracez des zones tarifaires sur le plan du réseau pour les tarifs par zone.",
    ],
  },
  {
    id: "gis",
    title: "SIG",
    body: [
      "**Rues** : touchez une rue pour l'aménager vous-même, tronçon par tronçon (voies de bus, de vélo et de tram, vitesses, lignes aériennes), là où OpenStreetMap se trompe ou pour tester un changement. Les outils de ligne et la simulation routière utilisent votre aménagement.",
      "**Régions** : dessinez ou importez des zones et saisissez ce que vous savez d'elles (population, emplois, valeur foncière), qui prime sur les données ouvertes. En dessous, **Population** importe WorldPop ou GHSL, ou vos propres fichiers, et choisit la couche utilisée par le projet.",
      "Les **Zones de demande** sont les zones du modèle de demande. En dessous, **À pied jusqu'à un arrêt** mesure la couverture à pied et l'espacement des arrêts, et **Accès aux destinations** ce que les gens peuvent atteindre. La carte du bruit est une couche : activez-la avec le bouton des couches.",
    ],
  },
  {
    id: "tables",
    title: "Tableaux",
    body: [
      "L’onglet **Tableaux** s’ouvre sur le résumé du réseau, les quantités d’infrastructure, puis le service et la flotte. Viennent ensuite les **tableaux de coûts** (coûts de construction et d’exploitation annuels, bas, moyen et haut), les **tableaux de bénéfices** (fréquentation, PIB, valeur des terrains, recettes fiscales et accès à l’emploi et aux services), le **modèle de demande**, les **recettes tarifaires** et l’**évaluation**, qui met en balance coûts et bénéfices année par année, avec des tests de sensibilité et une analyse multicritère.",
      "Les chiffres sont des estimations raisonnées destinées à situer le projet, pas un budget ni une prévision. Chaque valeur qui les sous-tend peut être modifiée pour le projet, avec sa source affichée à côté.",
    ],
  },
  {
    id: "preferences",
    title: "Préférences",
    body: [
      "L’onglet **Préférences** contient ce qui s’applique à tout le projet : sa description et sa zone, la devise, le temps de parcours dans la circulation, les règles de conception par mode, les véhicules (les véhicules du catalogue que le projet utilise, vos propres véhicules et la flotte), le calendrier et les années, les valeurs du modèle de demande et les modules que le projet utilise. Les modifications faites là s’appliquent partout où la valeur est utilisée ; **Utiliser la valeur de la bibliothèque** en rétablit une.",
      "**Zone du projet** et **Données cartographiques** (si OpenStreetMap et les altitudes du terrain sont téléchargées ou lues en direct) se trouvent en haut de l'onglet.",
    ],
  },
  {
    id: "checks",
    title: "Vérifications et commentaires",
    body: [
      "L'onglet **Vérifications** de la console des messages, en bas de l'écran, liste les vérifications de chaque mode, erreurs d'abord, avec les lignes, voies ferrées et dépôts concernés. Choisissez-en une pour y aller.",
      "Les commentateurs, éditeurs et propriétaires peuvent laisser des commentaires sur la carte et sur les dessins. L'onglet **Commentaires** de la console des messages les liste.",
    ],
  },
  {
    id: "agents",
    title: "Agents d’IA",
    body: [
      "Connectez Claude ou une autre application qui parle le Model Context Protocol (MCP) depuis **Agents connectés** dans votre menu, et demandez-lui de construire des scénarios d’arrêts et de lignes, de les vérifier avec la règle de marche, de les améliorer et de les comparer. L’agent utilise votre propre compte d’IA ; MobSimLab n’exécute ni ne paie jamais un modèle d’IA. Vous pouvez voir ce qu’un agent a fait et le déconnecter à tout moment.",
    ],
  },
  {
    id: "more",
    title: "Plus d’aide",
    body: [
      "La documentation complète, avec chaque valeur et chaque méthode, est accessible par un lien dans **À propos de MobSimLab** de votre menu. Si quelque chose ne fonctionne pas comme décrit, **Signaler un problème** s’y trouve aussi.",
    ],
  },
];
