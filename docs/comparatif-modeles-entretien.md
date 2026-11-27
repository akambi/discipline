# Comparatif des modèles de l'entretien de clarification (2026-11-27)

Script : `scripts/compare-clarify-models.js`. Prompt et schéma de production (`lambdas/api/clarify.js`), effort `low`. Utilisateur simulé : `claude-haiku-5-5` (identique pour les deux modèles, à partir des faits cachés de chaque personnage).

## Résumé

| Modèle | Relances (moy.) | Synthèses obtenues | Latence moyenne par tour | Coût total (10 entretiens) | Erreurs |
|---|---|---|---|---|---|
| `claude-sonnet-5-5` | 2.0 | 10/10 | 2.0 s | 0.084 $ | 0 |
| `claude-opus-5-5` | 2.7 | 10/10 | 2.3 s | 0.198 $ | 0 |

## 1. « Acheter maison. Contrainte : financement. »

### `claude-sonnet-5-5` — 1 relance(s), clarté initiale : vague, 0.0105 $

- **Q1** (obstacle) : Bienvenue ! Pour cette maison, qu'est-ce qui bloque concrètement dans le financement : la mise de fonds, tes revenus, ou l'accès au crédit ?  
  Options : La mise de fonds / Mes revenus / L'accès au crédit
  - *Réponse simulée* : La mise de fonds, clairement. J'ai 12 000 $ et il m'en faut environ 40 000 $, et avec 300 $ d'épargne par mois ça ne va pas se faire d'ici juin 2028.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Acheter une maison d'ici juin 2028 avec 40 000 $ de mise de fonds |
| Échéance | 2028-06-30 |
| Pourquoi | — |
| Obstacle principal | Mise de fonds insuffisante : 12 000 $ épargnés sur environ 40 000 $ nécessaires, avec 300 $ d'épargne par mois |
| Levier | Augmenter mon épargne mensuelle au-delà de 300 $ pour réunir les 28 000 $ manquants d'ici juin 2028 |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0376 $

- **Q1** (resultat) : Bienvenue. Quelle maison vises-tu concrètement : où, quel type, et dans quelle gamme de prix ?
  - *Réponse simulée* : Je regarde un condo de deux chambres à Montréal ou à Laval, autour de 450 000 $.
- **Q2** (echeance) : Pour quand aimerais-tu avoir acheté ce condo ?  
  Options : D'ici la fin de cette année / Dans 12 mois / Je ne sais pas encore
  - *Réponse simulée* : D'ici juin 2028, je dirais.
- **Q3** (obstacle) : Qu'est-ce qui te bloque concrètement aujourd'hui : la mise de fonds, tes revenus, ou l'accès au crédit ?  
  Options : La mise de fonds / Mes revenus / L'accès au crédit
  - *Réponse simulée* : La mise de fonds, surtout. J'ai 12 000 $, et il m'en faudrait environ 40 000 $.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Acheter un condo de deux chambres à Montréal ou Laval (~450 000 $) d'ici juin 2028 |
| Échéance | 2028-06-30 |
| Pourquoi | — |
| Obstacle principal | Mise de fonds insuffisante : 12 000 $ épargnés sur les 40 000 $ nécessaires |
| Levier | Épargner les 28 000 $ manquants pour atteindre 40 000 $ de mise de fonds |

## 2. « Perdre du poids »

### `claude-sonnet-5-5` — 3 relance(s), clarté initiale : vague, 0.0138 $

- **Q1** (resultat) : Bonjour ! Pour que ce soit concret : combien de kilos aimerais-tu perdre, ou quel poids veux-tu atteindre ?
  - *Réponse simulée* : Une dizaine de kilos, à peu près. Je n'ai pas de poids précis en tête.
- **Q2** (echeance) : D'accord, une dizaine de kilos. Pour quand aimerais-tu y arriver ?  
  Options : Dans 3 mois / Dans 6 mois / D'ici la fin de l'année
  - *Réponse simulée* : Idéalement, avant la course de mai 2027. Je ne sais pas trop laquelle de vos options correspond à ça.
