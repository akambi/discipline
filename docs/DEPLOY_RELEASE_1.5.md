# Déploiement RedSignal 1.5.0 — clarification des réalisations, onboarding, suivi

Spec : `docs/spec-clarification-realisations.md`. Région : `us-east-1`. Compte AWS : `513316785187`.

**Ordre (décision du 2026-11-27)** :
1. backend 1.5.0, avec la migration `title` (§1 à §9) ;
2. build (§10) ;
3. tests sur tes appareils via les pistes internes : TestFlight (testeurs internes) et piste de test interne Play (§11 et §12) ;
4. seulement ensuite, testeurs externes TestFlight et piste Alpha (§13).

**Accepté** : pendant cette période, la création et la modification d'une réalisation échouent sur les apps 1.4 (`POST /profils` attend `title`, `PATCH /profils/:id` n'accepte plus `{ actif }`). Tâches, priorités, capture, `users/me` et la contrainte restent compatibles (`tests/compat-14.test.js`).

Chaque étape donne les commandes, la vérification réelle et le retour arrière. Ne passer à l'étape suivante que si la vérification est bonne. Ne jamais lancer `expo prebuild --clean`.

---

## 0. Préparation (une fois, dans le même terminal pour toute la suite)

```bash
cd ~/workspace/discipline
git checkout release/1.5.0 && git pull --ff-only
cd tests && npx jest --testEnvironment node && cd ..        # toutes les suites passent
(cd mobile && npx tsc --noEmit -p .)                        # aucune erreur

export AWS_REGION=us-east-1
export BK=~/redsignal-backups/1.4-$(date +%Y%m%d-%H%M)
mkdir -p "$BK"
```

Fonctions utilisées par les étapes suivantes (à coller une fois) :

```bash
# Empreinte d'un zip au format de Lambda (CodeSha256).
sha_of() { openssl dgst -sha256 -binary "$1" | openssl base64; }

# Sauvegarde du code actuellement déployé (avant toute mise à jour).
backup_lambda() {   # backup_lambda <fonction>
  aws lambda get-function --function-name "$1" --query 'Configuration.CodeSha256' --output text > "$BK/$1.sha"
  curl -s "$(aws lambda get-function --function-name "$1" --query 'Code.Location' --output text)" -o "$BK/$1.zip"
  [ "$(sha_of "$BK/$1.zip")" = "$(cat "$BK/$1.sha")" ] && echo "sauvegarde OK : $1" || echo "SAUVEGARDE INVALIDE : $1"
}

# Zip, mise à jour, attente de la fin de la mise à jour.
deploy_lambda() {   # deploy_lambda <dossier lambdas/…> <fonction>
  (cd "lambdas/$1" && rm -f "../../$2-deploy.zip" && zip -qr "../../$2-deploy.zip" . -x 'output-*.json' '*-policy.json')
  aws lambda update-function-code --function-name "$2" --zip-file "fileb://$2-deploy.zip" --query 'LastModified' --output text
  aws lambda wait function-updated --function-name "$2"
}

# Vérification réelle : LastModified, empreinte du code déployé = zip local, grep dans le zip téléchargé.
verify_lambda() {   # verify_lambda <fonction> <fichier dans le zip> <motif>
  echo "LastModified : $(aws lambda get-function --function-name "$1" --query 'Configuration.LastModified' --output text)"
  local live; live=$(aws lambda get-function --function-name "$1" --query 'Configuration.CodeSha256' --output text)
  [ "$live" = "$(sha_of "$1-deploy.zip")" ] && echo "empreinte OK" || echo "EMPREINTE DIFFÉRENTE"
  curl -s "$(aws lambda get-function --function-name "$1" --query 'Code.Location' --output text)" -o "/tmp/$1-live.zip"
  echo "occurrences de « $3 » dans $2 : $(unzip -p "/tmp/$1-live.zip" "$2" | grep -c -- "$3")"
}

# Retour arrière : code sauvegardé au §1, puis contrôle de l'empreinte.
rollback_lambda() {   # rollback_lambda <fonction>
  aws lambda update-function-code --function-name "$1" --zip-file "fileb://$BK/$1.zip" --query 'LastModified' --output text
  aws lambda wait function-updated --function-name "$1"
  [ "$(aws lambda get-function --function-name "$1" --query 'Configuration.CodeSha256' --output text)" = "$(cat "$BK/$1.sha")" ] \
    && echo "retour arrière OK : $1" || echo "RETOUR ARRIÈRE À VÉRIFIER : $1"
}
```

