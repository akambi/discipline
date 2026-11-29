# RedSignal 1.5.1 — fuseau horaire et autorisation du micro

Correctif de la 1.5.0. Spec : fuseau America/Montreal attribué à tous les
comptes, et erreur « Missing RECORD_AUDIO permissions » sur Android.

## 0. Correctif urgent (fait le 29/11/2026, avant la 1.5.1)

**Diagnostic**
- Les quatre rappels (matin `push-morning`, midi `push-reminder`, rituel
  `push-confirmation`, annonce du soir `push-evening`) ne sont jamais planifiés
  à l'avance : chaque Lambda tourne toutes les 15 min (EventBridge
  `rate(15 minutes)`), relit `user.timezone` et compare l'heure locale à
  l'heure choisie (± 7 min). Corriger `timezone` suffit, rien à replanifier.
- Les 13 comptes avaient `timezone = America/Montreal` et aucun `timezoneSource`.
- Origine : `buildNewUser` (lambdas/auth) écrivait America/Montreal en dur, et
  l'app renvoyait cette valeur (gardée depuis la connexion) à chaque
  `POST /push/register`, ce qui aurait annulé toute correction.

**Fait**
- `scripts/set-timezone.js` (Node ≥ 18 : `/usr/local/bin/node`, le Node 14 de
  nvm ne charge pas le SDK AWS) :
  ```bash
  /usr/local/bin/node scripts/set-timezone.js Europe/Paris a@x.com b@y.com            # simulation
  /usr/local/bin/node scripts/set-timezone.js Europe/Paris a@x.com b@y.com --apply    # écrit
  ```
  Appliqué à 4 comptes (Europe/Paris, auto), relus en base.
- `discipline-api` : `POST /push/register` ignore désormais `timezone`
  (déployé 2026-11-29T17:30:41Z).

## 1. Changements 1.5.1

| Composant | Changement |
|---|---|
| `discipline-api` | `PUT /users/me/timezone` `{ timezone, source: 'auto' \| 'manual', reset? }` : auto jamais appliqué sur un choix manuel (sauf reset) ; `GET /users/me` renvoie `timezoneSource` (absent = auto) ; événements `mic_permission_*`, `mic_settings_opened`, `speech_error` (props `code`, `screen`) ; CORS : PUT. Module partagé `timezone.js`. |
| `discipline-auth` | Création de compte avec le fuseau envoyé par l'app (`/auth/verify`, `/auth/code`) ou la page /club (`/access-codes/redeem`) ; à défaut America/Toronto, journalisé (`timezone_fallback`). `timezoneSource = auto`. Copie de `timezone.js`. |
| `web-fallback/club.html` | Envoie le fuseau du navigateur à l'activation d'un code. |
| Mobile | `useSpeechInput` remplace `useDictation` (Capturer, rituel/onboarding, clarification, revue, réalisations) : explication, demande système, refus définitif avec « Ouvrir les réglages » / « Écrire plutôt », relecture au retour dans l'app, messages en français. `useTimezoneSync` : fuseau de l'appareil envoyé au démarrage, après la connexion et au retour dans l'app. Réglages : fuseau avec « détecté automatiquement » / « choisi manuellement », sélecteur (fuseaux courants + recherche), « Revenir à la détection automatique ». Version 1.5.1. |

Pas de migration serveur : les comptes sans `timezoneSource` ou en auto sont
corrigés à la prochaine ouverture de l'app 1.5.1. Les apps 1.5.0 continuent de
fonctionner (route et champs nouveaux uniquement).

Hors périmètre, même défaut connu : la skill Alexa et `sms-sender` utilisent
un décalage fixe de −4 h.

## 2. Lambdas (déployées le 29/11/2026)

| Lambda | LastModified | Vérification |
|---|---|---|
| discipline-api | 2026-11-29T19:03:09Z | grep dans le zip téléchargé : `handlePutTimezone`, `timezone.js` présent ; PUT sans JWT → 401 |
| discipline-auth | 2026-11-29T19:03:30Z | grep : `timezone_fallback`, plus de `'America/Montreal'` ; verify à jeton invalide → 401 |