- **Q3** (obstacle) : Merci. Qu'est-ce qui t'empêche concrètement de perdre ces kilos aujourd'hui : l'alimentation, le manque de temps pour bouger, la régularité ?  
  Options : L'alimentation / Le manque de temps pour bouger / La régularité
  - *Réponse simulée* : Je dirais surtout l'alimentation, quand je rentre le soir après le travail, je grignote beaucoup. Mais le manque de temps aussi, avec mes nuits de travail trois fois par semaine.

| Champ | Synthèse (clarté : correct) |
|---|---|
| Réalisation | Perdre une dizaine de kilos avant la course de mai 2027 |
| Échéance | 2027-05-31 |
| Pourquoi | — |
| Obstacle principal | Je grignote beaucoup quand je rentre le soir après le travail, et mes nuits de travail trois fois par semaine me laissent peu de temps |
| Levier | Réduire le grignotage du soir en rentrant du travail |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0194 $

- **Q1** (resultat) : Bienvenue ! Concrètement, quel résultat aimerais-tu atteindre : combien de kilos, une taille de vêtement, un autre repère ?  
  Options : Un nombre de kilos précis / Rentrer dans une taille de vêtement / Un autre repère concret
  - *Réponse simulée* : Je voudrais perdre une dizaine de kilos, et pouvoir courir 10 km sans m'arrêter pour la course de mon quartier en mai 2027.
- **Q2** (obstacle) : Qu'est-ce qui te freine concrètement aujourd'hui : le temps pour t'entraîner, l'alimentation, la régularité ?  
  Options : Le temps pour m'entraîner / L'alimentation / La régularité
  - *Réponse simulée* : Je dirais surtout l'alimentation, parce qu'en rentrant de mes nuits de travail je grignote beaucoup. Le temps, je ne sais pas trop encore.
- **Q3** (resultat) : Pourquoi est-ce important pour toi de perdre ces kilos et de courir cette course ?  
  Options : Pour ma santé / Pour me sentir mieux dans mon corps / Pour relever un défi personnel
  - *Réponse simulée* : Surtout pour me sentir mieux dans mon corps, et aussi pour pouvoir suivre mes enfants.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Perdre une dizaine de kilos et courir 10 km sans m'arrêter à la course du quartier en mai  |
| Échéance | 2027-05-31 |
| Pourquoi | Me sentir mieux dans mon corps et pouvoir suivre mes enfants. |
| Obstacle principal | Grignotage important en rentrant de mes nuits de travail |
| Levier | Réduire le grignotage au retour de mes nuits de travail |

## 3. « Lancer mon entreprise, mais je manque de temps »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0077 $

- **Q1** (resultat) : Bienvenue ! Quel type d'entreprise veux-tu lancer, et à quoi saurais-tu qu'elle est vraiment lancée : premier client, ouverture, premier revenu ?  
  Options : Avoir mon premier client / Ouvrir officiellement l'entreprise / Gagner un premier revenu
  - *Réponse simulée* : Je veux lancer un service de traiteur de cuisine béninoise pour les événements. Pour moi, ce sera vraiment lancé quand j'aurai 5 clients réguliers, d'ici septembre 2027.
- **Q2** (obstacle) : Qu'est-ce qui pourrait le plus t'empêcher d'avoir ces 5 clients réguliers : le matériel, les permis, trouver des clients, le temps ?  
  Options : Le matériel et l'équipement / Les permis et démarches / Trouver des clients
  - *Réponse simulée* : Honnêtement, ce qui me bloque le plus, c'est de trouver les premiers clients, je ne sais pas du tout comment m'y prendre. Le permis de cuisine commerciale me pose aussi problème, je n'en ai pas.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Lancer un service de traiteur béninois avec 5 clients réguliers d'ici septembre 2027 |
| Échéance | 2027-09-30 |
| Pourquoi | — |
| Obstacle principal | Je ne sais pas comment trouver les premiers clients, et je n'ai pas de permis de cuisine commerciale |
| Levier | Trouver mes premiers clients pour des événements |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0215 $

- **Q1** (resultat) : Bienvenue. Quelle entreprise veux-tu lancer, et à quoi verras-tu qu'elle est lancée : premier client, ouverture, immatriculation ?  
  Options : Signer mon premier client / Ouvrir officiellement mon activité / Immatriculer mon entreprise
  - *Réponse simulée* : Je veux lancer un service de traiteur de cuisine béninoise pour les événements. Pour moi, ce sera lancé quand j'aurai 5 clients réguliers d'ici septembre 2027.
