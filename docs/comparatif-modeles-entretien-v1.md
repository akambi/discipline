# Comparatif des modèles de l'entretien de clarification — v1, prompt initial (2026-11-27)

Script : `scripts/compare-clarify-models.js`. Prompt et schéma de production (`lambdas/api/clarify.js`), effort `low`. Utilisateur simulé : `claude-haiku-5-5` (identique pour les deux modèles, à partir des faits cachés de chaque personnage).

## Résumé

| Modèle | Relances (moy.) | Synthèses obtenues | Latence moyenne par tour | Coût total (10 entretiens) | Erreurs |
|---|---|---|---|---|---|
| `claude-sonnet-5-5` | 2.2 | 10/10 | 2.1 s | 0.085 $ | 0 |
| `claude-opus-5-5` | 2.3 | 10/10 | 2.3 s | 0.174 $ | 0 |

## 1. « Acheter maison. Contrainte : financement. »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0122 $

- **Q1** (resultat) : Super, on y va ! Où veux-tu acheter cette maison, et pour quand ? Par exemple : dans ta ville actuelle, d'ici 2 ans, d'ici 5 ans ?  
  Options : Dans ma ville actuelle, d'ici 2 ans / Dans une autre ville, d'ici 5 ans / Je ne sais pas encore
  - *Réponse simulée* : Montréal ou Laval, d'ici juin 2028, c'est mon plan.
- **Q2** (obstacle) : Qu'est-ce qui pourrait t'empêcher d'y arriver d'ici juin 2028 : la mise de fonds, tes revenus, le crédit ?  
  Options : La mise de fonds / Mes revenus / Le crédit
  - *Réponse simulée* : La mise de fonds, c'est le plus gros problème. Il me manque environ 28 000 $, et avec 300 $ d'épargne par mois, je n'y arrive pas d'ici juin 2028.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Acheter une maison à Montréal ou Laval d'ici juin 2028 |
| Échéance | 2028-06-30 |
| Pourquoi | — |
| Obstacle principal | Mise de fonds : il me manque environ 28 000 $ et mon épargne de 300 $ par mois ne suffit pas |
| Levier | Augmenter mon épargne mensuelle au-delà de 300 $ pour combler les 28 000 $ manquants |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0363 $

- **Q1** (resultat) : Quelle maison imagines-tu : où, quel type, et pour quel prix environ ?  
  Options : Une maison unifamiliale en banlieue / Un jumelé en ville / Un chalet en région
  - *Réponse simulée* : Un condo de deux chambres, à Montréal ou à Laval, autour de 450 000 $. Pas une maison, et pas un chalet.
- **Q2** (echeance) : Super, c'est clair ! Pour quand aimerais-tu avoir les clés de ce condo ?  
  Options : D'ici 12 mois / Dans 2 ans / Je ne sais pas encore
  - *Réponse simulée* : Juin 2028, je dirais. Dans deux ans, à peu près.
- **Q3** (obstacle) : Merci ! Qu'est-ce qui te bloque le plus concrètement aujourd'hui : la mise de fonds, tes revenus, ou l'accès au crédit ?  
  Options : La mise de fonds / Mes revenus / L'accès au crédit
  - *Réponse simulée* : La mise de fonds, clairement. J'ai 12 000 $ et il m'en faut environ 40 000 $, et avec 300 $ épargnés par mois ça ne va pas se combler d'ici juin 2028.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Acheter un condo de deux chambres à Montréal ou Laval d'ici juin 2028 |
| Échéance | 2028-06-30 |
| Pourquoi | — |
| Obstacle principal | Mise de fonds insuffisante : 12 000 $ sur environ 40 000 $, avec 300 $ épargnés par mois |
| Levier | Combler l'écart de 28 000 $ de mise de fonds d'ici juin 2028 |

## 2. « Perdre du poids »

### `claude-sonnet-5-5` — 3 relance(s), clarté initiale : vague, 0.0132 $

- **Q1** (resultat) : Super de commencer. Quel résultat précis vises-tu : un poids à atteindre, ou un nombre de kilos à perdre ?  
  Options : Un poids précis à atteindre / Un nombre de kilos à perdre / Je ne sais pas encore
  - *Réponse simulée* : Un nombre de kilos à perdre, une dizaine à peu près. Je ne connais pas le poids exact que ça ferait au final.
