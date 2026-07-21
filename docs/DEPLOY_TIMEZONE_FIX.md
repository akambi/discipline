# Fix fuseau horaire — Guide de déploiement manuel

Ce document couvre le déploiement du correctif d'unification date/fuseau
horaire entre `discipline-api` et `discipline-pilotage-soir`. Toutes les
commandes `aws` ci-dessous sont à exécuter manuellement (accès credentials
requis) — rien n'a été exécuté automatiquement.

## 0. Résumé des changements

| Composant | Changement |
|---|---|
| `discipline-api` | `getTodayDate()` (UTC pur) remplacé par `getLocalDateString(timezone)` dans `handleGetPrioritiesToday`, `handleRecalculate`, `handleConfirmPriorities`. Le timezone est lu sur `discipline_users` (fallback `America/Montreal`). |
| `discipline-pilotage-soir` | `getNextLocalDate(timezoneOffset)` remplacé par `getLocalDateString(timezone, 1)`. `processUser` prend désormais un `timezone` IANA au lieu d'un offset numérique. Les points d'appel lisent `user.timezone ?? 'America/Montreal'` au lieu de `user.timezoneOffset ?? -4`. |
| `discipline_users` | Aucune migration. Le champ `timezoneOffset` n'est plus lu nulle part mais n'est **pas** supprimé des enregistrements existants — `timezone` (IANA, déjà présent) est la seule source de vérité désormais. |
| Mobile (`priorities.tsx`) | Affichage de la date corrigé : parsing manuel `YYYY-MM-DD` → `new Date(year, month-1, day)` (constructeur local) au lieu de `new Date(dateString)` (interprété en UTC, affichait la veille dans les fuseaux à décalage négatif). |

Aucune nouvelle permission IAM, aucune nouvelle table, aucune nouvelle
variable d'environnement — uniquement du code applicatif.

## 1. Déploiement des Lambdas

### discipline-api (mise à jour)

```bash
cd lambdas/api && npm install
zip -r ../../discipline-api-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-api \
  --zip-file fileb://../../discipline-api-deploy.zip \
  --region us-east-1
```

### discipline-pilotage-soir (mise à jour)

```bash
cd lambdas/pilotage-soir && npm install
zip -r ../../discipline-pilotage-soir-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-pilotage-soir \
  --zip-file fileb://../../discipline-pilotage-soir-deploy.zip \
  --region us-east-1
```

## 2. Mobile

Changement JS pur dans `app/(tabs)/priorities.tsx`, pas de module natif —
un reload Metro / republish OTA suffit, pas besoin de rebuild EAS.

## 3. Vérification post-déploiement

- [ ] Invoquer `discipline-pilotage-soir` pour un utilisateur avec
      `timezone: "America/Montreal"` (`node index.js --userId=<id> --dry-run`
      ou via `/priorities/recalculate`) et noter la `date` écrite dans
      `discipline_signaux_soir`.
- [ ] Appeler `GET /priorities/today` pour ce même utilisateur le
      lendemain (ou simuler l'heure système) et vérifier que la `date`
      retournée correspond exactement à celle écrite à l'étape
      précédente — plus de `empty: true` alors que des signaux existent.
- [ ] Répéter le test avec un utilisateur simulé sur `timezone:
      "Europe/Paris"` — la date calculée doit être correcte dans ce
      fuseau, pas décalée par rapport à Montréal.
- [ ] `POST /priorities/confirm` écrit bien sur la même clé `date` que
      celle vue par `GET /priorities/today` juste avant (plus de
      `404 Aucune priorité à confirmer`).
- [ ] Dans l'app mobile, ouvrir l'écran Priorités à Montréal (fuseau
      UTC-4/UTC-5) et vérifier que la date affichée est le jour courant,
      pas la veille.
- [ ] Changer d'onglet puis revenir sur Priorités (ou pull-to-refresh) :
      les signaux restent visibles, pas seulement juste après un recalcul
      manuel.