- **Q2** (obstacle) : Qu'est-ce qui te bloque le plus aujourd'hui pour y arriver : trouver des clients, l'équipement ou le local, les démarches sanitaires ?  
  Options : Trouver des clients / L'équipement ou le local / Les démarches sanitaires et administratives
  - *Réponse simulée* : Ce qui me bloque le plus, c'est de trouver les premiers clients, je ne sais pas du tout comment m'y prendre. Mais il y a aussi le permis de cuisine commerciale, que je n'ai pas encore.
- **Q3** (resultat) : Pourquoi ce traiteur de cuisine béninoise compte-t-il autant pour toi ?  
  Options : Partager ma culture / Devenir indépendant·e / Vivre de ma passion
  - *Réponse simulée* : Je veux être mon propre patron, et ce projet est une façon d'y arriver. Je travaille déjà 45 heures par semaine comme préposé, et je veux que mon travail m'appartienne.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Lancer mon traiteur de cuisine béninoise pour événements avec 5 clients réguliers d'ici se |
| Échéance | 2027-09-30 |
| Pourquoi | Être mon propre patron et que mon travail m'appartienne, alors que je travaille déjà 45 heures par semaine comme préposé. |
| Obstacle principal | Je ne sais pas du tout comment trouver les premiers clients ; je n'ai pas encore le permis de cuisine commerciale. |
| Levier | Décrocher mes premiers clients pour mon service de traiteur béninois |

## 4. « Être plus organisé »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0067 $

- **Q1** (resultat) : Bienvenue ! Concrètement, dans quel domaine de ta vie veux-tu être plus organisé, et à quoi verrais-tu que c'est réussi ?  
  Options : Mon travail ou mes études / Ma maison et mon quotidien / Mes finances et papiers
  - *Réponse simulée* : Je ne sais pas trop.
- **Q2** (resultat) : On essaie autrement : c'est plutôt ton travail, ta maison, tes finances ou ton temps libre que tu voudrais mieux organiser ?  
  Options : Mon travail ou mes études / Ma maison et mon quotidien / Mes finances
  - *Réponse simulée* : Mes finances, sans hésiter. J'oublie de payer mes factures, et ce trimestre j'ai eu trois frais de retard.

| Champ | Synthèse (clarté : correct) |
|---|---|
| Réalisation | Payer toutes mes factures à temps, sans aucun frais de retard |
| Échéance | — |
| Pourquoi | — |
| Obstacle principal | J'oublie de payer mes factures : trois frais de retard ce trimestre |
| Levier | Mettre en place un système pour ne plus oublier mes factures et les payer à temps |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0188 $

- **Q1** (resultat) : Bienvenue ! Concrètement, être plus organisé, ça changerait quoi pour toi : au travail, à la maison, dans ton emploi du temps ?  
  Options : Au travail : tenir mes délais / À la maison : un logement rangé / Mon emploi du temps : planifier mes semaines
  - *Réponse simulée* : Je ne sais pas trop.
- **Q2** (resultat) : Imagine-toi dans un an, mieux organisé. Qu'est-ce qui aurait changé concrètement ?  
  Options : Ne plus être en retard sur mes tâches au travail / Avoir une maison rangée et des papiers à jour / Avoir du temps libre chaque semaine pour moi
  - *Réponse simulée* : Je choisirais ne plus avoir de frais de retard, parce que j'oublie de payer mes factures et ça m'a coûté trois frais ce trimestre.
- **Q3** (echeance) : Pour quand voudrais-tu avoir zéro frais de retard : dès le prochain trimestre, dans six mois, d'ici la fin de l'année ?  
  Options : Dès le prochain trimestre / Dans six mois / D'ici la fin de l'année
  - *Réponse simulée* : D'ici la fin de l'année, ça me va.

| Champ | Synthèse (clarté : correct) |
|---|---|
| Réalisation | Ne plus avoir aucun frais de retard sur mes factures d'ici la fin de l'année |
| Échéance | 2025-12-31 |
| Pourquoi | — |
| Obstacle principal | J'oublie de payer mes factures, ce qui m'a coûté trois frais de retard ce trimestre |
| Levier | Ne plus oublier de payer mes factures à temps |

## 5. « Changer de travail. Contrainte : motivation »

