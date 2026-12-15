# SPEC — French / English for RedSignal (i18n)

Status: **draft, waiting for approval** · Author: Claude · 2026-12-15
Target: RedSignal **1.6.0**, live in both stores before the 30-day challenge starts on **Monday, January 11, 2027**.

---

## 0. Audit findings that shape this spec

1. **The current branch is on the wrong base.** `feat/defi-redsignal` is cut from `main`, and `main` is 11 commits behind `release/1.5.1`. The shipped RedSignal app (paywall, RevenueCat, clarification interview, ritual, drift cards, partner codes) and the matching Lambdas exist **only on `release/1.5.1`**. On `main`, the app is still "Pilotage" with no paywall. This audit was done on `release/1.5.1`, exported read-only. **The work must start from a new `feat/i18n` branch cut from `release/1.5.1`.**
2. **The app can't receive OTA updates today.** `expo-updates` isn't installed (only `expo-updates-interface`, pulled in transitively), so every app change goes through a store build. Some docs (`DEPLOY_TIMEZONE_FIX.md`, `DEPLOY_FALLBACK_WEB.md`) mention "republish OTA", but that path doesn't exist in the binary.
3. **`expo-localization` isn't installed.** It's a native module, so this feature **requires a new store build**, whatever else we decide (see §9).
4. **No i18n layer exists.** All text is inline French. Locale `fr-CA` is hard-coded in 6 places: dates (`lib/labels.ts`, `lib/paywallText.ts`), speech recognition (`lib/speech.ts`, `SPEECH_LANG = 'fr-CA'`), and relative times (`app/cercle.tsx`).
5. **The backend is French in 4 places:** static push titles and bodies, SES emails, API error messages, and **Claude prompts that produce user-visible French text**: the signal's `raison` and `question` (`computeSignaux.js`), task suggestions, and the clarification interview.
6. **The defi page is already bilingual.** `defi-redsignal/site` and its emails (`api/emails/en.mjs`) handle FR/EN with `navigator.language` detection and `?lang=`. One small gap remains (see §8).
7. **The paywall is custom code** (`app/paywall.tsx` + `lib/paywallText.ts`), not a RevenueCat remote paywall. All its text is in the bundle, so we translate it ourselves. Prices (`priceString`) come from the store and are already formatted in the storefront's currency.

---

## 1. Requirements → decisions

| # | Requirement | Decision |
|---|---|---|
| 1 | Languages | `fr`, `en`. Type `Language = 'fr' \| 'en'`. |
| 2 | Default language | First launch: `getLocales()[0].languageCode === 'fr'` → `fr`, else `en`. **Exception: existing installs** (an `auth_user` key in AsyncStorage but no `app_language`) → `fr`, so nobody gets switched by the update. |
| 3a | Onboarding selector | New screen `app/(auth)/language.tsx`, shown **once** before the email screen, with the device language pre-selected. Also a small `FR · EN` toggle in the email screen header, for users who skipped past it. |
| 3b | Settings | A **Langue / Language** row in the *Profil* section of `(tabs)/settings.tsx`. Applies immediately via `i18n.changeLanguage()`, no restart needed. |
| 4 | Persistence | Local: AsyncStorage `app_language = { value, source }`. Server: `discipline_users.language`. Sync rules in §3. |
| 5 | UI strings | `i18next` + `react-i18next` + `intl-pluralrules`. ~430 keys. Reasons in §2. |
| 6 | Backend | Each user-facing text reads `user.language ?? 'fr'`. Pre-login calls use an `Accept-Language` header. Details in §4. |
| 7 | Dates and numbers | Shared `lib/format.ts` helpers take their locale from the current language (`fr-CA` / `en-CA`). The server does the same. |
| 8 | Paywall / stores | In-app texts translated. Manual store checklist in §7. |
| 9 | Defi page | Already bilingual. One small leftover in §8. |

---

## 2. Library choice: i18next + react-i18next

