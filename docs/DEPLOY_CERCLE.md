# Cercle d'appartenance — Guide de déploiement manuel

Écran "Mon Cercle" affichant un flux d'événements de victoires/progressions
curaté 100% manuellement par l'admin (écriture directe en DynamoDB, même
pattern que les tâches déjà ajoutées à la main pour certains clients
coaching). Aucune génération automatique, aucun compteur de membres, aucune
donnée identifiante — voir les principes dans le prompt d'origine. Toutes
les commandes `aws` ci-dessous sont à exécuter manuellement (accès
credentials requis) — rien n'a été exécuté automatiquement.

Remplacer `<ACCOUNT_ID>` par l'ID du compte AWS partout où il apparaît.

## 0. Résumé des changements

| Composant | Changement |
|---|---|
| `discipline_users` | **Nouveaux champs** (schemaless) : `cercle` (string, optionnel, assigné à la main), `dernierCercleVu` (string ISO datetime, optionnel) |
| `discipline_cercle_events` | **Nouvelle table** DynamoDB (`cercle` PK, `eventId` SK) |
| `discipline-api` | Nouveaux : `GET /cercle/events`, `PATCH /cercle/vu` |
| `dynamo/notify-cercle-event.js` | **Nouveau script** — notification push manuelle (pas de Lambda planifié, pas de règle EventBridge) |
| Mobile | Nouvelle icône + badge sur l'écran Priorités (`app/(tabs)/priorities.tsx`), nouvel écran modal `app/cercle.tsx` |

## 1. DynamoDB

```bash
cd dynamo && node schema.js
# Crée discipline_cercle_events (les autres tables existent déjà)
```

Pas de migration de données requise (nouvelle table, aucun enregistrement
existant). Les champs `cercle` et `dernierCercleVu` sur `discipline_users`
n'ont besoin d'aucune migration (DynamoDB schemaless) — un utilisateur sans
`cercle` assigné voit simplement un état vide, jamais une erreur.

⚠️ Piège déjà rencontré avec `timezone` : `type` est un **mot-clé réservé
DynamoDB**. Le champ `type` de `discipline_cercle_events` n'est jamais
utilisé dans une `UpdateExpression`/`FilterExpression` dans le code actuel
(uniquement lu tel quel via `Query`/`Get`, écrit via `Put`) — si une future
évolution ajoute un filtre ou une mise à jour sur ce champ, utiliser
`ExpressionAttributeNames` (`#t = :type`), jamais `type` nu dans
l'expression.

### Assigner un cercle à un utilisateur (manuel)

```bash
aws dynamodb update-item \
  --table-name discipline_users \
  --key '{"userId": {"S": "<USER_ID>"}}' \
  --update-expression "SET cercle = :c" \
  --expression-attribute-values '{":c": {"S": "futurs_proprietaires"}}' \
  --region us-east-1
```

### Ajouter un événement (manuel, contenu déjà rédigé et anonymisé par l'admin)

```bash
aws dynamodb put-item \
  --table-name discipline_cercle_events \
  --item '{
    "cercle":          {"S": "futurs_proprietaires"},
    "eventId":         {"S": "<uuid-v4>"},
    "type":            {"S": "victoire"},
    "titre":           {"S": "Financement débloqué"},
    "contenu":         {"S": "Un membre du cercle vient de débloquer 25 000 $ de financement après plusieurs mois de discipline."},
    "datePublication": {"S": "2026-07-24T10:00:00.000Z"},
    "important":       {"BOOL": true}
  }' \
  --region us-east-1
```

Ne jamais inclure de nom, ville, employeur, revenu exact, ou tout élément
identifiant dans `titre`/`contenu` — vérification manuelle par l'admin
avant l'écriture, aucune validation automatique côté backend.

## 2. Permissions IAM — `discipline-lambda-role`

Ajouter l'accès à la nouvelle table (le rôle est partagé entre
`discipline-api` et les Lambdas de push, voir
`docs/PILOTAGE_MOBILE_DEPLOY.md`) :

```json
{
  "Effect": "Allow",
  "Action": ["dynamodb:GetItem", "dynamodb:Query"],
  "Resource": "arn:aws:dynamodb:us-east-1:<ACCOUNT_ID>:table/discipline_cercle_events"
}
```

`discipline-api` a seulement besoin de lire (`GetItem`/`Query`) —
l'écriture des événements se fait exclusivement à la main par l'admin, pas
via l'API. Le script `dynamo/notify-cercle-event.js` s'exécute en local
avec les credentials AWS de l'admin (pas via un rôle Lambda), donc aucune
permission IAM supplémentaire à créer pour lui — juste s'assurer que les
credentials locaux ont `dynamodb:GetItem`/`Scan` sur `discipline_cercle_events`
et `discipline_users`.

## 3. Déploiement des Lambdas

### discipline-api (mise à jour — pas de nouvelle dépendance)

```bash
cd lambdas/api
zip -r ../../discipline-api-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-api \
  --zip-file fileb://../../discipline-api-deploy.zip \
  --region us-east-1
```

Optionnel : définir `TABLE_CERCLE_EVENTS` dans les variables d'environnement
si un nom de table différent de `discipline_cercle_events` est utilisé (le
défaut dans le code est déjà correct sinon).

Ni `discipline-api` ni les Lambdas de push ne sont exposées via API Gateway
(Function URL uniquement, voir `event.requestContext?.http?.method` dans le
routeur) — aucune route API Gateway à créer.

**Pas de nouveau Lambda planifié, pas de règle EventBridge.** La
notification est déclenchée manuellement en ligne de commande :

```bash
cd dynamo
node notify-cercle-event.js futurs_proprietaires <eventId>
```

Ce script lit l'événement, lit tous les `discipline_users` ayant ce
`cercle` et un `expoPushToken`, et envoie une notification à chacun via
`lambdas/push-morning/expo-push.js` (réutilisé tel quel — pas de logique
d'envoi Expo dupliquée).

## 4. Mobile

Aucun module natif ajouté — un reload Metro standard suffit, pas besoin de
rebuild EAS :

```bash
cd mobile
expo start
```

## 5. Vérification post-déploiement

- [ ] Un utilisateur avec `cercle` assigné manuellement et des événements
      dans `discipline_cercle_events` voit ces événements dans `GET
      /cercle/events`, triés par `datePublication` décroissant, limités à
      20
- [ ] Un utilisateur sans `cercle` reçoit `{ events: [], hasUnseen: false }`
      (pas d'erreur)
- [ ] `PATCH /cercle/vu` met à jour `dernierCercleVu` sur
      `discipline_users` pour l'utilisateur courant
- [ ] Le badge rouge apparaît sur l'icône ◎ de l'écran Priorités quand
      `hasUnseen: true`, et disparaît après ouverture de l'écran Mon Cercle
      (le prochain chargement de `GET /cercle/events` doit renvoyer
      `hasUnseen: false`)
- [ ] L'écran Mon Cercle affiche l'état vide neutre ("Ton cercle n'a pas
      encore de nouvelles à partager") pour un utilisateur sans cercle ou
      sans événement
- [ ] Aucun nombre de membres n'est affiché ou calculé nulle part (API et
      UI)
- [ ] `node dynamo/notify-cercle-event.js <cercle> <eventId>` envoie bien
      une notification à tous les utilisateurs du cercle ayant un
      `expoPushToken`, et à eux seuls (vérifier avec un utilisateur d'un
      autre cercle qu'il ne reçoit rien)
- [ ] Le bouton "Recalculer" existant et le reste de l'écran Priorités sont
      inchangés