### `claude-sonnet-5-5` — 3 relance(s), clarté initiale : vague, 0.0101 $

- **Q1** (resultat) : Bonjour ! Quel genre de travail vises-tu : quel métier, dans quel domaine ou quel type d'entreprise ?
  - *Réponse simulée* : Je veux devenir analyste de données, d'ici fin 2027. Aujourd'hui je suis commis comptable, et je voudrais un travail plus intéressant et mieux payé.
- **Q2** (obstacle) : Qu'est-ce qui t'empêche concrètement de décrocher ce poste aujourd'hui : les compétences techniques, un diplôme, l'expérience, ou autre chose ?  
  Options : Les compétences techniques / Un diplôme ou une formation / L'expérience en analyse
  - *Réponse simulée* : Je ne sais pas trop.
- **Q3** (obstacle) : Essayons autrement : si on t'offrait le poste demain, qu'est-ce qui te ferait hésiter : les outils comme SQL ou Python, l'expérience, ou le diplôme ?  
  Options : Les outils techniques (SQL, Python, Excel avancé) / Le manque d'expérience en analyse / Le diplôme ou une formation reconnue
  - *Réponse simulée* : Les outils, je pense, parce que j'ai fait environ 30 % d'un cours sur SQL et Power BI et je ne suis pas encore à l'aise. Pour le reste, je ne sais pas trop.

| Champ | Synthèse (clarté : correct) |
|---|---|
| Réalisation | Devenir analyste de données d'ici fin 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | Avoir un travail plus intéressant et mieux payé que mon poste actuel de commis comptable |
| Obstacle principal | Pas encore à l'aise avec les outils comme SQL et Power BI (environ 30 % d'un cours suivi) |
| Levier | Terminer le cours sur SQL et Power BI et devenir à l'aise avec ces outils |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0192 $

- **Q1** (resultat) : Bienvenue ! Quel travail vises-tu concrètement : quel métier, quel secteur ou quel type de poste ?  
  Options : Même métier, autre entreprise / Nouveau métier dans un autre secteur / Poste à responsabilités
  - *Réponse simulée* : Je vise le métier d'analyste de données, donc un nouveau métier, pas seulement une autre boîte pour faire de la compta. Je ne suis pas encore sûr du secteur.
- **Q2** (echeance) : Pour quand aimerais-tu occuper ton premier poste d'analyste de données ?  
  Options : D'ici 6 mois / D'ici la fin de l'année / D'ici 12 mois
  - *Réponse simulée* : D'ici fin 2027, donc je dirais plutôt d'ici 12 mois... enfin, il faut que je sois prêt d'ici là.
- **Q3** (obstacle) : Qu'est-ce qui te bloque concrètement aujourd'hui : les compétences techniques (SQL, Python), l'expérience à montrer, ou le temps pour te former ?  
  Options : Les compétences techniques / L'expérience à montrer aux recruteurs / Le temps pour me former
  - *Réponse simulée* : C'est la première fois qu'on me demande ce qui me bloque concrètement, donc je dirais : je ne sais pas trop. Mais si je dois choisir parmi ces options, c'est le temps pour me former : le soir je suis épuisé et je procrastine.

| Champ | Synthèse (clarté : correct) |
|---|---|
| Réalisation | Devenir analyste de données en décrochant un premier poste d'ici fin 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Manque de temps pour me former : le soir je suis épuisé et je procrastine |
| Levier | Trouver un moment régulier, hors des soirées, pour me former à l'analyse de données |

## 6. « Rembourser mes dettes. Contrainte : argent »

### `claude-sonnet-5-5` — 3 relance(s), clarté initiale : vague, 0.0100 $

- **Q1** (resultat) : Bienvenue. Pour rembourser tes dettes, de quel montant total parle-t-on, et de quel type de dettes : carte de crédit, prêt étudiant, auto ?  
  Options : Moins de 5 000 $ / Entre 5 000 $ et 20 000 $ / Plus de 20 000 $
  - *Réponse simulée* : Ça fait 18 000 $ sur deux cartes de crédit, donc entre 5 000 $ et 20 000 $.
- **Q2** (echeance) : D'accord, 18 000 $ sur deux cartes. Pour quand veux-tu avoir tout remboursé ?  
  Options : Dans 6 mois / Dans 12 mois / Je ne sais pas encore
  - *Réponse simulée* : Je veux être à zéro d'ici décembre 2027.
