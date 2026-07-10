# Pilotage Mobile — Guide de déploiement

## Variables d'environnement requises (SSM ou Lambda env)

| Clé | Description |
|---|---|
| `DISCIPLINE_JWT_SECRET` | Secret JWT (min 32 chars, générer avec `openssl rand -hex 32`) |
| `DYNAMODB_REGION` | Région DynamoDB (défaut: `ca-central-1`) |
| `SES_FROM_EMAIL` | Email expéditeur SES (doit être vérifié dans AWS SES) |
| `APP_DEEP_LINK_BASE` | Deep link base (défaut: `pilotage://auth/verify`) |
| `TABLE_USERS` | Nom table users (défaut: `discipline_users`) |
| `TABLE_MAGIC_TOKENS` | Nom table tokens (défaut: `discipline_magic_tokens`) |
| `TABLE_TASKS` | Nom table tâches (défaut: `discipline_tasks`) |
| `TABLE_SIGNAUX` | Nom table signaux (défaut: `discipline_signaux_soir`) |
| `SOIR_LAMBDA_NAME` | Nom Lambda moteur du soir (défaut: `discipline-pilotage-soir`) |
| `ANTHROPIC_API_KEY` | Clé API Anthropic (capture + pilotage-soir) |

## Phase 1 — Infrastructure DynamoDB

```bash
# 1. Créer les nouvelles tables
cd dynamo && node schema.js

# 2. Activer TTL sur discipline_magic_tokens (via AWS CLI)
aws dynamodb update-time-to-live \
  --table-name discipline_magic_tokens \
  --time-to-live-specification Enabled=true,AttributeName=ttl \
  --region ca-central-1

# 3. Migrer les données akambi (dry-run d'abord)
node dynamo/migrate-akambi.js --dry-run
node dynamo/migrate-akambi.js --delete-old
```

## Phase 2 — Déploiement Lambdas

### discipline-auth
```bash
cd lambdas/auth && npm install
zip -r ../../discipline-auth-deploy.zip .
aws lambda create-function \
  --function-name discipline-auth \
  --runtime nodejs20.x \
  --handler index.handler \
  --zip-file fileb://../../discipline-auth-deploy.zip \
  --role arn:aws:iam::<ACCOUNT_ID>:role/discipline-lambda-role \
  --region us-east-1 \
  --environment Variables="{DISCIPLINE_JWT_SECRET=<secret>,SES_FROM_EMAIL=noreply@akambi-fagbohoun.com}"
```

### discipline-api (tasks, priorities, push)
```bash
cd lambdas/api && npm install
zip -r ../../discipline-api-deploy.zip .
# Créer la fonction Lambda + exposer via API Gateway
```

### discipline-capture (modifié)
```bash
cd lambdas/capture && npm install
zip -r ../../discipline-capture-deploy.zip .
aws lambda update-function-code \
  --function-name discipline-capture \
  --zip-file fileb://../../discipline-capture-deploy.zip \
  --region us-east-1
# Ajouter env var: DISCIPLINE_JWT_SECRET
```

### push-morning + push-evening
```bash
cd lambdas/push-morning && npm install && zip -r ../../../discipline-push-morning.zip .
cd lambdas/push-evening && npm install && zip -r ../../../discipline-push-evening.zip .
# EventBridge rule: rate(15 minutes) pour chaque Lambda
```

## Phase 3 — App Expo

### Prérequis
```bash
npm install -g expo-cli eas-cli
```

### Config
```bash
cd mobile
cp .env.example .env.local
# Renseigner EXPO_PUBLIC_API_BASE avec l'URL API Gateway
npm install
```

### Développement
```bash
expo start
```

### Build TestFlight (preview)
```bash
eas build --profile preview --platform ios
```

## Routes API Gateway

Toutes les routes sont sur le même API Gateway avec les ressources suivantes :

| Route | Lambda |
|---|---|
| `POST /auth/magic-link` | discipline-auth |
| `POST /auth/verify` | discipline-auth |
| `POST /tasks/capture` | discipline-capture |
| `GET /tasks` | discipline-api |
| `PATCH /tasks/{taskId}` | discipline-api |
| `GET /priorities/today` | discipline-api |
| `POST /priorities/recalculate` | discipline-api |
| `POST /push/register` | discipline-api |

## Permissions IAM requises pour discipline-lambda-role

- `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, `Scan` sur les 5 tables discipline
- `ses:SendEmail` (région us-east-1)
- `lambda:InvokeFunction` sur `discipline-pilotage-soir` (pour recalculate)
