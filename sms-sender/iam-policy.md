# Permissions IAM — Lambda sms-sender-handler

## Politique IAM à attacher au rôle d'exécution du Lambda

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DynamoDBRead",
      "Effect": "Allow",
      "Action": [
        "dynamodb:Scan",
        "dynamodb:GetItem"
      ],
      "Resource": "arn:aws:dynamodb:us-east-1:*:table/coaching-immo-users"
    },
    {
      "Sid": "SNSPublish",
      "Effect": "Allow",
      "Action": "sns:Publish",
      "Resource": "*"
    }
  ]
}
```

## Création via AWS CLI

```bash
# Créer la politique
aws iam create-policy \
  --policy-name SmsSenderPolicy \
  --policy-document file://iam-policy.json \
  --region us-east-1

# Attacher au rôle Lambda
aws iam attach-role-policy \
  --role-name sms-sender-handler-role \
  --policy-arn arn:aws:iam::ACCOUNT_ID:policy/SmsSenderPolicy
```

## Permission resource-based EventBridge → Lambda

EventBridge doit avoir la permission d'invoquer le Lambda.
Voir `eventbridge.md` pour les commandes `aws lambda add-permission`.

## Variables d'environnement Lambda

| Variable          | Valeur                         |
|-------------------|-------------------------------|
| `DYNAMO_TABLE`    | `coaching-immo-users`         |
| `ANTHROPIC_API_KEY` | `sk-ant-xxxx` (clé secrète) |
| `AWS_REGION`      | `us-east-1` (défaut runtime)  |

> `ANTHROPIC_API_KEY` doit être stocké dans AWS Secrets Manager ou Parameter Store
> et injecté comme variable d'environnement chiffrée dans la configuration Lambda.