- **Q3** (obstacle) : Qu'est-ce qui rend ce remboursement difficile en ce moment : les revenus, les dépenses courantes, les intérêts qui s'accumulent ?  
  Options : Les revenus / Les dépenses courantes / Les intérêts qui s'accumulent
  - *Réponse simulée* : Les dépenses, surtout le restaurant et les livraisons, environ 600 $ par mois. Et les intérêts à 20 %, ça s'accumule aussi.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Rembourser 18 000 $ de dettes sur deux cartes de crédit d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Dépenses en restaurant et livraisons d'environ 600 $ par mois, et intérêts à 20 % qui s'accumulent |
| Levier | Réduire mes dépenses de restaurant et de livraisons, aujourd'hui d'environ 600 $ par mois |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0194 $

- **Q1** (resultat) : D'accord. Quel montant total veux-tu rembourser, et s'agit-il plutôt de cartes de crédit, d'un prêt ou d'autre chose ?  
  Options : Cartes de crédit / Prêt personnel ou auto / Plusieurs dettes combinées
  - *Réponse simulée* : Environ 18 000 $ sur deux cartes de crédit, c'est surtout ça.
- **Q2** (echeance) : Pour quand aimerais-tu avoir remboursé ces 18 000 $ ?  
  Options : D'ici 6 mois / D'ici 12 mois / Je ne sais pas encore
  - *Réponse simulée* : D'ici décembre 2027, je veux être à zéro.
- **Q3** (obstacle) : Qu'est-ce qui bloque concrètement le remboursement : les revenus trop justes, les dépenses courantes, ou les intérêts élevés des cartes ?  
  Options : Mes revenus sont trop justes / Mes dépenses courantes sont trop élevées / Les intérêts des cartes font grossir la dette
  - *Réponse simulée* : Je dirais surtout mes dépenses courantes : je dépense environ 600 $ par mois en restaurants et livraisons. Les intérêts à 20 % aggravent aussi le problème.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Rembourser mes 18 000 $ de dettes sur deux cartes de crédit d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Dépenses courantes élevées : environ 600 $ par mois en restaurants et livraisons, aggravées par des intérêts à 20 % |
| Levier | Réduire mes dépenses de restaurants et livraisons (environ 600 $/mois actuellement) |

## 7. « Apprendre l'anglais »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0075 $

- **Q1** (resultat) : Bienvenue ! Quel niveau d'anglais aimerais-tu atteindre, et à quoi verras-tu que tu y es arrivé ?  
  Options : Tenir une conversation courante / Travailler en anglais / Réussir un test officiel (TOEFL, IELTS…)
  - *Réponse simulée* : Réussir un test officiel, le TOEIC : je veux avoir 785 points avant mars 2027. Ce sera réussi quand j'aurai ce score sur le certificat.
- **Q2** (obstacle) : Qu'est-ce qui te bloque concrètement aujourd'hui pour atteindre ce score : ton niveau en compréhension, le temps pour étudier, ou la méthode de travail ?  
  Options : Mon niveau en compréhension orale ou écrite / Le temps disponible pour étudier / La méthode de travail
  - *Réponse simulée* : Ce n'est pas la compréhension écrite, je comprends bien l'écrit. Ce qui me bloque, c'est l'oral : je me fige quand il faut parler, et je n'ai personne avec qui pratiquer.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Obtenir 785 points au TOEIC d'ici mars 2027 |
| Échéance | 2027-03-31 |
| Pourquoi | — |
| Obstacle principal | Je me fige quand il faut parler anglais et je n'ai personne avec qui pratiquer l'oral |
| Levier | Trouver une personne ou un groupe avec qui pratiquer l'anglais à l'oral régulièrement |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0188 $

- **Q1** (resultat) : Bienvenue ! Concrètement, quel niveau d'anglais veux-tu atteindre ?  
  Options : Tenir une conversation courante / Travailler en anglais / Réussir un test (TOEIC, IELTS…)
  - *Réponse simulée* : Réussir un test, le TOEIC. Je veux avoir 785 avant mars 2027.