- **Q2** (echeance) : Merci, c'est clair : environ dix kilos à perdre. Pour quand aimerais-tu y arriver ?  
  Options : D'ici 3 mois / D'ici 6 mois / D'ici la fin de l'année
  - *Réponse simulée* : Je n'ai pas de date précise pour les kilos. Mon vrai objectif, c'est la course de mon quartier en mai 2027.
- **Q3** (obstacle) : Merci. Qu'est-ce qui te bloque le plus pour y arriver : le temps pour t'entraîner, la motivation, ou l'alimentation ?  
  Options : Le temps pour m'entraîner / La motivation / L'alimentation
  - *Réponse simulée* : L'alimentation, je pense. Quand je rentre de mes nuits, je grignote beaucoup.

| Champ | Synthèse (clarté : correct) |
|---|---|
| Réalisation | Perdre une dizaine de kilos et courir la course de mon quartier en mai 2027 |
| Échéance | 2027-05-31 |
| Pourquoi | — |
| Obstacle principal | Je grignote beaucoup quand je rentre de mes nuits de travail |
| Levier | Réduire le grignotage au retour de mes nuits |

### `claude-opus-5-5` — 2 relance(s), clarté initiale : vague, 0.0145 $

- **Q1** (resultat) : Qu'est-ce que tu aimerais avoir atteint concrètement ? Un nombre de kilos, une taille de vêtement, une sensation ?  
  Options : Un nombre de kilos précis / Rentrer dans une taille de vêtement / Me sentir plus léger au quotidien
  - *Réponse simulée* : Un nombre de kilos, on va dire une dizaine, mais surtout pouvoir courir 10 km sans m'arrêter pour la course du quartier en mai 2027.
- **Q2** (obstacle) : Qu'est-ce qui t'empêche le plus aujourd'hui d'avancer : le temps pour t'entraîner, l'essoufflement, ou la régularité ?  
  Options : Le temps pour m'entraîner / L'essoufflement ou une douleur / La régularité, je lâche vite
  - *Réponse simulée* : Je dirais le temps. Je travaille de nuit trois fois par semaine, alors trouver un créneau pour m'entraîner, c'est compliqué.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Courir 10 km sans m'arrêter à la course du quartier en mai 2027 |
| Échéance | 2027-05-31 |
| Pourquoi | — |
| Obstacle principal | Travail de nuit trois fois par semaine qui rend difficile de trouver un créneau pour m'entraîner |
| Levier | Trouver des créneaux d'entraînement compatibles avec mes trois nuits de travail par semaine |

## 3. « Lancer mon entreprise, mais je manque de temps »

### `claude-sonnet-5-5` — 3 relance(s), clarté initiale : vague, 0.0098 $

- **Q1** (resultat) : Super projet ! Concrètement, que veux-tu avoir accompli pour dire que ton entreprise est lancée : premiers clients, immatriculation, site en ligne ?  
  Options : Avoir mes premiers clients / Avoir immatriculé l'entreprise / Avoir un site ou une offre en ligne
  - *Réponse simulée* : Mes premiers clients, surtout. Cinq clients réguliers d'ici septembre 2027, c'est ça pour moi que l'entreprise est lancée.
- **Q2** (obstacle) : Merci, c'est clair. Qu'est-ce qui t'empêche le plus d'avoir ces cinq clients aujourd'hui : trouver des clients, ton offre, le temps à y consacrer ?  
  Options : Trouver des clients / Définir mon offre / Le temps disponible
  - *Réponse simulée* : Trouver des clients, c'est vraiment là que je bloque. Je ne sais pas du tout par où commencer pour les premiers.
- **Q3** (obstacle) : Quand tu dis trouver des clients, qu'est-ce qui coince : savoir où ils sont, les contacter, ou leur présenter ton offre ?  
  Options : Savoir où trouver mes clients / Oser ou savoir les contacter / Présenter mon offre clairement
  - *Réponse simulée* : Ça coince surtout au début : je ne sais pas du tout où trouver les premiers clients. Contacter et présenter mon offre, je pense que ça viendra après.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Lancer mon entreprise avec cinq clients réguliers d'ici septembre 2027 |
