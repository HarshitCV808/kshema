# Kshema

A health companion website for patients and families in Bangalore, in English, Kannada and Hindi.

It is built for a grown-up child looking after their parents' health, and it is designed like a family health notebook: one kraft-covered notebook per person.

- **Family**: a notebook for each person (Amma, Appa, yourself). Switch between them from the chip at the top.
- **Today**: the day's doses by morning, afternoon and night, the next dose with a "Mark all taken" button, and sticky notes for refills and visits. Taking a dose draws a green ink tick.
- **Medicines**: enter doses the way Indian prescriptions write them (1-0-1, or 0-0-0 for SOS medicines), including weekly ones like vitamin D 60000 IU. **Scan prescription** reads a photo of a prescription and fills in the medicines for you to check before saving. A 7-day chart shows doses taken, and the site warns when tablets run low.
- **Readings**: BP, sugar, weight, pulse, SpO2 and temperature. Charts for 7, 30 or 90 days show the healthy range, average, highest, lowest and how many readings were in range. Danger readings show first-aid steps and the emergency numbers.
- **Ask**: an AI assistant that answers from the person's own medicines, readings and reports. You can type or speak (English, Kannada or Hindi), have replies read aloud, and attach a lab report to get each value explained and flagged.
- **Symptom check**: a few tap-to-answer questions. Any danger sign opens the emergency numbers straight away. Otherwise the answers go to Ask for a next step.
- **Medical ID**: blood group, allergies, conditions, medicines and emergency contact on one card to copy or print.
- **Summary for the doctor**: a one-page printout of medicines, adherence, reading trends and reports, to take to a visit.
- **Visits and lab reports**: appointments with reminders, and uploaded reports in plain language.
- **Emergency**: one tap to 112 or 108, with the medical ID shown for the paramedic. Tele-MANAS (14416) is shown for mental-health crises.
- **Privacy and terms**: a page in all three languages saying where data is stored, what goes to the AI and what Kshema is not.
- **Demo family**: a first visitor can load made-up Amma and Appa in one tap to see every screen working, then start their own.
- **Works offline**: everything except the AI runs without internet, and the site installs like an app.

## Run it

```bash
npm install
npm start              # http://localhost:3000
npm test
```

The Ask page needs an AI. You have two options:

- **Free, on this computer (the default):** install [Ollama](https://ollama.com), open it, and run `ollama pull gemma4:12b` (about 8 GB, needs 16 GB RAM). Health data never leaves the machine. Answers are weaker than Claude's, especially in Kannada, and scanned PDFs need to be uploaded as photos. Set `OLLAMA_MODEL` in `.env` to use a different model.
- **Claude (paid, better answers):** put `ANTHROPIC_API_KEY=sk-ant-...` in `.env` (copy `.env.example`) and restart. With a key set, the server uses Claude.
- **Google Gemini (free tier, recommended):** put `GEMINI_API_KEY=...` in `.env`. Gemini also reads prescriptions and lab report photos. When the main model is overloaded (common on the free tier), Kshema retries once on `gemini-3.5-flash-lite`. Google may use free-tier requests to improve its products, so the Ask page warns users to enter made-up details only. If both keys are set, Claude is used.

Everything else works without either. To try report reading, upload a file from `samples/`. These are fictional reports, including a critical kidney report and a dengue report that should both prompt "contact a doctor today".

By default the server only answers on this computer (127.0.0.1), so nobody else on your Wi-Fi can use your AI. To try the site on your phone, start it with `HOST=0.0.0.0 npm start` and open `http://<your-mac's-IP>:3000`.

## How it's built

| Part | File | Notes |
|---|---|---|
| Server | `server.js`, `api/*.js` | Node's built-in `http`, no framework; the `api/*.js` files run the same handler as Vercel functions. Serves `public/`, plus `POST /api/chat` (streamed reply), `POST /api/report` (reads a report and returns its values as JSON) and `POST /api/prescription` (reads a prescription into a medicine list). |
| AI | `lib/prompts.js` | One system prompt shared by both AIs. It sets the rules: no diagnosis, no dose changes, one triage level per reply. Claude Opus 5.5 also uses the server-side refusal fallback. |
| Local AI | `lib/local-ai.js` | Ollama's `/api/chat`, streamed. Report extraction uses a JSON schema, and PDFs are converted to text with pdf.js. |
| Safety | `lib/redflags.js` | Fixed keyword rules in English, Kannada, Hindi and romanised Hindi/Kannada, ignoring simple English negations ("no chest pain"). They run before the AI is called, so the emergency card appears even if the AI fails. |
| Page | `public/app.js`, `public/ui.js`, `public/i18n.js`, `public/strings-extra.js` | Plain JavaScript modules with no build step. Data is stored in the browser's `localStorage` and never on the server. |
| Offline | `public/sw.js`, `public/manifest.webmanifest` | A service worker caches the app so it opens without internet. Fonts are self-hosted in `public/fonts`. |
| Design | `DESIGN.md`, `PRODUCT.md` | The design system (colours, type, layout) and who the product is for. |
| Health logic | `public/logic.js` | Pure functions for reading ranges, adherence, stock and reminders. Tested in `test/`. |

## Put it online (Vercel + Gemini)

The pages are plain files and each AI route runs as a small Vercel function in `api/` that reuses the handler in `server.js`. `vercel.json` sets this up.

1. Get a free Gemini API key at [Google AI Studio](https://aistudio.google.com/apikey).
2. On [vercel.com](https://vercel.com), sign up with GitHub (the free Hobby plan needs no card), choose **Add New → Project**, and import this repo. Leave the build settings as they are.
3. Before deploying, open **Environment Variables** and add `GEMINI_API_KEY` with your key. It's stored on Vercel, never in the repo.
4. Click **Deploy**. Every push to `main` redeploys.

Limits: uploads must be under about 4 MB, which is Vercel's request limit (photos are shrunk in the browser first). Each visitor gets 20 AI requests per 10 minutes, and the whole site 300 per hour; the counts are kept per running function, so they are approximate on Vercel.

`render.yaml` is kept as an alternative for Render, which runs `server.js` as is but may ask for card verification.

## Accounts (optional, Supabase)

With a Supabase project, Kshema opens on a sign-in page: people can create an account (email and password), and their records sync between devices. Without one, it works as before, with records only in the browser. Guests can still use it without an account.

1. Create a free project at [supabase.com](https://supabase.com) (sign in with GitHub, region Mumbai).
2. In **SQL Editor**, run `supabase/schema.sql`. It creates one `records` row per account, and row-level security lets each account read and change only its own row.
3. In **Authentication > Sign In / Providers > Email**, turn off **Confirm email** for demos (the free plan sends only a few emails per hour).
4. Add `SUPABASE_URL` and `SUPABASE_ANON_KEY` (Project Settings > API) to Vercel's environment variables and to `.env`. The anon key is public by design; row-level security protects the data.

`public/cloud.js` talks to Supabase with plain `fetch` (no library). This device keeps a copy, so the app still opens offline. Changes sync 1.2 seconds after each save, and the tab picks up changes from other devices when you come back to it. `syncPlan()` in `logic.js` makes sure signing in never silently overwrites another person's records on a shared device. `node scripts/ui-test/accounts.mjs <site>` tests sign-up, sign-in on a second device, sync both ways, wrong passwords, guest mode and sign-out.

## Clinical safety design

The AI is never the only thing standing between a patient and a dangerous mistake. Safety comes in layers, from the most predictable to the least:

1. **Fixed rules, no AI** (`public/logic.js`, `lib/redflags.js`, both unit-tested)
   - Reading ranges use common adult reference values, for example BP 180/120 or above, or sugar under 54 mg/dL, is urgent.
   - Each urgent reading has its own first-aid message: the 15-15 rule for low sugar, recheck-after-rest for very high BP.
   - Emergency keywords in three languages bring up 112 and 108 straight away, plus Tele-MANAS 14416 for self-harm.
   - Lab-report flags are recalculated from the printed reference range instead of trusting the AI's arithmetic.
2. **Input checks:**
   - BP readings with the upper number below the lower one are rejected.
   - Temperatures entered in °C are converted to °F.
   - Weekly and SOS medicines are modelled, so they aren't shown as daily doses.
3. **Prompt rules** (`lib/prompts.js`):
   - The AI never diagnoses and never changes prescription doses.
   - It checks allergies, kidney or liver disease and pregnancy before mentioning an over-the-counter medicine, and never goes above the maximum dose.
   - Every reply ends with one triage level (emergency, see a doctor today, book a visit, care at home), written in the patient's language, plus when to seek help sooner.
4. **The person decides:** every answer points to a doctor or pharmacist for decisions, and reports show whose name is printed on them.

Thresholds and prompts are general adult guidance. They need sign-off from a clinician before real patient use, and children and pregnant women need separate review.

## Testing

`npm test` runs 22 test groups (Node's built-in test runner, no extra dependencies):
- reading ranges, first-aid choice and °C conversion
- weekly medicines, adherence, stock and reminders
- red flags in each language, including negations and words that only look similar ("accidentally", "benefits")
- report range checks
- reading trends (average, range, in-range count) and moving old single-person data into the family format
- the demo family (dated around today, with a phone number that cannot ring anyone)
- the server's cleaning of chat history, which is the trust boundary between the browser and the AI
- only the newest question is screened for red flags, so an earlier unanswered one doesn't raise a second alarm
- the Gemini connection (against fake Gemini responses, since the real API needs a key), the fallback to a lighter model when Gemini is overloaded, and the rate limit

`npm run test:ui` opens the site in headless Chrome with the demo family and clicks through 34 flows: adding, editing and deleting medicines, readings, visits, reports and family members (including every "are you sure?" box), ticking doses, switching people, search, emergency, the symptom check, settings, language, "delete all" and the welcome screen. It needs Google Chrome (or set `CHROME`).

I tested the pages by hand in the browser at phone and desktop sizes, in light and dark mode, in all three languages, and with a script that checks text contrast.

## Security

- The server listens only on 127.0.0.1 unless `HOST` is set.
- Request bodies are capped at 15 MB.
- Static files can't be read outside `public/`.
- Every page is served with a Content-Security-Policy, `nosniff` and `no-referrer`.
- All text shown on the page is escaped, including restored backup files and AI replies, which are rendered as limited markdown.
- Uploaded PDFs are parsed with pdf.js with script execution turned off (`isEvalSupported: false`).

## Privacy

Health records stay in the patient's browser. "Download my data" and "Restore from a file" let the patient keep and move their own backup. The Ask page sends the question and a short text summary of the record to the AI: the local model on this computer by default, or the Anthropic API if a key is set. Under India's DPDP Act 2023, a production launch needs explicit consent (the welcome screen is the start of this), a privacy policy, and a decision on where data is processed.

## Known limits (next steps)

- Voice input depends on the browser's speech recognition (Chrome and Edge; not Firefox).
- Reminders fire only while a Kshema tab is open. The mobile app should use native notifications.
- No accounts and no sync between devices yet. Data lives in one browser.
- Red-flag keywords catch common phrasings, not every one. The AI prompt is the second layer of protection.
- Clinical thresholds and prompts need review by a doctor before real patients use the site.