- **Q2** (obstacle) : Qu'est-ce qui te bloque le plus aujourd'hui pour atteindre 785 : la compréhension orale, la grammaire, le temps pour réviser ?  
  Options : La compréhension orale / La grammaire et le vocabulaire / Le temps pour réviser
  - *Réponse simulée* : Je dirais la compréhension orale, enfin surtout l'oral en général. Je comprends bien l'écrit, mais je bloque dès qu'il faut parler, et je n'ai personne avec qui pratiquer.
- **Q3** (resultat) : Pourquoi c'est important pour toi d'obtenir ce 785 au TOEIC ?  
  Options : Pour un poste ou une promotion / Pour un diplôme ou une école / Pour partir à l'étranger
  - *Réponse simulée* : Pour une promotion, je veux devenir chef d'équipe.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Obtenir 785 au TOEIC avant mars 2027 |
| Échéance | 2027-03-31 |
| Pourquoi | Pour une promotion, je veux devenir chef d'équipe. |
| Obstacle principal | Je bloque à l'oral (compréhension et expression) et je n'ai personne avec qui pratiquer |
| Levier | Trouver une personne ou un groupe avec qui pratiquer l'anglais à l'oral |

## 8. « Écrire un livre. Contrainte : temps »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0076 $

- **Q1** (resultat) : Bienvenue ! Quel genre de livre veux-tu écrire, et qu'est-ce qui compterait comme « terminé » : un premier jet, un manuscrit complet ?  
  Options : Un premier jet complet / Un manuscrit révisé / Un livre publié
  - *Réponse simulée* : Pour le genre, je ne l'ai pas encore vraiment fixé. Pour moi, c'est fini quand le premier jet complet sera écrit, soit 60 000 mots d'ici décembre 2027.
- **Q2** (obstacle) : Qu'est-ce qui rend difficile d'écrire ces 60 000 mots : le temps disponible, l'inspiration, la régularité, l'organisation ?  
  Options : Le temps disponible / Trouver mon sujet ou mon histoire / La régularité
  - *Réponse simulée* : Le temps, surtout. J'ai deux jeunes enfants, donc la seule plage libre c'est la demi-heure avant leur réveil, et honnêtement je la passe sur mon téléphone.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Écrire le premier jet complet d'un livre de 60 000 mots d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Seule plage libre : la demi-heure avant le réveil des deux jeunes enfants, passée sur le téléphone |
| Levier | Utiliser la demi-heure avant le réveil des enfants pour écrire plutôt que d'être sur mon téléphone |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0192 $

- **Q1** (resultat) : Bienvenue ! Quel livre veux-tu écrire concrètement : un roman, un essai, un récit ? Et l'idée est-elle de le terminer ou de le publier ?  
  Options : Terminer le premier jet d'un roman / Publier un essai / Auto-éditer un récit personnel
  - *Réponse simulée* : Un roman, c'est ça. Je veux finir le premier jet, pas le publier pour l'instant.
- **Q2** (echeance) : Pour quand aimerais-tu avoir terminé ce premier jet ?  
  Options : D'ici 6 mois / D'ici la fin de l'année / D'ici 12 mois
  - *Réponse simulée* : Décembre 2027, c'est la date que je me suis fixée. Pas dans six mois ni dans un an, mais d'ici décembre 2027.
- **Q3** (obstacle) : Qu'est-ce qui t'empêche concrètement d'avancer sur ce premier jet : le temps pour écrire, la structure de l'histoire, la régularité ?  
  Options : Le temps pour écrire / La structure de l'histoire / La régularité
  - *Réponse simulée* : Le temps, surtout. J'ai deux jeunes enfants, et la seule plage libre que j'ai, c'est la demi-heure avant leur réveil, et honnêtement je la passe sur mon téléphone.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Terminer le premier jet de mon roman d'ici décembre 2027 |
| Échéance | 2027-12-31 |
| Pourquoi | — |
| Obstacle principal | Seule plage libre : la demi-heure avant le réveil de mes deux jeunes enfants, que je passe sur mon téléphone |
| Levier | Écrire pendant la demi-heure avant le réveil des enfants au lieu d'être sur mon téléphone |

## 9. « Courir le demi-marathon de Montréal en septembre 2027 en moins de 2 h. Aujourd'hui je cours 5 km. Mon obstacle : je n'ai pas de plan d'entraînement et j'ai mal au genou après 6 km. Pourquoi : prouver que je peux tenir un engagement. »