| Échéance | 2027-09-30 |
| Pourquoi | — |
| Obstacle principal | Je ne sais pas où trouver mes premiers clients |
| Levier | Identifier où se trouvent mes premiers clients potentiels |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0194 $

- **Q1** (resultat) : Super projet ! Concrètement, quelle entreprise veux-tu lancer, et qu'est-ce qui signifierait pour toi « c'est lancé » ?  
  Options : Avoir mes premiers clients payants / Immatriculer officiellement l'entreprise / Ouvrir mon site ou ma boutique
  - *Réponse simulée* : Je veux lancer un service de traiteur de cuisine béninoise pour les événements. Pour moi, c'est lancé quand j'ai mes premiers clients payants, donc le premier choix.
- **Q2** (echeance) : Génial ! D'ici quand aimerais-tu avoir tes premiers clients payants ?  
  Options : D'ici 3 mois / D'ici 6 mois / D'ici la fin de l'année
  - *Réponse simulée* : Euh, je ne sais pas vraiment encore. Mon objectif, c'est d'avoir cinq clients réguliers d'ici septembre 2027.
- **Q3** (obstacle) : Qu'est-ce qui te bloque le plus aujourd'hui pour décrocher ces clients : trouver la clientèle, l'équipement et le local, ou les démarches pour démarrer ?  
  Options : Trouver mes premiers clients / L'équipement ou une cuisine adaptée / Les démarches administratives et sanitaires
  - *Réponse simulée* : Trouver mes premiers clients, sans hésiter. Je ne sais pas du tout par où commencer pour les décrocher.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Lancer mon service de traiteur béninois avec 5 clients réguliers d'ici septembre 2027 |
| Échéance | 2027-09-30 |
| Pourquoi | — |
| Obstacle principal | Ne pas savoir par où commencer pour décrocher mes premiers clients payants |
| Levier | Décrocher mon premier client payant pour un événement |

## 4. « Être plus organisé »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0066 $

- **Q1** (resultat) : Dans ta vie de tous les jours, qu'est-ce qui serait concrètement différent si tu étais plus organisé ? Par exemple au travail, à la maison, ou avec ton budget ?  
  Options : Au travail ou aux études / À la maison / Dans mes finances ou mes papiers
  - *Réponse simulée* : Dans mes finances ou mes papiers, surtout. J'oublie de payer mes factures, et ce trimestre j'ai eu trois frais de retard.
- **Q2** (resultat) : Merci du partage. Dans 12 mois, qu'est-ce qui devrait être concret : zéro frais de retard, tous tes papiers classés, ou autre chose ?  
  Options : Zéro frais de retard / Tous mes papiers classés / Les deux
  - *Réponse simulée* : Je ne sais pas trop.

| Champ | Synthèse (clarté : vague) |
|---|---|
| Réalisation | Payer toutes mes factures à temps, sans frais de retard |
| Échéance | — |
| Pourquoi | — |
| Obstacle principal | J'oublie de payer mes factures : trois frais de retard ce trimestre |
| Levier | Mettre en place un système pour ne plus oublier mes échéances de factures |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0186 $

- **Q1** (resultat) : Être plus organisé, ça ressemblerait à quoi concrètement pour toi dans un an ? Dans quel domaine surtout ?  
  Options : Gérer mon travail sans retards / Tenir ma maison en ordre / Suivre mon budget chaque mois
  - *Réponse simulée* : Je ne sais pas trop.
- **Q2** (resultat) : Pas de souci ! Où ressens-tu le plus le désordre au quotidien : à la maison, au travail, ou dans ton temps ?  
  Options : Avoir une maison rangée et des tâches ménagères planifiées / Gérer mes tâches au travail sans retard / Suivre un agenda chaque semaine sans oublis
  - *Réponse simulée* : C'est surtout à la maison, mes papiers sont éparpillés partout. Du coup j'oublie de payer mes factures.
