# Déploiement — RedSignal 1.2.0

Référence : [spec-release-1.2.md](spec-release-1.2.md). Ce document est
complété à chaque lot.

---

## Lot 1 — Conformité App Store

### 1. Pages web sur pilotage.akambi.com (à faire sur l'EC2)

Adresse de contact affichée sur les deux pages : `akambi@reussiraletranger.com`.

Copier les fichiers, dans la même racine que `verify.html` :

```bash
scp web-fallback/supprimer-compte.html web-fallback/confidentialite.html user@pilotage.akambi.com:/var/www/pilotage/
```

Ajouter dans le bloc `server` de `pilotage.akambi.com`, à côté de
`location = /verify`, **sans toucher** à la location
`/.well-known/apple-app-site-association` :

```nginx
location = /supprimer-compte {
    root /var/www/pilotage;
    default_type text/html;
    try_files /supprimer-compte.html =404;
}

location = /confidentialite {
    root /var/www/pilotage;
    default_type text/html;
    try_files /confidentialite.html =404;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Vérifications :

```bash
curl -sI https://pilotage.akambi.com/supprimer-compte | head -3
curl -sI https://pilotage.akambi.com/confidentialite | head -3
curl -s https://pilotage.akambi.com/.well-known/apple-app-site-association | head -c 200
```

Les deux pages doivent répondre `200` en `text/html`, et l'AASA doit être inchangé.

URLs à déclarer :
- **Play Console** → Contenu de l'application → Suppression des données :
  `https://pilotage.akambi.com/supprimer-compte`
- **App Store Connect** et **Play Console** → Politique de confidentialité :
  `https://pilotage.akambi.com/confidentialite`

### 2. Rétention des journaux CloudWatch (90 jours)

Les deux pages annoncent un effacement des journaux après 90 jours au maximum.
Aujourd'hui, les groupes de logs n'ont **aucune** rétention (conservation sans
limite). La commande ci-dessous applique 90 jours. Elle **efface
définitivement** les logs de plus de 90 jours :

```bash
for g in discipline-api discipline-auth discipline-capture discipline-pilotage-soir \
         discipline-push-confirmation discipline-push-evening discipline-push-morning \
         discipline-push-reminder; do
  aws logs put-retention-policy --region us-east-1 \
    --log-group-name /aws/lambda/$g --retention-in-days 90
done
```

### 3. Compte de démo (review Apple)

Variables d'environnement de `discipline-auth` : `REVIEW_EMAIL` et
`REVIEW_CODE` (au moins 8 caractères, sinon le flux de démo reste désactivé).
Le script ci-dessous **fusionne** ces valeurs avec les variables existantes
(`DISCIPLINE_JWT_SECRET`, `SES_FROM_EMAIL`), qu'un
`update-function-configuration --environment` brut écraserait :

```bash
node scripts/lambda-env-merge.js discipline-auth REVIEW_EMAIL=review@exemple.com REVIEW_CODE="$(openssl rand -hex 6)"
```

Le script n'affiche pas les valeurs. Pour relire le code et le reporter
dans App Store Connect :

```bash
aws lambda get-function-configuration --function-name discipline-auth --region us-east-1 --query 'Environment.Variables.REVIEW_CODE' --output text
```

App Store Connect → la version → Informations pour la vérification de l'app :
- Connexion requise : oui
- Nom d'utilisateur : la valeur de `REVIEW_EMAIL`
- Mot de passe : la valeur de `REVIEW_CODE`
- Notes : « Saisissez l'adresse email ci-dessus et touchez "Recevoir le lien".
  Pour ce compte uniquement, aucun email n'est envoyé : un champ "Code" apparaît.
  Saisissez le mot de passe ci-dessus comme code. »

Suivi des connexions de démo (CloudWatch Logs Insights, groupe
`/aws/lambda/discipline-auth`) :

```
fields @timestamp, result, email, userId, failures
| filter type = "demo_login"
| sort @timestamp desc
```

Après 10 codes erronés en moins d'une heure, `/auth/code` renvoie 429 pendant
une heure. La connexion de démo reste bloquée pendant ce délai.

---

## Lot 3 — Abonnement RevenueCat

### État du déploiement (2026-11-06)

