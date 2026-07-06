# Règles EventBridge — SMS Sender coaching immo

## Règle 1 — Bilan hebdomadaire (vendredi 17h Montréal)

- **Name** : `coaching-bilan-hebdo`
- **Schedule** : `cron(0 21 ? * FRI *)` — 21h UTC = 17h EDT (UTC-4)
- **Target** : Lambda `sms-sender-handler`
- **Input constant** : `{"detail-type": "CoachingBilanHebdo"}`

## Règle 2 — Bilan mensuel (fenêtre 25-31 du mois, 17h Montréal)

- **Name** : `coaching-bilan-mensuel`
- **Schedule** : `cron(0 21 25-31 * ? *)` — se déclenche du 25 au 31 de chaque mois
- **Target** : Lambda `sms-sender-handler`
- **Input constant** : `{"detail-type": "CoachingBilanMensuel"}`

> Le Lambda vérifie lui-même si on est dans la fenêtre "avant le bilan mensuel"
> (3–10 jours avant le 1er jour actif du mois suivant) — sinon il ne fait rien.

---

## Création via AWS CLI

### Règle hebdo

```bash
aws events put-rule \
  --name coaching-bilan-hebdo \
  --schedule-expression "cron(0 21 ? * FRI *)" \
  --state ENABLED \
  --region us-east-1

aws events put-targets \
  --rule coaching-bilan-hebdo \
  --region us-east-1 \
  --targets '[{
    "Id": "1",
    "Arn": "arn:aws:lambda:us-east-1:ACCOUNT_ID:function:sms-sender-handler",
    "Input": "{\"detail-type\":\"CoachingBilanHebdo\"}"
  }]'
```

### Règle mensuelle

```bash
aws events put-rule \
  --name coaching-bilan-mensuel \
  --schedule-expression "cron(0 21 25-31 * ? *)" \
  --state ENABLED \
  --region us-east-1

aws events put-targets \
  --rule coaching-bilan-mensuel \
  --region us-east-1 \
  --targets '[{
    "Id": "1",
    "Arn": "arn:aws:lambda:us-east-1:ACCOUNT_ID:function:sms-sender-handler",
    "Input": "{\"detail-type\":\"CoachingBilanMensuel\"}"
  }]'
```

### Permission EventBridge → Lambda

```bash
aws lambda add-permission \
  --function-name sms-sender-handler \
  --statement-id EventBridgeHebdo \
  --action lambda:InvokeFunction \
  --principal events.amazonaws.com \
  --source-arn arn:aws:events:us-east-1:ACCOUNT_ID:rule/coaching-bilan-hebdo \
  --region us-east-1

aws lambda add-permission \
  --function-name sms-sender-handler \
  --statement-id EventBridgeMensuel \
  --action lambda:InvokeFunction \
  --principal events.amazonaws.com \
  --source-arn arn:aws:events:us-east-1:ACCOUNT_ID:rule/coaching-bilan-mensuel \
  --region us-east-1
```

Remplacer `ACCOUNT_ID` par l'ID du compte AWS (ex: `123456789012`).

---

## Notes

- **Timezone** : les crons EventBridge sont en UTC. 17h EDT = 21h UTC.
- **Heure d'hiver** : passer à `cron(0 22 ? * FRI *)` pour maintenir 17h EST (UTC-5).
- Le champ `detail-type` dans le JSON `Input` permet au Lambda de distinguer les deux triggers
  sans ambiguïté, même si le Lambda est déclenché manuellement via la console.