- **Q3** (resultat) : D'accord ! Pour toi, ce serait quoi le résultat idéal : tous tes papiers classés, zéro facture en retard, ou les deux ?  
  Options : Tous mes papiers classés au même endroit / Zéro facture payée en retard / Les deux
  - *Réponse simulée* : Je ne sais pas trop.

| Champ | Synthèse (clarté : vague) |
|---|---|
| Réalisation | Organiser mes papiers à la maison pour ne plus oublier de payer mes factures |
| Échéance | — |
| Pourquoi | Mes papiers sont éparpillés partout, du coup j'oublie de payer mes factures. |
| Obstacle principal | Papiers éparpillés partout à la maison, ce qui fait oublier les factures à payer |
| Levier | Rassembler mes papiers à un seul endroit à la maison |

## 5. « Changer de travail. Contrainte : motivation »

### `claude-sonnet-5-5` — 3 relance(s), clarté initiale : vague, 0.0092 $

- **Q1** (resultat) : Quel type de travail veux-tu trouver, concrètement ? Par exemple un autre métier, un autre domaine, ou un autre employeur ?  
  Options : Un autre métier / Un autre domaine / Un autre employeur
  - *Réponse simulée* : Analyste de données, je veux un poste où je fais des tableaux de bord et des analyses. Je ne veux pas changer de domaine comptable, je veux surtout changer de métier.
- **Q2** (echeance) : Super, c'est clair. Pour quand aimerais-tu avoir décroché ce poste d'analyste de données ?  
  Options : D'ici 6 mois / D'ici 1 an / Je n'ai pas d'échéance précise
  - *Réponse simulée* : D'ici fin 2027, donc je vise plutôt ça. Je n'ai pas de date plus précise que ça.
- **Q3** (obstacle) : Merci. Qu'est-ce qui te bloque concrètement aujourd'hui pour devenir analyste de données : les compétences techniques, l'expérience, le temps pour te former ?  
  Options : Les compétences techniques / L'expérience en analyse / Le temps pour me former
  - *Réponse simulée* : Je ne sais pas trop.

| Champ | Synthèse (clarté : correct) |
|---|---|
| Réalisation | Devenir analyste de données (tableaux de bord, analyses) d'ici fin 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Obstacle pas encore identifié : à préciser entre compétences techniques, expérience et temps pour se former |
| Levier | Identifier concrètement ce qui me manque pour un poste d'analyste de données |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0175 $

- **Q1** (resultat) : Quel travail vises-tu concrètement ? Un autre poste dans ton domaine, un nouveau métier, ou un autre employeur ?  
  Options : Même métier, autre employeur / Nouveau métier (reconversion) / Poste plus élevé dans mon domaine
  - *Réponse simulée* : Un nouveau métier, analyste de données, donc une reconversion. Je veux arriver à ça d'ici fin 2027.
- **Q2** (obstacle) : Qu'est-ce qui te freine le plus concrètement pour cette reconversion : la formation à suivre, le financement, ou le temps disponible ?  
  Options : La formation à suivre / Le financement / Le temps disponible
  - *Réponse simulée* : Je ne sais pas trop.
- **Q3** (obstacle) : Imagine-toi demain en train de commencer : qu'est-ce qui te manquerait en premier ?  
  Options : Les compétences techniques (SQL, Python, statistiques…) / L'argent pour payer une formation ou réduire mes heures / Le temps libre à côté de mon travail actuel
  - *Réponse simulée* : Je ne sais pas trop.

| Champ | Synthèse (clarté : vague) |
|---|---|
| Réalisation | Me reconvertir comme analyste de données d'ici fin 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Obstacle principal encore à identifier |
| Levier | Identifier ce qui me manque pour démarrer ma reconversion en analyste de données |

## 6. « Rembourser mes dettes. Contrainte : argent »

### `claude-sonnet-5-5` — 3 relance(s), clarté initiale : vague, 0.0095 $

- **Q1** (resultat) : Tu veux rembourser quelles dettes, et pour quel montant total environ ? Par exemple : carte de crédit, prêt étudiant, marge de crédit ?  
  Options : Carte(s) de crédit / Prêt étudiant / Prêt auto
  - *Réponse simulée* : Ce sont mes deux cartes de crédit, à peu près 18 000 $ au total.
