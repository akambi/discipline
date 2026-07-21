# Suggestions de tâches — Guide de déploiement manuel

Ce document couvre le déploiement des suggestions de tâches basées sur les
objectifs : quand un profil actif n'a plus aucune tâche active, l'IA propose
2 à 5 tâches concrètes que l'utilisateur peut cocher/décocher avant qu'elles
ne deviennent de vraies tâches. Toutes les commandes `aws` ci-dessous sont à
exécuter manuellement (accès credentials requis) — rien n'a été exécuté
automatiquement.

Remplacer `<ACCOUNT_ID>` par l'ID du compte AWS partout où il apparaît.

## 0. Résumé des changements

| Composant | Changement |
|---|---|
| `discipline_task_suggestions` | **Nouvelle table** DynamoDB (`userId` PK, `suggestionId` SK) |
| `discipline-api` | Nouveaux : `POST /profils/:profilId/suggestions`, `GET /suggestions`, `POST /suggestions/:suggestionId/respond`. Nouvelle dépendance `@anthropic-ai/sdk` + `uuid`, nouvelle variable d'env `ANTHROPIC_API_KEY` |
| `discipline-pilotage-soir` | `processUser` détecte désormais, pour chaque profil actif sans tâche active, l'absence de suggestions `pending` et en génère de nouvelles avant de retourner (y compris quand `tasks.length === 0`, cas qui court-circuitait silencieusement auparavant) |
| Mobile | Nouvel écran onboarding `(onboarding)/suggestions.tsx` (checklist après création des profils), nouvel écran modal `/suggestions-review` (accessible depuis un bandeau sur l'écran Priorités), composant partagé `components/SuggestionsChecklist.tsx` |

## 1. DynamoDB

```bash
cd dynamo && node schema.js
# Crée discipline_task_suggestions (les autres tables existent déjà)
```

Pas de migration de données requise (nouvelle table, aucun enregistrement
existant).

## 2. Variables d'environnement

| Lambda | Variable | Valeur |
|---|---|---|
| `discipline-api` | `ANTHROPIC_API_KEY` | **Nouvelle** — même clé que `discipline-capture` / `discipline-pilotage-soir` |
| `discipline-api` | `TABLE_SUGGESTIONS` | `discipline_task_suggestions` (défaut déjà correct si non défini) |
| `discipline-pilotage-soir` | `TABLE_SUGGESTIONS` | `discipline_task_suggestions` (défaut déjà correct si non défini) |

```bash
aws lambda update-function-configuration \
  --function-name discipline-api \
  --environment "Variables={<reprendre les variables existantes>,ANTHROPIC_API_KEY=<clé>}" \
  --region us-east-1
```

⚠️ `update-function-configuration --environment` remplace l'ensemble des
variables d'environnement — récupérer d'abord la configuration actuelle
avec `aws lambda get-function-configuration --function-name discipline-api
--query Environment.Variables` et réinjecter toutes les clés existantes en
plus de `ANTHROPIC_API_KEY`.

## 3. Permissions IAM — `discipline-lambda-role`

Ajouter l'accès à la nouvelle table (le rôle est partagé entre
`discipline-api` et `discipline-pilotage-soir`, voir
`docs/PILOTAGE_MOBILE_DEPLOY.md`) :

```json
{
  "Effect": "Allow",
  "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"],
  "Resource": "arn:aws:dynamodb:us-east-1:<ACCOUNT_ID>:table/discipline_task_suggestions"
}
```

## 4. Déploiement des Lambdas

### discipline-api (mise à jour — nouvelle dépendance)

```bash
cd lambdas/api && npm install
zip -r ../../discipline-api-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-api \
  --zip-file fileb://../../discipline-api-deploy.zip \
  --region us-east-1
```

### discipline-pilotage-soir (mise à jour — nouvelle dépendance)

```bash
cd lambdas/pilotage-soir && npm install
zip -r ../../discipline-pilotage-soir-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-pilotage-soir \
  --zip-file fileb://../../discipline-pilotage-soir-deploy.zip \
  --region us-east-1
```

`generateSuggestions.js` est dupliqué à l'identique dans `lambdas/api/` et
`lambdas/pilotage-soir/` (même convention que `expo-push.js` entre
`push-morning`/`push-evening` — chaque Lambda est déployée comme un zip
indépendant, donc pas de layer partagé). Si le prompt ou la logique de
génération est modifié plus tard, répercuter le changement dans les deux
fichiers.

Ni `discipline-api` ni `discipline-pilotage-soir` ne sont exposées via API
Gateway (Function URL uniquement, voir `event.requestContext?.http?.method`
dans le routeur) — aucune route API Gateway à créer, les nouveaux chemins
sont déjà gérés par le routeur existant de chaque Lambda.

## 5. Mobile

Aucun module natif ajouté — un reload Metro standard suffit, pas besoin de
rebuild EAS :

```bash
cd mobile
expo start
```

## 6. Vérification post-déploiement

- [ ] `POST /profils/:profilId/suggestions` sur un profil existant renvoie
      200 avec 2 à 5 suggestions `statut: "pending"`
- [ ] `GET /suggestions` renvoie uniquement les suggestions `pending` de
      l'utilisateur courant (vérifier avec deux comptes de test qu'aucune
      suggestion ne fuite entre utilisateurs)
- [ ] `POST /suggestions/:id/respond` avec `{"accepted": true}` crée une
      tâche dans `discipline_tasks` (`statut: "en_cours"`, jamais le champ
      `status`) et passe la suggestion à `statut: "accepted"`
- [ ] `POST /suggestions/:id/respond` avec `{"accepted": false}` passe la
      suggestion à `statut: "rejected"` sans créer de tâche
- [ ] Rejouer `POST /suggestions/:id/respond` sur une suggestion déjà
      traitée renvoie 409 (pas de double création de tâche)
- [ ] À l'onboarding, créer un profil affiche l'écran de suggestions avec
      des tâches cohérentes, cochables/décochables ; "Passer" et "Ajouter
      les tâches sélectionnées" ramènent tous deux vers l'app
- [ ] Compléter toutes les tâches actives d'un profil, puis déclencher
      `discipline-pilotage-soir` pour cet utilisateur (`POST
      /priorities/recalculate` ou attendre `discipline-push-evening`) :
      de nouvelles suggestions `pending` apparaissent pour ce profil
- [ ] Relancer `discipline-pilotage-soir` une seconde fois sans que
      l'utilisateur ait répondu : aucune suggestion supplémentaire n'est
      créée pour ce profil (pas de doublon)
- [ ] Le bandeau "De nouvelles idées de tâches..." apparaît sur l'écran
      Priorités quand des suggestions `pending` existent, et ouvre l'écran
      de validation au tap
