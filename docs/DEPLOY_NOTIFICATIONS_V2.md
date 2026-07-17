# Notifications v2 — Guide de déploiement manuel

Ce document couvre le déploiement de la refonte des notifications :
3 rendez-vous personnalisables par utilisateur (matin / soir / confirmation
18h) au lieu du push générique "quelles tâches as-tu complétées". Toutes
les commandes `aws` ci-dessous sont à exécuter manuellement (accès
credentials requis) — rien n'a été exécuté automatiquement.

Remplacer `<ACCOUNT_ID>` par l'ID du compte AWS partout où il apparaît.

## 0. Résumé des changements

| Composant | Changement |
|---|---|
| `discipline_users` | Nouveaux champs `heureNotifMatin`, `heureNotifSoir`, `heureNotifConfirmation`, `phoneNumber` (schemaless, pas de migration) |
| `discipline-api` | Nouveaux : `GET /users/me`, `PATCH /users/me`, `POST /priorities/confirm` |
| `discipline-push-morning` | Horaire par utilisateur (`heureNotifMatin`) au lieu de 8h fixe |
| `discipline-push-evening` | Horaire par utilisateur (`heureNotifSoir`), annonce les 3 priorités **du lendemain** (plus l'ancien "bilan du soir"), invoque `discipline-pilotage-soir` en synchrone par utilisateur |
| `discipline-pilotage-soir` | **Non modifié** — mais son EventBridge Scheduler fixe (20h Toronto) doit être désactivé (voir §4) |
| `discipline-push-confirmation` | **Nouveau** Lambda : envoi SMS ou push de confirmation à 18h (par défaut), + sert la page web `/confirm` |
| `discipline_confirm_tokens` | **Nouvelle table** DynamoDB (tokens de confirmation à usage unique) |
| Mobile | Écran Réglages : 3 sélecteurs d'heure + champ téléphone ; nouvel écran modal `/confirmation` (fallback sans SMS) |

## 1. DynamoDB

```bash
cd dynamo && node schema.js
# Crée discipline_confirm_tokens (les autres tables existent déjà)

aws dynamodb update-time-to-live \
  --table-name discipline_confirm_tokens \
  --time-to-live-specification Enabled=true,AttributeName=ttl \
  --region us-east-1
```

Aucune migration requise sur `discipline_users` : le code applique des
valeurs par défaut (`08:00` / `21:00` / `18:00`, `phoneNumber: null`) pour
les utilisateurs existants qui n'ont pas encore ces champs.

## 2. Variables d'environnement

| Lambda | Variable | Valeur |
|---|---|---|
| `discipline-api` | *(inchangées)* | — |
| `discipline-push-morning` | *(inchangées)* | — |
| `discipline-push-evening` | `SOIR_LAMBDA_NAME` | `discipline-pilotage-soir` (défaut déjà correct) |
| `discipline-push-confirmation` | `TABLE_USERS` | `discipline_users` |
| | `TABLE_SIGNAUX` | `discipline_signaux_soir` |
| | `TABLE_CONFIRM_TOKENS` | `discipline_confirm_tokens` |
| | `CONFIRM_BASE_URL` | `https://pilotage.akambi.com/confirm` |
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

### discipline-push-morning (mise à jour)

```bash
cd lambdas/push-morning && npm install
zip -r ../../discipline-push-morning-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-push-morning \
  --zip-file fileb://../../discipline-push-morning-deploy.zip \
  --region us-east-1
```

### discipline-push-evening (mise à jour — nouvelle dépendance + nouvelle permission IAM)

```bash
cd lambdas/push-evening && npm install
zip -r ../../discipline-push-evening-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-push-evening \
  --zip-file fileb://../../discipline-push-evening-deploy.zip \
  --region us-east-1
```

`discipline-push-evening` invoque désormais `discipline-pilotage-soir`
en synchrone (comme le fait déjà `discipline-api` pour `/priorities/recalculate`).
Ajouter au rôle d'exécution de `discipline-push-evening` (probablement
`discipline-lambda-role`, partagé) :

```json
{
  "Effect": "Allow",
  "Action": "lambda:InvokeFunction",
  "Resource": "arn:aws:lambda:us-east-1:<ACCOUNT_ID>:function:discipline-pilotage-soir"
}
```

Si `discipline-lambda-role` est déjà utilisé par `discipline-api` avec
cette permission (voir `docs/PILOTAGE_MOBILE_DEPLOY.md`), rien à faire —
le rôle est partagé entre les deux fonctions.

### discipline-push-confirmation (nouveau Lambda)