Construction (depuis la racine) :
```bash
(cd lambdas/api  && zip -qr ../../discipline-api-deploy.zip  . -x '*.DS_Store' '*-policy.json' 'output-*.json')
aws lambda update-function-code --function-name discipline-api  --zip-file fileb://discipline-api-deploy.zip  --region us-east-1
(cd lambdas/auth && zip -qr ../../discipline-auth-deploy.zip . -x '*.DS_Store' '*-policy.json' 'output-*.json')
aws lambda update-function-code --function-name discipline-auth --zip-file fileb://discipline-auth-deploy.zip --region us-east-1
```

Retour arrière (zips du code en ligne avant chaque déploiement, à la racine,
non versionnés) :
```bash
# discipline-api : version 1.5.0 + correctif de la partie 0 (garde l'ignorance du fuseau de /push/register)
aws lambda update-function-code --function-name discipline-api  --zip-file fileb://discipline-api-rollback-1.5.0-hotfix.zip --region us-east-1
# discipline-api : 1.5.0 d'origine (à éviter : l'app 1.5.0 réécrirait America/Montreal)
aws lambda update-function-code --function-name discipline-api  --zip-file fileb://discipline-api-rollback-1.5.0.zip --region us-east-1
# discipline-auth : 1.5.0
aws lambda update-function-code --function-name discipline-auth --zip-file fileb://discipline-auth-rollback-1.5.0.zip --region us-east-1
```

Page /club (à faire à la main) :
```bash
scp web-fallback/club.html user@pilotage.akambi.com:/var/www/pilotage/
```

## 3. Builds et pistes internes (préparé, non lancé)

Jamais `expo prebuild --clean`.
```bash
cd mobile
eas build --platform all --profile production --non-interactive
eas build:list --limit 2 --json --non-interactive | jq -r '.[] | "\(.platform) \(.id) \(.appBuildVersion) \(.status)"'
eas submit --platform ios     --profile internal --id "$IOS_BUILD_ID"     --non-interactive
eas submit --platform android --profile internal --id "$ANDROID_BUILD_ID" --non-interactive
```

## 4. Tests

Automatisés (`cd tests && npx jest --testEnvironment node`, Node ≥ 18) :
322 tests, dont `speech-input.test.js` (trois états d'autorisation, retour des
réglages, messages), `timezone.test.js` (module, script en simulation et
`--apply`, `PUT /users/me/timezone`, `/push/register`), `timezone-auth.test.js`
(création avec / sans fuseau). `cd mobile && npx tsc --noEmit` : OK.

Sur appareil (Android et iOS) :
- [ ] Nouvelle installation : premier appui sur le micro → explication → demande système → « Autoriser » → la dictée démarre sans second appui.
- [ ] « Plus tard » sur l'explication : rien ne se passe, le champ texte reste utilisable.
- [ ] Refus, nouvel appui : explication et nouvelle demande (Android ; iOS ne redemande jamais).
- [ ] Refus définitif : « Le micro est désactivé pour RedSignal… » ; « Écrire plutôt » donne le focus au champ ; « Ouvrir les réglages » ouvre la fiche de l'app.
- [ ] Micro activé dans les réglages, retour dans l'app : la dictée marche sans redémarrer l'app.
- [ ] Mise à jour depuis la 1.5.0 avec le micro « Non autorisé » : jamais « Missing RECORD_AUDIO permissions », explication à la place.
- [ ] Les écrans : Capturer, capture en rafale du rituel (et de l'onboarding), clarification d'une réalisation, revue de la semaine, modification d'une réalisation (Réglages).
- [ ] Mode avion pendant la dictée : message en français, pas de texte technique.
- [ ] Appareil sur Europe/Paris, compte en America/Montreal : après ouverture, `timezone = Europe/Paris` et `timezoneSource = auto` en base ; Réglages affiche « Paris — détecté automatiquement ».
- [ ] Rappel du matin reçu à 8 h heure de Paris le lendemain.
- [ ] Choix manuel (ex. Dakar) : « choisi manuellement » ; fermer / rouvrir l'app : jamais écrasé.
- [ ] « Revenir à la détection automatique » : fuseau du téléphone, « détecté automatiquement ».
- [ ] Nouveau compte créé depuis l'app en France : Europe/Paris dès la création.
- [ ] Événements dans CloudWatch (`discipline-api`, type analytics) : `mic_permission_prompt_shown`, `mic_permission_granted`, `mic_permission_denied`, `mic_settings_opened`.