- **The standard choice for React Native.** It provides a `useTranslation()` hook that re-renders on `changeLanguage()`, which gives the "applied immediately" behavior for free, including tab titles in `(tabs)/_layout.tsx`.
- **Plurals and interpolation** cover what we need: "il y a 3 jours" / "3 days ago", "1 réalisation active" / "2 active goals", and trial durations "7 jours" / "7 days". It uses JSON format v4 (`_one` / `_other`). French plural rules (0 and 1 are singular) come from `Intl.PluralRules`.
- **Hermes doesn't implement `Intl.PluralRules`.** The i18next React Native docs require the `intl-pluralrules` polyfill, imported before i18next. It's pure JavaScript, with no native code.
- **Synchronous init** with bundled JSON (`resources`): translations are ready on the first render, with no flash of keys and no network.
- **No native code** for i18next itself. Only `expo-localization` needs the build.
- **Alternatives rejected:**
  - `i18n-js`: weaker plural support and no ready-made hook.
  - `lingui`: needs a Babel macro and a compile step, too much for this timeline.
  - A homemade dictionary: we'd end up re-implementing plurals and re-render on change.
- **Type safety:** declare `resources` in `i18next.d.ts`, so `t('settings.title')` is type-checked and a missing key fails `tsc`.

**New JS dependencies:** `i18next`, `react-i18next`, `intl-pluralrules`.
**New native dependency:** `expo-localization` (SDK 54 version via `npx expo install`). The config plugin gets `supportedLocales: ['fr', 'en']` and `supportsRTL: false`.

### File layout (mobile)

```
mobile/
  i18n/
    index.ts          # init, detection, changeLanguage + persistence
    format.ts         # formatDate, formatDeadline, formatRelative, formatDayMonth, locale()
    locales/
      fr.json         # source, extracted as-is (no rewording)
      en.json
  i18next.d.ts
  locales/            # native metadata (see §5.3)
    fr.json
    en.json
```

Keys are namespaced by screen: `auth.*`, `onboarding.*`, `capture.*`, `tasks.*`, `priorities.*`, `settings.*`, `paywall.*`, `premium.*`, `clarify.*`, `ritual.*`, `review.*`, `circle.*`, `common.*` (Cancel, Save, Error…), `errors.*` (API codes), and `categories.*`.

---

## 3. Persistence and sync

### Local
`AsyncStorage['app_language'] = { value: 'fr'|'en', source: 'device'|'migrated'|'manual'|'server' }`

| Situation at startup | Result |
|---|---|
| `app_language` exists | Use it. |
| No `app_language`, `auth_user` exists (upgrade from 1.5.x) | `fr`, source `migrated`. |
| No `app_language`, no `auth_user` (fresh install) | Device language, source `device`. Show the selector screen. |

`source: 'manual'` is set when the user confirms the selector screen, taps the toggle, or changes the setting.

### Server: `discipline_users.language` (`'fr' | 'en'`, optional)

| When | Rule |
|---|---|
| `/auth/magic-link`, `/auth/code` | The app sends `language` in the body. Auth stores it on the magic-link token, so the login email is in the right language. |
| User created (`buildNewUser`) | `language` = the value sent, else `fr`. |
| Login response (`/auth/verify`, code login) | Returns `language` (or `null` if the field is missing). |
| App after login | **Local `manual` wins** → `PATCH /users/me {language}` if different. Otherwise, if the server has a value → adopt it locally (source `server`). Otherwise (existing user without the field) → keep `fr`, write nothing. |
| `GET /users/me` | Returns `language ?? 'fr'`. |
| `PATCH /users/me` | Accepts `language` ∈ {fr, en}, else 400 `invalid_language`. |
| Settings change | `changeLanguage()` + AsyncStorage + `PATCH /users/me` (fire and forget, retried at next launch if it fails). |

So existing users stay French unless they change the setting.

---

## 4. Backend changes (on `release/1.5.1`)

Every Lambda is deployed as its own zip, so the code is copied into each package (same pattern as `premium.js` and `expo-push.js`). The new module is **`i18n.js`**: `lang(user)`, `t(lang, key, vars)`, `formatDate(lang, iso, tz)`. A test checks that all copies are byte-identical (like `premium.test.js`).

### 4.1 Push notifications and SMS

| Lambda | Texts | Change |
|---|---|---|
| `push-morning/index.js` | "Tes 3 priorités du jour" | `t(lang, 'push.morning.title')` |
| `push-morning/complimentaryNotices.js` | 4 variants (J-3 / J0 × trial or not), `dd/mm` date | Translate. EN date as "Jan 11". |
| `push-evening/index.js` | "Tes 3 priorités de demain" | Translate. |
| `push-reminder/index.js` | "Signal critique du jour" + `critique.question` (from the AI) | Translate the title. The body follows §4.4. |
| `push-confirmation/index.js` | Ritual / weekly review / confirmation (3 titles + 3 bodies), **3 SMS**, HTML confirmation page (~8 strings) | Translate. The HTML page reads the language from the token's `userId`. |
| `dynamo/notify-cercle-event.js` | `titre` / `contenu` written by the admin | Optional fields `titreEn` / `contenuEn` on `discipline_cercle_events`. Push and `GET /cercle/events` pick by language, falling back to FR. |
| `goal-drift` | Codes only (`priorite_bloquee`…) | Nothing server-side. The card text is in the app. |

