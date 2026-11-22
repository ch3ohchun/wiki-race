import type { Translation } from "./en";

// French typography: a narrow no-break space (\u202f) before ! and ?, and a
// no-break space (\u00a0) before % and :, so they never wrap onto their own line.

/** Français. */
export const fr: Translation = {
  home: {
    title: "WikiRace",
    subtitle: "Atteignez l’article d’arrivée en utilisant uniquement les liens internes de Wikipédia.",
    language: "Langue",
    nameLabel: "Votre nom",
    howtoTitle: "Comment jouer",
    licenses: "Licences open source",
    howto:
      "Vous partez d’un article de Wikipédia. Atteignez l’article d’arrivée en utilisant uniquement les liens présents dans l’article, en un minimum de clics.",
  },
  modes: {
    daily: { title: "Défi du jour", description: "Le même départ et la même arrivée pour tous, chaque jour" },
    quick: { title: "Partie rapide", description: "Affrontez un adversaire au hasard en temps réel" },
    solo: { title: "Défi solo", description: "Une course entre deux vrais articles tirés au hasard" },
    custom: { title: "Twist quotidien", description: "Un départ quotidien commun, tous les chemins mènent à la Politique" },
    politics: {
      title: "Tous les courants mènent à l’État",
      description: "Arrivée fixe «\u00a0Politique\u00a0», départ libre",
    },
  },
  quick: {
    searching: "Recherche d’un adversaire…",
    found: "Adversaire trouvé\u202f!",
    timeout: "Aucun adversaire trouvé pour l’instant.",
    keepWaiting: "Continuer d’attendre",
    switchSolo: "Jouer en solo",
    you: "Vous",
    opponent: "Adversaire",
    win: "Vous avez gagné\u202f!",
    lose: "Vous avez perdu",
    draw: "Égalité",
  },
  play: {
    loading: "Préparation de votre course…",
    target: "Arrivée",
    steps: "Étapes",
    time: "Temps",
    finished: "Vous avez atteint l’arrivée\u202f!",
    result: "{{steps}} étapes · {{time}}",
    share: "Partager",
    download: "Télécharger",
    again: "Rejouer",
    home: "Accueil",
    error: "Impossible de lancer ce mode. Veuillez réessayer.",
    back: "← Accueil",
    comingSoon: "Ce mode arrive bientôt.",
    path: "Votre parcours",
    best: "Votre record",
    newBest: "Nouveau record personnel\u202f!",
    beatPlayers: "Moins d’étapes que {{pct}}\u00a0% des joueurs",
    giveUp: "Abandonner",
    giveUpConfirm: "Confirmer\u202f?",
    gaveUpTitle: "Vous avez abandonné — l’arrivée était «\u00a0{{target}}\u00a0»",
    ghost: "Votre record",
    ghostAhead: "Vous êtes en tête",
    ghostBehind: "Rattrapez-le\u202f!",
    timeLeft: "Encore {{time}}",
    timeUpTitle: "Temps écoulé — l’arrivée était «\u00a0{{target}}\u00a0»",
    timeUpDetail: "Une partie dure au plus {{minutes}}\u00a0minutes, puis se termine d’elle-même.",
    // Why a click didn't move you (shown briefly under the header).
    nav: {
      missing: "Cet article n’existe pas sur Wikipédia. Essayez un autre lien.",
      notAllowed: "Ce lien ne peut pas être suivi depuis cette page. Essayez-en un autre.",
      busy: "Wikipédia n’a pas répondu à temps. Cliquez à nouveau.",
      offline: "Impossible de joindre le serveur. Vérifiez votre connexion et cliquez à nouveau.",
      failed: "Ce coup n’a pas été pris en compte. Cliquez à nouveau.",
      resynced: "Votre écran avait une page de retard\u00a0: vous voici là où la partie vous situe.",
    },
    // Why a link in the article isn't clickable.
    link: {
      missing: "Cet article n’existe pas encore sur Wikipédia, vous ne pouvez donc pas y aller.",
      external: "Les liens hors de Wikipédia ne comptent pas\u00a0: seuls les liens bleus vers des articles comptent.",
      notArticle: "Seuls les liens bleus vers des articles comptent (pas les fichiers, catégories ni pages d’aide).",
    },
  },
  card: {
    start: "Départ",
    target: "Arrivée",
    time: "Temps",
    stepUnit: "étape",
    stepsUnit: "étapes",
    stepsUnitFew: "étapes",
    stepsUnitMany: "étapes",
    beatPlayers: "Moins d’étapes que {pct}\u00a0% des joueurs",
    skipped: "{n} arrêts de plus",
    hiddenStops: "{n} arrêts masqués (sans spoiler)",
    notReached: "Non atteinte",
  },
  attribution: {
    prefix: "Contenu issu de Wikipédia\u00a0:",
    modified: "adapté pour le jeu",
    images: "Images de Wikimedia Commons\u00a0: touchez-en une pour voir son auteur et sa licence.",
  },
  guide: {
    open: "Comment jouer",
    title: "Comment jouer",
    watch: "Voir l’animation",
    close: "Fermer",
    next: "Suivant",
    back: "Retour",
    pause: "Pause",
    resume: "Lecture",
    done: "Compris, c’est parti\u202f!",
    page: "Page {{n}} sur {{total}}",
    startTag: "Départ",
    arrived: "Vous y êtes\u202f!",
    example: {
      start: "Voilier",
      wind: "Vent",
      trade: "Commerce",
      market: "Marché",
      target: "Politique",
    },
    scene: {
      target: {
        title: "Repérez l’arrivée",
        body:
          "Chaque partie commence sur un article de Wikipédia. L’article à atteindre reste affiché en haut de l’écran.",
      },
      tap: {
        title: "Touchez les liens bleus pour avancer",
        body:
          "Seuls les liens bleus de l’article fonctionnent. Chaque toucher vous emmène vers cet article et compte pour une étape.",
      },
      route: {
        title: "Rapprochez-vous",
        body:
          "Faites défiler pour trouver des indices et choisissez le lien le plus susceptible de vous rapprocher de l’arrivée.",
      },
      win: {
        title: "Atteignez l’arrivée",
        body: "Arrivez sur l’article d’arrivée et c’est fini. Moins d’étapes et moins de temps, c’est mieux.",
      },
    },
  },
  disclaimer:
    "WikiRace est un projet de fans non officiel, sans lien avec la Wikimedia Foundation et non approuvé par elle. Le texte des articles provient de Wikipédia, sous licence CC BY-SA 4.0\u202f; les images proviennent de Wikimedia Commons, chacune sous sa propre licence.",
  titles: {
    "0": "L’Oracle qui voit le chemin",
    "1": "Le Stratège sans détour",
    "2": "Le Grand Tacticien",
    "3": "Le Sage prudent",
    "4": "Le Voyageur assuré",
    "5": "L’Explorateur infatigable",
    "6": "Le Pionnier",
    "7": "Le Fonceur intrépide",
    "8": "Le Combattant inébranlable",
    "9": "Le Vagabond aux mille pages",
  },
};
