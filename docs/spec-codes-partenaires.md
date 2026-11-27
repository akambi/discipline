# Spec — Codes d'accès partenaires (clubs) — v1.4.0

> Statut : **validée le 2026-11-25 et implémentée** (non déployée). Déploiement : [DEPLOY_RELEASE_1.4.md](DEPLOY_RELEASE_1.4.md).
> Complète la spec d'origine à partir de l'état du code au 2026-11-25 (branche `release/1.3.0`).

## 0. Objectif et principe

Un partenaire (salle de sport, association, école) distribue un code. La personne le saisit sur `https://pilotage.akambi.com/club` avec son email. Elle obtient un accès Premium gratuit pendant `durationDays` jours, sans échange d'emails avec moi.

- La saisie du code se fait **uniquement sur le web** (règle 3.1.1 d'Apple, règles de paiement de Google Play). L'app ne contient aucun champ de code, aucun lien vers `/club` et aucune mention de cette page.
- L'app lit le droit d'accès côté serveur, comme pour l'accès offert actuel (`complimentary`).

---

## 1. Ce qui existe déjà (exploration)

| Élément | Où | Constat |
|---|---|---|
| Règle d'accès serveur | `lambdas/*/premium.js` (7 copies identiques : api, capture, pilotage-soir, push-morning, push-evening, push-reminder, push-confirmation) | `isPremium(user)` = `complimentary === true` OU abonnement non expiré. `premiumView(user)` construit l'objet `premium` renvoyé par `GET /users/me` et `POST /subscription/sync`. `tests/premium.test.js` vérifie que les copies sont identiques. |
| Gating serveur | `lambdas/api/index.js` `requirePremium` (402) ; pushes et pilotage-soir filtrent avec `isPremium` après un Scan complet de `discipline_users` (pas de `ProjectionExpression`, donc un nouveau champ est bien lu) | Une modification de `premium.js` suffit pour toutes les Lambdas : il faut juste redéployer les 7 zips. |
| Gating app | `mobile/lib/premium.tsx` | `isPremium = entitlement RevenueCat actif \|\| server.actif === true`. **L'app ne recalcule pas la règle** : elle fait confiance à `premium.actif` du serveur. |
| Affichage abonnement | `mobile/lib/paywallText.ts` `subscriptionStatusLabel(entitlement, complimentary)` | Affiche « Accès offert (bêta) » si `server.complimentary === true`, sans date. |
| Accès offert manuel | `dynamo/set-complimentary.js` (`--on/--off/--list/--dry-run`, `--email`, `--file`) | Le compte doit déjà exister (sinon « l'utilisateur doit s'être connecté une première fois »). |
| Auth / création de compte | `lambdas/auth/index.js` (`discipline-auth`, Function URL publique) | `findOrCreateSession(email)` : recherche par GSI `email-index`, sinon création `{ userId, email, prenom, timezone: 'America/Montreal', expoPushToken: null, dateCreation, profilsActifs: [], actif: true }`. SES (`SendEmailCommand`, `SES_FROM_EMAIL`). Anti-abus du code de démo : compteur dans `discipline_magic_tokens` avec `kind` + `ttl`. |
| Pushes | `lambdas/push-morning` (EventBridge toutes les 15 min, envoie à `heureNotifMatin` locale) | Données `{ screen: 'priorities' }`. |
| Routage des notifications | `mobile/lib/notificationRouting.ts` `hrefFor` | Ne connaît pas d'écran `paywall` : une notification `screen: 'paywall'` ouvre simplement l'app dans les builds actuels. |
| Paywall | `mobile/app/paywall.tsx`, `PaywallSource = 'onboarding' \| 'launch' \| 'locked_feature' \| 'settings'` | Paywall automatique au lancement (`(tabs)/_layout.tsx`) si non premium **et** au moins une réalisation. `paywall_viewed` est journalisé via `POST /events` (`source` libre, ≤ 32 caractères). |
| Événements d'achat | `lambdas/revenuecat-webhook/index.js` | Journalise `trial_started`, `purchase_completed`, etc. (`type: 'analytics'`), sans attribution. |
| Pages web | `web-fallback/*.html`, servies par nginx depuis `/var/www/pilotage` (`location = /rituel { root …; try_files /rituel.html =404; }`) | Style : fond `#1a1a2e`, cartes `#16213e`, bouton `#6c63ff`. **Il n'y a pas de page d'accueil dans le dépôt** : je reprends le style de `rituel.html` (voir question Q6). |
| Suivi des connexions | — | **Aucun champ** de dernière connexion ou d'activité. Il faut l'ajouter pour les stats « connectés au moins une fois » et « encore actifs ». |

### Réponse à la question de la section 10 : faut-il un nouveau build ?

- **Gating : non.** Les apps 1.3.0 utilisent `server.actif`. Dès que `premium.js` est déployé avec la nouvelle règle, un utilisateur avec code a Premium dans l'app, avec les rappels et l'IA. À l'expiration, `actif` passe à `false` et il retombe sur le paywall standard.
- **Affichage minimal : non.** Si `premiumView` renvoie `complimentary: true` pendant un accès à durée limitée, les builds actuels affichent « Accès offert (bêta) ». C'est correct, mais sans date ni nom de partenaire.
- **Build nécessaire (1.4.0) pour :**
  - « Accès offert par [label] jusqu'au JJ/MM » dans Réglages ;
  - l'ouverture du paywall au tap sur la notification de fin d'accès (`screen: 'paywall'`) ;
  - `paywall_viewed` avec `source = 'expiration'`.

  Avec les builds actuels, la notification s'affiche bien (elle est envoyée par le serveur). Le tap ouvre l'app et, après expiration, le paywall de lancement apparaît s'il y a au moins une réalisation, mais avec `source = 'launch'`.

---

## 2. Modèle de données

### 2.1 Nouvelle table `discipline_access_codes`

Clé de partition : `code` (String). Pas de clé de tri. Facturation à la demande. Pas de GSI : le volume est faible, `list` fait un Scan.

| Champ | Type | Exemple / règle |
|---|---|---|
| `code` | S | `ENERGIE-NOV26`, normalisé en majuscules, `^[A-Z0-9][A-Z0-9-]{2,31}$` |
| `label` | S | « Énergie Cardio Plateau » (≤ 80 car.) |
| `partnerType` | S | `gym` \| `association` \| `ecole` \| `autre` (valeur stockée sans accent) |
| `durationDays` | N | 1 à 365 |
| `validFrom` | S (ISO) | par défaut : date de création |
| `validUntil` | S (ISO) | fin de la journée donnée, en heure de Montréal (`2027-01-31` → `2027-01-31T23:59:59` America/Montreal, stocké en UTC) |
| `maxRedemptions` | N, facultatif | absent = illimité |
| `redemptionCount` | N | 0 à la création ; incrémenté de façon atomique |
| `active` | BOOL | |
| `createdAt`, `updatedAt` | S (ISO) | |
| `note` | S, facultatif | note interne, jamais exposée |

### 2.2 Nouveaux champs sur `discipline_users`

| Champ | Type | Écrit par | Rôle |
|---|---|---|---|
| `complimentaryUntil` | S (ISO, UTC) | redeem, `set-complimentary --until` | Premium gratuit jusqu'à cette date. Arrondie à **23:59:59 heure locale de l'utilisateur** (`timezone`, Montréal par défaut) du jour `aujourd'hui + durationDays`. La « date de fin » affichée est ainsi sans ambiguïté, et la notification du jour J part avant la fin. |
| `complimentaryLabel` | S | redeem | Nom du partenaire affiché dans l'app (copie de `acquisition.label`, et aussi pour un accès manuel `--until` sans code). |
| `acquisition` | M | redeem | `{ code, label, partnerType, redeemedAt }`. Écrit une seule fois (condition `attribute_not_exists(acquisition)`). |
| `firstLoginAt` | S (ISO) | `findOrCreateSession` (auth) | Première connexion réelle (magic link ou code de démo). Un compte créé par `/club` n'en a pas tant que la personne ne s'est pas connectée. |
| `lastSeenAt` | S (ISO) | `GET /users/me` (api), au plus une écriture par jour | Activité, pour « encore actifs » (vu depuis 7 jours) et J7. |
| `complimentaryNoticeJ3`, `complimentaryNoticeJ0`, `complimentaryExpiredLogged` | S | push-morning | Valeur de `complimentaryUntil` pour laquelle la notification J-3 ou J a été envoyée, ou `complimentary_expired` journalisé. Évite les doublons. Une prolongation (nouvelle date) relance les notifications sans remise à zéro. Ces champs sont au premier niveau plutôt que dans une map, pour permettre des mises à jour conditionnelles simples. |
| `createdVia` | S | redeem | `'club'` pour un compte créé par la page. Le champ est absent pour les comptes existants. |

`complimentary: true` reste l'accès permanent (testeurs historiques, comptes de démo). Il n'est jamais modifié par le flux des codes.

### 2.3 Règle d'accès (une seule fonction)

```js
// lambdas/*/premium.js — mêmes 7 copies, plus une copie pour auth (voir §4)
function complimentaryActive(user, now) {
  if (user.complimentary === true) return true;
  const until = Date.parse(user.complimentaryUntil || '');
  return Number.isFinite(until) && until > now;
}
function isPremium(user, now = Date.now()) {
  if (!user) return false;
  return complimentaryActive(user, now) || storeActive(user, now);
}
```

`premiumView` gagne des champs. Tous sont additifs, donc les builds actuels ne sont pas cassés :

```js
{
  actif, status, productId, expiresAt, isTrial,            // inchangés
  source: storeActive ? 'store' : (complimentaryActive ? 'complimentary' : null),
  complimentary: complimentaryActive,                       // true aussi pour un accès à durée limitée (affichage des builds 1.3)
  complimentaryPermanent: user.complimentary === true,
  complimentaryUntil: user.complimentary === true ? null : (user.complimentaryUntil ?? null),
  complimentaryLabel: user.complimentaryLabel ?? null,
  complimentaryExpiredAt: (!actif && until passé) ? user.complimentaryUntil : null,  // sert à l'app pour source = 'expiration'
}
```

« Côté app » : l'app ne réimplémente pas la règle, elle continue de lire `server.actif`. C'est la seule source de vérité, ce qui évite deux horloges. Le formatage de la date et du libellé va dans `paywallText.ts`, testé hors appareil.

---

## 3. Script d'administration `scripts/access-codes.js`

Mêmes conventions que `dynamo/set-complimentary.js` : SDK v3 Document Client, `--dry-run`, sortie lisible, `module.exports` des fonctions pures pour les tests. Dépendances : `@aws-sdk/*` (déjà à la racine) et `qrcode` (nouvelle dépendance de développement à la racine, à valider).

| Commande | Effet |
|---|---|
| `create --code X --label "…" --type gym --days 30 --valid-until 2027-01-31 [--valid-from AAAA-MM-JJ] [--max 200] [--note "…"]` | `PutCommand` avec `attribute_not_exists(code)`, qui refuse un doublon. Contrôles : format du code, type connu, `days` entre 1 et 365, `validUntil` dans le futur et après `validFrom`. |
| `list` | Scan, puis tableau : code, libellé, type, période, `redemptionCount/maxRedemptions`, état (actif, inactif, expiré, complet, pas encore ouvert). |
| `stats --code X` | Scan de `discipline_users` filtré sur `acquisition.code = :c`. Affiche : activations ; connectés au moins une fois (`firstLoginAt`) ; encore actifs (`lastSeenAt` depuis 7 jours ou moins) ; accès offert en cours ; en essai ; abonnés payants (abonnement actif hors essai) ; comptes créés par `/club` et comptes existants. |
| `disable --code X` | `active = false`. Les accès déjà accordés sont conservés. |
| `enable --code X` | inverse (ajouté pour corriger une erreur) |
| `extend --code X --valid-until AAAA-MM-JJ` | Repousse la période d'utilisation du code. Ne change **pas** la durée des accès déjà accordés. |
| `qr --code X [--out chemin.png]` | PNG de 1024 px, marge 4, correction d'erreur M, vers `https://pilotage.akambi.com/club?code=X`. Par défaut : `./qr-X.png`. Le code doit exister. |

Prolonger un utilisateur précis (le « sauf extend fait par moi » de la spec d'origine) se fait avec `set-complimentary --until` (§7.2), pas avec ce script.

---

## 4. Endpoint `POST /access-codes/redeem`

### 4.1 Où

Dans la **Lambda `discipline-auth`** existante, qui a déjà une Function URL publique sans JWT, SES et la création de compte (`findOrCreateSession`). Route : `path.endsWith('/access-codes/redeem')`. Je ne crée pas de nouvelle Lambda, donc ni nouvelle URL ni nouveau rôle.

- L'auth Lambda reçoit une copie de `premium.js` (8e copie, ajoutée au test d'identité). Elle en a besoin pour savoir si un accès est déjà actif.
- IAM : `discipline-auth` utilise le rôle partagé `discipline-lambda-role`. Sa politique `discipline-dynamodb-access` couvre déjà `discipline_users` (et son index) et `discipline_magic_tokens` (vérifié sur AWS). Il suffit d'ajouter `lambdas/auth/access-codes-policy.json` (`GetItem` et `UpdateItem` sur `discipline_access_codes`). La transaction n'a pas besoin d'action IAM dédiée.
- CORS : la page `/club` sur `pilotage.akambi.com` appelle l'URL de l'auth Lambda. La Function URL n'a pas de configuration CORS (vérifié). Ce sont donc les en-têtes de la Lambda qui s'appliquent : `Access-Control-Allow-Origin: *`, et `OPTIONS` traité.

### 4.2 Entrée / sortie

Requête : `{ "code": "energie-nov26", "email": "x@y.com", "consent": true }`.

Réponse 200 : `{ success: true, until: "2026-12-25T04:59:59.000Z", untilLabel: "25/12", label: "Énergie Cardio Plateau" }`.

Erreurs : toujours `{ error: <message FR>, code: <code machine> }`. La page affiche `error`.

| HTTP | `code` | Message |
|---|---|---|
| 400 | `invalid_email` | « Adresse email invalide. » |
| 400 | `consent_required` | « Accepte la politique de confidentialité pour continuer. » |
| 404 | `unknown_code` | « Ce code n'existe pas. Vérifie l'orthographe. » |
| 410 | `expired_code` | « Ce code n'est plus valable (période terminée). » Couvre aussi `active = false` et une période pas encore ouverte (« pas encore valable »). |
| 409 | `code_full` | « Ce code a atteint son nombre maximal d'activations. » |
| 409 | `already_active` | « Cette adresse a déjà un accès RedSignal Premium actif. On t'a envoyé un email avec les détails. » (Q1 : la date n'est envoyée que par email) |
| 409 | `already_redeemed` | « Cette adresse a déjà utilisé un code partenaire. On t'a envoyé un email avec les détails. » |
| 404 | `invalid_code` | code mal formé (même message que `unknown_code`) |
| 429 | `too_many_attempts` | « Trop de tentatives. Réessaie dans une heure. » (message générique) |