## 1. Sauvegardes

Code des 6 Lambdas modifiées et sauvegarde à la demande des deux tables touchées.

```bash
for f in discipline-api discipline-capture discipline-pilotage-soir discipline-push-confirmation discipline-auth alexa-coaching-immo-bilan-semaine; do
  backup_lambda "$f"
done
for t in discipline_profils discipline_users; do
  aws dynamodb create-backup --table-name "$t" --backup-name "$t-avant-1-5-0-$(date +%Y%m%d)" \
    --query 'BackupDetails.[BackupArn,BackupStatus]' --output text | tee -a "$BK/dynamodb-backups.txt"
done
scp user@pilotage.akambi.com:/var/www/pilotage/confidentialite.html "$BK/confidentialite.html"
```

Vérification : 6 lignes « sauvegarde OK », 2 sauvegardes `CREATING` ou `AVAILABLE` :

```bash
aws dynamodb list-backups --table-name discipline_profils --query 'BackupSummaries[-1].[BackupName,BackupStatus]' --output text
aws dynamodb list-backups --table-name discipline_users   --query 'BackupSummaries[-1].[BackupName,BackupStatus]' --output text
```

Retour arrière : rien à défaire.

## 2. Table `discipline_clarifications` et IAM

```bash
aws dynamodb create-table --table-name discipline_clarifications \
  --attribute-definitions AttributeName=userId,AttributeType=S AttributeName=clarificationId,AttributeType=S \
  --key-schema AttributeName=userId,KeyType=HASH AttributeName=clarificationId,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST --query 'TableDescription.TableStatus' --output text
aws dynamodb wait table-exists --table-name discipline_clarifications
aws dynamodb update-time-to-live --table-name discipline_clarifications \
  --time-to-live-specification Enabled=true,AttributeName=ttl

# discipline-api utilise le rôle partagé discipline-lambda-role
aws iam put-role-policy --role-name discipline-lambda-role \
  --policy-name discipline-clarifications --policy-document file://lambdas/api/clarifications-policy.json
```

Vérification :

```bash
aws dynamodb describe-table --table-name discipline_clarifications --query 'Table.TableStatus' --output text          # ACTIVE
aws dynamodb describe-time-to-live --table-name discipline_clarifications --query 'TimeToLiveDescription.TimeToLiveStatus' --output text   # ENABLING ou ENABLED
aws iam get-role-policy --role-name discipline-lambda-role --policy-name discipline-clarifications --query 'PolicyDocument.Statement[0].Resource' --output text
```

Retour arrière (après celui de `discipline-api`, §3.6) :

```bash
aws iam delete-role-policy --role-name discipline-lambda-role --policy-name discipline-clarifications
aws dynamodb delete-table --table-name discipline_clarifications --query 'TableDescription.TableStatus' --output text
```

## 3. Lambdas modifiées