Push body = the user's own task text, which is not translated. Body length limits (`MAX_BODY_LENGTH`) stay the same.

### 4.2 SES emails (`auth`)
- Magic link (`auth/index.js`): subject, HTML, text. The language comes from the request body, else `Accept-Language`, else `fr`.
- `auth/welcomeEmail.js`: 2 emails (access activated, partner-code attempt). Language comes from the user, or the request if the account is new.
- `auth/redeem.js`: uses `welcomeEmail.js`, nothing extra.

### 4.3 API error messages shown as-is
`lib/api.ts` shows `data.error` in `Alert`s. The plan:
1. Each user-facing error gets a stable `code` (some already exist: `premium_required`, `deadline_passee`, `max_actives`).
2. The app shows `t('errors.' + code)` when the key exists, else a generic `t('errors.generic')`. **It no longer displays the server's French text.**
3. The API keeps returning French `error` text, so 1.5.x builds don't change. It also fills `error` in the user's language when the app sends `Accept-Language: en` (only 1.6.0 sends this header).

There are about 25 user-facing errors across `api/index.js`, `api/goals.js`, `auth/index.js`, and `capture/index.js`. The other ~100 are developer validation messages ("profilId requis") and stay as they are behind `errors.generic`.

### 4.4 AI-generated content (Claude)

| File | Visible output | Change |
|---|---|---|
| `pilotage-soir/computeSignaux.js` | `raison`, `question` ("As-tu… ?") | Language parameter. For EN: "Did you…?" with an EN example. |
| `api/generateSuggestions.js`, `pilotage-soir/generateSuggestions.js` (byte-identical) | Suggestion `content` | Add "Write `content` in {English\|French}". |
| `api/clarify.js` | Interview questions and summary | The instruction goes in the **user message**, not the system prompt, so the prompt cache keeps working. |
| `capture/extractTask.js` | `category` / `deadline` only | Nothing to translate. Check that EN dictation works ("tomorrow", "next Friday"). |

**Known limitation:** signals are computed in the evening and stored. If a user changes language, the stored signals stay in the old language until the next computation, or until they tap "Recalculer". This is acceptable and documented in the release notes.

### 4.5 Out of scope
- `lambdas/alexa` and `push-confirmation/sms-sender-handler.js`: these belong to the Alexa real-estate coaching product, which is French-only.
- `revenuecat-webhook`: no user-facing text.

---

## 5. Mobile changes

### 5.1 Strings to translate

Measured on `release/1.5.1` with an extractor (JSX text plus string literals). **531 occurrences, 453 unique texts, ~2,070 French words.** After removing duplicates (Annuler, Erreur…) and debug logs: **about 430 keys.**

