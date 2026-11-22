# Déploiement — RedSignal 1.3.0 « Rituel de fin de journée »

Référence : [spec-rituel-fin-de-journee.md](spec-rituel-fin-de-journee.md) (§9 pour la checklist de test, §12 pour l'état de la mise en œuvre).

L'ordre compte. Le rituel n'est visible des utilisateurs qu'à l'étape 6 (`RITUEL_ENABLED`). Tout ce qui précède peut être déployé sans effet visible pour les utilisateurs de la 1.2.

| # | Étape | Où | Bloque |
|---|---|---|---|
| 1 | Lambdas | AWS | — (**fait le 2026-11-21**) |
| 2 | Pages web, AASA, nginx | EC2 | le lien SMS `/rituel`, les liens universels |
| 3 | Firebase et FCM | Firebase, EAS | le build Android, les notifications Android |
| 4 | Clé RevenueCat Android | EAS | les achats sur Android |
| 5 | Build, soumission, `assetlinks.json` | EAS, stores, EC2 | la publication |
| 6 | Activation `RITUEL_ENABLED` | AWS | la notification de 18:00 |
| 7 | Vérifications après activation | AWS, Expo | — |

**Ne jamais lancer `expo prebuild --clean`.**

---

## 1. Lambdas (déjà fait)

Les 7 Lambdas (pilotage-soir, capture, api et les 4 push-*) ont été déployées et vérifiées le 2026-11-21 (§12 de la spec). Pour redéployer l'une d'elles après une correction (le zip contient `node_modules`) :

```bash
cd lambdas/push-confirmation
zip -qr ../../discipline-push-confirmation-deploy.zip . -x 'output-*.json'
cd ../..
aws lambda update-function-code --region us-east-1 \
  --function-name discipline-push-confirmation \
  --zip-file fileb://discipline-push-confirmation-deploy.zip
aws lambda wait function-updated --region us-east-1 --function-name discipline-push-confirmation
aws lambda get-function --region us-east-1 --function-name discipline-push-confirmation \
  --query 'Configuration.LastModified'
```

## 2. Pages web et nginx (EC2, à faire maintenant)

C'est sans risque : aucun lien `/rituel` n'est envoyé avant l'étape 6. Fais-le tôt, car Apple met l'AASA en cache côté CDN (24 h ou plus).

État actuel (vérifié le 2026-11-22) : `/rituel` répond 404, `/.well-known/assetlinks.json` répond 404, et l'AASA en ligne ne contient que `/verify`.

```bash
# Depuis la racine du repo (adapter user et racine, cf. DEPLOY_FALLBACK_WEB.md)
scp web-fallback/rituel.html user@pilotage.akambi.com:/var/www/pilotage/rituel.html
scp web-fallback/.well-known/apple-app-site-association \
    user@pilotage.akambi.com:/var/www/pilotage/.well-known/apple-app-site-association
```

`assetlinks.json` vient **à l'étape 5**, une fois les empreintes connues. Ne publie pas la version avec les `REMPLACER_PAR_…`.

Dans le bloc `server` de `pilotage.akambi.com`, à côté de `location = /verify`, sans toucher à la location de l'AASA :

```nginx
location = /rituel {
    root /var/www/pilotage;
    default_type text/html;
    try_files /rituel.html =404;
}

location = /.well-known/assetlinks.json {
    root /var/www/pilotage;
    default_type application/json;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Vérifications :

```bash
curl -sI "https://pilotage.akambi.com/rituel?src=sms" | head -3
curl -s https://pilotage.akambi.com/.well-known/apple-app-site-association
curl -sI "https://pilotage.akambi.com/verify?token=abc" | head -3
```

Attendu : `/rituel` en 200 `text/html`, l'AASA avec `/verify`, `/verify/*`, `/rituel` et `/rituel/*`, et `/verify` toujours en 200.

## 3. Firebase et FCM (prérequis du build Android)

1. Dans la [console Firebase](https://console.firebase.google.com), crée un projet (ou réutilise-en un) et ajoute une app Android avec le package `com.akambi.pilotage`.
2. Télécharge `google-services.json` et place-le dans `mobile/google-services.json`, puis commite-le (décision Q7 : le fichier est versionné, il ne contient pas de secret serveur). Le build échoue tant qu'il manque.
3. Va dans Firebase, puis Paramètres du projet, Comptes de service, et génère une nouvelle clé privée (JSON). **Ce fichier est un secret** : ne le commite pas.
4. Téléverse la clé dans EAS :
   ```bash
   cd mobile && eas credentials --platform android
   ```
   Choisis production, puis Google Service Account, puis « Manage your Google Service Account Key for Push Notifications (FCM V1) », et téléverse le JSON. Supprime ensuite le fichier local.

## 4. Clé RevenueCat Android

Récupère la clé publique Android (`goog_…`) dans RevenueCat, sous Project settings, puis API keys.

```bash
cd mobile
eas env:create --environment production --name EXPO_PUBLIC_REVENUECAT_ANDROID_KEY \
  --value goog_XXXX --visibility plaintext
eas env:list --environment production
```

## 5. Build, soumission, `assetlinks.json`

### Build

```bash
cd mobile && eas build --platform all --profile production
```

La version est 1.3.0 et le numéro de build est incrémenté par EAS (`appVersionSource: remote`).

### Soumission

```bash
eas submit --platform ios --latest
eas submit --platform android --latest
```

Le profil `submit.production` est vide. Pour Android, EAS demandera la clé de compte de service Google Play si elle n'est pas déjà enregistrée. C'est une autre clé que celle de FCM : elle vient de Play Console, sous Configuration et Accès à l'API.

### `mapping.txt` (R8)

Télécharge-le depuis la page du build Android sur expo.dev (Artifacts, Build artifacts). Si EAS Submit ne l'a pas envoyé, téléverse-le dans Play Console : Explorateur d'app bundle, version 1.3.0, Téléchargements, puis « Fichier de mappage ReTrace ». Sans lui, les rapports de plantage sont illisibles.

### Empreintes et `assetlinks.json`

- **Clé d'upload** : lance `eas credentials --platform android`, choisis production, et note le SHA-256 du keystore.
- **Play App Signing** : dans Play Console, ouvre Intégrité de l'application, puis Signature d'application, et note le certificat de la clé de signature (SHA-256).

Remplace les deux `REMPLACER_PAR_…` dans `web-fallback/.well-known/assetlinks.json`, commite, puis publie le fichier :

```bash
scp web-fallback/.well-known/assetlinks.json \
    user@pilotage.akambi.com:/var/www/pilotage/.well-known/assetlinks.json
curl -sI https://pilotage.akambi.com/.well-known/assetlinks.json | grep -i content-type   # application/json
```

Google propose un outil de vérification : `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://pilotage.akambi.com&relation=delegate_permission/common.handle_all_urls`.

### Test avant publication

Passe la checklist §9 de la spec sur TestFlight et sur la piste de test interne Play, avec un testeur de licence configuré dans Play Console pour l'achat test. À ce stade, la notification de 18:00 est encore l'ancienne. Pour tester le rituel, utilise le bouton « 🌙 Rituel de fin de journée » de l'écran Capturer, ou le lien `https://pilotage.akambi.com/rituel`.

## 6. Activation du rituel (après publication de la 1.3.0 sur les deux stores)

```bash
node scripts/lambda-env-merge.js discipline-push-confirmation RITUEL_ENABLED=true
```

Retour arrière immédiat (on revient à l'ancienne confirmation, sans redéploiement) :

```bash
node scripts/lambda-env-merge.js discipline-push-confirmation --unset RITUEL_ENABLED
```

## 7. Vérifications après activation

Le lendemain du premier envoi de 18:00 :

```bash
node scripts/expo-receipts.js --hours=24 --lambda=discipline-push-confirmation
```

Attendu : des tickets `ok`, y compris pour les jetons Android. `InvalidCredentials` signale une clé FCM absente ou mauvaise (étape 3). `DeviceNotRegistered` est normal : ces jetons sont supprimés automatiquement.

Ensuite, lance les requêtes Logs Insights du §12 de la spec : l'entonnoir `ritual_notification_sent`, puis `ritual_opened`, puis `ritual_completed`.