```bash
cd lambdas/push-confirmation && npm install
zip -r ../../discipline-push-confirmation-deploy.zip .

aws lambda create-function \
  --function-name discipline-push-confirmation \
  --runtime nodejs20.x \
  --handler index.handler \
  --timeout 30 \
  --zip-file fileb://../../discipline-push-confirmation-deploy.zip \
  --role arn:aws:iam::<ACCOUNT_ID>:role/discipline-lambda-role \
  --region us-east-1 \
  --environment Variables="{TABLE_USERS=discipline_users,TABLE_SIGNAUX=discipline_signaux_soir,TABLE_CONFIRM_TOKENS=discipline_confirm_tokens,CONFIRM_BASE_URL=https://pilotage.akambi.com/confirm,DYNAMODB_REGION=us-east-1}"
```

Permissions IAM à ajouter au rôle (en plus de celles déjà présentes pour
`discipline_users` / `discipline_signaux_soir`) :

```json
[
  {
    "Effect": "Allow",
    "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"],
    "Resource": "arn:aws:dynamodb:us-east-1:<ACCOUNT_ID>:table/discipline_confirm_tokens"
  },
  {
    "Effect": "Allow",
    "Action": "sns:Publish",
    "Resource": "*"
  }
]
```

(`sns:Publish` est requis par la fonction `envoyerSMS` réutilisée depuis
`sms-sender/sms-sender-handler.js` — ce fichier importe aussi le SDK SSM
pour son cas d'usage coaching-immo, mais ce chemin de code n'est jamais
appelé par `discipline-push-confirmation`, donc `ssm:GetParameter` n'est
**pas** nécessaire ici.)

#### Function URL publique (page `/confirm`)

La page de confirmation est servie directement par ce Lambda (HTML
auto-suffisant) et doit être accessible sans authentification (le token
dans l'URL fait office d'auth) :

```bash
aws lambda create-function-url-config \
  --function-name discipline-push-confirmation \
  --auth-type NONE \
  --region us-east-1

aws lambda add-permission \
  --function-name discipline-push-confirmation \
  --statement-id FunctionURLAllowPublicAccess \
  --action lambda:InvokeFunctionUrl \
  --principal "*" \
  --function-url-auth-type NONE \
  --region us-east-1
```

Récupérer l'URL générée :

```bash
aws lambda get-function-url-config \
  --function-name discipline-push-confirmation \
  --region us-east-1 \
  --query FunctionUrl --output text
```

#### EventBridge — planification toutes les 15 minutes

```bash
aws events put-rule \
  --name discipline-push-confirmation-schedule \
  --schedule-expression "rate(15 minutes)" \
  --state ENABLED \
  --region us-east-1

aws events put-targets \
  --rule discipline-push-confirmation-schedule \
  --region us-east-1 \
  --targets '[{
    "Id": "1",
    "Arn": "arn:aws:lambda:us-east-1:<ACCOUNT_ID>:function:discipline-push-confirmation"
  }]'

aws lambda add-permission \
  --function-name discipline-push-confirmation \
  --statement-id EventBridgeSchedule \
  --action lambda:InvokeFunction \
  --principal events.amazonaws.com \
  --source-arn arn:aws:events:us-east-1:<ACCOUNT_ID>:rule/discipline-push-confirmation-schedule \
  --region us-east-1
```

## 4. ⚠️ Désactiver l'ancien EventBridge Scheduler `discipline-pilotage-soir`

Ce Scheduler (groupe `default`, fuseau `America/Toronto`, déclenchement
fixe ~20h00 pour **tous** les utilisateurs) est remplacé par l'invocation
synchrone individuelle depuis `discipline-push-evening` (§3). Le laisser
actif ferait tourner le calcul des signaux deux fois — une fois à 20h
Toronto pour tout le monde, une fois par utilisateur à son
`heureNotifSoir` local — et écraserait potentiellement les signaux
générés au bon moment.

Inspecter la définition actuelle avant de la modifier :

```bash
aws scheduler get-schedule \
  --name discipline-pilotage-soir \
  --group-name default \
  --region us-east-1
```

**Option recommandée — désactiver sans supprimer** (garde l'historique,
réversible) :

```bash
aws scheduler update-schedule \
  --name discipline-pilotage-soir \
  --group-name default \
  --state DISABLED \
  --schedule-expression "$(aws scheduler get-schedule --name discipline-pilotage-soir --group-name default --region us-east-1 --query ScheduleExpression --output text)" \
  --schedule-expression-timezone "America/Toronto" \
  --flexible-time-window '{"Mode":"OFF"}' \
  --target "$(aws scheduler get-schedule --name discipline-pilotage-soir --group-name default --region us-east-1 --query Target --output json)" \
  --region us-east-1
```

