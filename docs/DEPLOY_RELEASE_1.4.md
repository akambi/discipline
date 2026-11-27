# Déploiement RedSignal 1.4.0 — codes d'accès partenaires

Spec : [spec-codes-partenaires.md](spec-codes-partenaires.md).

Les étapes 1 à 6 se déploient **sans nouveau build** : les apps 1.3 lisent `premium.actif` du serveur et affichent « Accès offert (bêta) ». Le build 1.4.0 (étape 8) n'ajoute que le libellé du partenaire avec la date, le tap sur la notification qui ouvre le paywall et `paywall_viewed` avec `source = expiration`.

| # | Quoi | Où | Visible |
|---|---|---|---|
| 1 | Table `discipline_access_codes` et IAM | AWS | non |
| 2 | `premium.js` dans 7 Lambdas | AWS | non (personne n'a encore de `complimentaryUntil`) |
| 3 | auth, api, revenuecat-webhook | AWS | `/access-codes/redeem` répond |
| 4 | push-morning | AWS | notifications de fin d'accès |
| 5 | `club.html`, `confidentialite.html`, nginx | EC2 | `/club` en ligne |
| 6 | Code `TEST-CLUB` et checklist | poste | — |
| 7 | Premier vrai code partenaire | poste | — |
| 8 | Build 1.4.0 | EAS | Réglages, tap → paywall |

Ne jamais lancer `expo prebuild --clean`.

## 1. Table et IAM

```bash
aws dynamodb create-table --region us-east-1 \
  --table-name discipline_access_codes \
  --attribute-definitions AttributeName=code,AttributeType=S \
  --key-schema AttributeName=code,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST
aws dynamodb wait table-exists --region us-east-1 --table-name discipline_access_codes
```

`discipline-auth` et `discipline-revenuecat-webhook` utilisent le rôle partagé `discipline-lambda-role`. Sa politique `discipline-dynamodb-access` couvre déjà `discipline_users`, son index et `discipline_magic_tokens` (vérifié le 2026-11-25). Il manque seulement la nouvelle table :

```bash
aws iam put-role-policy --role-name discipline-lambda-role \
  --policy-name discipline-access-codes \
  --policy-document file://lambdas/auth/access-codes-policy.json
```

La transaction (`TransactWriteItems`) est autorisée par les actions de chaque opération (`UpdateItem` sur le code, `PutItem`/`UpdateItem` sur l'utilisateur). Il n'y a pas d'action IAM dédiée.

## 2. Règle d'accès (`premium.js`)

Les 8 copies sont identiques (`tests/premium.test.js`). Pour chaque Lambda, déployer et vérifier :

```bash
for f in capture pilotage-soir push-evening push-reminder push-confirmation; do
  (cd lambdas/$f && rm -f ../../discipline-$f-deploy.zip && zip -qr ../../discipline-$f-deploy.zip . -x 'output-*.json')
  aws lambda update-function-code --region us-east-1 --function-name discipline-$f \
    --zip-file fileb://discipline-$f-deploy.zip --query 'LastModified' --output text
  aws lambda wait function-updated --region us-east-1 --function-name discipline-$f
done
```

`api` et `push-morning` partent aux étapes 3 et 4, avec leurs autres changements.

Vérification réelle, à faire pour chaque Lambda déployée, y compris celles des étapes 3 et 4 :

```bash
f=discipline-capture
aws lambda get-function --region us-east-1 --function-name $f --query 'Configuration.LastModified' --output text
curl -s "$(aws lambda get-function --region us-east-1 --function-name $f --query 'Code.Location' --output text)" -o /tmp/$f.zip
unzip -p /tmp/$f.zip premium.js | grep -c complimentaryUntil   # attendu : > 0
```

## 3. auth, api, webhook

```bash
for f in auth api; do
  (cd lambdas/$f && rm -f ../../discipline-$f-deploy.zip && zip -qr ../../discipline-$f-deploy.zip . -x 'output-*.json')
  aws lambda update-function-code --region us-east-1 --function-name discipline-$f \
    --zip-file fileb://discipline-$f-deploy.zip --query 'LastModified' --output text
  aws lambda wait function-updated --region us-east-1 --function-name discipline-$f
done
(cd lambdas/revenuecat-webhook && rm -f ../../discipline-revenuecat-webhook-deploy.zip && zip -qr ../../discipline-revenuecat-webhook-deploy.zip .)
aws lambda update-function-code --region us-east-1 --function-name discipline-revenuecat-webhook \
  --zip-file fileb://discipline-revenuecat-webhook-deploy.zip --query 'LastModified' --output text
```

Vérifications propres à cette étape :

```bash
unzip -l /tmp/discipline-auth.zip | grep -E 'redeem.js|welcomeEmail.js|localTime.js|install-links.json|premium.js'
unzip -p /tmp/discipline-auth.zip index.js | grep -c 'access-codes/redeem'          # 1
unzip -p /tmp/discipline-api.zip index.js | grep -c lastSeenAt                     # > 0
unzip -p /tmp/discipline-revenuecat-webhook.zip index.js | grep -c acquisitionCode # 1
```

Variables facultatives de `discipline-auth` :
- `INSTALL_LINKS_JSON` : surcharge les liens de `install-links.json` sans redéployer. Exemple après la publication sur l'App Store :

  ```bash
  node scripts/lambda-env-merge.js discipline-auth 'INSTALL_LINKS_JSON={"ios":{"mode":"store","store":"https://apps.apple.com/app/idXXXXXXXX"}}'
  ```

- `TABLE_ACCESS_CODES` : nom de la table (`discipline_access_codes` par défaut).

Test rapide de la route (code inconnu, refus attendu) :

```bash
curl -s -X POST https://vnptgcemoafkflkdu67gtgoysu0paomv.lambda-url.us-east-1.on.aws/access-codes/redeem \
  -H 'Content-Type: application/json' -d '{"code":"NEXISTE-PAS","email":"test@example.com","consent":true}'
# {"error":"Ce code n'existe pas. Vérifie l'orthographe.","code":"unknown_code"}
```

## 4. push-morning

```bash
(cd lambdas/push-morning && rm -f ../../discipline-push-morning-deploy.zip && zip -qr ../../discipline-push-morning-deploy.zip . -x 'output-*.json')
aws lambda update-function-code --region us-east-1 --function-name discipline-push-morning \
  --zip-file fileb://discipline-push-morning-deploy.zip --query 'LastModified' --output text
```

Vérification : `unzip -l` contient `complimentaryNotices.js`, et `grep -c processComplimentaryNotices index.js` renvoie une valeur supérieure à 0.

Variable facultative `TRIAL_DAYS_LABEL` (défaut `7`) : durée d'essai mentionnée dans la notification, seulement pour les utilisateurs qui n'ont jamais été abonnés. Une valeur vide retire la mention.

## 5. Pages web et nginx (EC2)

```bash
scp web-fallback/club.html web-fallback/confidentialite.html user@pilotage.akambi.com:/var/www/pilotage/
```

Dans le bloc `server` de `pilotage.akambi.com`, à côté de `location = /rituel` :

```nginx
location = /club {
    root /var/www/pilotage;
    default_type text/html;
    try_files /club.html =404;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -sI "https://pilotage.akambi.com/club?code=TEST" | head -3          # 200, text/html
curl -s https://pilotage.akambi.com/confidentialite | grep -c partenaire  # > 0
```

Ne pas ajouter `/club` à l'AASA ni à `assetlinks.json` : la page doit s'ouvrir dans le navigateur.

## 6. Code de test et checklist

```bash
node scripts/access-codes.js create --code TEST-CLUB --label "Club de test" --type autre --days 30 --valid-until 2026-12-31 --max 3 --note "recette 1.4.0"
node scripts/access-codes.js qr --code TEST-CLUB
```

1. **Code valide** : `/club?code=TEST-CLUB` avec une adresse neuve. Attendu : succès « jusqu'au JJ/MM » et liens d'installation affichés.
2. **Email reçu** (Gmail et Outlook) : liens cliquables, date avec l'année, aucun prix.
3. **Connexion dans l'app 1.3** avec cette adresse. Attendu : Premium actif (rappels, rituel, IA) et Réglages « Accès offert (bêta) ». `stats` compte alors un compte connecté.
4. **Double activation**, même adresse : message générique et email « déjà actif » avec la date.
5. **Email existant** : compte de test déjà connecté, sans abonnement. Attendu : activation réussie.
6. **Code complet** : 4e adresse sur `--max 3` → « nombre maximal d'activations ».
7. **Code expiré** : `node scripts/access-codes.js disable --code TEST-CLUB` → « plus valable », puis `enable`.
8. **Code inconnu** : `NEXISTE-PAS`. Après 5 essais depuis la même IP, la page répond « Trop de tentatives » pendant une heure.
9. **QR code** : scanner `qr-TEST-CLUB.png` au téléphone. Le code doit être prérempli.
10. **Expiration simulée** : `node dynamo/set-complimentary.js --on --until 2026-11-01 --email <adresse>`. Dans l'app (tirer pour rafraîchir ou relancer) : paywall, données intactes, et `skip_non_premium` dans les logs des pushes. Le passage suivant de push-morning journalise `complimentary_expired`.
11. **Notification J-3** : `--until <aujourd'hui + 3 jours>` et `heureNotifMatin` dans le prochain quart d'heure. Attendu : push « se termine le JJ/MM ». Avec `--until <aujourd'hui>` : push « se termine aujourd'hui ».
12. **Stats** : `node scripts/access-codes.js stats --code TEST-CLUB`, cohérent avec ce qui précède.
13. **Nettoyage** : `node scripts/access-codes.js disable --code TEST-CLUB`, puis `set-complimentary --off` sur les adresses de test.

## 7. Premier code partenaire

```bash
node scripts/access-codes.js create --code ENERGIE-NOV26 --label "Énergie Cardio Plateau" --type gym --days 30 --valid-until 2027-01-31 --max 200
node scripts/access-codes.js qr --code ENERGIE-NOV26 --out affiche-energie.png
```

## 8. Build 1.4.0

`mobile/app.json` est en 1.4.0, et les numéros de build sont incrémentés par EAS. Il n'y a aucun changement natif : pas de prebuild nécessaire, et en aucun cas `--clean`.

Points à vérifier sur TestFlight et sur la piste interne Play :
- Réglages › Mon abonnement : « Accès offert par Club de test », « Jusqu'au JJ/MM. »
- Tap sur la notification J-3 : ouvre le paywall. `paywall_viewed` avec `source = expiration`.
- Après une expiration simulée : paywall au lancement avec `source = expiration`, même sans réalisation. Réglages affiche « Accès offert terminé ».

## Mesure (CloudWatch Logs Insights)

Groupes : `/aws/lambda/discipline-auth`, `/aws/lambda/discipline-push-morning`, `/aws/lambda/discipline-revenuecat-webhook`, `/aws/lambda/discipline-api`.

Entonnoir par code (activations → première connexion → essais → achats) :

```
fields @timestamp
| filter type = 'analytics' and event in ['access_code_redeemed', 'first_login', 'trial_started', 'purchase_completed']
| fields coalesce(code, acquisitionCode) as partnerCode
| filter ispresent(partnerCode)
| stats count_distinct(userId) as users by partnerCode, event
| sort partnerCode, event
```

Fins d'accès :

```
fields @timestamp
| filter type = 'analytics' and event in ['complimentary_expiring_notified', 'complimentary_expired']
| stats count(*) by code, event, days_left
```

Paywall après expiration (build 1.4.0) :

```
fields @timestamp
| filter type = 'analytics' and event = 'paywall_viewed' and source = 'expiration'
| stats count(*) as vues, count_distinct(userId) as users by bin(1d)
```

Refus sur la page `/club` :

```
fields @timestamp
| filter type = 'access_code_rejected'
| stats count(*) by reason, code
```

« Actifs à J7 » vient de `scripts/access-codes.js stats` (champ `lastSeenAt`), pas des logs.