### `claude-sonnet-5-5` — 0 relance(s), clarté initiale : precis, 0.0027 $


| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Courir le demi-marathon de Montréal en moins de 2 h en septembre 2027 |
| Échéance | 2027-09-30 |
| Pourquoi | Prouver que je peux tenir un engagement. |
| Obstacle principal | Pas de plan d'entraînement et douleur au genou après 6 km (je cours 5 km aujourd'hui) |
| Levier | Me donner un plan d'entraînement progressif qui dépasse 6 km sans douleur au genou |

### `claude-opus-5-5` — 0 relance(s), clarté initiale : precis, 0.0052 $


| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Courir le demi-marathon de Montréal en moins de 2 h en septembre 2027 |
| Échéance | 2027-09-30 |
| Pourquoi | Prouver que je peux tenir un engagement |
| Obstacle principal | Pas de plan d'entraînement et douleur au genou après 6 km |
| Levier | Me doter d'un plan d'entraînement pour passer de 5 km à 21 km sans douleur au genou |

## 10. « Avoir ma résidence permanente. Contrainte : les papiers »

### `claude-sonnet-5-5` — 2 relance(s), clarté initiale : vague, 0.0073 $

- **Q1** (obstacle) : Bienvenue ! Côté papiers, qu'est-ce qui bloque concrètement : les documents à réunir, les frais, les délais, ou savoir quel programme choisir ?  
  Options : Les documents à réunir / Les frais / Les délais d'attente
  - *Réponse simulée* : Ce qui bloque, c'est mon test de français : mon score au TEF est trop bas, il me manque le niveau 7 à l'oral, et je n'ai pas encore réservé de date d'examen.
- **Q2** (resultat) : Merci. Et ce test de français, c'est pour quelle démarche précisément : immigration, résidence permanente, citoyenneté, études ?  
  Options : Résidence permanente / Citoyenneté / Études
  - *Réponse simulée* : Pour la résidence permanente, c'est pour mon dossier Entrée express. Je veux la déposer avant la fin de mon permis de travail en août 2027.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Déposer ma demande de résidence permanente Entrée express avant août 2027 |
| Échéance | 2027-08-31 |
| Pourquoi | — |
| Obstacle principal | Score au TEF trop bas : il me manque le niveau 7 à l'oral, et je n'ai pas encore réservé de date d'examen |
| Levier | Réserver une date d'examen du TEF et atteindre le niveau 7 à l'oral |

### `claude-opus-5-5` — 3 relance(s), clarté initiale : vague, 0.0193 $

- **Q1** (echeance) : Bienvenue ! Pour quand aimerais-tu obtenir ta résidence permanente ?  
  Options : D'ici 6 mois / D'ici la fin de l'année / D'ici 12 mois
  - *Réponse simulée* : Mon permis de travail finit en août 2027, donc il faut que je dépose ma demande avant ça. Je ne sais pas si ça tombe dans une de ces options.
- **Q2** (obstacle) : Merci, c'est clair : déposer ta demande avant août 2027. Qu'est-ce qui te bloque concrètement : le test de langue, l'expérience de travail requise, les documents ?  
  Options : Le test de langue / L'expérience de travail requise / Rassembler les documents
  - *Réponse simulée* : Le test de langue, surtout le français : mon score au TEF est trop bas, il me manque le niveau 7 à l'oral, et je n'ai pas encore réservé de date d'examen.
- **Q3** (resultat) : Pourquoi obtenir ta résidence permanente est-il important pour toi ?  
  Options : Rester au Canada à long terme / Stabilité pour ma famille / Liberté de travailler où je veux
  - *Réponse simulée* : Surtout pour ma famille : je veux qu'elle puisse rester au Canada.

| Champ | Synthèse (clarté : precis) |
|---|---|
| Réalisation | Déposer ma demande de résidence permanente au Canada avant août 2027 |
| Échéance | 2027-07-31 |
| Pourquoi | Surtout pour ma famille : je veux qu'elle puisse rester au Canada. |
| Obstacle principal | Score au TEF trop bas : il me manque le niveau 7 à l'oral, et aucune date d'examen n'est réservée |
| Levier | Atteindre le niveau 7 à l'oral au TEF et réserver une date d'examen |
