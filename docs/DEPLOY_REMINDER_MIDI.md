# Rappel midi du signal critique — Guide de déploiement manuel

Ce document couvre le déploiement du nouveau check-in de midi : équivalent
mobile du comportement Alexa `CheckSignalRougeIntent`
(`AnnoncerSignalRougeIntent.js` / `CheckSignalRougeIntent.js`, non
modifiés). Toutes les commandes `aws` ci-dessous sont à exécuter
manuellement (accès credentials requis) — rien n'a été exécuté
automatiquement.

Remplacer `<ACCOUNT_ID>` par l'ID du compte AWS partout où il apparaît.

## 0. Résumé des changements

| Composant | Changement |
|---|---|
| `discipline_users` | Nouveaux champs `heureRappelSignal` (défaut `12:00`), `reminderPushDate` (anti-doublon quotidien) — schemaless, pas de migration |
| `discipline-api` | `GET /users/me` et `PATCH /users/me` retournent/acceptent désormais `heureRappelSignal` |
| `discipline-push-reminder` | **Nouveau** Lambda planifié : envoie à `heureRappelSignal` la `question` précalculée du premier signal `critique` du jour |
| `discipline-push-confirmation` | **Non modifié** — reste "as-tu fait tes 3 priorités", sans message de retard |
| Mobile | Composant partagé `components/SignalCheckIn.tsx`, nouvel écran modal `/signal-checkin`, 4e sélecteur d'heure sur Réglages |

Aucune nouvelle table DynamoDB, aucune nouvelle permission IAM DynamoDB :
`discipline-push-reminder` lit/écrit exactement les deux tables déjà
utilisées par `discipline-push-morning` (`discipline_users` en lecture +
écriture, `discipline_signaux_soir` en lecture) via le même rôle
d'exécution partagé (`discipline-lambda-role`).

## 1. DynamoDB

Aucune migration requise. Le code applique des valeurs par défaut
(`heureRappelSignal: '12:00'`) pour les utilisateurs existants qui n'ont
pas encore ce champ, et `reminderPushDate` n'existe simplement pas tant
qu'aucun push n'a été envoyé (comparaison `!== localDate` traite
`undefined` comme "jamais envoyé").

## 2. Variables d'environnement

| Lambda | Variable | Valeur |
|---|---|---|
| `discipline-api` | *(inchangées)* | — |
| `discipline-push-reminder` | `TABLE_USERS` | `discipline_users` |
| | `TABLE_SIGNAUX` | `discipline_signaux_soir` |
| | `DYNAMODB_REGION` | `us-east-1` |

## 3. Déploiement des Lambdas

### discipline-api (mise à jour)

```bash
cd lambdas/api && npm install
zip -r ../../discipline-api-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-api \
  --zip-file fileb://../../discipline-api-deploy.zip \
  --region us-east-1
```

### discipline-push-reminder (nouveau Lambda)

```bash
cd lambdas/push-reminder && npm install
zip -r ../../discipline-push-reminder-deploy.zip .

aws lambda create-function \
  --function-name discipline-push-reminder \
  --runtime nodejs20.x \
  --handler index.handler \
  --timeout 30 \
  --zip-file fileb://../../discipline-push-reminder-deploy.zip \
  --role arn:aws:iam::<ACCOUNT_ID>:role/discipline-lambda-role \
  --region us-east-1 \
  --environment Variables="{TABLE_USERS=discipline_users,TABLE_SIGNAUX=discipline_signaux_soir,DYNAMODB_REGION=us-east-1}"
```

Ce Lambda n'a pas de Function URL (pas de flux HTTP entrant — uniquement
déclenché par EventBridge, comme `discipline-push-morning` /
`discipline-push-evening`).

`discipline-lambda-role` a déjà les permissions `dynamodb:Scan`,
`dynamodb:GetItem`, `dynamodb:UpdateItem` sur `discipline_users` et
`discipline_signaux_soir` (utilisées par `discipline-push-morning`) — rien
à ajouter côté IAM DynamoDB. Vérifier tout de même que le rôle a le droit
d'écrire vers CloudWatch Logs (`logs:CreateLogGroup`,
`logs:CreateLogStream`, `logs:PutLogEvents`), déjà en place pour les
autres Lambdas planifiés.