Une à la fois, dans cet ordre (les premières n'ont pas besoin de la nouvelle table). Le délai de `discipline-api` est déjà de 30 s (vérifié le 2026-11-27).

### 3.1 `discipline-auth` — `onboardingStep: 'promesse'` à la création d'un compte

```bash
deploy_lambda auth discipline-auth
verify_lambda discipline-auth index.js "onboardingStep: 'promesse'"        # empreinte OK, 1 occurrence
```

Retour arrière : `rollback_lambda discipline-auth`

### 3.2 `discipline-capture` — contexte (date, pays), réalisations clarifiées, SDK 1.14

```bash
deploy_lambda capture discipline-capture
verify_lambda discipline-capture extractTask.js contexteBlock                # empreinte OK, ≥ 1
verify_lambda discipline-capture node_modules/@anthropic-ai/sdk/package.json '"version": "1.14'   # 1
```

Retour arrière : `rollback_lambda discipline-capture`

### 3.3 `discipline-pilotage-soir` — prompts obstacle et levier, réalisations en pause exclues

```bash
deploy_lambda pilotage-soir discipline-pilotage-soir
verify_lambda discipline-pilotage-soir computeSignaux.js 'obstacle principal'      # ≥ 1
verify_lambda discipline-pilotage-soir index.js inactifs                           # ≥ 1
verify_lambda discipline-pilotage-soir generateSuggestions.js 'piste à vérifier'   # 1
```

Retour arrière : `rollback_lambda discipline-pilotage-soir`

### 3.4 `discipline-push-confirmation` — journal du rituel, texte du jour de revue

```bash
deploy_lambda push-confirmation discipline-push-confirmation
verify_lambda discipline-push-confirmation index.js 'Ta revue de la semaine'   # 1
verify_lambda discipline-push-confirmation index.js rituelJournal              # ≥ 1
```

Retour arrière : `rollback_lambda discipline-push-confirmation`

### 3.5 Alexa (`alexa-coaching-immo-bilan-semaine`) — titre lu dans `title`

Nom vérifié le 2026-11-27 : la Lambda déployée contient `intents/CheckSignalRougeIntent.js` (paquet `alexa-discipline-coaching`), rôle propre déjà autorisé sur `discipline_profils`.

```bash
deploy_lambda alexa alexa-coaching-immo-bilan-semaine
verify_lambda alexa-coaching-immo-bilan-semaine intents/CheckSignalRougeIntent.js nomRealisation   # ≥ 2
```

Retour arrière : `rollback_lambda alexa-coaching-immo-bilan-semaine`

### 3.6 `discipline-api` — entretien, réalisations, premières priorités, revue, tâches modifiables

```bash
deploy_lambda api discipline-api
verify_lambda discipline-api goals.js handleStartClarification        # ≥ 1
verify_lambda discipline-api clarify.js DEFAULT_CLARIFY_MODEL          # ≥ 1
verify_lambda discipline-api goalContext.js contexteLocal              # ≥ 1
verify_lambda discipline-api generateSuggestions.js 'piste à vérifier' # 1
verify_lambda discipline-api index.js deadline_passee                  # ≥ 1
```

Retour arrière : `rollback_lambda discipline-api` (puis §4 et §2 si besoin).

Vérification d'ensemble après le §3 : aucune erreur dans les journaux depuis le déploiement.

```bash
for f in discipline-api discipline-capture discipline-pilotage-soir discipline-push-confirmation discipline-auth alexa-coaching-immo-bilan-semaine; do
  echo "== $f"; aws logs tail "/aws/lambda/$f" --since 30m --filter-pattern '?ERROR ?Error ?"Task timed out"' --format short | tail -5
done
```

## 4. Modèle de l'entretien (`CLARIFY_MODEL`)

`scripts/lambda-env-merge.js` ajoute la variable sans écraser les autres et n'affiche aucune valeur.

```bash
node scripts/lambda-env-merge.js discipline-api CLARIFY_MODEL=claude-opus-5-5
```

Vérification :

```bash
aws lambda get-function-configuration --function-name discipline-api --query 'Environment.Variables.CLARIFY_MODEL' --output text   # claude-opus-5-5
```

Retour arrière (le code revient au défaut `claude-sonnet-5-5`) :

```bash
node scripts/lambda-env-merge.js discipline-api --unset CLARIFY_MODEL
```

## 5. Nouvelle Lambda `discipline-goal-drift` (décrochage, sans IA)

Rôle : celui de `discipline-pilotage-soir` (`AmazonDynamoDBFullAccess` et journaux CloudWatch, vérifié le 2026-11-27). Runtime : `nodejs22.x`, comme les autres.

```bash
(cd lambdas/goal-drift && npm ci --omit=dev && rm -f ../../discipline-goal-drift-deploy.zip && zip -qr ../../discipline-goal-drift-deploy.zip .)
ROLE_ARN=$(aws lambda get-function-configuration --function-name discipline-pilotage-soir --query Role --output text)
aws lambda create-function --function-name discipline-goal-drift \
  --runtime nodejs22.x --handler index.handler --role "$ROLE_ARN" --timeout 120 --memory-size 256 \
  --zip-file fileb://discipline-goal-drift-deploy.zip --query 'FunctionArn' --output text
aws lambda wait function-active --function-name discipline-goal-drift

RULE_ARN=$(aws events put-rule --name discipline-goal-drift-daily --schedule-expression 'cron(0 8 * * ? *)' --query RuleArn --output text)
aws lambda add-permission --function-name discipline-goal-drift --statement-id goal-drift-daily \
  --action lambda:InvokeFunction --principal events.amazonaws.com --source-arn "$RULE_ARN" --query Statement --output text
aws events put-targets --rule discipline-goal-drift-daily \
  --targets "Id=1,Arn=$(aws lambda get-function --function-name discipline-goal-drift --query 'Configuration.FunctionArn' --output text)"
```

Vérification :

```bash
verify_lambda discipline-goal-drift index.js computeDrift                    # empreinte OK, ≥ 1
aws events list-targets-by-rule --rule discipline-goal-drift-daily --query 'Targets[0].Arn' --output text
aws lambda invoke --function-name discipline-goal-drift --cli-binary-format raw-in-base64-out \
  --payload '{"userId":"<ton userId>"}' /tmp/drift.json && cat /tmp/drift.json   # {"processed":1,"cards":0} ou 1
```

Retour arrière :

```bash
aws events remove-targets --rule discipline-goal-drift-daily --ids 1
aws events delete-rule --name discipline-goal-drift-daily
aws lambda delete-function --function-name discipline-goal-drift
```

## 6. Migration des réalisations existantes (`title`, clarté)

Pose `title` depuis `nom` / `objectifEmotionnel` quand il manque (la 1.5.0 n'écrit plus ces champs) et évalue la clarté (`claude-haiku-5-5`, moins de 0,001 $ par réalisation). La clé est lue dans la configuration de `discipline-api` sans être affichée.

```bash
export ANTHROPIC_API_KEY=$(aws lambda get-function-configuration --function-name discipline-api --query 'Environment.Variables.ANTHROPIC_API_KEY' --output text)
node dynamo/evaluate-clarity.js            # dry-run : liste « userId / profilId : « titre » clarté », n'écrit rien
node dynamo/evaluate-clarity.js --apply    # écrit title (si absent), clarity, clarityBefore, clarityEvaluatedAt
unset ANTHROPIC_API_KEY
```

Vérification : plus aucune réalisation sans `title` ni sans `clarity`.

```bash
aws dynamodb scan --table-name discipline_profils --select COUNT \
  --filter-expression 'attribute_not_exists(title) OR attribute_not_exists(clarity)' --query Count --output text   # 0
```

Retour arrière : les champs ajoutés sont ignorés par le code 1.4, un retour arrière des Lambdas suffit. Pour retrouver la table exacte d'avant la migration, restaurer la sauvegarde du §1 dans une nouvelle table, puis la comparer ou la recopier :

```bash
aws dynamodb restore-table-from-backup --target-table-name discipline_profils_restore_1_4 \
  --backup-arn "$(grep discipline_profils "$BK/dynamodb-backups.txt" | cut -f1)" --query 'TableDescription.TableStatus' --output text
```

## 7. Page de confidentialité

```bash
scp web-fallback/confidentialite.html user@pilotage.akambi.com:/var/www/pilotage/
```

Vérification :

```bash
curl -s https://pilotage.akambi.com/confidentialite | grep -c 'entretien de clarification'   # ≥ 1
```

Retour arrière :

```bash
scp "$BK/confidentialite.html" user@pilotage.akambi.com:/var/www/pilotage/confidentialite.html
```

## 8. Vérification réelle de l'API (compte de test premium)

```bash
API=https://kvs6tyi2seg7jefoi6rss62ju40wxygk.lambda-url.us-east-1.on.aws
TOKEN=…   # jeton JWT d'un compte de test (connexion par code)

curl -s "$API/users/me" -H "Authorization: Bearer $TOKEN" | jq '{onboardingStep, jourRevue, premium: .premium.actif}'
curl -s -X POST "$API/clarifications" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"mode":"nouvelle","rawInput":"Acheter maison. Contrainte : financement."}' | jq '{statut, tour}'
# statut en_cours, tour.type "question" (ou 429 limite_jour, ou 400 max_actives si 2 réalisations actives)
curl -s "$API/priorities/today" -H "Authorization: Bearer $TOKEN" | jq '{date, n: (.signaux | length)}'
curl -s "$API/profils" -H "Authorization: Bearer $TOKEN" | jq '[.profils[] | {profilId, title, status, clarity}]'
```

Alexa : « Alexa, ouvre … » puis le rituel du matin ; la relance « Tu retardes … » cite le titre de la réalisation. Journaux :

```bash
aws logs tail /aws/lambda/alexa-coaching-immo-bilan-semaine --since 15m --format short | tail -20
```

## 9. Retour arrière complet du backend (ordre inverse)

```bash
scp "$BK/confidentialite.html" user@pilotage.akambi.com:/var/www/pilotage/confidentialite.html
aws events remove-targets --rule discipline-goal-drift-daily --ids 1
aws events delete-rule --name discipline-goal-drift-daily
aws lambda delete-function --function-name discipline-goal-drift
node scripts/lambda-env-merge.js discipline-api --unset CLARIFY_MODEL
for f in discipline-api alexa-coaching-immo-bilan-semaine discipline-push-confirmation discipline-pilotage-soir discipline-capture discipline-auth; do
  rollback_lambda "$f"
done
aws iam delete-role-policy --role-name discipline-lambda-role --policy-name discipline-clarifications
aws dynamodb delete-table --table-name discipline_clarifications --query 'TableDescription.TableStatus' --output text
```

Les réalisations créées en 1.5.0 n'ont pas de `nom` : l'app 1.4 affiche alors leur identifiant mis en forme. Les champs 1.5.0 (`title`, `clarity`, `onboardingStep`…) restent en base et sont ignorés.

---

## 10. Build 1.5.0

`mobile/app.json` est en 1.5.0 ; EAS incrémente les numéros de build (`appVersionSource: remote`). Aucun module natif ajouté (`@react-native-community/datetimepicker` était déjà installé) : pas de prebuild.

```bash
cd mobile
eas build --platform all --profile production --non-interactive
eas build:list --limit 2 --json --non-interactive | jq -r '.[] | "\(.platform) \(.id) \(.appBuildVersion) \(.status)"'
export IOS_BUILD_ID=…        # id de la ligne IOS (statut FINISHED)
export ANDROID_BUILD_ID=…    # id de la ligne ANDROID
cd ..
```

Vérification : les deux builds sont `FINISHED`, version 1.5.0, numéros de build supérieurs à ceux de la 1.4.

Retour arrière : rien n'est distribué à ce stade.

## 11. Pistes internes (tes appareils)

```bash
cd mobile
eas submit --platform ios     --profile internal --id "$IOS_BUILD_ID" --non-interactive
eas submit --platform android --profile internal --id "$ANDROID_BUILD_ID" --non-interactive
cd ..
```

- iOS : une fois le traitement terminé dans App Store Connect (TestFlight › Builds › iOS, statut « Prêt à tester »), le build est disponible pour les testeurs internes. Aucune vérification de bêta Apple n'est nécessaire pour eux.
- Android : Play Console › Tests › Tests internes, version 1.5.0 « Disponible pour les testeurs internes ».

Vérification : installer depuis TestFlight et depuis le lien de test interne Play ; Réglages › Système affiche la version 1.5.0.

Retour arrière :
- iOS : App Store Connect › TestFlight › build 1.5.0 › « Expirer le build ».
- Android : Play Console › Tests internes › créer une version avec un nouveau build 1.4 (Play exige un numéro de version supérieur : `git checkout release/1.4.0 && cd mobile && eas build --platform android --profile production`), puis `eas submit --platform android --profile internal --latest`.

## 12. Tests sur tes appareils (iOS et Android)

Spec §11, dans l'app installée depuis les pistes internes :
1. Nouveau compte : promesse → entretien → 3 premières priorités → paywall → (essai) capture ; fermeture en cours d'entretien puis reprise.
2. Réponse vague (« Acheter maison, financement ») : 3 relances ; réponse précise : 0 ou 1 ; « je ne sais pas » : options proposées.
3. « Pourquoi » vide : bloc mis en évidence, rempli au clavier et à la voix, sans nouvelle question.
4. Correction de la synthèse ; sélecteur d'échéance : aucune date passée, « Pas d'échéance ».
5. Entretien en mode avion après la dictée : message, réponse gardée, reprise au retour du réseau.
6. Réalisation existante « vague » : invitation unique dans Priorités, « Préciser » dans Réglages.
7. Modification d'une réalisation vers un texte vague : « Précisons un peu », Passer conserve la modification.
8. Modification et suppression des 3 tâches de l'onboarding (onglet Tâches).
9. Revue de la semaine : régler le jour de revue sur aujourd'hui dans Réglages, ouvrir le rituel.
10. Carte de décrochage : `aws lambda invoke --function-name discipline-goal-drift --cli-binary-format raw-in-base64-out --payload '{"userId":"<ton userId>"}' /tmp/drift.json` sur un compte de test avec une réalisation de plus de 14 jours sans tâche.
11. Pause, réactivation, limite de 2 actives, « Accomplie » et célébration.
12. Suggestions : un dispositif public apparaît comme « Vérifier sur … si … » (aucun montant).

Un problème bloquant : corriger, refaire le §10 et le §11 (et le §3 si le backend est en cause).

## 13. Testeurs externes : TestFlight et piste Alpha

Seulement après le §12 sur les deux plateformes, avec les builds déjà testés.

- iOS : App Store Connect › TestFlight › Groupes externes › (ton groupe) › Builds › « + » › build 1.5.0 → « Soumettre pour vérification ». Renseigner « Nouveautés » (entretien de clarification, 3 premières priorités, revue de la semaine) et les identifiants du compte de démonstration. La vérification de bêta Apple prend en général moins de 48 h.
- Android : Play Console › Tests › Tests internes › version 1.5.0 › « Promouvoir la version » › « Test fermé – Alpha » › Vérifier et déployer (même build, pas de nouvel envoi : Play refuse un numéro de version déjà utilisé). Pour un nouveau build uniquement : `cd mobile && eas submit --platform android --profile alpha --id <nouvel id>`.

Vérification : TestFlight › groupe externe, statut « Testing » ; Play Console › Test fermé – Alpha, version 1.5.0 « Disponible ».

Retour arrière :
- iOS : retirer le build du groupe externe ou « Expirer le build ».
- Android : Test fermé – Alpha › créer une version avec un build de numéro supérieur (correctif 1.5.x ou 1.4 reconstruite, comme au §11).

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