- **Q2** (echeance) : Super, c'est clair. D'ici quand aimerais-tu avoir tout remboursé : dans 6 mois, 12 mois, ou une autre date ?  
  Options : Dans 6 mois / Dans 12 mois / Une autre date
  - *Réponse simulée* : Décembre 2027, c'est mon objectif. Donc une autre date.
- **Q3** (obstacle) : Merci. Qu'est-ce qui te empêche de rembourser plus vite aujourd'hui : le revenu disponible, les intérêts élevés, ou les dépenses courantes ?  
  Options : Le revenu disponible / Les intérêts élevés / Les dépenses courantes
  - *Réponse simulée* : Je dirais les dépenses courantes, surtout les restos et livraisons, qui tournent autour de 600 $ par mois. Pour mon revenu disponible, je ne suis pas sûr du chiffre exact.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Rembourser mes deux cartes de crédit (18 000 $) d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Dépenses courantes élevées, surtout restos et livraisons, autour de 600 $ par mois |
| Levier | Réduire mes dépenses de restos et livraisons, aujourd'hui autour de 600 $ par mois |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0193 $

- **Q1** (resultat) : Quel montant de dettes veux-tu rembourser, et de quel type : carte de crédit, prêt auto, prêt étudiant ?  
  Options : Cartes de crédit / Prêt personnel ou auto / Prêt étudiant
  - *Réponse simulée* : Ce sont des cartes de crédit, 18 000 $ au total sur deux cartes, à environ 20 % d'intérêt.
- **Q2** (echeance) : D'ici quand veux-tu avoir remboursé ces 18 000 $ de cartes de crédit ?  
  Options : D'ici 6 mois / D'ici 12 mois / Je ne sais pas encore
  - *Réponse simulée* : Décembre 2027, c'est mon objectif pour être à zéro.
- **Q3** (obstacle) : Qu'est-ce qui bloque concrètement le remboursement aujourd'hui : les revenus trop justes, les dépenses courantes, ou les intérêts qui s'accumulent ?  
  Options : Mes revenus sont trop justes / Mes dépenses courantes sont trop élevées / Les intérêts mangent mes paiements
  - *Réponse simulée* : Je dirais surtout mes dépenses, je commande beaucoup au resto et en livraison, environ 600 $ par mois. Et les intérêts à 20 % mangent une bonne partie de ce que je paie.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Rembourser les 18 000 $ de dettes sur mes deux cartes de crédit d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Dépenses de restaurant et de livraison d'environ 600 $ par mois, et intérêts à 20 % qui mangent une bonne partie des paiements |
| Levier | Réduire mes dépenses de resto et de livraison (environ 600 $ par mois actuellement) |

## 7. « Apprendre l'anglais »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0076 $

- **Q1** (resultat) : Super projet ! Concrètement, quel niveau d'anglais veux-tu atteindre, et pour faire quoi (travailler, voyager, un examen) ?  
  Options : Tenir une conversation courante / Réussir un test officiel (TOEFL, IELTS) / Travailler en anglais
  - *Réponse simulée* : Je veux réussir un test officiel, le TOEIC, avec 785 points avant mars 2027, pour une promotion de chef d'équipe.
- **Q2** (obstacle) : Merci, c'est clair. Qu'est-ce qui te bloque concrètement aujourd'hui : le temps pour étudier, ton niveau actuel, le vocabulaire, l'oral ?  
  Options : Le temps pour étudier / Mon niveau actuel / Le vocabulaire professionnel
  - *Réponse simulée* : C'est surtout l'oral qui me bloque : je comprends bien à l'écrit, mais dès qu'il faut parler, je bloque. Et je n'ai personne avec qui m'entraîner.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Obtenir 785 points au TOEIC d'ici mars 2027 pour devenir chef d'équipe |
| Échéance | 2027-03-31 |
| Pourquoi | Obtenir une promotion de chef d'équipe. |
| Obstacle principal | Blocage à l'oral dès qu'il faut parler, et personne avec qui s'entraîner |
| Levier | Trouver une personne ou un groupe avec qui pratiquer l'anglais oral régulièrement |

