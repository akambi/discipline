# Déploiement bilan-form

## Déploiement S3 + CloudFront

### Option A — S3 Static Website + CloudFront (recommandé)

```bash
# 1. Créer le bucket
aws s3 mb s3://bilan-reussiraletranger --region us-east-1

# 2. Uploader les fichiers (exclure lambda/ et .md)
aws s3 sync . s3://bilan-reussiraletranger \
  --exclude "lambda/*" \
  --exclude "*.md" \
  --exclude ".DS_Store" \
  --delete

# 3. Activer le site statique
aws s3 website s3://bilan-reussiraletranger \
  --index-document index.html \
  --error-document index.html

# 4. Rendre le bucket public
aws s3api put-bucket-policy \
  --bucket bilan-reussiraletranger \
  --policy '{
    "Version":"2012-10-17",
    "Statement":[{
      "Effect":"Allow",
      "Principal":"*",
      "Action":"s3:GetObject",
      "Resource":"arn:aws:s3:::bilan-reussiraletranger/*"
    }]
  }'
```

**CloudFront :**
1. AWS Console → CloudFront → Create Distribution
2. Origin : `bilan-reussiraletranger.s3-website-us-east-1.amazonaws.com`
3. Alternate domain name (CNAME) : `bilan.reussiraletranger.com`
4. SSL Certificate : Request/import via ACM pour `bilan.reussiraletranger.com`
5. Default root object : `index.html`
6. Dans Route 53 : ajouter un enregistrement CNAME `bilan` → distribution CloudFront

### Option B — Serveur existant reussiraletranger.com

```bash
# Uploader via rsync ou FTP
rsync -av --exclude='lambda/' --exclude='*.md' \
  ./ user@reussiraletranger.com:/var/www/bilan/

# Configuration nginx pour le sous-domaine
# Dans /etc/nginx/sites-available/bilan.reussiraletranger.com :
server {
    listen 443 ssl;
    server_name bilan.reussiraletranger.com;
    root /var/www/bilan;
    index index.html;
    try_files $uri $uri/ /index.html;
}
```

---

## Lambda bilan-form-handler

### 1. Installer les dépendances

```bash
cd bilan-form/lambda
npm install
```

### 2. Zipper pour le déploiement

```bash
cd bilan-form/lambda
zip -r ../bilan-form-handler.zip .
```

### 3. Créer la Lambda

```bash
aws lambda create-function \
  --function-name bilan-form-handler \
  --runtime nodejs20.x \
  --role arn:aws:iam::ACCOUNT_ID:role/lambda-dynamodb-role \
  --handler bilan-form-handler.handler \
  --zip-file fileb://../bilan-form-handler.zip \
  --region us-east-1 \
  --environment Variables='{
    "DYNAMO_TABLE":"coaching-immo-users",
    "ALLOWED_ORIGIN":"https://bilan.reussiraletranger.com"
  }'
```

### 4. Mettre à jour une Lambda existante

```bash
aws lambda update-function-code \
  --function-name bilan-form-handler \
  --zip-file fileb://../bilan-form-handler.zip \
  --region us-east-1
```

### 5. Variables d'environnement requises

| Variable        | Valeur par défaut             | Description             |
|-----------------|-------------------------------|-------------------------|
| `DYNAMO_TABLE`  | `coaching-immo-users`         | Table DynamoDB          |
| `ALLOWED_ORIGIN`| `https://bilan.reussiraletranger.com` | Origine CORS   |

### 6. IAM — rôle d'exécution

Le rôle doit avoir au minimum :

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["dynamodb:GetItem", "dynamodb:PutItem"],
      "Resource": "arn:aws:dynamodb:us-east-1:*:table/coaching-immo-users"
    },
    {
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:*:*:*"
    }
  ]
}
```

---

## Vérification post-déploiement

### Vérifier le Lambda

```bash
node -c bilan-form/lambda/bilan-form-handler.js
# => bilan-form/lambda/bilan-form-handler.js is OK
```

### Test hebdo

```
https://bilan.reussiraletranger.com/hebdo.html?userId=TEST&prenom=Betty&mode=Allègement&signal=Tester+une+action&q4=As-tu+testé+ton+action+%3F&semaine=2026-W23
```

Attendu :
- Titre : "Bonjour Betty — Mode Allègement"
- Q4 visible avec le texte "As-tu testé ton action ?"
- Signal en italique sous Q4

### Test mensuel

```
https://bilan.reussiraletranger.com/mensuel.html?userId=TEST&prenom=Betty&mois=2026-05&manquants=epargne,score_credit
```

Attendu :
- Titre : "Bilan mensuel — Mai 2026"
- Deux champs : "Solde épargne actuel ($)" et "Score de crédit"
