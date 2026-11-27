# Déploiement RedSignal 1.5.0 — clarification des réalisations, onboarding, suivi

Spec : `docs/spec-clarification-realisations.md`. Région : `us-east-1`. Rien n'est déployé tant que ce guide n'a pas été suivi.

**Aucune compatibilité avec les apps 1.3 / 1.4** (décision du 2026-11-27, très peu d'installations) : pas d'adaptateur pour les anciennes routes. Les routes que la 1.4 utilise encore pour les tâches, les priorités, la capture et `users/me` gardent tous leurs champs (`tests/compat-14.test.js`), mais la création d'une réalisation par une app 1.4 (onboarding et Réglages) est refusée : `POST /profils` attend `title` et `PATCH /profils/:id` n'accepte plus `{ actif }`.

**Ordre** : build et soumission aux stores (§1) → approbation des deux builds (§2) → déploiement du backend (§3–4) → publication des builds (§5).

Ne jamais lancer `expo prebuild --clean` (réglages natifs faits à la main : Firebase, App Links, `screen.portrait`).

## 0. Avant de commencer

```bash
cd tests && npx jest --testEnvironment node      # attendu : toutes les suites passent
cd ../mobile && npx tsc --noEmit -p .            # attendu : aucune erreur
```

## 1. Build et soumission aux stores

`mobile/app.json` est en 1.5.0 ; EAS incrémente les numéros de build (`appVersionSource: remote`). Aucun module natif ajouté (`@react-native-community/datetimepicker` était déjà installé) : pas de prebuild.

```bash
cd mobile
eas build --platform all --profile production
eas submit --platform ios --latest
eas submit --platform android --latest
```

Dans App Store Connect et Play Console, choisir la **publication manuelle** (« Manually release this version » ; Play : envoi en production en revue, sans déploiement automatique), pour qu'aucun utilisateur ne reçoive la 1.5.0 avant le backend.

> **Risque de rejet pendant l'examen.** Jusqu'au §3, les examinateurs utilisent la 1.5.0 face au backend 1.4 : l'entretien (`POST /clarifications`), les 3 premières priorités, la revue et la modification des tâches n'existent pas encore côté serveur et répondent 404 ; un compte créé pendant l'examen arrive sur la promesse, puis l'entretien échoue. Dans les notes de version pour l'examen, indiquer de se connecter avec le compte de démonstration (onboarding terminé) et décrire les fonctions qui seront actives à la publication. Si un examinateur bloque sur l'entretien, déployer le backend (§3–4) avant de soumettre à nouveau.

## 2. Attente de l'approbation

Ne rien déployer côté serveur tant que **les deux** builds (iOS et Android) ne sont pas approuvés. Un refus sur une plateforme : corriger, refaire le §1 pour elle seule.

## 3. Après l'approbation : enchaîner sans pause

Le backend 1.5.0 casse la création de réalisations des apps 1.4 : déployer le §4 puis publier le §5 dans la foulée (prévoir une heure). Vérifier chaque étape avant la suivante.

## 4. Déploiement du backend

### 4.1 Table, IAM, délai

```bash
aws dynamodb create-table --region us-east-1 \
  --table-name discipline_clarifications \
  --attribute-definitions AttributeName=userId,AttributeType=S AttributeName=clarificationId,AttributeType=S \
  --key-schema AttributeName=userId,KeyType=HASH AttributeName=clarificationId,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST
aws dynamodb wait table-exists --region us-east-1 --table-name discipline_clarifications
aws dynamodb update-time-to-live --region us-east-1 --table-name discipline_clarifications \
  --time-to-live-specification Enabled=true,AttributeName=ttl
```

Rôle de `discipline-api` (à vérifier, normalement le rôle partagé) :

```bash
aws lambda get-function-configuration --region us-east-1 --function-name discipline-api --query Role --output text
aws iam put-role-policy --role-name discipline-lambda-role \
  --policy-name discipline-clarifications \
  --policy-document file://lambdas/api/clarifications-policy.json
```

Délai de `discipline-api` : l'entretien fait un appel IA par tour (2 à 5 s) et `POST /onboarding/premieres-priorites` un appel plus long. Vérifier qu'il est d'au moins 30 s :

```bash
aws lambda get-function-configuration --region us-east-1 --function-name discipline-api --query Timeout
# si < 30 :
aws lambda update-function-configuration --region us-east-1 --function-name discipline-api --timeout 30
```

### 4.2 Lambdas modifiées

| Lambda | Changements |
|---|---|
| `discipline-api` | entretien (`clarify.js`, `goals.js`), réalisations (statuts, champs, versions), premières priorités, tâches modifiables, revue, cartes, événements, `goalContext.js`, suggestions, SDK Anthropic 1.14 |
| `discipline-capture` | `goalContext.js` (réalisations clarifiées, date du jour, pays), SDK 1.14 |
| `discipline-pilotage-soir` | `goalContext.js`, nouveau prompt des priorités et des suggestions, réalisations en pause exclues, SDK 1.14 |
| `discipline-push-confirmation` | journal du rituel (`rituelJournal`), texte « Ta revue de la semaine » le jour de revue |
| `discipline-auth` | `onboardingStep: 'promesse'` à la création d'un compte |
| `discipline-alexa` | titre de la réalisation lu dans `title` (`objectifEmotionnel` n'est plus écrit) |

Nom de la fonction Alexa à confirmer avant (`aws lambda get-function --region us-east-1 --function-name discipline-alexa --query Configuration.LastModified`).

```bash
for f in api capture pilotage-soir push-confirmation auth alexa; do
  (cd lambdas/$f && rm -f ../../discipline-$f-deploy.zip && zip -qr ../../discipline-$f-deploy.zip . -x 'output-*.json' '*-policy.json')
  aws lambda update-function-code --region us-east-1 --function-name discipline-$f \
    --zip-file fileb://discipline-$f-deploy.zip --query 'LastModified' --output text
done
```

Vérification réelle (code déployé, pas le zip local) :

```bash
for f in api capture pilotage-soir push-confirmation auth alexa; do
  aws lambda get-function --region us-east-1 --function-name discipline-$f --query 'Configuration.LastModified' --output text
  curl -s "$(aws lambda get-function --region us-east-1 --function-name discipline-$f --query 'Code.Location' --output text)" -o /tmp/discipline-$f.zip
done
unzip -l /tmp/discipline-api.zip | grep -E ' (clarify|goals|goalContext)\.js'                       # 3 lignes
unzip -p /tmp/discipline-api.zip goals.js | grep -c handleStartClarification                        # > 0
unzip -p /tmp/discipline-api.zip node_modules/@anthropic-ai/sdk/package.json | grep '"version"'     # 1.14.x
unzip -p /tmp/discipline-capture.zip extractTask.js | grep -c contexteBlock                         # > 0
unzip -p /tmp/discipline-pilotage-soir.zip computeSignaux.js | grep -c 'obstacle principal'         # > 0
unzip -p /tmp/discipline-pilotage-soir.zip index.js | grep -c inactifs                              # > 0
unzip -p /tmp/discipline-push-confirmation.zip index.js | grep -c 'Ta revue de la semaine'          # 1
unzip -p /tmp/discipline-auth.zip index.js | grep -c "onboardingStep: 'promesse'"                    # 1
unzip -p /tmp/discipline-alexa.zip intents/CheckSignalRougeIntent.js | grep -c nomRealisation      # > 0
unzip -p /tmp/discipline-api.zip generateSuggestions.js | grep -c 'piste à vérifier'               # 1
```

### 4.3 Modèle de l'entretien (`CLARIFY_MODEL`)

Décision Q5 : `claude-opus-5-5` sur la Lambda, `claude-sonnet-5-5` en défaut dans le code. `scripts/lambda-env-merge.js` ajoute la variable sans écraser les autres (`update-function-configuration --environment` les remplace toutes) et n'affiche jamais les valeurs :

```bash
node scripts/lambda-env-merge.js discipline-api CLARIFY_MODEL=claude-opus-5-5
# discipline-api : variables ANTHROPIC_API_KEY, CLARIFY_MODEL, …
#   modifiées : CLARIFY_MODEL ; supprimées : —
aws lambda get-function-configuration --region us-east-1 --function-name discipline-api \
  --query 'Environment.Variables.CLARIFY_MODEL' --output text            # claude-opus-5-5
```

`CLARITY_MODEL` n'est pas posée (défaut `claude-haiku-5-5`). Revenir à Sonnet 5.5 sans redéploiement : `node scripts/lambda-env-merge.js discipline-api CLARIFY_MODEL=claude-sonnet-5-5` (ou `--unset CLARIFY_MODEL`).

### 4.4 Nouvelle Lambda `discipline-goal-drift`

Aucun appel IA, aucune clé nécessaire. Lit `discipline_users`, `discipline_profils`, `discipline_tasks`, `discipline_signaux_soir` ; écrit `driftCard` sur `discipline_profils` (déjà couverts par `discipline-dynamodb-access`, à vérifier).

```bash
(cd lambdas/goal-drift && npm ci --omit=dev && rm -f ../../discipline-goal-drift-deploy.zip && zip -qr ../../discipline-goal-drift-deploy.zip .)
ROLE_ARN=$(aws lambda get-function-configuration --region us-east-1 --function-name discipline-pilotage-soir --query Role --output text)
aws lambda create-function --region us-east-1 --function-name discipline-goal-drift \
  --runtime nodejs20.x --handler index.handler --role "$ROLE_ARN" --timeout 120 --memory-size 256 \
  --zip-file fileb://discipline-goal-drift-deploy.zip --query 'LastModified' --output text

aws events put-rule --region us-east-1 --name discipline-goal-drift-daily \
  --schedule-expression 'cron(0 8 * * ? *)' --query RuleArn --output text
aws lambda add-permission --region us-east-1 --function-name discipline-goal-drift \
  --statement-id goal-drift-daily --action lambda:InvokeFunction --principal events.amazonaws.com \
  --source-arn "$(aws events describe-rule --region us-east-1 --name discipline-goal-drift-daily --query Arn --output text)"
aws events put-targets --region us-east-1 --rule discipline-goal-drift-daily \
  --targets "Id"="1","Arn"="$(aws lambda get-function --region us-east-1 --function-name discipline-goal-drift --query 'Configuration.FunctionArn' --output text)"
```

Essai sur un seul utilisateur (le tien) :

```bash
aws lambda invoke --region us-east-1 --function-name discipline-goal-drift \
  --cli-binary-format raw-in-base64-out --payload '{"userId":"<ton userId>"}' /tmp/drift.json && cat /tmp/drift.json
# {"processed":1,"cards":0 ou 1}
```

### 4.5 Réalisations existantes : titre et clarté

```bash
ANTHROPIC_API_KEY=… node dynamo/evaluate-clarity.js            # dry-run : affiche, n'écrit rien
ANTHROPIC_API_KEY=… node dynamo/evaluate-clarity.js --apply    # écrit title (si absent), clarity, clarityBefore, clarityEvaluatedAt
```

À lancer juste après le déploiement des Lambdas : la 1.5.0 n'écrit plus `nom` / `objectifEmotionnel`, le script pose `title` sur les réalisations antérieures (Alexa et l'app lisent `title` d'abord). Coût : moins de 0,001 $ par réalisation (`claude-haiku-5-5`). Les réalisations « vagues » affichent ensuite « Préciser cette réalisation » dans Réglages et l'invitation unique dans Priorités.

### 4.6 Page de confidentialité

```bash
scp web-fallback/confidentialite.html user@pilotage.akambi.com:/var/www/pilotage/
curl -s https://pilotage.akambi.com/confidentialite | grep -c "entretien de clarification"   # > 0
```

### 4.7 Vérification API (compte de test premium)

```bash
TOKEN=…   # jeton JWT d'un compte de test
API=https://kvs6tyi2seg7jefoi6rss62ju40wxygk.lambda-url.us-east-1.on.aws
curl -s -X POST "$API/clarifications" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"mode":"nouvelle","rawInput":"Acheter maison. Contrainte : financement."}'
# {"clarificationId":"…","mode":"nouvelle","statut":"en_cours","tour":{"type":"question","numero":1,…}}
curl -s "$API/users/me" -H "Authorization: Bearer $TOKEN" | jq '{onboardingStep, jourRevue}'
```

## 5. Publication des builds

Une fois le §4 vérifié : publier la 1.5.0 dans App Store Connect (« Release this version ») et dans Play Console (déploiement en production, progressif si souhaité).

Checklist sur l'app publiée (spec §11) : réponse vague → 3 relances, réponse précise → 0 ou 1, « je ne sais pas », « Pourquoi » vide mis en évidence, correction, sélecteur d'échéance (aucune date passée, « Pas d'échéance »), réalisation existante à préciser, onboarding complet jusqu'aux 3 premières priorités, entretien sans réseau, modification et suppression des 3 tâches de l'onboarding, revue de la semaine avec `jourRevue` = aujourd'hui, carte de décrochage, pause / accomplie, Alexa « Tu retardes … » sur une réalisation clarifiée.

Utilisateurs encore en 1.4 : tâches, priorités, capture et modification de la contrainte fonctionnent ; l'ajout d'une réalisation (onboarding d'un nouveau compte compris) échoue jusqu'à la mise à jour.

## Mesure (CloudWatch Logs Insights)

Groupe : `/aws/lambda/discipline-api` (+ `/aws/lambda/discipline-goal-drift`).

Entretiens et relances :

```
fields @timestamp
| filter type = 'analytics' and event in ['clarification_started', 'clarification_question_asked', 'clarification_completed', 'clarification_corrected']
| stats count(*) as total by event, mode, clarity, n
```

Onboarding :

```
fields @timestamp
| filter type = 'analytics' and event in ['onboarding_started', 'clarification_completed', 'first_priorities_viewed', 'onboarding_completed']
| stats count_distinct(userId) as users by event
```

Clarté avant / après (réalisations existantes et nouvelles) :

```
fields @timestamp
| filter type = 'analytics' and event in ['clarity_before', 'clarity_after']
| stats count(*) by event, clarity
```

Revue et décrochage :

```
fields @timestamp
| filter type = 'analytics' and event in ['weekly_review_opened', 'weekly_review_completed', 'drift_detected', 'drift_card_action', 'goal_paused', 'goal_achieved']
| stats count(*) by event, signal, action
```

Rétention J7 / J30 et conversion de l'essai par clarté : joindre `clarification_completed` (clarity) aux événements `ritual_opened` et RevenueCat (`trial_started`, `purchase_completed`) par `userId` (export CSV des deux requêtes).