| File | Strings |
|---|---|
| `app/(tabs)/settings.tsx` | 62 |
| `app/clarifier.tsx` | 55 |
| `components/RealisationsSection.tsx` | 37 |
| `lib/api.ts` (error fallbacks → `errors.*`) | 37 |
| `lib/paywallText.ts` (plans, trial, subscription status) | 28 |
| `app/(tabs)/tasks.tsx` | 27 |
| `app/paywall.tsx` | 26 |
| `components/CaptureBurst.tsx` | 22 |
| `app/rituel.tsx` | 20 |
| `components/RevueSemaine.tsx` | 18 |
| `app/(auth)/index.tsx`, `app/(tabs)/index.tsx` | 16 + 16 |
| `lib/speechPermission.ts`, `app/(tabs)/priorities.tsx` | 13 + 13 |
| `app/confirmer-contrainte.tsx` | 12 |
| `lib/labels.ts` (categories, `JOURS`, dates) | 11 |
| `components/PremiumGate.tsx` | 10 |
| `app/confirmation.tsx`, `components/SignalCheckIn.tsx` | 9 + 9 |
| `app/cercle.tsx` (Cercle d'appartenance, relative dates) | 7 |
| `lib/purchases.ts`, `lib/useSpeechInput.ts`, `app/(onboarding)/priorites.tsx` | 7 + 7 + 7 |
| `components/TimezonePicker.tsx`, `app/accomplie.tsx` | 6 + 6 |
| 12 other files (verify, welcome, capture, DeadlinePicker, SignalCard, SuggestionsChecklist, suggestions-review, signal-checkin, tabs `_layout`, profils, push, premium, auth, captureQueue, onboarding, useTimezoneSync) | ~50 |
| `lib/timezone.ts`: 69 city labels | ~12 differ in EN (Bruxelles → Brussels, Genève → Geneva, Saint-Jean de Terre-Neuve → St. John's…) |
| `lib/emailTypo.ts` | 0 (domains) |

**Translation tone (EN):** informal "you", short, friendly, not literal. Examples:
- "Tes 3 priorités du jour" → "Your top 3 for today"
- "Recevoir le lien" → "Send me the link"
- "Désactiver quand même" → "Turn off anyway"
- "Pas encore de signaux" → "No signals yet"
- "Cercle d'appartenance / Mon Cercle" → "My Circle"
- "Réalisation" → "Goal"

A short glossary at the top of `en.json` (as `_glossary`) fixes the terms used everywhere: signal, priorité → top 3, réalisation → goal, rituel → evening check-in, revue → weekly review, contrainte → blocker, cercle → circle.

### 5.2 Language-aware formats
- `lib/labels.ts`: `formatLocalDate`, `formatDeadline`, `JOURS` → `i18n/format.ts` using `Intl.DateTimeFormat(locale())`, where `locale()` = `fr-CA` | `en-CA`.
- `lib/paywallText.ts`: `UNIT_FR` and `formatDateFr` → i18n with plurals. Keep it a **pure module** that takes `t` as a parameter, so `tests/paywall-text.test.js` keeps running off-device. Tests get FR + EN cases.
- `app/cercle.tsx` `formatRelative` → `Intl.RelativeTimeFormat` if Hermes supports it, else i18n plurals (`circle.daysAgo_one/_other`).
- `formatDayMonth` (dd/mm) → EN "Jan 11".
- Times (`HH:mm` in Settings): the native `DateTimePicker` follows the system. The display uses `Intl` (EN: 8:00 AM).
- `priceString` / `pricePerMonthString`: we keep what the store gives us (formatted by storefront). Only the words around the price are translated ("per year", "that's {{price}}/month").

### 5.3 Speech recognition
`SPEECH_LANG` becomes a function: `fr` → `fr-CA`, `en` → `en-US`. `canTranscribeOnDevice(lang)` already takes the language. Android checks for the EN model, which is usually installed.

### 5.4 Native text (needs the build)
- `app.json` → `expo.locales: { fr: './locales/fr.json', en: './locales/en.json' }` + `ios.infoPlist.CFBundleAllowMixedLocalizations: true`.
- Translate `NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription`, `NSPhotoLibraryUsageDescription`, and the `expo-speech-recognition` plugin strings.
- **iOS limitation:** system permission prompts follow the **system** language (device or per-app setting in iOS Settings), not the in-app choice. `supportedLocales` adds RedSignal's language picker to iOS Settings and Android 13+.

### 5.5 Screens added or changed
- `app/(auth)/language.tsx` (new): two large buttons, "Français" and "English", with the device language pre-selected, then Continue → email screen. Shown only when `app_language.source` is `device`.
- `app/index.tsx`: redirects to `(auth)/language` when needed.
- `app/(auth)/index.tsx`: `FR · EN` toggle in the header. Sends `language` with `requestMagicLink` / `loginWithCode`.
- `lib/auth.tsx`: applies the §3 sync rules after `signIn`.
- `lib/api.ts`: `Accept-Language` header on all calls. Errors mapped by `code`.
- `(tabs)/settings.tsx`: Language row (modal with 2 choices).

---

## 6. Data migration

**None required.** The field is optional and every reader uses `language ?? 'fr'`.

Optional script `dynamo/backfill-language.js` (dry run by default): writes `language: 'fr'` on existing users so stats are clean. Not needed for launch.

Optional, not planned: pre-fill the language of challenge participants from `defi_signups.lang` when the email matches. Tell me if you want it.

---

## 7. Paywall, RevenueCat, and stores

### In-app (part of this spec)
- All `paywall.tsx` / `paywallText.ts` / `PremiumGate.tsx` text, plus the subscription status in Settings, gets translated.
- Apple rule 3.1.2 (no hard-coded prices or durations) still holds: we keep computing text from store data.
- `PRIVACY_URL` → `…/confidentialite?lang=en` in EN (page translated, see §8). The Apple EULA is in English already.
- The RevenueCat dashboard has nothing to change: the paywall isn't remote, and offering metadata isn't read.

### Manual checklist: App Store Connect
1. **App Information** → Localizable information: add **English (Canada)** and **English (U.S.)**: name, subtitle, privacy policy URL (EN version).
2. **Version 1.6.0** → EN localizations: description, keywords, promotional text, "What's New", support and marketing URLs, **EN screenshots** (6.7" and 6.5" minimum).
3. **Subscriptions** → subscription group → **Localization** EN: group display name.
4. **Each subscription (monthly, annual)** → **Localization** EN: display name + description. Introductory offers have no text.
5. **App Review notes**: explain how to switch language (Settings → Language). Update the demo account if needed.

### Manual checklist: Play Console
1. **Store presence → Main store listing → Manage translations → Add English (en-US, and en-CA if you want)**: title, short description, full description, EN screenshots. Also the feature graphic 1024×500 if it contains French text.
2. **Monetize → Subscriptions → each product → Edit → translations**: name and **benefits**.
3. **Release notes** in EN for 1.6.0.
4. **App content**: the account deletion URL (EN version of `supprimer-compte.html`) and privacy policy URL.

---

## 8. Web pages

| Page | State | Action |
|---|---|---|
| `defi-redsignal/site/*` (index, reglement, confidentialite, 404) | **Already bilingual** (FR/EN blocks, `navigator.language` + `?lang=`), with FR/EN emails | Only gap: `<title>` / meta / OG tags are FR-only, so social previews (iMessage, WhatsApp) are in French. Optional: an EN variant via `?lang=en` (separate item, ~1 h). |
| `web-fallback/confidentialite.html` | FR only | **Required for EN store listings** → add an EN block. |
| `web-fallback/supprimer-compte.html` | FR only | **Required by Play** → EN block. |
| `web-fallback/verify.html` | FR only | EN block (magic link opened in a browser). |
| `web-fallback/rituel.html` | FR only | EN block (ritual link sent by SMS). |
| `web-fallback/club.html` | FR only | EN block (partner codes; Concordia/McGill clubs). |

Same mechanism as the defi site (`data-lang` + `?lang=`). Server-generated links (SMS, email) add `?lang=en` based on the user's language.

---

## 9. Native build vs OTA

| Change | Delivery |
|---|---|
| `expo-localization` (native module, `supportedLocales`, `locales` / Info.plist) | **New EAS build: 1.6.0 on both stores.** |
| i18next, react-i18next, intl-pluralrules, all screens | JS, but **still a store build**, because `expo-updates` isn't installed. |
| Backend (Lambdas, `language` field, emails, pushes, prompts) | Independent deploy, **before** the app (1.5.x isn't affected: default `fr`). |
| Web pages | S3 / CloudFront deploy, independent. |

**Recommendation: add `expo-updates` to the same 1.6.0 build** (`runtimeVersion: { policy: 'appVersion' }`, `channel` per EAS profile). That way, translation fixes after Jan 11 ship OTA in a few minutes instead of waiting for store review. Risk is low, but it's one more native module to test. **Your decision.**

Constraints followed: no `expo prebuild --clean`. Managed workflow with EAS Build, as in the commit "Revert accidental expo prebuild".

---

## 10. Test plan

### Automated (`tests/`, Jest)
- `i18n-keys.test.js`: `fr.json` and `en.json` have the same keys, the same `{{variables}}`, and no empty values.
- `i18n-backend.test.js`: each Lambda's `i18n.js` is byte-identical. `t()` falls back to `fr`. Push and email text in both languages.
- `paywall-text.test.js`: existing FR cases plus EN cases (trial "7 days", "per year", status labels).
- `language-sync.test.js`: §3 rules (migrated / device / manual / server / existing user without field).
- `auth`: `language` stored on the token and on user creation. `/auth/verify` returns `language`.
- `api`: `PATCH /users/me {language}` OK / 400. Error `code`s. `Accept-Language` honored.
- `computeSignaux` / `generateSuggestions` / `clarify`: the prompt contains the language instruction (mocked Anthropic). The `clarify` system prompt is unchanged (cache).
- `grep` check in CI: no French literal left in `mobile/app` and `mobile/components` (allowlist for brand names).

### Manual: iOS (TestFlight) and Android (internal track)

| # | Scenario | Expected |
|---|---|---|
| 1 | Fresh install, iPhone set to English | Selector shows English pre-selected. Whole app in EN. Magic link email in EN. |
| 2 | Fresh install, Android set to French | FR pre-selected. Everything in FR. |
| 3 | Fresh install, English device, pick Français | App and email in FR. `discipline_users.language = fr`. |
| 4 | **Update 1.5.1 → 1.6.0**, English device, logged-in user | **Stays in FR.** No selector. Server field unchanged. |
| 5 | Settings → English | Immediate switch: tabs, open screen, dates, Alerts. Kill and relaunch → still EN. Server field = `en`. |
| 6 | Logout → login on a second device | Language comes from the server. |
| 7 | Push: morning, evening, midday reminder, ritual / review, J-3 / J0 notices | Titles in the user's language. FR user unchanged. |
| 8 | SMS ritual (user with `phoneNumber`) | EN text and `rituel.html?lang=en` page in EN. |
| 9 | Signals and suggestions after switching to EN + "Recalculer" | `raison` / `question` / suggestions in EN. |
| 10 | Clarification interview in EN | Questions and summary in EN. |
| 11 | Paywall EN, iOS sandbox + Play test track | Price in local currency, "7-day free trial, then … per year", restore, status in Settings. |
| 12 | Voice capture EN | `en-US` transcription. Category and deadline detected ("tomorrow"). |
| 13 | iOS / Android permission prompts | Follow the system language (expected limitation). |
| 14 | API errors (past deadline, max 2 goals) | Translated messages. |
| 15 | iOS Settings → RedSignal → Language | Option exists. The in-app choice stays the source of truth. |
| 16 | Long text | Check truncation on iPhone SE / small Android (EN is usually shorter, but check German-style long words in buttons). |

---

## 11. Plan and estimate before January 11

Today: Tuesday, Dec 15. Store review usually takes 1–2 days, but plan for more around the holidays.

| Phase | Content | Effort | Target |
|---|---|---|---|
| 0 | Spec approval, `feat/i18n` branch from `release/1.5.1` | — | Dec 16 |
| 1 | Backend: `language` field, auth, `Accept-Language` + error codes, pushes / SMS / emails, AI prompts, tests → **deploy** (no visible change for current users) | 3 d | Dec 22 |
| 2 | Mobile infra: i18next, format, selector, Settings, sync, `expo-localization` (+ `expo-updates` if approved), native locales | 1.5 d | Dec 22 |
| 3 | String extraction (~430 keys) + EN translation + glossary | 4 d | Dec 30 |
| 4 | Web: `confidentialite`, `supprimer-compte`, `verify`, `rituel`, `club` in EN | 1 d | Dec 30 |
| 5 | QA §10 on TestFlight + Play internal, fixes | 2 d | Jan 3 |
| 6 | **Submit 1.6.0** to both stores + EN store listings (your manual §7 work: screenshots, texts, subscription localizations) | — | **Jan 4** |
| 7 | Live, 3–5 days of buffer for review or rejection | — | Jan 6–8 |

**Should ship before Jan 11:** everything in §4, §5, §7 (in-app), plus the privacy and account deletion pages.
**Can slip without blocking the challenge:** `club.html` / `rituel.html` / `verify.html` in EN, EN `cercle` content (needs EN text written by you), defi OG tags, the `language` backfill.
**Main risks:**
- Holiday review delays. Mitigation: submit by Jan 4 at the latest.
- EN screenshots for the stores (your time).
- Quality of EN AI output. Mitigation: test 10 real cases in phase 5.

---

## 12. Decisions needed from you

1. **Base branch:** OK to create `feat/i18n` from `release/1.5.1` (not from `main` or `feat/defi-redsignal`)?
2. **`expo-updates`:** add it in 1.6.0 to get OTA afterwards (recommended)?
3. **English store variant:** `en-CA` only, or `en-CA` + `en-US`?
4. **Vocabulary:** "Réalisation" → **Goal**, "Signal" kept as-is, "Rituel" → **Evening check-in**, "Cercle" → **Circle**. OK, or do you prefer other terms?
5. **Cercle:** will you write the EN versions (`titreEn` / `contenuEn`) of admin events, or should EN users see FR content in the meantime?
