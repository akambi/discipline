# RedSignal 1.2.0 — build, configuration et tests manuels

Références : [spec-release-1.2.md](spec-release-1.2.md) ·
[DEPLOY_RELEASE_1.2.md](DEPLOY_RELEASE_1.2.md) (commandes détaillées).

---

## 1. Version et build

| | Valeur |
|---|---|
| `expo.version` (app.json) | **1.2.0** |
| iOS buildNumber | géré par EAS (`appVersionSource: remote`) : dernier **11**, prochain **12** (`autoIncrement`) |
| Android versionCode | géré par EAS : dernier **4**, prochain **5** (`autoIncrement`) |

Commande de build (**à lancer seulement quand toute la section 2 est faite**) :

```bash
cd mobile
eas build --platform all --profile production --auto-submit
```

Avant de lancer :

```bash
eas env:list --environment production
eas build:version:get --platform all --profile production
```

La première commande doit lister les 3 variables `EXPO_PUBLIC_*`. Sans les
clés RevenueCat, le build fonctionne mais le paywall affiche « Offres
indisponibles », ce qui entraînerait un **refus en review**.

`--auto-submit` utilise le profil `submit.production` de `eas.json`, vide
aujourd'hui. En mode non interactif, il faut renseigner au minimum :

```json
"submit": {
  "production": {
    "ios":     { "ascAppId": "<Apple ID numérique de l'app dans App Store Connect>" },
    "android": { "track": "internal" }
  }
}
```

Côté Android, la clé du compte de service Google Play doit être enregistrée
dans EAS (`eas credentials` → Android → Google Service Account), ou indiquée
via `serviceAccountKeyPath` dans un fichier hors repo.

---

## 2. Configuration à faire toi-même

### App Store Connect
- [ ] Abonnements → groupe d'abonnements « RedSignal Premium » avec
      `redsignal_premium_monthly` (14,99 $ US / mois) et
      `redsignal_premium_annual` (99,99 $ US / an).
- [ ] Sur chaque produit : offre d'introduction **gratuite, 1 semaine**
      (nouveaux abonnés), noms et descriptions localisés (fr), capture d'écran
      de review.
- [ ] Produits rattachés à la version 1.2.0 (« Achats intégrés et abonnements »
      sur la page de la version). Pour un premier abonnement, ils doivent être
      soumis **avec** la version.
- [ ] Contrats « Applications payantes » signés, informations bancaires et fiscales complètes.
- [ ] URL de la politique de confidentialité : `https://pilotage.akambi.com/confidentialite`.
- [ ] Description de l'app : lien vers les Conditions d'utilisation (EULA Apple standard)
      et vers la politique de confidentialité (exigé pour les abonnements, règle 3.1.2).
- [ ] Confidentialité de l'app (« étiquettes ») : email, identifiant utilisateur,
      contenu utilisateur (tâches), achats, numéro de téléphone (facultatif) ;
      aucun suivi publicitaire.
- [ ] Informations pour la review : compte de démo (`REVIEW_EMAIL` / `REVIEW_CODE`)
      et note expliquant la connexion par code (texte prêt dans DEPLOY_RELEASE_1.2.md §3).
- [ ] Compte testeur sandbox (Utilisateurs et accès → Sandbox) pour tes propres tests.
- [ ] Nom, sous-titre, mots-clés, captures RedSignal ; icône et écran de lancement mis à jour.

### Play Console
- [ ] Produits → Abonnements : `redsignal_premium_monthly` et `redsignal_premium_annual`,
      chacun avec un forfait de base (mensuel / annuel) et une **offre d'essai gratuit
      7 jours** (éligibilité : nouveaux clients).
- [ ] Contenu de l'app → Suppression des données : `https://pilotage.akambi.com/supprimer-compte`.
- [ ] Contenu de l'app → Politique de confidentialité : `https://pilotage.akambi.com/confidentialite`.
- [ ] Sécurité des données : mêmes déclarations que côté Apple.
- [ ] Accès à l'application : instructions de connexion avec le compte de démo.
- [ ] Testeurs de licence (Paramètres → Test de licence) pour les achats de test.
- [ ] Compte de service avec accès à l'API Google Play (pour RevenueCat et `--auto-submit`).
- [ ] Fiche : nom, description courte et longue, captures, icône, image de présentation.

### RevenueCat
- [ ] Apps App Store et Play Store configurées (clé API App Store Connect, JSON du compte de service).
- [ ] Entitlement `premium` ← les 2 produits.
- [ ] Offering `default` (Current) : `$rc_monthly` et `$rc_annual`.
- [ ] Webhook : URL `https://bpqri66n4vhfis5wdmhadsvo4m0qemxb.lambda-url.us-east-1.on.aws/`,
      en-tête Authorization, production + sandbox. « Send test event » → 200.

### Variables d'environnement
| Où | Variable | Commande |
|---|---|---|
| Lambda `discipline-auth` | `REVIEW_EMAIL`, `REVIEW_CODE` | `node scripts/lambda-env-merge.js discipline-auth REVIEW_EMAIL=… REVIEW_CODE=…` |
| Lambda `discipline-revenuecat-webhook` | `REVENUECAT_WEBHOOK_AUTH` | `node scripts/lambda-env-merge.js discipline-revenuecat-webhook REVENUECAT_WEBHOOK_AUTH='Bearer …'` |
| Lambda `discipline-api` | `REVENUECAT_SECRET_API_KEY` | `node scripts/lambda-env-merge.js discipline-api REVENUECAT_SECRET_API_KEY=sk_…` |
| EAS `production` | `EXPO_PUBLIC_REVENUECAT_IOS_KEY`, `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY`, `EXPO_PUBLIC_PRIVACY_URL` | `eas env:create --environment production …` |

