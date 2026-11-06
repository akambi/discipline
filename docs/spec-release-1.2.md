# Spec — RedSignal 1.2.0

Statut : **validée le 2026-11-06**. Lots 1 à 4 livrés (build non lancé).
Date : 2026-11-06

Périmètre : conformité App Store (lot 1), affichage des réalisations (lot 2),
abonnement RevenueCat avec essai 7 jours (lot 3), build 1.2.0 (lot 4).

---

## 0. État des lieux (exploration du code)

### App mobile (`mobile/`)
- Expo SDK 54, expo-router 6, **workflow managé** : pas de dossiers `ios/` ni
  `android/`. EAS les génère au build. **Aucun prebuild local n'est nécessaire**
  pour cette release (`react-native-purchases` n'a pas besoin de config plugin).
- `expo-dev-client` est déjà installé : RevenueCat ne fonctionne pas dans Expo Go,
  les tests se feront sur un build de développement ou sur TestFlight.
- Session : `lib/auth.tsx` stocke `auth_user` + `jwt_token` dans AsyncStorage
  (JWT 30 jours). `app/index.tsx` redirige vers `(tabs)` ou `(auth)`.
- **Un bouton « Déconnexion » existe déjà** (`settings.tsx:229`, avec
  confirmation et retour à `(auth)`). En revanche, le token push n'est pas
  effacé côté serveur : un téléphone déconnecté continue de recevoir les rappels.
- Les réalisations correspondent techniquement aux « profils »
  (`discipline_profils`, `profilId` = slug du nom, ex. `achat_maison`). Les
  tâches et les signaux référencent la réalisation par `profilLie` = `profilId`.
  On affiche aujourd'hui ce slug brut dans `tasks.tsx:99`,
  `priorities.tsx:92` et `(tabs)/index.tsx:90` ; `SignalCheckIn.tsx:65` le
  « prettifie » (`achat_maison` → « Achat maison »).
- Onboarding : `welcome` → `objectifs` (création des réalisations, **bouton
  « passer » possible**, `objectifs.tsx:73`) → `suggestions` → `(tabs)`.
- `app.json` : `ITSAppUsesNonExemptEncryption: false` **déjà présent**.
  Android : `RECORD_AUDIO` seulement (pas de texte de permission sur Android).
  `NSPhotoLibraryUsageDescription` est déclarée, mais aucun code n'utilise
  la photothèque.

### Backend (us-east-1)
| Lambda | Rôle | Concernée par |
|---|---|---|
| `discipline-auth` | magic link + verify | Lot 1 (démo) |
| `discipline-api` | tâches, priorités, profils, réglages | Lots 1 et 3 |
| `discipline-capture` | capture + IA (Claude) | Lot 3 (gating) |
| `discipline-pilotage-soir` | calcul IA des priorités | Lot 3 (gating) |
| `discipline-push-morning` / `-evening` / `-reminder` / `-confirmation` | rappels push (+ SMS via SNS dans `-confirmation`) | Lot 3 (gating) |
| **nouvelle** `discipline-revenuecat-webhook` | webhook RevenueCat | Lot 3 |

- **J'ai vérifié que le code déployé est identique au code local pour les
  8 Lambdas** (les modifications non commitées de `api` et `pilotage-soir` sont
  déjà en production).
- **EventBridge : il n'existe aucun schedule par utilisateur.** Ce sont
  4 règles globales `rate(15 minutes)` qui scannent `discipline_users`. La règle
  `discipline-pilotage-soir` est désactivée : c'est `push-evening` qui invoque
  `pilotage-soir` utilisateur par utilisateur. Conséquence : supprimer la ligne
  `discipline_users` suffit à arrêter tous les rappels d'un utilisateur. Il n'y a
  aucun schedule à supprimer.
- `coaching-sms-sender` (bilans hebdo et mensuel) appartient à l'autre produit
  (`coaching-immo-users`) : **hors périmètre**. Le « SMS optionnel du soir » de
  RedSignal est celui de `discipline-push-confirmation` (via SNS).
- Rôle `discipline-lambda-role` : il a déjà Get, Put, Update, Delete, Query, Scan
  et BatchWrite sur toutes les tables `discipline_*`. `discipline-capture` a
  son propre rôle, avec AmazonDynamoDBFullAccess.
- Le skill Alexa (utilisateur unique `DISCIPLINE_USER_ID`) est **hors périmètre**.
- Les tests jest existants (`tests/`) **échouent déjà au parsing** (2 suites
  sur 2). Les nouveaux tests seront écrits dans des suites séparées, qui
  passeront de façon autonome.

---

## 1. Modèle de données

Aucune nouvelle table. Les champs ci-dessous sont ajoutés à `discipline_users` :
la table est sans schéma, donc aucune migration n'est nécessaire.

```
discipline_users
  ...champs existants...
  abonnement: {                 // écrit uniquement par le webhook / la sync RevenueCat
    status:       'trial' | 'active' | 'cancelled' | 'billing_issue' | 'expired'
    productId:    string        // redsignal_premium_monthly | redsignal_premium_annual
    expiresAt:    string ISO    // fin de la période en cours (fin d'essai si trial)
    isTrial:      boolean
    store:        'APP_STORE' | 'PLAY_STORE' | ...
    environment:  'PRODUCTION' | 'SANDBOX'
    lastEventId:  string        // idempotence
    lastEventAt:  number (ms)   // ordre des événements : on ignore un événement plus ancien
    updatedAt:    string ISO
  }
  complimentary:      boolean   // accès premium offert (testeurs bêta), écrit par script CLI
```

`discipline_magic_tokens` : un item technique `{ token: 'demo_lockout', kind:
'demo_lockout', failures, ttl }` compte les échecs du code de démo.
`/auth/verify` refuse tout item qui porte un champ `kind`.

**Règle premium côté serveur** (fonction `isPremium(user)` dupliquée dans
chaque Lambda, comme `expo-push.js` aujourd'hui) :
```
complimentary === true
OU (abonnement existe ET abonnement.status !== 'expired' ET expiresAt > maintenant)
```
`cancelled` et `billing_issue` restent premium jusqu'à `expiresAt` : c'est le
comportement attendu des stores, l'accès dure jusqu'à la fin de la période payée.

**Règle premium côté app** : entitlement RevenueCat `premium` actif **OU**
`complimentary` renvoyé par `GET /users/me`.

---

## 2. Endpoints

### 2.1 `discipline-auth`
| Méthode | Route | Changement |
|---|---|---|
| POST | `/auth/magic-link` | Si `email === REVIEW_EMAIL` (comparaison insensible à la casse) : **aucun email envoyé**, réponse `200 { success: true, mode: 'code' }`. Sinon le comportement est strictement inchangé (`mode: 'link'` ajouté à la réponse). |
| POST | `/auth/code` *(nouvelle)* | Corps `{ email, code }`. Refusé (401) si `email !== REVIEW_EMAIL` ou si `REVIEW_EMAIL`/`REVIEW_CODE` ne sont pas définis. Comparaison à temps constant (`crypto.timingSafeEqual`). En cas de succès : même réponse que `/auth/verify` (find-or-create de l'utilisateur, JWT, `isNew`). |

- Journalisation : chaque tentative produit une ligne JSON
  `{"type":"demo_login","result":"success"|"failure","email":…,"userId":…,"ts":…}`.
- Anti brute-force : après 10 échecs en moins d'une heure, `/auth/code` renvoie
  429 pendant une heure. Le compteur est stocké dans `discipline_magic_tokens`
  (clé `demo_lockout`), car l'utilisateur de démo n'existe pas encore avant sa
  première connexion. Il est remis à zéro à la réussite. `REVIEW_CODE` doit faire au moins 8 caractères :
  la Lambda refuse de fonctionner avec un code plus court.
- Le compte de démo **n'a aucun privilège** : ni `complimentary`, ni
  contournement du paywall.

### 2.2 `discipline-api`
| Méthode | Route | Description |
|---|---|---|
| DELETE | `/users/me` *(nouvelle)* | Suppression complète du compte (voir 2.2.1). |
| POST | `/push/unregister` *(nouvelle)* | `REMOVE expoPushToken` sur l'utilisateur. Appelée à la déconnexion. |
| GET | `/users/me` | Ajoute `premium: { actif, source: 'store'|'complimentary'|null, status, expiresAt, isTrial }` (vue serveur). |
| POST | `/subscription/sync` *(nouvelle)* | Appelle l'API REST RevenueCat `GET /v1/subscribers/{userId}` (clé secrète en variable d'env) et met à jour `abonnement`. Appelée par l'app juste après un achat ou une restauration, pour ne pas dépendre du délai du webhook. |
| POST | `/events` *(nouvelle)* | Événements analytiques côté client. Noms acceptés : `paywall_viewed`, `restore`. Écrit une ligne de log JSON structurée (voir §6). |
| POST | `/priorities/recalculate`, `/profils/:id/suggestions` | **402 `{ error, code: 'premium_required' }`** si `!isPremium` (appels IA). |
| POST | `/push/register` | Ajout de `ConditionExpression: attribute_exists(userId)` : un JWT encore valide après la suppression du compte ne doit pas recréer une ligne fantôme. |

#### 2.2.1 Suppression de compte — `DELETE /users/me`
Ordre des opérations (la ligne utilisateur est supprimée **en dernier**, ce qui
permet de relancer l'appel en cas d'échec partiel) :
1. `discipline_tasks` : Query par `userId`, puis BatchWrite delete (par lots de 25, avec retry des `UnprocessedItems`).
2. `discipline_profils` : idem.
3. `discipline_signaux_soir` : idem.
4. `discipline_task_suggestions` : idem.
5. `discipline_confirm_tokens` : Scan filtré sur `userId` (table petite, avec TTL), puis delete.
6. `discipline_magic_tokens` : Scan filtré sur `email`, puis delete.
7. RevenueCat : `DELETE /v1/subscribers/{userId}` (effacement RGPD des
   données chez RevenueCat ; cela **n'annule pas** l'abonnement store). Un
   échec est journalisé mais ne bloque pas la suppression.
8. `discipline_users` : delete de la ligne. Elle contient le téléphone, le
   token push, les préférences, `abonnement` et `complimentary`.
9. Log `{"type":"account_deleted","userId":…}` (sans l'email).

- EventBridge : rien à supprimer (règles globales, voir §0).
- Réponse : `200 { success: true, deleted: { tasks: n, profils: n, ... } }`.
- Idempotence : un second appel renvoie 200 avec des compteurs à 0.
- Les logs CloudWatch existants (contenant le userId) ne sont pas purgés : ils
  expirent selon la rétention du groupe de logs. À indiquer dans la politique de
  confidentialité.

### 2.3 `discipline-capture`
- `POST /tasks/capture` : **402 `premium_required`** si `!isPremium` (GetItem
  sur `discipline_users` avant l'appel à Claude).

### 2.4 Rappels et IA planifiés — on ignore les non-premium
- `push-morning`, `push-reminder` : `continue` si `!isPremium(user)`, dans la boucle existante.
- `push-evening` : `continue` **avant** l'invocation de `pilotage-soir` (on
  économise l'appel IA et le push).
- `push-confirmation` : on ignore à la fois le push **et le SMS**.
- `pilotage-soir` : dans `processUser`, on lit l'utilisateur et on renvoie `null`
  si `!isPremium`. Cela couvre aussi l'invocation à la demande par l'API.
- Log de synthèse par exécution : `{"type":"skip_non_premium","lambda":…,"count":n}`.

### 2.5 Nouvelle Lambda `discipline-revenuecat-webhook`
- Function URL (`AuthType NONE`) : RevenueCat ne sait pas signer en IAM.
  Authentification par l'en-tête `Authorization`, comparé à temps constant avec
  la variable d'env `REVENUECAT_WEBHOOK_AUTH`. Sinon 401.
- Rôle : `discipline-lambda-role` (accès DynamoDB déjà présent).
- `app_user_id` = `userId` interne. On ignore (200, log) les identifiants
  `$RCAnonymousID:*` et les userId inconnus (UpdateCommand avec
  `ConditionExpression attribute_exists(userId)`).
- Ordre et idempotence : on ignore un événement si `event.id === lastEventId`
  ou si `event_timestamp_ms < lastEventAt`.
- Correspondance des événements :

| Événement RC | status | isTrial | Événement analytique |
|---|---|---|---|
| `INITIAL_PURCHASE`, `period_type=TRIAL` | trial | true | `trial_started` |
| `INITIAL_PURCHASE`, sinon | active | false | `purchase_completed` |
| `RENEWAL` (y compris conversion d'un essai) | active | false | `purchase_completed` (avec `renewal: true`, `from_trial`) |
| `PRODUCT_CHANGE` | inchangé | — | — (le productId sera mis à jour au RENEWAL) |
| `CANCELLATION` | cancelled | inchangé | `subscription_cancelled` |
| `UNCANCELLATION` | trial/active selon `period_type` | | — |
| `BILLING_ISSUE` | billing_issue | | — |
| `EXPIRATION` | expired | false | `expired` |
| `TEST` | — | — | log seulement |

- On accepte `environment = SANDBOX` : le reviewer Apple achète en sandbox,
  même sur le build de production.

---

## 3. Écrans (app)

### 3.1 Connexion — `(auth)/index.tsx`
- Si la réponse de `/auth/magic-link` contient `mode: 'code'`, on affiche un
  champ « Code » et un bouton « Se connecter » au lieu de l'écran « Vérifie ta
  boîte mail ». En cas de succès : `signIn` puis la même redirection que
  `verify.tsx`.
- Après chaque `signIn` (magic link ou code) et au démarrage si une session
  existe : `Purchases.logIn(userId)`.

### 3.2 Réglages — `(tabs)/settings.tsx`
Ordre des sections : Profil · **Mon abonnement** · Réalisations · Notifications · Système · **Se déconnecter** · **Supprimer mon compte**.

- **Mon abonnement**
  - Essai : « Essai gratuit — se termine le {date} ».
  - Actif et renouvelé : « Actif — renouvellement le {date} ».
  - Annulé : « Annulé — accès jusqu'au {date} ».
  - Problème de paiement : « Problème de paiement — mets à jour ton moyen de paiement ».
  - Expiré : « Expiré depuis le {date} ».
  - Aucun abonnement : « Aucun abonnement » + bouton « Découvrir Premium » (paywall).
  - Accès offert (complimentary) : « Accès offert (bêta) ».
  - Boutons « Gérer / annuler mon abonnement » (`Purchases.showManageSubscriptions()`, avec repli `Linking.openURL` vers
    `https://apps.apple.com/account/subscriptions` ou
    `https://play.google.com/store/account/subscriptions`) et « Restaurer mes
    achats ».
  - Source de vérité : `Purchases.getCustomerInfo()` (entitlement `premium` :
    `periodType`, `expirationDate`, `willRenew`, `billingIssueDetectedAt`).
- **Se déconnecter** : on renomme le bouton existant. Après confirmation :
  `POST /push/unregister` (erreur ignorée), `Purchases.logOut()` (erreur ignorée
  si l'utilisateur est anonyme), puis `signOut()` et `router.replace('/(auth)/')`.
- **Supprimer mon compte** (en bas, texte rouge discret) :
  1. Si l'entitlement `premium` est actif **et** `willRenew === true` (abonnement
     store en cours, hors complimentary) : alerte « Ton abonnement ne sera pas
     annulé automatiquement. Annule-le dans les réglages {Apple|Google} pour ne
     plus être facturé. » avec les boutons [Gérer mon abonnement] [Continuer]
     [Annuler].
  2. Confirmation 1 : « Supprimer ton compte ? Toutes tes tâches, réalisations
     et préférences seront définitivement effacées. » [Annuler] [Continuer].
  3. Confirmation 2 : « Action irréversible. Confirmer la suppression ? »
     [Annuler] [Supprimer définitivement] (style `destructive`).
  4. `DELETE /users/me` avec indicateur de chargement, puis la même séquence
     que « Se déconnecter » (sans `/push/unregister`, la ligne n'existe plus),
     et une alerte « Ton compte a été supprimé ».
  5. En cas d'erreur réseau : message, la session est conservée et l'utilisateur
     peut réessayer.

### 3.3 Paywall — nouvel écran `app/paywall.tsx` (modal)
- Données : `Purchases.getOfferings()` → `current`, packages `$rc_monthly` et
  `$rc_annual`. **Aucun prix n'est codé en dur** : on utilise `product.priceString`.
- Carte annuelle (pré-sélectionnée) : badge « Recommandé » et « Économise
  X % ». Calcul : `1 − prixAnnuel / (12 × prixMensuel)` à partir de
  `product.price`, arrondi à l'entier inférieur. Avec les prix prévus : 44 %.
  Le badge est masqué si le calcul n'est pas possible.
- Texte exigé par la règle Apple 3.1.2, généré à partir des données du store :
  - Utilisateur éligible à l'essai : « 7 jours gratuits, puis {priceString} par
    {an|mois}. Renouvellement automatique, annulable à tout moment. » La durée
    vient de `introPrice` (iOS) ou de la `freePhase` de l'option par défaut
    (Android).
  - Non éligible (essai déjà utilisé : `checkTrialOrIntroductoryPriceEligibility`
    sur iOS, absence de `freePhase` sur Android) : « {priceString} par {an|mois}.
    Renouvellement automatique, annulable à tout moment. » Bouton « S'abonner »
    au lieu de « Commencer l'essai gratuit ».
- Mention sous le bouton : « Le paiement est débité sur ton compte {Apple|Google}
  à la fin de l'essai. L'abonnement se renouvelle automatiquement sauf annulation
  au moins 24 h avant la fin de la période en cours. »
- Bouton « Restaurer mes achats ». Liens « Conditions d'utilisation » (EULA
  Apple standard) et « Politique de confidentialité » (voir question Q1).
- Bouton ✕ : ferme le paywall. L'utilisateur arrive dans `(tabs)` en mode limité (§3.4).
- Achat : `Purchases.purchasePackage`. Si l'achat est annulé par l'utilisateur,
  aucune erreur n'est affichée. En cas de succès : `POST /subscription/sync`,
  fermeture, puis l'utilisateur arrive sur « Capturer ».
- Restauration : `Purchases.restorePurchases()`. Si un entitlement est trouvé,
  sync et fermeture ; sinon « Aucun achat à restaurer ». Événement `restore`.
- Événement `paywall_viewed` à chaque ouverture, avec `source` :
  `onboarding`, `launch`, `locked_feature` ou `settings`.
- Erreurs : offerings indisponibles (réseau, store mal configuré) → message
  « Offres indisponibles, réessaie plus tard » + bouton Réessayer + ✕. Jamais
  d'écran vide.

### 3.4 Gating et mode limité
- Nouveau contexte `lib/premium.tsx` : `isPremium`, `customerInfo`, `refresh()`.
  Il écoute `Purchases.addCustomerInfoUpdateListener` et fusionne
  `complimentary` venu de `/users/me`.
- Quand le paywall s'affiche automatiquement :
  - **Nouvel utilisateur** : à la fin de l'onboarding, après la création réussie
    d'au moins une réalisation (`objectifs.tsx`, après les suggestions). Si
    l'utilisateur passe l'onboarding sans créer de réalisation, il n'y a pas de
    paywall automatique à ce moment-là. Le paywall s'affichera lors de la création
    de la première réalisation depuis les Réglages, ou lors de l'accès à une
    fonction verrouillée.
  - **Utilisateur existant non premium** (y compris les utilisateurs actuels qui
    passent en 1.2) : au maximum une fois par lancement de l'app, s'il a au moins
    une réalisation.
- Fonctions sans premium :
  - **Autorisé** : connexion, consultation des tâches (liste et recherche),
    cocher/décocher une tâche (aucun coût serveur), voir ses réalisations et ses
    réglages, se déconnecter, supprimer son compte, ouvrir le paywall.
  - **Verrouillé** :
    - Onglet « Capturer » : remplacé par un écran « Fonction Premium » avec un
      bouton vers le paywall.
    - Onglet « Priorités » : même écran verrouillé.
    - Section Notifications des Réglages : en lecture seule, avec la mention
      « Les rappels sont réservés à Premium ».
    - Génération de suggestions, recalcul des priorités, création de réalisation
      depuis les Réglages (qui déclenche des suggestions par IA) : ouvrent le
      paywall.
- Le serveur applique les mêmes règles (402, voir §2). Si l'app reçoit un 402,
  elle ouvre le paywall. On se protège ainsi contre un client modifié ou un état
  local obsolète.

### 3.5 Étiquettes de réalisation (lot 2)
- Nouveau hook `lib/profils.tsx` : `useProfilNames()` charge `fetchProfils()`
  une fois, le met en cache dans un contexte et le rafraîchit au focus des
  écrans et après création ou suppression d'une réalisation. Il expose
  `getProfilName(profilId) → string | null`.
- Affichage : le `nom` de la réalisation, sur une seule ligne
  (`numberOfLines={1}`, `ellipsizeMode="tail"`, `maxWidth` ≈ 60 % de la ligne).
  Le texte complet reste dans `accessibilityLabel`.
- Réalisation supprimée ou introuvable : **pas d'étiquette** (pas de slug, pas
  de « réalisation supprimée »). Pendant le chargement, pas d'étiquette non plus,
  pour éviter d'afficher le slug une fraction de seconde.
- Écrans concernés : `tasks.tsx:99`, `priorities.tsx:92`, le résultat de
  capture `(tabs)/index.tsx:90`. Dans `SignalCheckIn.tsx:65`, le nom remplace
  `formatProfilId` ; s'il est introuvable, on garde le texte de repli existant
  « principal ».
- La catégorie (`CATEGORY_LABELS`) n'est pas modifiée. Sur l'écran de capture,
  `result.category` est encore affiché brut (`admin`, `revenu`…) : je propose
  d'utiliser aussi `CATEGORY_LABELS`.

### 3.6 Page web `/supprimer-compte`
- `web-fallback/supprimer-compte.html` : page statique, sans JS, avec le même
  style que `verify.html`. Contenu :
  - Étapes dans l'app : Réglages → Supprimer mon compte → double confirmation.
  - Données supprimées : tâches, réalisations, priorités, suggestions,
    préférences, téléphone, tokens. Délai : immédiat.
  - Données conservées : aucune donnée de compte. Les journaux techniques
    expirent automatiquement selon leur durée de rétention. Les factures
    d'abonnement restent chez Apple ou Google.
  - Rappel : supprimer le compte n'annule pas l'abonnement. Liens vers les
    réglages d'abonnement Apple et Google.
  - Si l'utilisateur n'a plus accès à l'app : écrire à {email de contact}
    depuis l'adresse du compte. Suppression sous 30 jours.
- Bloc nginx livré dans `docs/DEPLOY_RELEASE_1.2.md` :
  ```nginx
  location = /supprimer-compte {
      default_type text/html;
      alias /var/www/pilotage/supprimer-compte.html;
  }
  ```
  L'AASA n'est pas touché.

---

## 4. Configuration

### App (variables EAS, aucune clé dans le repo)
| Variable | Valeur | Visibilité |
|---|---|---|
| `EXPO_PUBLIC_REVENUECAT_IOS_KEY` | clé publique SDK iOS (`appl_…`) | plaintext (clé publique par nature) |
| `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` | clé publique SDK Android (`goog_…`) | plaintext |
| `EXPO_PUBLIC_PRIVACY_URL` | URL de la politique de confidentialité | plaintext |

À créer avec `eas env:create --environment production` (+ `preview`,
`development`). Si la clé est absente, l'app ne plante pas : le paywall affiche
« Offres indisponibles ».

### Lambdas (variables d'environnement)
| Lambda | Variable |
|---|---|
| discipline-auth | `REVIEW_EMAIL`, `REVIEW_CODE` (≥ 8 caractères) |
| discipline-api | `REVENUECAT_SECRET_API_KEY` (clé secrète v1, pour la sync et l'effacement RGPD) |
| discipline-revenuecat-webhook | `REVENUECAT_WEBHOOK_AUTH` |

Les variables sont ajoutées avec `aws lambda update-function-configuration` en
**fusionnant** avec les variables existantes. Les valeurs secrètes ne sont pas
écrites dans le repo ni dans les logs.

### Dépendances
- `react-native-purchases` (dernière version compatible avec RN 0.81 / Expo 54),
  installée avec `npx expo install`.
- Pas de `react-native-purchases-ui` : le paywall est codé à la main pour
  maîtriser les mentions 3.1.2.

### Permissions (`app.json`)
- `NSMicrophoneUsageDescription` = « RedSignal utilise le micro pour que tu puisses dicter tes tâches. »
- `NSSpeechRecognitionUsageDescription` = « RedSignal transcrit ta voix en texte pour créer tes tâches. »
- Mêmes textes dans le plugin `expo-speech-recognition`
  (`microphonePermission`, `speechRecognitionPermission`), sinon le plugin
  écraserait les valeurs d'`infoPlist` au build.
- `ITSAppUsesNonExemptEncryption: false` : déjà présent, rien à faire.
- Android : `RECORD_AUDIO` (dictée). `POST_NOTIFICATIONS` est ajoutée par
  expo-notifications et `com.android.vending.BILLING` par react-native-purchases.
  Rien à ajouter à la main.
- `NSPhotoLibraryUsageDescription` : inutilisée (voir Q5).

---

## 5. Cas limites

| Cas | Comportement |
|---|---|
| Webhook en retard après l'achat | `POST /subscription/sync` met le serveur à jour immédiatement. Le client se fie de toute façon à l'entitlement du SDK. |
| Webhooks reçus dans le désordre | On ignore un événement si `event_timestamp_ms < lastEventAt`. |
| Webhook rejoué | On l'ignore si `event.id === lastEventId`. |
| Webhook pour un compte supprimé | `attribute_exists(userId)` échoue, on log et on renvoie 200 (pour que RevenueCat ne réessaie pas indéfiniment). |
| Achat avant `logIn` (id anonyme) | `logIn` fusionne l'id anonyme dans le userId (alias RevenueCat). Le webhook anonyme est ignoré, la sync rattrape. |
| Même compte store, deux comptes RedSignal | Comportement RevenueCat par défaut (transfert vers le dernier compte connecté, événement `TRANSFER` loggé). L'ancien compte expire à la sync suivante. |
| Essai déjà consommé | Texte du paywall sans essai (voir §3.3). |
| Abonnement annulé mais pas expiré | Toujours premium jusqu'à `expiresAt`. Statut « Annulé — accès jusqu'au … ». |
| Expiration pendant que l'app est ouverte | Le listener `customerInfo` repasse en mode limité. Le serveur renvoie 402, l'app ouvre le paywall. |
| `complimentary` + abonnement | Premium. Le statut affiche l'abonnement store s'il existe, sinon « Accès offert ». La suppression de compte avertit seulement si un abonnement **store** se renouvelle. |
| JWT encore valide après suppression du compte | `/users/me` → 404 ; `/push/register` ne recrée pas la ligne ; l'app se déconnecte si elle reçoit un 404 sur `/users/me`. |
| Suppression interrompue (timeout) | La ligne utilisateur est supprimée en dernier, on peut relancer. Le timeout de `discipline-api` est de 30 s, ce qui suffit pour le volume d'un utilisateur. |
| `REVIEW_EMAIL` non défini | Le flux de démo est désactivé : `/auth/code` → 401, magic link normal pour tout le monde. |
| Brute force du code de démo | 429 après 10 échecs, log de chaque tentative. |
| Offerings vides ou mal configurés | Écran d'erreur avec Réessayer + ✕. Jamais d'impasse. |
| Réalisation supprimée | Pas d'étiquette. |
| Utilisateur sans réalisation et non premium | Pas de paywall automatique. L'onglet Capturer verrouillé y donne accès. |

---

## 6. Événements analytiques (logs CloudWatch structurés)

Format, une ligne JSON par événement :
```json
{"type":"analytics","event":"trial_started","userId":"…","ts":"2026-11-06T…Z",
 "platform":"ios","productId":"redsignal_premium_annual","environment":"PRODUCTION",
 "source":"webhook"}
```
| Événement | Émetteur |
|---|---|
| `paywall_viewed` | app → `POST /events` (champ `source`) |
| `restore` | app → `POST /events` (`found: bool`) |
| `trial_started`, `purchase_completed`, `subscription_cancelled`, `expired` | webhook (source de vérité, pas de doublon côté client) |

Pour l'analyse, une requête CloudWatch Logs Insights prête à l'emploi sera
fournie dans `docs/DEPLOY_RELEASE_1.2.md`. Remarque : pour l'attribution des
campagnes Facebook, RevenueCat propose une intégration Meta native (Conversions
API) qui pourra remplacer ces logs plus tard. Elle n'est pas incluse ici.

---

## 7. Plan de tests

### Automatisés (jest, nouvelles suites dans `tests/`, mocks `aws-sdk-client-mock`)
- `auth-demo.test.js` : magic-link avec REVIEW_EMAIL → aucun appel SES et
  `mode:'code'` ; autre email → SES appelé et réponse inchangée ; bon code → JWT ;
  mauvais code → 401 + log ; 11e échec → 429 ; variables absentes → 401.
- `revenuecat-webhook.test.js` : mauvais en-tête → 401 ; chaque type
  d'événement → bon `status` et bon `isTrial` ; événement plus ancien ignoré ;
  doublon ignoré ; id anonyme ignoré ; utilisateur inconnu → 200 + log ;
  événements analytiques émis.
- `is-premium.test.js` : complimentary ; trial, active, cancelled et
  billing_issue avant expiration ; expired ; `expiresAt` dépassé.
- `delete-account.test.js` : chaque table vidée ; pagination BatchWrite > 25 ;
  `UnprocessedItems` relancés ; ligne utilisateur supprimée en dernier ; échec
  RevenueCat non bloquant ; second appel idempotent.
- `push-gating.test.js` : un utilisateur non premium ne reçoit ni push ni SMS ;
  `push-evening` n'invoque pas `pilotage-soir` pour lui.
- `capture` et `api` : 402 `premium_required` si non premium.
- `emailTypo` (déjà testé) : non-régression.

### Après déploiement (pour chaque Lambda)
`aws lambda get-function` : LastModified postérieur à l'heure du déploiement,
puis téléchargement du zip et `unzip -p … | grep` d'une chaîne du nouveau code.
Ensuite des appels réels sans effet de bord : 401 du webhook sans en-tête,
événement `TEST` envoyé depuis le tableau de bord RevenueCat (à faire par toi),
`/auth/code` avec un mauvais code → 401.

### Manuels
Checklist complète livrée au lot 4.

---

## 8. Déroulé par lot

| Lot | Code | Déploiement |
|---|---|---|
| 1 | auth (démo), api (DELETE /users/me, /push/unregister, garde sur /push/register), settings (déconnexion, suppression), écran de code, app.json (permissions), page `supprimer-compte.html` + doc nginx | auth, api |
| 2 | `lib/profils.tsx`, tasks, priorities, capture, SignalCheckIn | aucun (app seulement) |
| 3 | react-native-purchases, `lib/premium.tsx`, paywall, Mon abonnement, gating ; Lambda webhook (création) ; `isPremium` dans api, capture, pilotage-soir et 4 Lambdas push ; `/subscription/sync`, `/events` ; script `dynamo/set-complimentary.js` | webhook (nouvelle), api, capture, pilotage-soir, push-morning, push-evening, push-reminder, push-confirmation |
| 4 | version 1.2.0, commande `eas build` préparée, checklist | aucun |

**Attention à l'ordre de mise en production du lot 3 :** dès que le gating
serveur est déployé, tous les utilisateurs actuels sans `complimentary`
perdent les rappels et la capture, y compris sur l'app 1.1 déjà installée.
Je propose donc de lancer `set-complimentary` pour tes testeurs **avant** de
déployer les Lambdas avec gating. Je te demanderai la liste des emails à ce
moment-là.

Le script `dynamo/set-complimentary.js` :
```
node dynamo/set-complimentary.js --email a@b.com --on
node dynamo/set-complimentary.js --email a@b.com --off
node dynamo/set-complimentary.js --list
```
Recherche par `email-index`, erreur claire si l'email est inconnu, plusieurs
`--email` acceptés.

---

## 9. Questions ouvertes (à trancher avant le code)

- **Q1 — Politique de confidentialité : aucune URL n'existe dans le repo.**
  Elle est obligatoire (paywall, App Store Connect, Play Console). Je propose
  d'ajouter `web-fallback/confidentialite.html` (servie sur
  `pilotage.akambi.com/confidentialite`, même procédure nginx que
  `/supprimer-compte`). Elle décrirait les données réellement collectées : email,
  tâches, réalisations, horaires, téléphone, token push, traitement IA par
  Anthropic, achats via RevenueCat, Apple et Google, AWS us-east-1. **Si tu en
  as déjà une, donne-moi l'URL.**
- **Q2 — Email de contact** pour la page `/supprimer-compte` (et la politique de
  confidentialité) : quelle adresse ?
- **Q3 — Gating serveur de la capture et des appels IA à la demande** (402 dans
  `discipline-capture`, `/priorities/recalculate`, `/profils/:id/suggestions`).
  Ce n'était pas demandé explicitement, mais sans cela le verrou repose sur la
  seule app, et ces routes sont celles qui coûtent (Claude). **Je recommande de
  l'inclure.**
- **Q4 — Cocher une tâche sans premium** : je propose de l'autoriser (aucun
  coût, cela fait partie de « voir ses données »). D'accord ?
- **Q5 — `NSPhotoLibraryUsageDescription`** : aucun code n'accède à la
  photothèque. Je propose de la retirer. Ce n'est pas bloquant pour la review, et
  sans elle on ne reçoit plus de question à son sujet.
