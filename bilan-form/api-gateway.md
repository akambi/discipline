# API Gateway — Setup bilan-form-handler

## Prérequis

Lambda `bilan-form-handler` déployée dans `us-east-1` (voir `deploy.md`).

## Créer l'API Gateway

### 1. Créer l'API

- AWS Console → **API Gateway** → **Create API**
- Choisir **REST API** (pas HTTP API — le CORS manuel est plus simple)
- API name : `bilan-form`
- Endpoint type : **Regional**

### 2. Créer la ressource `/bilan`

- Actions → **Create Resource**
- Resource name : `bilan`
- Resource path : `/bilan`
- Cocher **Enable API Gateway CORS** (ajoute OPTIONS automatiquement)

### 3. Méthode POST

- Sélectionner `/bilan` → Actions → **Create Method** → `POST`
- Integration type : **Lambda Function**
- Use Lambda Proxy integration : ✅ coché
- Lambda Region : `us-east-1`
- Lambda Function : `bilan-form-handler`
- Sauvegarder → autoriser le rôle IAM

### 4. Méthode OPTIONS (preflight CORS)

API Gateway génère OPTIONS automatiquement si CORS est activé.

Si absent : Actions → Create Method → `OPTIONS`
- Integration type : **Mock**
- Integration Response : ajouter les headers :
  - `Access-Control-Allow-Origin`  → `'https://bilan.reussiraletranger.com'`
  - `Access-Control-Allow-Methods` → `'POST,OPTIONS'`
  - `Access-Control-Allow-Headers` → `'Content-Type'`

### 5. Déployer

- Actions → **Deploy API**
- Stage : `prod`
- Noter l'URL générée :  
  `https://API_ID.execute-api.us-east-1.amazonaws.com/prod/bilan`

### 6. Mettre à jour `API_ENDPOINT`

Remplacer `API_ID` dans `hebdo.html` et `mensuel.html` :

```
const API_ENDPOINT = 'https://VOTRE_API_ID.execute-api.us-east-1.amazonaws.com/prod/bilan';
```

## IAM — permissions Lambda

Le rôle d'exécution de `bilan-form-handler` doit avoir :

```json
{
  "Effect": "Allow",
  "Action": [
    "dynamodb:GetItem",
    "dynamodb:PutItem"
  ],
  "Resource": "arn:aws:dynamodb:us-east-1:*:table/coaching-immo-users"
}
```

## Test rapide

```bash
curl -X POST https://akfcny28g4.execute-api.us-east-1.amazonaws.com/prod/bilan \
  -H "Content-Type: application/json" \
  -d '{
    "type": "hebdo",
    "userId": "TEST_USER",
    "semaine": "2026-W23",
    "reponses": {"budget": true, "epargne": true, "credit": false}
  }'
```

Réponse attendue : `{"success":true,"score":2,"prenom":"Betty"}`