### `claude-opus-5-5` — 2 relance(s), clarté initiale : vague, 0.0147 $

- **Q1** (resultat) : Super projet ! Concrètement, à quoi verras-tu que tu as réussi ? Un niveau précis, un examen, une situation ?  
  Options : Avoir un niveau B2 certifié (TOEIC, IELTS…) / Tenir une conversation fluide en voyage / Travailler ou faire des réunions en anglais
  - *Réponse simulée* : Ce sera le score : 785 au TOEIC avant mars 2027, c'est ce que demande ma promotion de chef d'équipe.
- **Q2** (obstacle) : Top, c'est très clair ! Qu'est-ce qui te bloque le plus aujourd'hui pour atteindre 785 : l'écoute, la grammaire, le temps pour réviser ?  
  Options : La compréhension orale / La grammaire et le vocabulaire / Le temps pour réviser
  - *Réponse simulée* : Ce qui me bloque le plus, c'est l'oral. Je comprends bien l'écrit, mais à l'oral je me bloque, et je n'ai personne avec qui m'entraîner.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Obtenir 785 au TOEIC avant mars 2027 |
| Échéance | 2027-02-28 |
| Pourquoi | C'est ce que demande ma promotion de chef d'équipe. |
| Obstacle principal | Blocage à l'oral, sans personne avec qui m'entraîner |
| Levier | Trouver une personne ou un groupe avec qui pratiquer l'anglais à l'oral |

## 8. « Écrire un livre. Contrainte : temps »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0072 $

- **Q1** (obstacle) : Super projet ! Qu'est-ce qui te prend concrètement du temps : le travail, la famille, la fatigue en fin de journée ?  
  Options : Le travail / La famille / La fatigue en fin de journée
  - *Réponse simulée* : La famille, surtout : les deux petits prennent presque toute la journée. Le matin, je n'ai que la demi-heure avant leur réveil, et c'est là que je passe mon temps sur mon téléphone au lieu d'écrire.
- **Q2** (resultat) : Merci, c'est clair pour ton obstacle. Qu'est-ce que tu veux avoir écrit concrètement : un livre, un roman, un nombre de pages ?  
  Options : Un roman terminé / Un recueil de textes / Un nombre de pages précis
  - *Réponse simulée* : Un roman terminé, le premier jet complet, 60 000 mots d'ici décembre 2027. J'en ai déjà écrit 8 000.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Terminer le premier jet de mon roman (60 000 mots) d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Les deux petits prennent presque toute la journée, et ma seule demi-heure libre avant leur réveil passe sur mon téléphone au lieu de l'écriture |
| Levier | Écrire pendant la demi-heure du matin avant leur réveil, sans téléphone |

### `claude-opus-5-5` — 2 relance(s), clarté initiale : vague, 0.0156 $

- **Q1** (resultat) : Super projet ! Concrètement, quel livre veux-tu écrire : roman, essai, récit ? Et qu'est-ce qui compte comme « fini » pour toi ?  
  Options : Terminer un premier jet complet / Finir un manuscrit relu, prêt à envoyer / Publier le livre (éditeur ou autoédition)
  - *Réponse simulée* : Un roman, je veux finir le premier jet, les 60 000 mots, d'ici décembre 2027. Pour moi, c'est fini quand le premier jet est complet, pas forcément relu ni publié.
- **Q2** (obstacle) : Qu'est-ce qui t'empêche concrètement d'avancer aujourd'hui : trouver du temps pour écrire, la régularité, ou savoir quoi écrire ensuite ?  
  Options : Trouver du temps pour écrire / Garder une régularité / Savoir quoi écrire ensuite (intrigue, plan)
  - *Réponse simulée* : Franchement, c'est surtout trouver du temps : j'ai deux jeunes enfants, et la seule demi-heure libre, avant leur réveil, je la passe sur mon téléphone au lieu d'écrire.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Terminer le premier jet de mon roman de 60 000 mots d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Seule demi-heure libre avant le réveil des enfants passée sur le téléphone au lieu d'écrire |
