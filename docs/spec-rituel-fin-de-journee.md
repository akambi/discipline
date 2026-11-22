# Spec — Rituel de fin de journée (RedSignal 1.3.0)

Statut : **validée le 2026-11-21** avec les recommandations du §10 (Q1 oui, Q2 oui, Q3 oui, Q4 SMS à la place du push, Q5 deadline ou créée aujourd'hui, Q6 bascule à 04:00, Q7 `google-services.json` versionné, Q8 retrait de `/confirm` en 1.4).
Date : 2026-11-21. Branche : `release/1.3.0`, créée depuis `release/1.2.0` en conservant ses modifications non commitées (voir §11).

Les sections 1 à 8 reprennent la demande. Chaque section ajoute ce que l'exploration du code a montré et la conception proposée. Les points à trancher sont regroupés au §10.

---

## 0. État des lieux (exploration du code)

### Rappels actuels (EventBridge `rate(15 minutes)`, fenêtre ±7 min sur l'heure locale)
| Lambda | Heure par défaut | Champs `discipline_users` | Tap / lien |
|---|---|---|---|
| `discipline-push-morning` | 08:00 | `heureNotifMatin`, `notifMatinActive` | — |
| `discipline-push-reminder` | 12:00 | `heureRappelSignal`, `notifMidiActive` | `signal-checkin` |
| `discipline-push-confirmation` | 18:00 | `heureNotifConfirmation`, `notifConfirmationActive`, `confirmationPushDate` | push `data.screen = 'confirmation'`, ou **SMS** avec `https://pilotage.akambi.com/confirm?token=…` (page HTML servie par la Lambda) |
| `discipline-push-evening` | 21:00 | `heureNotifSoir`, `notifSoirActive`, `eveningPushDate` | invoque `discipline-pilotage-soir` (dayOffset 1) puis push `data.screen = 'priorities'` |

- Toutes filtrent avec `isPremium(user)` (`premium.js`, copie identique dans chaque Lambda, vérifiée par `tests/premium.test.js`).
- `push-confirmation` **saute l'utilisateur s'il n'a aucun signal ce jour-là** (`index.js:118`).
- Si `phoneNumber` est renseigné, le SMS **remplace** le push (pas les deux).
- `expo-push.js` (dupliqué dans chaque Lambda) envoie les tickets et logge la réponse, mais **ne lit jamais les receipts**.

### Données (DynamoDB us-east-1)
- `discipline_users` (PK `userId`) : **un seul `expoPushToken`** par utilisateur. Le dernier appareil enregistré écrase le précédent.
- `discipline_tasks` (PK `userId`, SK `taskId`, GSI `userId-createdAt-index`) : `content, category, deadline, profilLie, nonNegociableLie, statut (en_cours|complete), createdAt, dateCompletion, reconduire`.
- `discipline_signaux_soir` (PK `userId`, SK `date` locale `YYYY-MM-DD`) : `signaux[3], createdAt, recalculeManuel, confirmationRecue, confirmationTotal, confirmationCompletes`.
- `discipline_confirm_tokens` (PK `token`, TTL) : utilisé par le lien SMS `/confirm`.

### Priorités
- `discipline-pilotage-soir.processUser(userId, tz, dayOffset)` : tâches `en_cours` + profils actifs → `computeSignaux` (Claude) → écrit `{userId, date: J+dayOffset}`. Ne fait rien si aucune tâche ou aucun profil.
- `POST /priorities/recalculate` (API) : recalcule **aujourd'hui** (dayOffset 0). Il n'existe **aucune route pour lire ou recalculer demain**.
- `PATCH /tasks/:id` → `complete` **retire la tâche des signaux du jour** (`removeFromTodaySignaux`). Une priorité déjà terminée n'est donc plus dans `signaux`.
- Il n'existe **pas de `DELETE /tasks/:id`**.

### App mobile
- Expo SDK 54, expo-router 6. `android/` et `ios/` sont générés et ignorés par git. EAS les régénère au build.
- Le tap sur notification est géré dans `app/(tabs)/_layout.tsx:32` avec `addNotificationResponseReceivedListener`. **Quand l'app est fermée, ce listener est monté trop tard** (après l'auth et le montage des onglets) et le tap qui a lancé l'app est perdu. Le correctif profite à tous les rappels.
- `app/_layout.tsx` demande la permission puis appelle `getExpoPushTokenAsync()` **sans créer de canal Android et sans try/catch** autour de l'appel du jeton.
- Capture : `app/(tabs)/index.tsx` (dictée `expo-speech-recognition`, mode sur l'appareil via `lib/speech.ts`), `captureTask()` → Lambda `discipline-capture` (Premium, Claude `extractTask`).
- `components/PremiumGate.tsx` : écran « Fonction Premium » existant (features `capture`, `priorities`).
- Réglages : `settings.tsx:492` affiche « Confirmation de fin de journée ».
- Universal Links iOS : `associatedDomains: applinks:pilotage.akambi.com`. L'AASA servi par nginx (EC2, hors repo) ne contient que `/verify` et `/verify/*`. **Côté Android : aucun `intentFilters` App Links dans app.json, et `https://pilotage.akambi.com/.well-known/assetlinks.json` répond 404.** `/rituel` répond aussi 404.

---

## 1. Prérequis : notifications Android

### 1.1 Diagnostic (fait le 2026-11-21, lecture seule)
- **DynamoDB** : ton compte (`userId f47ac10b-…`) a un seul jeton, `ExponentPushToken[d7h2uk…]`. Ton second compte (speedwapp) a **le même jeton**. Il s'agit donc d'un seul appareil, l'iPhone, puisque c'est là que les notifications arrivent. **Aucun jeton Android n'est enregistré** pour toi.
- **CloudWatch** (`discipline-push-confirmation`, 17 au 20 nov.) : tous les tickets sont `status: ok`. Les **receipts** de l'Expo Push API pour les tickets du 20 nov. sont tous `ok`. **Aucune erreur `InvalidCredentials` ni FCM**, puisqu'aucun envoi n'a jamais visé un appareil Android.
- **Cause probable** : sur Android, `getExpoPushTokenAsync()` échoue tant que FCM n'est pas configuré (« Default FirebaseApp is not initialized »). L'exception n'est pas interceptée (`_layout.tsx:72`) et aucun jeton n'est envoyé. Le serveur ne voit donc jamais l'appareil.
- **FCM n'est pas configuré** : aucun `google-services.json` dans le repo, pas de `android.googleServicesFile` dans app.json, pas de plugin `com.google.gms` dans le Gradle généré.
- **Second problème** : même une fois FCM en place, ton téléphone Android **écraserait le jeton iOS** (un seul `expoPushToken`). Tu ne recevrais plus les rappels que sur le dernier appareil ouvert.

### 1.2 Actions manuelles (à faire toi-même)
1. Console Firebase : créer (ou réutiliser) un projet, puis y ajouter une app Android avec le package **`com.akambi.pilotage`**.
2. Télécharger `google-services.json` et le placer dans `mobile/google-services.json`. Ce fichier contient une clé API Firebase *client*, qui n'est pas un secret serveur. Expo recommande de le versionner ou de le fournir par une variable d'environnement de type fichier dans EAS : on choisit au §10.
3. Firebase → Paramètres du projet → Comptes de service : générer une **clé privée (JSON) FCM HTTP v1**. **Ne pas la mettre dans le repo.**
4. `cd mobile && eas credentials` → Android → production → Google Service Account → *Manage your FCM V1 service account key* → téléverser le JSON.
5. Après le build : lancer l'app Android, accepter les notifications, puis vérifier dans DynamoDB qu'un jeton `platform: android` apparaît (§1.4).

### 1.3 Changements de code
- `app.json` : `"android": { "googleServicesFile": "./google-services.json", … }`.
- `app/_layout.tsx` → `registerForPushNotifications` :
  - Android : `Notifications.setNotificationChannelAsync('default', { name: 'Rappels', importance: MAX, lightColor: '#E84034' })` **avant** la demande de permission. Sur Android 13+, la fenêtre POST_NOTIFICATIONS ne s'affiche qu'une fois qu'un canal existe. L'id `default` est celui qu'Expo utilise quand le message n'a pas de `channelId`, donc les 4 Lambdas n'ont pas à changer.
  - `getExpoPushTokenAsync({ projectId: Constants.expoConfig.extra.eas.projectId })` dans un try/catch avec `console.warn`.
  - Envoi de `platform: Platform.OS` à `/push/register`.
- **POST_NOTIFICATIONS** : le plugin `expo-notifications` l'ajoute au manifest généré avec targetSdk 35 (SDK 54). Rien à ajouter dans `permissions` : on le vérifiera dans le manifest du build EAS. Le `android/` local est périmé, il n'a pas été régénéré depuis l'ajout des `blockedPermissions`.
- **Multi-appareils** (recommandé, voir §10-Q1) : nouvel attribut `pushTokens` (map `token → { platform, updatedAt }`) dans `discipline_users`, en conservant `expoPushToken` pour la compatibilité.
  - `/push/register` ajoute le jeton à la map.
  - `/push/unregister` retire le jeton passé dans le body. Sans jeton, il retire tout, comme aujourd'hui.
  - `expo-push.js` (4 copies) : helper `tokensOf(user)` qui envoie un message par jeton. Les tickets sont loggés avec `platform` et un suffixe du jeton. Un ticket `DeviceNotRegistered` retire le jeton.
- `scripts/expo-receipts.js` (nouveau, diagnostic) : lit les tickets dans CloudWatch sur une période et interroge `getReceipts`, pour voir `InvalidCredentials`, `MismatchSenderId`, etc.

### 1.4 Vérification
`aws dynamodb get-item … --projection-expression pushTokens` : 2 entrées (ios, android). Le lendemain à 18:00, tickets et receipts `ok` pour les deux, et notification reçue sur les deux téléphones.

---

## 2. Déclenchement

### 2.1 Notification de 18:00 (`discipline-push-confirmation`)
- Mêmes champs utilisateur (`heureNotifConfirmation`, `notifConfirmationActive`, `confirmationPushDate`), sans migration.
- Message : titre **« Ton rituel de fin de journée »**, texte **« 2 minutes pour faire le bilan et vider ta tête. »**, `data: { screen: 'rituel', source: 'notification' }`.
- **On ne saute plus l'utilisateur sans signal du jour** : le rituel garde un intérêt (capture, demain). Voir §10-Q3.
- SMS (si `phoneNumber`) : « Ton rituel de fin de journée : 2 minutes pour faire le bilan et vider ta tête. https://pilotage.akambi.com/rituel?src=sms ». Le paramètre `src` sert à distinguer la source dans les mesures. On garde la règle actuelle : SMS **à la place** du push. Voir §10-Q4.
- Le jeton `discipline_confirm_tokens` n'est plus créé. Les routes HTTP `/confirm` restent en place pour les liens déjà envoyés (TTL de 24 h), puis pourront être retirées en 1.4.
- Log `ritual_notification_sent` (§6).

### 2.2 Deep link, y compris app fermée
- Nouvel écran `app/rituel.tsx`, route `/rituel` déclarée dans `Stack` (`presentation: 'fullScreenModal'`).
- On déplace la gestion des taps de `(tabs)/_layout.tsx` vers un hook `lib/notificationRouting.ts`, monté dans `RootLayoutInner` :
  - `Notifications.getLastNotificationResponseAsync()` au démarrage, pour l'app fermée ;
  - `addNotificationResponseReceivedListener` pour l'app ouverte ou en arrière-plan ;
  - la navigation attend `!loading && user`. Sans session, le lien est gardé en mémoire et rejoué après la connexion ;
  - on mémorise l'identifiant de la réponse traitée, pour ne pas rouvrir l'écran au retour au premier plan.
  - Les routes existantes (`priorities`, `tasks`, `confirmation`, `signal-checkin`) passent dans ce même hook, avec le même comportement.

### 2.3 Lien universel `https://pilotage.akambi.com/rituel`
- expo-router associe automatiquement le chemin `/rituel` à `app/rituel.tsx`. `/verify` continue d'aller vers `app/(auth)/verify.tsx`.
- **iOS, AASA** (nginx sur l'EC2, action manuelle, fichier à préparer dans `web-fallback/apple-app-site-association`) :
  ```json
  { "applinks": { "apps": [], "details": [ {
      "appID": "Y8W4BZQGS8.com.akambi.pilotage",
      "paths": ["/verify", "/verify/*", "/rituel", "/rituel/*"] } ] } }
  ```
  Format `paths` conservé, celui utilisé aujourd'hui. Apple met l'AASA en cache via son CDN, avec jusqu'à environ 24 h de délai.
- **Android, App Links** (n'existent pas aujourd'hui) :
  - `app.json` → `android.intentFilters` : `{ action: VIEW, autoVerify: true, data: [{ scheme: https, host: pilotage.akambi.com, pathPrefix: /verify }, { …, pathPrefix: /rituel }], category: [BROWSABLE, DEFAULT] }`.
  - `web-fallback/assetlinks.json` à servir sur `/.well-known/assetlinks.json` (`application/json`), avec `package_name: com.akambi.pilotage` et **les empreintes SHA-256 de la clé de signature Play App Signing ET de la clé d'upload EAS**. Tu les trouves dans Play Console → Intégrité de l'app, et avec `eas credentials`.
  - Ainsi, `/verify` ouvrira aussi directement l'app sur Android, alors qu'aujourd'hui il passe par la page `verify.html`.
- **Page de secours web** `web-fallback/rituel.html` + `location = /rituel` dans nginx, sur le modèle de `/verify` : si le lien s'ouvre dans un navigateur, elle propose « Ouvrir dans l'app » (`pilotage://rituel`) et des liens vers les stores.

### 2.4 Bouton dans l'écran Capturer
`app/(tabs)/index.tsx`, écran `capture` : bouton secondaire « Rituel de fin de journée » sous le champ texte. Il ouvre `router.push('/rituel?src=bouton')`.

---

## 3. Écran du rituel (`app/rituel.tsx`)

Structure : `PremiumGate feature="rituel"` → `RitualScreen`, avec l'état `step: 1 | 2 | 3 | 'done'`, une barre de progression (3 segments + « 1/3 »), et une croix pour fermer (qui compte comme un abandon, voir `ritual_skipped`). Le style reprend les couleurs de `priorities.tsx` et `confirmation.tsx`. Un composant `SignalCard` est extrait de `priorities.tsx` pour l'étape 3, afin de garder un style identique.

### Étape 1 — Bilan
- Données : **`GET /rituel/bilan`** (nouvelle route API, Premium), qui renvoie :
  - `priorites` : signaux du jour **plus** tâches terminées aujourd'hui qui faisaient partie des priorités. Il faut les reconstituer, car `removeFromTodaySignaux` les retire de `signaux` : voir le modèle de données au §3.4.
  - `autres` : tâches `en_cours` « du jour », c'est-à-dire avec une `deadline` aujourd'hui ou créées aujourd'hui (heure locale), et absentes des priorités. Voir §10-Q5.
  - `terminees` : tâches terminées aujourd'hui (`dateCompletion` à la date locale du jour). Elles apparaissent cochées.
- Cocher : `PATCH /tasks/:id {statut:'complete'}`, une route existante. Décocher : `{statut:'en_cours'}`. Mise à jour optimiste, annulée en cas d'erreur. Rien n'est supprimé, et les tâches non cochées restent `en_cours`.
- « Suivant » : si des signaux existent aujourd'hui, appel de `POST /priorities/confirm {totalSignaux, completes}` (route existante), pour que la statistique de confirmation de fin de journée continue d'être alimentée. Puis passage à l'étape 2.
- « Passer » : passage à l'étape 2, sans confirmation.
- Liste vide : texte « Rien de prévu aujourd'hui » et bouton « Passer à la capture ».

### Étape 2 — Capture en rafale
- Titre « Qu'as-tu en tête ? ». Le sous-titre change toutes les 3 s parmi les 4 suggestions, avec un fondu.
- Dictée : la logique de `(tabs)/index.tsx` passe dans un hook `lib/useDictation.ts` (start/stop, bascule du mode sur l'appareil vers le réseau, erreurs), réutilisé par les deux écrans. L'écran Capturer garde exactement le même comportement.
- Champ texte avec bouton « Ajouter ». La fin de la dictée préremplit le champ sans l'envoyer, pour que l'utilisateur puisse corriger.
- Ajout : on génère un `clientTaskId` (uuid v4), on insère l'élément dans « Capturé ce soir » avec l'état `envoi…`, puis on appelle `captureTask(content, clientTaskId)`. À la réception, l'élément affiche les badges catégorie et réalisation (`ProfilBadge`). On vide le champ et on garde le focus.
- Suppression : icône poubelle. Si la tâche est déjà envoyée, on appelle `DELETE /tasks/:id` (nouvelle route). Si elle est encore en file, on la retire seulement de la file locale.
- « J'ai tout vidé » : passage à l'étape 3 (on attend au plus 3 s que la file se vide, puis on continue quand même). « Passer » : passage à l'étape 3.

### Étape 3 — Demain
- À l'entrée : `POST /rituel/demain` avec un timeout client de 15 s (`AbortController`). Indicateur de chargement « Je prépare ta journée de demain… ».
- Succès : affichage des 3 signaux renvoyés, avec la date de demain (`formatLocalDate`).
- Échec ou délai dépassé : `GET /priorities/tomorrow` affiche les priorités de demain déjà calculées, s'il y en a, avec le message « Mise à jour en cours, tu les verras à 21 h ». S'il n'y en a pas, seul le message s'affiche.
- Message de clôture : « C'est noté. Ton signal rouge t'attend demain matin. » Le bouton « Terminer » envoie `ritual_completed` et ferme l'écran (`router.back()`, ou `/(tabs)/priorities` si l'écran a été ouvert à froid).

### 3.4 Modèle de données
- **`discipline_tasks`** : pas de nouveau champ obligatoire. `source: 'rituel'` est facultatif et sert aux statistiques. La capture accepte `clientTaskId`, utilisé comme `taskId`.
- **`discipline_signaux_soir`**, élément de la date du jour : ajout de `signauxInitiaux` (copie des signaux au moment du calcul, écrite par `pilotage-soir.processUser`). `GET /rituel/bilan` s'en sert pour réafficher les priorités terminées. Pour les éléments plus anciens qui n'ont pas ce champ, le repli est `signaux` plus les tâches terminées aujourd'hui.
- **`discipline_signaux_soir`**, élément de demain : ajout de `source: 'rituel' | 'soir' | 'manuel'`.
- **`discipline_users`** : `pushTokens` (§1.3) et `tasksUpdatedAt` (ISO, mis à jour par la capture, `PATCH /tasks`, `DELETE /tasks`). Voir §3.5.

### 3.5 Interaction avec l'annonce de 21:00
Aujourd'hui `push-evening` recalcule toujours les priorités. Si le rituel les a calculées à 18:10 et que rien n'a changé depuis, un second appel à Claude coûte de l'argent et peut **produire 3 priorités différentes** de celles que l'utilisateur vient de voir.
**Proposition** : `push-evening` réutilise l'élément de demain si `source === 'rituel'` et `createdAt > user.tasksUpdatedAt`. Sinon il recalcule, comme aujourd'hui. Un utilisateur qui n'a pas fait le rituel, ou qui a capturé quelque chose après, obtient donc des priorités à jour. Voir §10-Q2.

### 3.6 API : routes nouvelles ou modifiées
| Lambda | Route | Accès | Détail |
|---|---|---|---|
| api | `GET /rituel/bilan` | Premium | §3, étape 1 |
| api | `POST /rituel/demain` | Premium | invoque `pilotage-soir {userId, dayOffset: rituelDayOffset, source:'rituel'}` et renvoie `{date, signaux}` |
| api | `GET /priorities/tomorrow` | connecté | lecture de l'élément J+1, sans appel IA |
| api | `DELETE /tasks/:taskId` | connecté | supprime la tâche, la retire des signaux du jour et de demain, met à jour `tasksUpdatedAt` |
| api | `POST /events` | connecté | liste d'événements étendue (§6) |
| api | `POST /push/register` / `unregister` | connecté | `pushTokens` + `platform` |
| capture | `POST /tasks/capture` | Premium | `clientTaskId` facultatif (uuid v4 validé) : `GetCommand` d'abord, et si la tâche existe on la renvoie sans rappeler l'IA. Sinon `PutCommand` avec `attribute_not_exists(taskId)`. Rend les nouveaux envois idempotents. `source` facultatif. Met à jour `tasksUpdatedAt`. |
| pilotage-soir | invocation | — | accepte `source`. Écrit `signauxInitiaux` et `source`. Si aucune tâche ou aucun profil, renvoie `{date, signaux: []}` au lieu de `null` |
| push-confirmation | planifiée | — | §2.1 |
| push-evening | planifiée | — | §3.5 + multi-jetons |
| push-morning, push-reminder | planifiées | — | multi-jetons seulement (le contenu ne change pas) |

`lib/api.ts` : `fetchRituelBilan`, `computeRituelDemain(signal)`, `fetchPrioritiesTomorrow`, `deleteTask`, `captureTask(content, clientTaskId?, source?)`, `logEvent` avec les nouveaux types.

---

## 4. Réglages
- `settings.tsx:492` : le libellé devient **« Rituel de fin de journée »**, et le texte d'aide sous le téléphone devient « Si renseigné, le rituel du soir arrive par SMS plutôt que par notification ».
- Mêmes champs serveur (`heureNotifConfirmation`, `notifConfirmationActive`) : **les préférences existantes sont conservées sans migration**. 18:00 reste la valeur par défaut. Les autres rappels ne changent pas.

## 5. Accès
- App : `PremiumGate` avec une nouvelle feature `rituel` (icône 🌙, « Le rituel de fin de journée est réservé à Premium », bouton « Découvrir Premium » qui ouvre le paywall existant). Le bouton de l'écran Capturer est déjà derrière la barrière de la capture.
- Un lien universel ou une notification ouverts par un utilisateur non Premium affichent cette barrière. Rien n'est appelé côté serveur.
- Serveur : `requirePremium` sur `/rituel/*`. La capture est déjà protégée. La notification ne part qu'aux utilisateurs Premium, avec le filtre `isPremium` existant.

## 6. Mesure
Une ligne JSON par événement, au format existant `{ type:'analytics', event, userId, ts, origin, … }`.
| Événement | Émis par | Propriétés |
|---|---|---|
| `ritual_notification_sent` | push-confirmation (serveur) | `channel: push|sms`, `platforms`, `heure` |
| `ritual_opened` | app → `/events` | `source: notification|sms|bouton` (`sms` = lien `?src=sms`, `notification` = tap) |
| `ritual_step_completed` | app | `step: 1|2|3` |
| `ritual_skipped` | app | `step: 1|2|3` (« Passer » ou croix) |
| `ritual_completed` | app | `tasks_captured_count`, `tasks_completed_count`, `duree_s` |
| `tasks_captured_count` / `tasks_completed_count` | app, à la fin ou à l'abandon | `count` |

`/events` valide `step` (1 à 3), `source` (liste fermée) et les compteurs (entiers de 0 à 100). `docs/` contiendra 3 requêtes Logs Insights : entonnoir notification → ouverture → fin ; taux d'adoption sur 7 jours ; rétention à 7 et 30 jours des utilisateurs du rituel comparée aux autres, à partir de la date de leurs dernières captures.

## 7. Cas limites
| Cas | Comportement |
|---|---|
| Aucune priorité ni tâche du jour | Étape 1 : « Rien de prévu aujourd'hui » + « Passer à la capture ». La notification est quand même envoyée (§10-Q3) |
| Réseau coupé pendant la capture | File `AsyncStorage` `rituel_capture_queue` `[{clientTaskId, content, createdAt}]`. Indicateur « hors ligne · en attente » sur l'entrée et bandeau « N tâches seront envoyées dès que possible ». Nouvel envoi : à chaque ajout, au retour au premier plan (`AppState`), toutes les 10 s pendant que l'écran est ouvert, et au démarrage de l'app (hook global `useCaptureQueue` dans `_layout`). Grâce à `clientTaskId`, il n'y a pas de doublon. Une erreur 4xx autre que 402 retire l'élément et affiche une erreur. Une erreur 402 fait disparaître la file avec un message Premium |
| Recalcul en échec ou plus de 15 s | Priorités de demain existantes + « Mise à jour en cours, tu les verras à 21 h ». Le Lambda continue côté serveur (timeout de 30 s), et l'annonce de 21:00 recalcule si besoin (§3.5) |
| Rituel ouvert après 21:00 | Fonctionne normalement et recalcule demain. L'annonce de 21:00 est déjà partie, ce qui est accepté |
| Rituel ouvert après minuit (00:00–03:59) | **Proposition** : la « journée du rituel » est la veille. L'étape 1 montre la veille et l'étape 3 calcule le jour civil courant. Repère : `dayOffset = heureLocale < 4 ? 0 : 1` côté serveur. Voir §10-Q6 |
| Fuseau horaire | Toutes les dates sont calculées côté serveur avec `user.timezone` (`getLocalDateString`), comme aujourd'hui. Le fuseau est mis à jour à chaque enregistrement du jeton push |
| Tâche capturée puis supprimée alors qu'elle était déjà dans les signaux de demain | `DELETE` la retire de l'élément J+1 |
| Décocher une priorité terminée | Elle repasse `en_cours`. `reconduire` effacé au passage à `complete` n'est pas restauré (comportement actuel de `PATCH`) |
| Deux appareils | Rituel reçu sur les deux (multi-jetons). Les données sont côté serveur, donc cohérentes. Seule la file hors ligne est propre à chaque appareil |
| Notification tapée sans session | Lien mémorisé, connexion, puis ouverture du rituel |
| Abonnement expiré pendant le rituel | Le 402 ouvre le paywall (`setPremiumRequiredHandler` existant). Les tâches en file sont conservées |

---

## 7 bis. Build Android : R8 et abonnements
- `npx expo install expo-build-properties` (~1.0.10), puis dans `plugins` :
  `["expo-build-properties", { "android": { "enableMinifyInReleaseBuilds": true, "enableShrinkResourcesInReleaseBuilds": true } }]`.
  **Vérifié dans les types du plugin SDK 54 : `enableProguardInReleaseBuilds` n'existe plus, l'option s'appelle `enableMinifyInReleaseBuilds`** (même effet : R8 en release).
- **Règles ProGuard** : `react-native-purchases` (purchases-android), `expo-notifications`, les modules Expo et Firebase Messaging fournissent leurs propres règles (*consumer rules*). `expo-speech-recognition` passe par l'API Expo Modules, elle aussi couverte. **A priori, aucune règle supplémentaire n'est nécessaire.** Je n'ajoute `extraProguardRules` que si le test R8 casse quelque chose, avec un `-keep` ciblé, par exemple `-keep class com.revenuecat.purchases.** { *; }`, plutôt que des règles larges qui annulent l'intérêt de R8.
- `eas.json` → `build.production.android.buildArtifactPaths: ["android/app/build/outputs/mapping/release/mapping.txt"]`, pour récupérer le fichier de mapping à téléverser dans Play Console et désobfusquer les crashs.
- `com.google.android.gms.permission.AD_ID` : **déjà présent** dans `blockedPermissions` (modification non commitée de `mobile/app.json`).
- Clé RevenueCat Android : **déjà lue** depuis `process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` (`lib/purchases.ts:16`). Sans cette variable, `configurePurchases` renvoie `false` et le paywall reste inactif. Tu la crées dans EAS (`eas env:create --environment production --name EXPO_PUBLIC_REVENUECAT_ANDROID_KEY …`).
- Le parcours complet avec R8 est ajouté à la checklist (§9).

---

## 8. Livraison
- `mobile/app.json` et `mobile/package.json` passent en `1.3.0`. `buildNumber` et `versionCode` sont gérés par EAS (`appVersionSource: remote`, `autoIncrement: true`, déjà en place).
- **Nouveau build natif obligatoire** : `googleServicesFile`, `intentFilters`, `expo-build-properties`. Jamais de `expo prebuild --clean`. EAS génère `android/` et `ios/` lui-même. En local, `npx expo run:android` suffit : il relance un prebuild sans `--clean`.
- Lambdas à redéployer : `discipline-api`, `discipline-capture`, `discipline-pilotage-soir`, `discipline-push-confirmation`, `discipline-push-evening`, `discipline-push-morning`, `discipline-push-reminder`. Pour chacune :
  1. `zip` du dossier (même convention que `discipline-*-deploy.zip`), puis `aws lambda update-function-code`, puis `aws lambda wait function-updated` ;
  2. `aws lambda get-function --query 'Configuration.LastModified'` : date postérieure au déploiement ;
  3. `curl -s "$(aws lambda get-function --query Code.Location --output text)" -o /tmp/x.zip && unzip -p /tmp/x.zip index.js | grep -c "<chaîne témoin>"`. Chaînes témoins : `rituel/bilan` (api), `clientTaskId` (capture), `signauxInitiaux` (pilotage-soir), `Ton rituel de fin de journée` (push-confirmation), `source === 'rituel'` (push-evening), `tokensOf` (morning, reminder).
  Ordre : pilotage-soir → capture → api → push-* (les routes existent avant que l'app ne les appelle, et les anciennes versions de l'app continuent de fonctionner).
- Préparé, **non lancé** : `cd mobile && eas build --platform all --profile production`.
- Tests automatisés (jest, `tests/`) : `rituel-api.test.js` (bilan avec et sans `signauxInitiaux`, demain, DELETE, Premium 402), `capture-idempotence.test.js`, `push-confirmation.test.js` (texte, `data.screen`, envoi sans signaux, SMS avec lien `/rituel`, non Premium exclu), `push-evening-reuse.test.js` (§3.5), `push-tokens.test.js` (multi-jetons, DeviceNotRegistered), et `premium.test.js` toujours vert (les copies restent identiques).

## 9. Checklist de tests manuels (iOS et Android)
- [ ] Android : demande de permission notifications affichée au premier lancement (Android 13+). Canal « Rappels » visible dans les réglages système
- [ ] DynamoDB : `pushTokens` contient un jeton iOS et un jeton Android. Le jeton iOS n'est pas écrasé
- [ ] Heure du rituel réglée à +10 min : notification « Ton rituel de fin de journée » reçue sur iOS **et** Android. Tickets et receipts `ok` (`scripts/expo-receipts.js`)
- [ ] App **fermée** (tuée) : le tap ouvre directement le rituel, après le splash, sans passer par un autre onglet. Même chose avec l'app en arrière-plan
- [ ] Les autres taps (21 h → Priorités, 12 h → check-in) fonctionnent toujours, y compris app fermée
- [ ] SMS : le lien `https://pilotage.akambi.com/rituel?src=sms` ouvre l'app sur le rituel (iOS via Messages, Android via Messages)
- [ ] Le même lien dans un navigateur sans l'app installée affiche la page de secours `rituel.html`
- [ ] `/verify` (magic link) fonctionne toujours sur iOS. Sur Android, il ouvre maintenant directement l'app
- [ ] Bouton « Rituel de fin de journée » dans Capturer, et `ritual_opened source=bouton` dans les logs
- [ ] Étape 1 : priorité déjà terminée affichée cochée. Cocher ou décocher se répercute dans l'onglet Tâches. Journée vide : « Rien de prévu aujourd'hui »
- [ ] Étape 2 : 5 tâches enchaînées (dictée + clavier), badges affichés, suppression d'une tâche qui disparaît de l'onglet Tâches
- [ ] Étape 2 **en mode avion** : 2 tâches marquées « en attente », réseau rétabli, envoyées une seule fois (pas de doublon)
- [ ] Étape 2 hors ligne, app tuée puis rouverte en ligne : tâches envoyées au démarrage
- [ ] Étape 3 : chargement, puis 3 priorités de demain qui intègrent une tâche capturée. Message de clôture et « Terminer »
- [ ] Étape 3 en mode avion (ou délai > 15 s) : message « Mise à jour en cours, tu les verras à 21 h »
- [ ] À 21:00 : l'annonce présente les priorités à jour, les mêmes que celles du rituel si rien n'a changé
- [ ] Rituel lancé après 21:00 : fonctionne et recalcule demain
- [ ] Compte non Premium : la notification et le lien ouvrent l'écran Premium. Aucune notification n'est reçue à 18:00
- [ ] Réglages : libellé « Rituel de fin de journée ». Heure et activation existantes conservées après la mise à jour
- [ ] **Android release avec R8** : connexion (magic link + code démo), dictée (mode appareil et mode réseau), notifications (réception + taps), paywall (offres affichées), **achat test** (testeur de licence Play), restauration, rituel complet. Aucun crash dans Play Console. `mapping.txt` présent dans les artefacts EAS

## 10. Points à valider
1. **Multi-appareils (`pushTokens`)** : à inclure dans la 1.3.0 ? *Recommandé, sinon ton Android écrasera ton iPhone.* Cela touche les 4 Lambdas push.
2. **Réutilisation des priorités du rituel à 21:00** (§3.5) : d'accord ? *Recommandé : cohérence et une passe Claude de moins.*
3. **Envoyer le rituel même sans priorités du jour** (aujourd'hui l'envoi est sauté) ? *Recommandé : oui.*
4. **SMS** : il remplace le push, comme aujourd'hui, ou on envoie les deux ? *Recommandé : garder « à la place ».*
5. **« Autres tâches en cours du jour »** = deadline aujourd'hui ou créées aujourd'hui ? Autre possibilité : toutes les tâches en cours, ce qui peut faire une longue liste.
6. **Rituel après minuit** : la journée bascule à 04:00 ?
7. **`google-services.json`** : versionné dans le repo (clé client, pratique courante) ou fichier secret EAS (`GOOGLE_SERVICES_JSON`) ?
8. Retirer `/confirm` et la table `discipline_confirm_tokens` en 1.4 ?

## 11. À faire toi-même
1. Firebase : projet, app Android `com.akambi.pilotage`, `google-services.json` (§1.2).
2. Clé de compte de service FCM V1, téléversée avec `eas credentials` (§1.2).
3. `eas env:create … EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` (production).
4. Empreintes SHA-256 (Play App Signing + clé d'upload) pour `assetlinks.json`.
5. EC2 nginx : déposer le nouvel AASA, `assetlinks.json` et `rituel.html`, ajouter `location = /rituel` et `location = /.well-known/assetlinks.json` (`default_type application/json`), puis `nginx -t && reload`.
6. Lancer `eas build --platform all --profile production`, puis soumettre.
7. Play Console : téléverser `mapping.txt` (si EAS Submit ne le fait pas) et configurer un testeur de licence pour l'achat test.
8. **Avant de commencer** : la branche `release/1.2.0` contient des modifications non commitées (auth, app.json, écrans, tests). Faut-il les commiter en 1.2.x avant que je crée `release/1.3.0` ?

---

## 12. Mise en œuvre (2026-11-21)

### Déploiement progressif : `RITUEL_ENABLED`
`discipline-push-confirmation` lit la variable d'environnement `RITUEL_ENABLED`. **Elle n'est pas activée** : à 18:00, les utilisateurs reçoivent toujours l'ancienne confirmation, qui part désormais sur chaque appareil enregistré. Sinon, les utilisateurs de l'app 1.2 recevraient une notification qui ouvre un écran absent de leur version, et le lien SMS `/rituel` répondrait 404 tant que nginx n'est pas à jour.
À activer quand la 1.3.0 est publiée et que nginx est à jour (§11) :
```bash
node scripts/lambda-env-merge.js   # ou, la fonction n'ayant aucune autre variable :
aws lambda update-function-configuration --region us-east-1 --function-name discipline-push-confirmation --environment 'Variables={RITUEL_ENABLED=true}'
```

### Lambdas déployées (vérifiées)
| Lambda | LastModified (UTC) | Chaîne témoin dans le zip servi par AWS |
|---|---|---|
| discipline-pilotage-soir | 2026-11-21 17:09:56 | `signauxInitiaux` |
| discipline-capture | 2026-11-21 17:10:13 | `clientTaskId` |
| discipline-api | 2026-11-21 17:10:35 | `rituel/bilan` |
| discipline-push-morning | 2026-11-21 17:10:53 | `tokensOf` (push-tokens.js) |
| discipline-push-reminder | 2026-11-21 17:11:11 | `messagesFor` |
| discipline-push-evening | 2026-11-21 17:11:31 | `source !== 'rituel'` |
| discipline-push-confirmation | 2026-11-21 17:11:51 | `Ton rituel de fin de journée` |

Vérification : `aws lambda get-function` (LastModified postérieur au début du déploiement, 17:09:44), puis téléchargement de `Code.Location` et `unzip -p … | grep`.

### Fichiers
- Backend : `lambdas/{api,capture,pilotage-soir,push-*}/index.js`, `lambdas/push-*/push-tokens.js` (nouveau, copie identique ×4).
- Mobile : `app/rituel.tsx` (nouveau), `app/_layout.tsx`, `app/(tabs)/_layout.tsx`, `app/(tabs)/index.tsx`, `app/(tabs)/priorities.tsx`, `app/(tabs)/settings.tsx`, `components/SignalCard.tsx` (nouveau), `components/PremiumGate.tsx`, `lib/{push,notificationRouting,captureQueue,useDictation}.ts` (nouveaux), `lib/api.ts`, `lib/auth.tsx`, `lib/labels.ts`, `app.json`, `eas.json`, `package.json`.
- Web : `web-fallback/rituel.html`, `web-fallback/.well-known/apple-app-site-association`, `web-fallback/.well-known/assetlinks.json` (empreintes à remplir).
- Outils : `scripts/expo-receipts.js` (`node scripts/expo-receipts.js --hours=24`).
- Tests : `tests/rituel.test.js` (27 tests), `tests/delete-account.test.js` adapté. `tests/capture.test.js` et `tests/pilotage.test.js` étaient **déjà corrompus dans le dépôt** (texte dupliqué, erreur de syntaxe) et ne sont pas exécutés. À réparer à part.

### Build (préparé, non lancé)
```bash
cd mobile && eas build --platform all --profile production
```
Il échouera tant que `mobile/google-services.json` est absent (§1.2).

### Requêtes CloudWatch Logs Insights
Groupes : `/aws/lambda/discipline-api` + `/aws/lambda/discipline-push-confirmation`.
```
# Entonnoir quotidien notification → ouverture → fin
fields @timestamp, event, userId
| filter type = 'analytics' and event in ['ritual_notification_sent','ritual_opened','ritual_completed']
| stats count_distinct(userId) as users by event, datefloor(@timestamp, 1d) as jour
| sort jour desc

# Sources d'ouverture et abandons par étape
fields event, source, step
| filter type = 'analytics' and event in ['ritual_opened','ritual_skipped','ritual_step_completed']
| stats count(*) by event, source, step

# Adoption sur 7 jours, avec tâches capturées et terminées
fields userId, tasks_captured_count, tasks_completed_count, duree_s
| filter type = 'analytics' and event = 'ritual_completed'
| stats count(*) as rituels, avg(tasks_captured_count) as captures_moy, avg(tasks_completed_count) as terminees_moy, avg(duree_s) as duree_moy by userId
```
Rétention : comparer, pour les utilisateurs présents dans la 3e requête, la dernière capture (`discipline_tasks.createdAt`) à J+7 et J+30 avec celle des autres utilisateurs Premium.