#### EventBridge — planification toutes les 15 minutes

```bash
aws events put-rule \
  --name discipline-push-reminder-schedule \
  --schedule-expression "rate(15 minutes)" \
  --state ENABLED \
  --region us-east-1

aws events put-targets \
  --rule discipline-push-reminder-schedule \
  --region us-east-1 \
  --targets '[{
    "Id": "1",
    "Arn": "arn:aws:lambda:us-east-1:<ACCOUNT_ID>:function:discipline-push-reminder"
  }]'

aws lambda add-permission \
  --function-name discipline-push-reminder \
  --statement-id EventBridgeSchedule \
  --action lambda:InvokeFunction \
  --principal events.amazonaws.com \
  --source-arn arn:aws:events:us-east-1:<ACCOUNT_ID>:rule/discipline-push-reminder-schedule \
  --region us-east-1
```

## 4. Mobile

Aucun module natif nouveau — le nouvel écran `/signal-checkin` et le
composant `SignalCheckIn` sont du JS/TSX pur, un simple reload
Metro/OTA suffit (pas de rebuild EAS requis pour cette partie).

## 5. Ce qui n'a pas changé (rappel)

- `discipline-push-confirmation` : texte de notification, heure par
  défaut (18h) et absence de message de retard sont identiques à avant
  ce livrable. L'écran `/confirmation` (checklist des 3 priorités, `POST
  /priorities/confirm`) n'a **pas** été migré vers le composant partagé
  `SignalCheckIn` : il confirme une journée entière (3 signaux à la fois,
  écrit `confirmationRecue`/`confirmationDate` sur
  `discipline_signaux_soir`), alors que `SignalCheckIn` répond à une
  question unique liée à un `taskId` et écrit via `PATCH /tasks/:taskId`.
  Forcer cette fusion changerait le comportement observable de la
  confirmation 18h, ce qui est explicitement exclu du périmètre.
- Comportement Alexa (`AnnoncerSignalRougeIntent`,
  `CheckSignalRougeIntent`) : non touché.
- `computeSignaux.js` et les autres Lambdas planifiés : non touchés.

## 6. Vérification post-déploiement

- [ ] `GET /users/me` renvoie `heureRappelSignal: "12:00"` pour un
      utilisateur non migré
- [ ] `PATCH /users/me` avec `{"heureRappelSignal":"12:30"}` renvoie 200
      et persiste
- [ ] `PATCH /users/me` avec un horaire invalide (ex: `"25:00"`) renvoie
      400
- [ ] Un utilisateur de test avec un signal `critique` aujourd'hui et
      `heureRappelSignal` réglé sur l'heure courante (± 7 min) reçoit un
      push dont le corps est la `question` précalculée du signal, au tour
      d'horloge suivant de `discipline-push-reminder`
- [ ] Tap sur ce push ouvre `/signal-checkin` ; "Pas encore" affiche le
      message "Tu retardes ton objectif {profilLie} : {nonNegociableLie}."
- [ ] "Oui" marque la tâche (`taskId` du signal) comme `complete` via
      `PATCH /tasks/:taskId`, visible ensuite dans l'onglet Tâches
- [ ] Un utilisateur sans signal `critique` aujourd'hui ne reçoit rien à
      midi (vérifier l'absence d'entrée dans les logs CloudWatch au-delà
      de "No reminder pushes to send at this time")
- [ ] Relancer `discipline-push-reminder` deux fois dans la même fenêtre
      de 15 minutes n'envoie qu'un seul push (vérifier
      `reminderPushDate` sur `discipline_users`)
- [ ] `discipline-push-confirmation` (18h) fonctionne toujours à
      l'identique : texte "As-tu fait tes 3 priorités ?", pas de message
      de retard