(`update-schedule` exige de repasser tous les champs existants — la
commande ci-dessus les réinjecte depuis `get-schedule` pour éviter de les
retaper à la main ; vérifier le résultat avec un second `get-schedule`
avant de continuer.)

**Option alternative — suppression définitive** (si confirmé qu'aucun
rollback n'est prévu) :

```bash
aws scheduler delete-schedule \
  --name discipline-pilotage-soir \
  --group-name default \
  --region us-east-1
```

Le Lambda `discipline-pilotage-soir` lui-même n'est **pas** modifié ni
supprimé — seul son déclenchement automatique à heure fixe est retiré.
Il reste invocable manuellement (`/priorities/recalculate`) et
automatiquement par `discipline-push-evening`.

## 5. nginx — route `/confirm` sur pilotage.akambi.com

Le serveur nginx existant héberge déjà l'AASA pour `pilotage.akambi.com`.
Ajouter une location qui reverse-proxy vers la Function URL du Lambda
(remplacer par l'URL récupérée en §3) :

```nginx
location /confirm {
    proxy_pass https://xxxxxxxxxxxx.lambda-url.us-east-1.on.aws/confirm;
    proxy_set_header Host xxxxxxxxxxxx.lambda-url.us-east-1.on.aws;
    proxy_ssl_server_name on;
}
```

Recharger nginx après modification (`nginx -t && systemctl reload nginx`).

Si un reverse proxy n'est pas souhaité, le lien SMS/push peut pointer
directement vers la Function URL (`CONFIRM_BASE_URL` dans l'environnement
du Lambda) — moins propre côté branding mais fonctionnellement identique.

## 6. Mobile

`@react-native-community/datetimepicker` a été ajouté (`npx expo install`
l'a déjà enregistré comme config plugin dans `mobile/app.json`). C'est un
module natif : un rebuild EAS est nécessaire (un simple reload Metro ne
suffit pas) :

```bash
cd mobile
eas build --profile preview --platform ios
```

## 7. Limite connue — bases de date différentes selon le canal de confirmation

`GET /priorities/today` et `POST /priorities/confirm` (sur `discipline-api`)
utilisent la date UTC courante (`getTodayDate()`, non modifié — route
listée comme "ne pas toucher"). `discipline-push-confirmation` (SMS / lien
web / push de confirmation) utilise la date locale de l'utilisateur
(`heureNotifConfirmation` étant elle-même définie en heure locale). Pour
la plupart des fuseaux ces deux dates coïncident, mais un utilisateur
très à l'est ou très à l'ouest de l'UTC peut, à la marge, confirmer via
SMS un enregistrement `discipline_signaux_soir` avec une clé `date`
différente de celle que verrait l'app via `/priorities/today` au même
instant. Non bloquant pour ce livrable (les deux chemins restent chacun
internement cohérents), mais à garder en tête si `/priorities/today` est
un jour migré vers une date locale par utilisateur.

## 8. Vérification post-déploiement

- [ ] `GET /users/me` renvoie les 3 horaires par défaut pour un utilisateur non migré
- [ ] `PATCH /users/me` avec `{"heureNotifMatin":"07:30"}` renvoie 200 et persiste
- [ ] `PATCH /users/me` avec un horaire invalide (ex: `"25:00"`) renvoie 400
- [ ] `PATCH /users/me` avec un `phoneNumber` invalide (ex: `"5145551234"` sans `+`) renvoie 400
- [ ] Un utilisateur de test avec `heureNotifMatin` réglé sur l'heure courante (± 7 min) reçoit le push matin au tour d'horloge suivant de `discipline-push-morning`
- [ ] Un utilisateur de test avec `heureNotifSoir` réglé sur l'heure courante reçoit le push "priorités de demain", et une nouvelle entrée apparaît dans `discipline_signaux_soir` pour la date de demain (fuseau local de l'utilisateur, pas celui de Toronto)
- [ ] Un utilisateur avec `phoneNumber` renseigné reçoit un SMS à `heureNotifConfirmation` avec un lien `/confirm?token=...` fonctionnel
- [ ] Ouvrir ce lien affiche les 3 priorités du jour ; cliquer "J'ai terminé" met à jour `confirmationRecue`/`confirmationDate` sur `discipline_signaux_soir`
- [ ] Un utilisateur sans `phoneNumber` reçoit un push de confirmation dont le tap ouvre l'écran modal `/confirmation` dans l'app
- [ ] `aws scheduler get-schedule --name discipline-pilotage-soir --group-name default` montre `"State": "DISABLED"` (ou le schedule n'existe plus)