### Serveur web (EC2)
- [ ] `supprimer-compte.html` et `confidentialite.html` copiés, blocs nginx ajoutés,
      `curl -I` → 200 sur les deux pages, AASA inchangé.
- [ ] Rétention CloudWatch 90 jours appliquée (annoncée sur les deux pages).

---

## 3. Tests manuels

Sur un build TestFlight (iOS) et un build piste interne (Android). Les achats
s'y font automatiquement en sandbox / test : rien n'est facturé. Pour chaque test,
vérifier aussi les logs indiqués.

### Connexion
- [ ] **Connexion normale** : email → lien reçu (expéditeur « RedSignal ») →
      ouverture de l'app → onglets. Faute de frappe (`gmail.con`) → suggestion de correction.
- [ ] **Connexion de démo** : `REVIEW_EMAIL` → aucun email, champ « Code » →
      bon code → connecté. Mauvais code → « Code invalide ».
      Log `demo_login` (success / failure) dans `/aws/lambda/discipline-auth`.
- [ ] Le compte de démo voit le paywall comme un nouvel utilisateur (aucun accès offert).

### Déconnexion et suppression
- [ ] **Déconnexion** : Réglages → Se déconnecter → confirmer → écran de connexion.
      Plus aucun push reçu sur ce téléphone (le token est retiré côté serveur).
- [ ] **Suppression sans abonnement** : Réglages → Supprimer mon compte → 2 confirmations
      → écran de connexion, alerte « Compte supprimé ». Reconnexion avec le même email
      → nouveau compte vide (onboarding). Log `account_deleted`.
- [ ] **Suppression avec abonnement actif** : alerte préalable « Ton abonnement reste actif »
      → « Gérer mon abonnement » ouvre les réglages du store ; « Continuer » poursuit.
- [ ] Suppression en mode avion → message d'erreur, toujours connecté, nouvel essai possible.

### Étiquettes (lot 2)
- [ ] Tâches et Priorités affichent le **nom** de la réalisation, tronqué « … » s'il est long.
- [ ] Supprimer une réalisation → ses tâches n'affichent plus d'étiquette (aucun identifiant technique).

### Abonnement
- [ ] **Paywall à l'onboarding** : nouveau compte → création d'une réalisation → paywall.
      Annuel pré-sélectionné, « Recommandé », « Économise 44 % », prix localisés,
      « 7 jours gratuits, puis … par an. Renouvellement automatique, annulable à tout moment. »,
      Restaurer, Conditions d'utilisation et Politique de confidentialité (les deux liens s'ouvrent).
- [ ] **✕** → onglets en mode limité : Capturer et Priorités verrouillés, rappels grisés,
      Tâches et Réglages accessibles.
- [ ] **Achat sandbox annuel** : « Commencer l'essai gratuit » → paiement sandbox →
      Capturer déverrouillé immédiatement. Réglages : « Essai gratuit en cours — se termine le … ».
      Logs : `trial_started` (webhook) et `revenuecat_sync` (api).
- [ ] **Achat sandbox mensuel** (avec un autre testeur sandbox) : même parcours, produit mensuel.
- [ ] **Restauration** : supprimer et réinstaller l'app, se reconnecter → Réglages ou paywall
      → Restaurer mes achats → « Achats restaurés », accès rétabli. Log `restore` (found: true).
      Avec un compte store sans achat → « Aucun achat à restaurer ».
- [ ] **Annulation via les réglages** : Réglages → Gérer / annuler mon abonnement → annuler dans
      le store → statut « Essai gratuit annulé » ou « Annulé — accès jusqu'au … », accès conservé.
      Log `subscription_cancelled`.
- [ ] **Expiration** : en sandbox, les périodes sont accélérées (1 an ≈ 1 h, 1 semaine d'essai ≈ 3 min
      sur iOS). Après expiration : mode limité, paywall au lancement suivant, statut « Expiré ».
      Log `expired` ; `discipline_users.abonnement.status = expired`.
- [ ] Essai déjà consommé (même compte sandbox) : le paywall affiche « S'abonner » sans mention d'essai.

### Accès offert et rappels
- [ ] **Testeur bêta** (`complimentary`) : aucun paywall, Réglages « Accès offert (bêta) »,
      capture, priorités et rappels fonctionnels.
      `node dynamo/set-complimentary.js --off --email …` → mode limité au prochain lancement ;
      `--on` → accès rétabli.
- [ ] **Rappels bloqués après expiration** : avec le compte expiré du test précédent, régler un
      rappel à l'heure suivante → aucun push ni SMS reçu. Log `skip_non_premium`
      (`count` ≥ 1) dans les Lambdas push. Un compte premium reçoit bien le sien au même moment.
- [ ] **Serveur** : un compte non premium qui force la capture (ancienne app 1.1) → 402 ;
      la 1.2 ouvre le paywall.

### Divers
- [ ] Permissions iOS : textes « RedSignal utilise le micro pour que tu puisses dicter tes tâches. »
      et « RedSignal transcrit ta voix en texte pour créer tes tâches. » ; aucune demande d'accès
      à la photothèque.
- [ ] Réglages → Système → Version : **1.2.0**.