### 4.3 Algorithme

1. Normaliser : `code` en majuscules sans espaces, `email` en minuscules sans espaces (même regex que `handleMagicLink`). Vérifier `consent === true`.
2. **Limites anti-abus** (compteurs dans `discipline_magic_tokens`, même modèle que `demo_lockout` : items `kind: 'redeem_rl'`, `ttl` sur une fenêtre d'1 h, `ADD n :1`) :
   - par IP (`event.requestContext.http.sourceIp`) : 10 requêtes par heure ;
   - par IP, codes inexistants : à partir de 5 échecs dans l'heure, **toute** requête de cette IP reçoit `429 too_many_attempts`, même avec un bon code. On ne peut donc plus deviner les codes ;
   - par email : 3 requêtes par heure (limite aussi les emails SES envoyés à une adresse tierce).
   - Les clés stockent un hash SHA-256 de l'IP et de l'email, pas la valeur en clair (`redeem_rl#ip#<hash>`). `handleVerify` refuse déjà les items qui ont un champ `kind`.
3. `GetItem` du code, puis contrôles dans l'ordre : inexistant, puis `active`/période, puis complet.
4. Recherche de l'utilisateur par `email-index`.
   - Existant, avec `acquisition` → `already_redeemed`.
   - Existant, avec `isPremium` vrai (abonnement store actif, `complimentary` permanent ou `complimentaryUntil` futur) → `already_active`.
   - Inexistant → création avec la même structure que `findOrCreateSession` (code factorisé dans `buildNewUser(email)`), plus `createdVia: 'club'`, **sans** `firstLoginAt`.
5. Calcul de `until` : fin de journée locale (timezone de l'utilisateur, Montréal par défaut) de `aujourd'hui + durationDays`, puis `max(complimentaryUntil actuel, until)`. Le max ne joue en pratique que pour un `complimentaryUntil` déjà passé, puisqu'un accès actif est refusé à l'étape 4.
6. **Transaction** (`TransactWriteItems`) :
   - code : `ADD redemptionCount :1`, condition `active = :t AND validFrom <= :now AND validUntil >= :now AND (attribute_not_exists(maxRedemptions) OR redemptionCount < maxRedemptions)` ;
   - utilisateur nouveau : `Put` avec `attribute_not_exists(userId)` ;
   - utilisateur existant : `Update SET complimentaryUntil, complimentaryLabel, acquisition`, condition `attribute_exists(userId) AND attribute_not_exists(acquisition)`.

   En cas d'échec de condition (`TransactionCanceledException`), relire le code et l'utilisateur pour renvoyer `code_full`, `expired_code` ou `already_redeemed`. Le compteur et l'utilisateur sont donc toujours cohérents, même si deux personnes valident le dernier slot en même temps.
7. Envoyer l'email de bienvenue (§5). Si SES échoue, l'activation **reste valide** : on journalise `access_code_email_failed` et on répond 200 avec `emailSent: false`. La page affiche alors « Activation réussie, mais l'email n'a pas pu partir : télécharge l'app avec les liens ci-dessous » et les liens.
8. Journaliser `{ type: 'analytics', event: 'access_code_redeemed', code, label, partnerType, userId, isNewUser, origin: 'web', ts }`, sans l'email. Les refus sont journalisés en `{ type: 'access_code_rejected', reason, code? }`, sans email ni IP en clair.

### 4.4 Limite connue

Une course entre deux créations de compte pour le **même** email (un `/club` et un magic link à la même seconde) peut créer deux lignes : le GSI n'impose pas l'unicité. Ce risque existe déjà aujourd'hui entre deux magic links. Il est rendu très improbable par la limite par email. Je ne le traite pas dans cette version (le corriger demanderait un item « verrou email » partagé par auth et redeem). À valider (Q5).

---

## 5. Email de bienvenue (SES)

- Envoyé par `discipline-auth`, même `Source` que le magic link.
- Objet : « Ton accès RedSignal est activé ».
- HTML et texte brut. Contenu :
  1. « Ton accès RedSignal Premium, offert par [label], est activé jusqu'au JJ/MM/AAAA. »
  2. **iPhone** : installe TestFlight, puis ouvre [lien TestFlight].
  3. **Android** : rejoins le groupe [lien groupe], puis accepte le test [lien test], puis installe depuis [lien Play Store].
  4. « Connecte-toi dans l'app avec cette adresse email : x@y.com. »
  5. Lien vers https://pilotage.akambi.com.
  6. Aucun prix, aucun lien d'achat.
- **Configuration des liens** : un fichier `lambdas/auth/install-links.json`, versionné et lu au démarrage, que les variables d'environnement peuvent surcharger :

  ```json
  {
    "ios":     { "mode": "testflight", "testflightApp": "https://apps.apple.com/app/testflight/id899247664", "join": "https://testflight.apple.com/join/htFy9rEJ" },
    "android": { "mode": "closed_test", "group": "https://groups.google.com/g/redsignal-beta", "optIn": "https://play.google.com/apps/testing/<package>", "store": "https://play.google.com/store/apps/details?id=<package>" },
    "site": "https://pilotage.akambi.com"
  }
  ```

  Quand l'app sera publiée, on passera `mode` à `store` avec les liens App Store et Play. Le gabarit affiche alors une seule étape par plateforme, sans changer le code. Les variables `INSTALL_LINKS_JSON` permettent de le faire sans redéployer de zip. Le package Android sera lu dans `mobile/app.json` au moment de l'écriture.
- Le même JSON est renvoyé dans la réponse 200 (`install`) pour que la page `/club` affiche les liens directement, ce qui sert aussi de secours si l'email arrive en indésirable.

---

## 6. Page web `/club`

Fichier `web-fallback/club.html`, autonome (CSS et JS en ligne, sans dépendance), dans le style de `rituel.html`.

- Titre « Active ton accès RedSignal » et sous-titre neutre (« Accès offert par ton club »). Aucune mention de prix.
- Champ **code** : prérempli depuis `?code=`, en majuscules à la saisie, modifiable.
- Champ **email** : `type=email`, `autocomplete=email`. On réutilise la logique de `mobile/lib/emailTypo.ts` (suggestion « Tu voulais dire gmail.com ? »), portée en JS simple.
- Case « J'accepte la [politique de confidentialité](/confidentialite) » : obligatoire, cochée côté client et vérifiée côté serveur (`consent`).
- Bouton « Activer mon accès », désactivé pendant l'envoi.
- Succès : « Ton accès RedSignal Premium est activé jusqu'au JJ/MM. Vérifie tes emails pour installer l'app. », puis les liens d'installation (§5).
- Erreurs : messages du §4.2 sous le formulaire, en `aria-live`.
- URL de l'endpoint : constante dans la page (URL de la Function URL auth).

Bloc nginx, à placer dans le `server` de `pilotage.akambi.com`, à côté de `location = /rituel` :

```nginx
location = /club {
    root /var/www/pilotage;
    default_type text/html;
    try_files /club.html =404;
}
```

Copie : `scp web-fallback/club.html user@pilotage.akambi.com:/var/www/pilotage/club.html`, puis `sudo nginx -t && sudo systemctl reload nginx`.

`/club` ne doit **pas** être ajouté à l'AASA ni à `assetlinks.json` : la page doit s'ouvrir dans le navigateur, pas dans l'app.

---

## 7. Backend existant à adapter

### 7.1 Lambdas

| Fichier | Changement |
|---|---|
| `lambdas/*/premium.js` (×7) et nouvelle copie `lambdas/auth/premium.js` | Nouvelle règle et `premiumView` enrichi (§2.3). |
| `lambdas/api/index.js` | `handleGetMe` : met à jour `lastSeenAt` si la dernière écriture date d'un autre jour (condition `attribute_not_exists(lastSeenAt) OR lastSeenAt < :today`, sans bloquer la réponse). `CLIENT_EVENTS` est inchangé : `paywall_viewed` accepte déjà `source = 'expiration'`. |
| `lambdas/auth/index.js` | Route redeem (§4), email (§5), `buildNewUser`, `firstLoginAt` posé dans `findOrCreateSession` s'il est absent. Si l'utilisateur a une `acquisition`, journaliser `{ event: 'first_login', code }` pour l'entonnoir. |
| `lambdas/push-morning/index.js` | Le Scan inclut aussi les utilisateurs sans jeton qui ont un `complimentaryUntil`. À l'heure du matin de chaque utilisateur (fenêtre existante, préférence `notifMatinActive` respectée) : (1) J-3 et (2) jour J, si l'utilisateur n'est pas abonné par le store et que le marqueur ne correspond pas à la date actuelle : push `{ screen: 'paywall', source: 'expiration' }`, journaliser `complimentary_expiring_notified { code, days_left }` et poser le marqueur (mise à jour conditionnelle). (3) À tout passage, si `complimentaryUntil` est passé : journaliser une fois `complimentary_expired { code, subscribed }`. La logique pure est dans `complimentaryNotices.js`. |
| `lambdas/revenuecat-webhook/index.js` | `applyState` passe à `ReturnValues: 'ALL_NEW'`. Les événements analytiques `trial_started` et `purchase_completed` (et les autres) incluent `acquisitionCode` s'il existe. |
| `lambdas/pilotage-soir`, `push-evening`, `push-reminder`, `push-confirmation`, `capture`, `api` (gating IA) | Pas de changement de code : ces Lambdas utilisent déjà `isPremium`. Il suffit de redéployer avec le nouveau `premium.js`. |

Hors périmètre (pas de gating aujourd'hui, et ça reste ainsi) : `lambdas/alexa`, `sms-sender`, `token-resolver`, `bilan-form`.

Texte de la notification (≤ 178 caractères, comme `MAX_BODY_LENGTH`) :
- J-3 : « Ton accès offert se termine le JJ/MM. Continue avec RedSignal Premium : 7 jours d'essai gratuit. »
- J : « Ton accès offert se termine aujourd'hui. Continue avec RedSignal Premium : 7 jours d'essai gratuit. »
- **Voir Q2** sur la mention « 7 jours d'essai gratuit ».

### 7.2 `dynamo/set-complimentary.js`

- `--on --until AAAA-MM-JJ [--label "…"]` : pose `complimentaryUntil` (fin de journée locale) et `complimentaryLabel` facultatif, **sans** poser `complimentary: true`. Si l'utilisateur a déjà `complimentary: true`, le script affiche un avertissement et ne change rien. Une date passée est acceptée, pour simuler une expiration. C'est aussi le moyen de prolonger un utilisateur venu d'un code.
- `--off` : retire `complimentary` **et** `complimentaryUntil`/`complimentaryLabel`. L'`acquisition` est conservée.
- `--list` : liste aussi les accès à durée limitée (date de fin, libellé, expiré ou non).

---

## 8. Application (build 1.4.0)

| Fichier | Changement |
|---|---|
| `mobile/lib/api.ts` | `ServerPremium` : nouveaux champs facultatifs (`complimentaryPermanent`, `complimentaryUntil`, `complimentaryLabel`, `complimentaryExpiredAt`). |
| `mobile/lib/paywallText.ts` | `subscriptionStatusLabel(entitlement, server)` : un abonnement store actif reste prioritaire ; ensuite, si `complimentaryUntil` est actif → « Accès offert par [label] » / « Jusqu'au JJ/MM. » (« Accès offert » sans libellé) ; si l'accès est permanent → « Accès offert (bêta) » comme aujourd'hui. Tests dans `tests/paywall-text.test.js`. |
| `mobile/app/(tabs)/settings.tsx` | Appel mis à jour, sans autre changement. |
| `mobile/lib/notificationRouting.ts` | `case 'paywall'` → `/paywall?source=expiration`. |
| `mobile/lib/premium.tsx` | `PaywallSource` gagne `'expiration'`. |
| `mobile/app/(tabs)/_layout.tsx` | Paywall de lancement : `source = 'expiration'` si `server.complimentaryExpiredAt` date de moins de 7 jours. Le paywall s'affiche aussi **sans réalisation** dans ce cas : un utilisateur venu d'un club qui n'a rien créé doit quand même voir l'offre. |

Pas de notification locale : c'est le serveur qui envoie, ce qui fonctionne avec les builds actuels et suit les prolongations. Aucun champ de code dans l'app. Les données sont conservées à l'expiration, car rien n'est supprimé.

Il n'y a pas de `expo prebuild`. Aucun changement natif n'est nécessaire, donc pas de nouveau plugin ni de permission.

---

## 9. Mesure

Événements (tous en `type: 'analytics'`, sans email) :

| Événement | Émis par | Champs |
|---|---|---|
| `access_code_redeemed` | auth | `code, label, partnerType, userId, isNewUser` |
| `first_login` | auth | `userId, code` (seulement si `acquisition`) |
| `complimentary_expiring_notified` | push-morning | `userId, code, days_left` (3 ou 0) |
| `complimentary_expired` | push-morning | `userId, code` |
| `paywall_viewed` | app → api | `source = 'expiration'` (build 1.4.0) |
| `trial_started`, `purchase_completed` | webhook | `+ acquisitionCode` |

Requêtes Logs Insights, ajoutées dans `docs/DEPLOY_RELEASE_1.4.md`, sur les groupes `/aws/lambda/discipline-auth`, `discipline-push-morning` et `discipline-revenuecat-webhook` :

```
fields @timestamp, event, code, acquisitionCode
| filter type = 'analytics' and event in ['access_code_redeemed','first_login','trial_started','purchase_completed']
| fields coalesce(code, acquisitionCode) as c
| stats count_distinct(userId) as users by c, event
```

« Actifs à J7 » ne peut pas venir des logs, car rien n'est journalisé à chaque ouverture. Il est calculé par `access-codes.js stats` (`lastSeenAt ≥ redeemedAt + 7 j`). L'entonnoir complet par code est donc : `stats` pour activations → première connexion → actifs J7 → abonnés, et Logs Insights pour la chronologie.

---

## 10. Confidentialité (`web-fallback/confidentialite.html`)

- **Données collectées**, ajout : « Si tu actives un accès offert par un partenaire sur pilotage.akambi.com/club, ton adresse email sert à créer ton compte et à t'envoyer les instructions d'installation. Le nom du partenaire est conservé avec ton compte pour mesurer le nombre d'inscriptions par partenaire. Il ne reçoit aucune donnée personnelle de notre part. »
- **Conservation** : l'attribution est supprimée avec le compte (déjà couvert par `DELETE /users/me`, qui supprime la ligne utilisateur).
- **Sécurité** : les adresses IP servent uniquement à limiter les tentatives. Elles sont stockées sous forme hachée pendant une heure.
- Mettre à jour la date de « Modifications ».

---

## 11. Fichiers touchés (récapitulatif)

Nouveaux :
- `scripts/access-codes.js`
- `web-fallback/club.html`
- `lambdas/auth/premium.js`
- `lambdas/auth/install-links.json`
- `lambdas/push-morning/complimentaryNotices.js`
- `tests/access-codes.test.js`
- `tests/redeem.test.js`
- `tests/complimentary-notices.test.js`
- `docs/DEPLOY_RELEASE_1.4.md`

Modifiés :
- `lambdas/{api,capture,pilotage-soir,push-*}/premium.js`
- `lambdas/auth/index.js`
- `lambdas/auth/dynamodb-policy.json`
- `lambdas/api/index.js`
- `lambdas/push-morning/index.js`
- `lambdas/revenuecat-webhook/index.js`
- `dynamo/set-complimentary.js`
- `web-fallback/confidentialite.html`
- `tests/premium.test.js`
- `tests/paywall-text.test.js`
- `package.json` (racine, `qrcode`)
- App : `mobile/lib/{api.ts,paywallText.ts,premium.tsx,notificationRouting.ts}`, `mobile/app/(tabs)/{settings.tsx,_layout.tsx}`, plus le numéro de version 1.4.0

---

## 12. Cas limites

| Cas | Comportement |
|---|---|
| Code en minuscules ou avec des espaces | normalisé |
| Code `active = false`, ou avant `validFrom` / après `validUntil` | 410 `expired_code` (« pas encore valable » si avant `validFrom`) |
| Deux activations simultanées sur le dernier slot | une seule réussit (transaction), l'autre reçoit `code_full` |
| Même email deux fois, même code ou code différent | `already_redeemed` |
| Abonné store actif | `already_active` (rien n'est écrit) |
| Ancien abonné expiré, ou essai déjà consommé | activation autorisée |
| `complimentary: true` (permanent) | `already_active` |
| Utilisateur qui s'abonne pendant l'accès offert | Premium par le store. Les notifications J-3/J sont supprimées (« pas premium par une autre source »). |
| Utilisateur sans token push | pas de notification, mais `complimentary_expired` est journalisé (le traitement a lieu avant le filtre token) |
| Utilisateur jamais connecté | compte créé sans `firstLoginAt`. Il expire normalement. Il est compté dans `stats` comme « activé, jamais connecté ». |
| Changement de fuseau après l'activation | la date de fin reste celle calculée à l'activation (instant UTC). L'affichage JJ/MM suit le fuseau de l'appareil. Décalage possible d'un jour au plus à la frontière, accepté. |
| Prolongation manuelle | `set-complimentary --on --until`, qui remet `complimentaryNotices` à zéro |
| Code supprimé ou désactivé après activation | accès conservé jusqu'à `complimentaryUntil` |
| Suppression du compte | ligne supprimée, `redemptionCount` non décrémenté (c'est un compteur d'activations) |
| SES en panne ou adresse rejetée | activation réussie, liens affichés sur la page, `access_code_email_failed` journalisé |
| Saisie de l'email d'une autre personne | compte créé, email envoyé à cette personne (elle seule peut se connecter, par magic link). Limité par les quotas. Voir Q3. |
| Compte de démo (REVIEW_EMAILS) | refusé (`already_active` s'il est `complimentary`). Sinon, à exclure explicitement : `isReviewEmail` → 409. |

---

## 13. Plan de tests

### Automatisés (jest, `tests/`, mocks `aws-sdk-client-mock` comme les tests actuels)

- `premium.test.js` : identité des **8** copies. `isPremium` et `premiumView` : `complimentaryUntil` futur, passé ou invalide ; permanent avec `until` ; store et `until` ; champs de vue (`complimentaryExpiredAt`, `complimentary` vrai pour un accès à durée limitée).
- `redeem.test.js` : succès nouvel utilisateur et utilisateur existant (structure de l'item créé égale à celle de `findOrCreateSession` plus `createdVia`) ; `unknown_code`, `expired_code` (avant, après, inactif), `code_full`, `invalid_email`, `consent_required`, `already_redeemed`, `already_active` (store, permanent, `until` futur) ; course sur la transaction (`TransactionCanceledException` → bon code d'erreur) ; limites IP, échecs et email → 429 ; SES en échec → 200 `emailSent: false` ; calcul de `until` en fin de journée locale ; journal `access_code_redeemed` sans email.
- `access-codes.test.js` : validation des arguments de `create`, rendu de `list`, agrégats de `stats` sur un jeu d'utilisateurs, `extend`/`disable`, URL encodée dans le QR (décodage du PNG avec `jsqr` en développement, ou au minimum vérification de l'URL passée à `qrcode`).
- `complimentary-notices.test.js` : J-3, J, pas de doublon, pas d'envoi si abonné store, `complimentary_expired` une seule fois, remise à zéro après prolongation.
- `paywall-text.test.js` : nouveaux libellés.
- Webhook : `acquisitionCode` présent dans les événements analytiques.

### Manuels (checklist de livraison)

1. Codes : valide, expiré, complet (`--max 1`, deux emails), inconnu, désactivé.
2. Email nouveau, puis email existant (compte de test déjà connecté).
3. Double activation : même email deux fois → `already_redeemed`.
4. QR : `qr --code TEST-CLUB`, scan au téléphone, la page s'ouvre avec le code prérempli.
5. Email reçu : Gmail et Outlook, liens cliquables, aucun prix.
6. Connexion dans l'app (build 1.3 actuel) avec cet email → Premium actif (rappels, rituel, IA), Réglages « Accès offert (bêta) ».
7. Build 1.4.0 : Réglages « Accès offert par … jusqu'au JJ/MM ».
8. Expiration simulée : `set-complimentary --on --until <hier>` → l'app revient sur le paywall (`source = 'expiration'` en 1.4.0), les données sont toujours là, pushes et IA arrêtés (`skip_non_premium` dans les logs).
9. Notification J-3 et J : `--until` à J+3 et J, attendre la fenêtre du matin → push reçu, tap → paywall (1.4.0).
10. `stats --code TEST-CLUB` cohérent avec ce qui précède.
11. Limite de requêtes : 6 codes inexistants depuis la même IP → 429 générique.

### Vérification du déploiement

Pour chaque Lambda (`discipline-auth`, `-api`, `-capture`, `-pilotage-soir`, `-push-morning`, `-push-evening`, `-push-reminder`, `-push-confirmation`, `-revenuecat-webhook`) : zip, `update-function-code`, `wait function-updated`, `get-function --query Configuration.LastModified`, puis téléchargement du zip déployé (`Code.Location`) et `unzip -p … premium.js | grep complimentaryUntil` (et `grep redeem` pour auth). Pages : `curl -sI https://pilotage.akambi.com/club?code=X` → 200 `text/html`.

---

## 14. Ordre de livraison

1. Table `discipline_access_codes` et IAM (auth, scripts).
2. `premium.js` (×8) et tests → déploiement des 7 Lambdas existantes, sans changement visible (personne n'a encore de `complimentaryUntil`).
3. Auth (redeem, email, `firstLoginAt`), api (`lastSeenAt`), webhook (attribution), push-morning (notifications).
4. `club.html`, nginx, `confidentialite.html`.
5. Scripts, puis un code `TEST-CLUB` et la checklist manuelle 1 à 6 et 8 à 11 avec les builds actuels.
6. Build 1.4.0 (section 8), puis les points 7 et 9 de la checklist.

Les étapes 1 à 5 se déploient **sans nouveau build** et suffisent pour distribuer des codes. Le build 1.4.0 n'ajoute que l'affichage du partenaire et de la date, le routage du tap vers le paywall et l'attribution `source = 'expiration'`.

---

## 15. Décisions (validées le 2026-11-25)

- **Q1** : `already_active` et `already_redeemed` renvoient un message générique sur la page. La date et le détail sont envoyés **par email** à l'adresse concernée (limite : 3 requêtes par heure et par adresse).
- **Q2** : la notification ne mentionne l'essai que si l'utilisateur n'a jamais eu d'`abonnement`. La durée est configurable avec `TRIAL_DAYS_LABEL` (défaut 7, vide = pas de mention).
- **Q3** : activation immédiate, sans double opt-in, avec limites de requêtes.
- **Q4** : un abonné store actif est refusé (`already_active`).
- **Q5** : la course de création de compte sur le même email est acceptée en l'état (§4.4).
- **Q6** : style de `rituel.html`.
- **Q7** : `qrcode` est ajouté en dépendance de développement à la racine.
- **Q8** : lien d'opt-in Android `https://play.google.com/apps/testing/com.akambi.pilotage` (package de `mobile/app.json`).