| Lambda | Changement | Déployée |
|---|---|---|
| `discipline-revenuecat-webhook` | **nouvelle**, Function URL publique, authentifiée par `REVENUECAT_WEBHOOK_AUTH` | 17:42 UTC |
| `discipline-api` | `/subscription/sync`, `/events`, `premium` dans `/users/me`, 402 sur recalcul et suggestions | 17:43 UTC |
| `discipline-capture` | 402 si non premium (avant l'appel IA) | 17:43 UTC |
| `discipline-pilotage-soir` | ignore les non-premium (aucun appel IA) | 17:43 UTC |
| `discipline-push-morning` / `-evening` / `-reminder` / `-confirmation` | ignorent les non-premium (ni push, ni SMS) | 17:43–17:44 UTC |

URL du webhook :
`https://bpqri66n4vhfis5wdmhadsvo4m0qemxb.lambda-url.us-east-1.on.aws/`

Accès offert activé le 2026-11-06 pour les 8 comptes existants (testeurs bêta) :

```bash
node dynamo/set-complimentary.js --list
node dynamo/set-complimentary.js --on  --email nouveau@testeur.com
node dynamo/set-complimentary.js --off --email ancien@testeur.com
```

Un testeur qui ne s'est jamais connecté n'a pas encore de compte : le script le
signale (`✗`). Il faudra le relancer après sa première connexion.

### 1. RevenueCat (tableau de bord)

1. Projet → Apps : ajouter l'app **App Store** (bundle `com.akambi.pilotage`,
   clé In-App Purchase / App Store Connect API) et l'app **Play Store**
   (package `com.akambi.pilotage`, JSON du compte de service Google).
2. Products : `redsignal_premium_monthly` et `redsignal_premium_annual`
   (importés depuis les stores).
3. Entitlements : créer `premium` et y attacher les deux produits.
4. Offerings : l'offering **par défaut** (`default`, marquée *Current*) avec
   deux packages, `$rc_monthly` → `redsignal_premium_monthly` et
   `$rc_annual` → `redsignal_premium_annual`.
5. Integrations → Webhooks :
   - URL : celle ci-dessus
   - Authorization header : une valeur secrète, par exemple `Bearer <openssl rand -hex 32>`
   - Environnement : production **et** sandbox (le reviewer Apple achète en sandbox)
   - Bouton « Send test event » : doit renvoyer 200 (voir la vérification ci-dessous)
6. API keys : récupérer les clés **publiques** SDK iOS (`appl_…`) et Android
   (`goog_…`), ainsi qu'une clé **secrète** v1 (`sk_…`).

### 2. Variables d'environnement des Lambdas

Le script fusionne avec les variables existantes et n'affiche pas les valeurs :

```bash
node scripts/lambda-env-merge.js discipline-revenuecat-webhook REVENUECAT_WEBHOOK_AUTH='Bearer <même valeur que dans RevenueCat>'
node scripts/lambda-env-merge.js discipline-api REVENUECAT_SECRET_API_KEY='sk_...'
```

`REVENUECAT_SECRET_API_KEY` active aussi l'effacement des données RevenueCat
lors de la suppression d'un compte.

### 3. Variables EAS (app)

```bash
cd mobile
eas env:create --environment production --name EXPO_PUBLIC_REVENUECAT_IOS_KEY --value appl_xxx --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_REVENUECAT_ANDROID_KEY --value goog_xxx --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_PRIVACY_URL --value https://pilotage.akambi.com/confidentialite --visibility plaintext
```

Faire de même pour les environnements `preview` et `development` si tu fais
des builds de test. Les clés SDK sont publiques par nature : elles ne
permettent aucune lecture de données côté RevenueCat.

### 4. Vérifications

```bash
# Webhook sans en-tête → 401
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://bpqri66n4vhfis5wdmhadsvo4m0qemxb.lambda-url.us-east-1.on.aws/ -d '{}'
```

Après « Send test event » dans RevenueCat, CloudWatch Logs Insights sur
`/aws/lambda/discipline-revenuecat-webhook` :

```
fields @timestamp, type, eventType, result, reason
| filter type like /revenuecat/
| sort @timestamp desc
```

### 5. Événements analytiques (campagnes Facebook)

CloudWatch Logs Insights. Sélectionner les groupes `/aws/lambda/discipline-api`
(`paywall_viewed`, `restore`) et `/aws/lambda/discipline-revenuecat-webhook`
(`trial_started`, `purchase_completed`, `subscription_cancelled`, `expired`) :

```
fields @timestamp, event, userId, source, platform, productId, environment, price, currency
| filter type = "analytics"
| sort @timestamp desc
```

Entonnoir par jour :

```
filter type = "analytics" and (not ispresent(environment) or environment != "SANDBOX")
| stats count(*) as n by event, bin(1d)
```

Les événements envoyés par l'app (`paywall_viewed`, `restore`) n'ont pas de
champ `environment` : `not ispresent(environment)` les garde dans le décompte,
seuls les achats sandbox sont exclus.
