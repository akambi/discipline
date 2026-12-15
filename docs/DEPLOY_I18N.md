# Deploy — RedSignal 1.6.0, French / English

Spec: `docs/SPEC-i18n.md`. Branch: `feat/i18n` (from `release/1.5.1`).

Rule throughout: **a user with no `language` stays in French.** That covers every 1.5.x app, every account created before 1.6.0, and any request without `Accept-Language` or a `language` field. So the backend can ship first without changing anything for current users.

---

## 1. Order

| # | What | Delivery | Blocks the app? |
|---|---|---|---|
| 1 | Lambdas (8) | zip + `update-function-code` | Yes: deploy **before** 1.6.0 reaches users |
| 2 | Web pages (5) | `scp` to nginx | No, but needed for the EN store listings |
| 3 | EN Circle content | DynamoDB (`titreEn`, `contenuEn`) | No: EN users see an empty Circle until it's there |
| 4 | App 1.6.0 | **New EAS build, both stores** | — |
| 5 | Store listings EN | App Store Connect / Play Console (manual) | Needed before you submit 1.6.0 |

Nothing changes in DynamoDB schemas, IAM, env vars, or the RevenueCat dashboard.

---

## 2. Lambdas

Each folder is zipped whole (`zip -r .`), so the new `i18n.js` ships automatically. **`i18n.js` is the same file in all 8 folders; `goalContext.js` is the same in `api`, `capture` and `pilotage-soir`.** `tests/i18n.test.js` fails if a copy drifts.

| Lambda | Folder | Change |
|---|---|---|
| discipline-api | `lambdas/api` | `language` on `GET`/`PATCH /users/me`; errors translated via `Accept-Language`; Circle filtered for EN; language passed to Claude (clarification, first actions, suggestions) |
| discipline-auth | `lambdas/auth` | Magic-link email in the chosen language; language kept on the token, then set on new accounts; `/club` redeem + emails in EN |
| discipline-capture | `lambdas/capture` | Errors translated; prompt context per language |
| discipline-pilotage-soir | `lambdas/pilotage-soir` | Signals (`raison`, `question`) in the user's language; `langue` stored on the signals item |
| discipline-push-morning | `lambdas/push-morning` | Title + free-access notices (J-3 / J0) |
| discipline-push-evening | `lambdas/push-evening` | Title |
| discipline-push-reminder | `lambdas/push-reminder` | Title; the AI question is used only if it was written in the user's language |
| discipline-push-confirmation | `lambdas/push-confirmation` | Ritual / review push and SMS, `?lang=en` links, confirmation page |

For each one (same commands as the earlier deploy docs):

```bash
cd lambdas/<folder> && npm ci --omit=dev && rm -f ../../discipline-<name>-deploy.zip && zip -r ../../discipline-<name>-deploy.zip . && cd ../..
aws lambda update-function-code --function-name discipline-<name> --zip-file fileb://discipline-<name>-deploy.zip --region us-east-1
```

Check after deploying (current users unchanged):
- `GET /users/me` on a French account → `"language": "fr"`, and the record has no `language` field written.
- Next morning push to a French account: same title as yesterday.

`dynamo/notify-cercle-event.js` (run locally when publishing a Circle event) now sends EN users `titreEn` / `contenuEn`, and **skips them with a warning** when the event has no translation.

---

## 3. Web pages

```bash
scp web-fallback/confidentialite.html web-fallback/supprimer-compte.html web-fallback/verify.html web-fallback/rituel.html web-fallback/club.html user@pilotage.akambi.com:/var/www/pilotage/
```

| Page | Language picked by |
|---|---|
| `confidentialite`, `supprimer-compte` | `?lang=fr|en`, else browser language (non-French browser → EN, for store reviewers) |
| `club` | same; the chosen language is sent to the server, so account, email and reminders match |
| `verify`, `rituel` | `?lang=en` only (added by the server for EN accounts); French otherwise |

URLs for the store listings: `https://pilotage.akambi.com/confidentialite?lang=en` and `https://pilotage.akambi.com/supprimer-compte?lang=en`.

The privacy policy now mentions the app language among stored data; its "last updated" date is 15 December 2026 (FR and EN).

---

## 4. Circle in English

EN users never see French Circle text. An event shows up for them only if it has both `titreEn` and `contenuEn`. **Add those two attributes to each event you want EN users to see** (existing and new). Until then, their Circle shows the empty state.

---

## 5. App 1.6.0: new native build

**Needs a store build** (not OTA): `expo-localization` and `expo-updates` are new native modules, and `app.json` adds `locales` (translated iOS permission prompts and app name) and `CFBundleAllowMixedLocalizations`.

`mobile/ios` and `mobile/android` are git-ignored, so EAS generates them from `app.json` (no prebuild needed). **Do not run `expo prebuild --clean`.** If you build locally from a checkout that has old `ios/` / `android/` folders, they won't have the new config.

```bash
cd mobile
npx eas build --platform all --profile production
```

`app.json` is already set: version `1.6.0`, `runtimeVersion: { policy: "appVersion" }`, `updates.url` = the project's EAS Update URL; `eas.json` gives each profile a channel (`development`, `preview`, `production`). `eas update:configure` should report nothing to change. Run it once to confirm.

**After 1.6.0 is live**, text fixes ship OTA without review:

```bash
cd mobile
npx eas update --channel production --message "fix: EN wording"
```

That only reaches 1.6.0 builds (runtime = app version). Anything native, or a new version number, still needs a build.

---

## 6. Stores (manual)

### App Store Connect
1. **App Information** → add **English (Canada)** and **English (U.S.)**: name, subtitle, privacy policy URL (`…/confidentialite?lang=en`).
2. **Version 1.6.0** → each EN localization: description, keywords, promotional text, What's New, support/marketing URLs, **EN screenshots** (6.7" and 6.5").
3. **Subscriptions** → the group → **Localization**: EN display name.
4. **Each subscription** (monthly, annual) → **Localization**: EN display name + description.
5. **App Review notes**: "Language: Settings → Language (Français / English). New installs pick the device language."

### Play Console
1. **Main store listing → Manage translations → Add English (en-US, en-CA)**: title, short and full description, EN screenshots, feature graphic if it has French text.
2. **Monetize → Subscriptions → each product**: EN name and benefits.
3. **Release notes** EN for 1.6.0.
4. **App content**: account deletion URL `…/supprimer-compte?lang=en`, privacy policy URL.

RevenueCat: nothing to change (the paywall is in the app; prices come from the store, already in the storefront currency).

---

## 7. Behaviour reference

| Situation | Language |
|---|---|
| Update 1.5.x → 1.6.0, signed in | **French**, no language screen, nothing written to the server |
| New install, signed out | Language screen first, device language pre-selected (French device → FR, anything else → EN) |
| Picks a language before signing up | New account gets it; magic-link email in it |
| Settings → Language | Applied immediately (no restart), saved on the device and on the account |
| Signs in on another device | Takes the account's language (a choice made on that device before signing in wins and is saved) |
| Account with no `language` | French everywhere, server and app |

Not translated, by design: task and goal text the user wrote; iOS/Android system dialogs (follow the phone's language); the Alexa skill (French only).