| Levier | Utiliser la demi-heure avant le réveil des enfants pour écrire plutôt que pour le téléphone |

## 9. « Courir le demi-marathon de Montréal en septembre 2027 en moins de 2 h. Aujourd'hui je cours 5 km. Mon obstacle : je n'ai pas de plan d'entraînement et j'ai mal au genou après 6 km. Pourquoi : prouver que je peux tenir un engagement. »

### `claude-sonnet-5-5` — 0 relance(s), clarté initiale : precis, 0.0027 $


| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Courir le demi-marathon de Montréal en moins de 2 h en septembre 2027 |
| Échéance | 2027-09-30 |
| Pourquoi | Prouver que je peux tenir un engagement. |
| Obstacle principal | Pas de plan d'entraînement et douleur au genou après 6 km, alors que je cours aujourd'hui 5 km. |
| Levier | Me donner un plan d'entraînement progressif pour passer de 5 km à la distance du demi-marathon |

### `claude-opus-5-5` — 0 relance(s), clarté initiale : precis, 0.0050 $


| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Courir le demi-marathon de Montréal en moins de 2 h en septembre 2027 |
| Échéance | 2027-09-30 |
| Pourquoi | Prouver que je peux tenir un engagement |
| Obstacle principal | Pas de plan d'entraînement et douleur au genou après 6 km |
| Levier | Me doter d'un plan d'entraînement pour passer de 5 km au demi-marathon |

## 10. « Avoir ma résidence permanente. Contrainte : les papiers »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0074 $

- **Q1** (obstacle) : Merci. Pour les papiers, qu'est-ce qui bloque concrètement : un document à obtenir, les frais, ou le dépôt de la demande ?  
  Options : Un document à obtenir / Les frais / Le dépôt de la demande
  - *Réponse simulée* : Ce qui bloque, c'est mon score au test de français, il est trop bas, il me manque le niveau 7 à l'oral. Et je n'ai pas encore réservé de date d'examen.
- **Q2** (echeance) : Merci, c'est clair. D'ici quand voudrais-tu avoir atteint le niveau 7 à l'oral : dans 3 mois, 6 mois, ou une autre date ?  
  Options : Dans 3 mois / Dans 6 mois / Dans 12 mois
  - *Réponse simulée* : Honnêtement, je n'ai pas encore fixé de date précise. Il faut que je dépose avant la fin de mon permis de travail en août 2027, donc je dois avoir le niveau 7 à l'oral avant ça.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Atteindre le niveau 7 à l'oral au test de français avant août 2027 |
| Échéance | 2027-08-31 |
| Pourquoi | Je dois déposer ma demande avant la fin de mon permis de travail en août 2027. |
| Obstacle principal | Score actuel trop bas à l'oral (il me manque le niveau 7) et aucune date d'examen réservée |
| Levier | Réserver une date d'examen de français avant la fin de mon permis de travail |

### `claude-opus-5-5` — 2 relance(s), clarté initiale : vague, 0.0133 $

- **Q1** (echeance) : D'ici quand aimerais-tu avoir obtenu ta résidence permanente ?  
  Options : D'ici 6 mois / D'ici la fin de l'année / D'ici 12 mois
  - *Réponse simulée* : Honnêtement, je n'ai pas de date précise en tête. Ce que je sais, c'est que je dois déposer ma demande avant la fin de mon permis de travail, en août 2027.
- **Q2** (obstacle) : Merci, c'est clair. Qu'est-ce qui te bloque concrètement pour déposer ta demande : le test de langue, les documents à réunir, les points requis ?  
  Options : Le test de langue / Les documents à réunir / Les critères ou points requis
  - *Réponse simulée* : Le test de langue, surtout à l'oral : il me manque le niveau 7, et mon score au TEF est trop bas. Et je n'ai même pas encore réservé de date d'examen.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Déposer ma demande de résidence permanente avant août 2027 |
| Échéance | 2027-08-31 |
| Pourquoi | — |
| Obstacle principal | Score au TEF trop bas à l'oral : il me manque le niveau 7, et aucune date d'examen réservée |
| Levier | Atteindre le niveau 7 à l'oral au TEF et réserver une date d'examen |
