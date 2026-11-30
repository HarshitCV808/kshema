# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Plain HTML, CSS and JavaScript modules with no framework or build step; a small Node.js server (`server.js`) for the AI routes. The rebuild keeps this stack and the tested safety core (`lib/redflags.js`, `public/logic.js`, `lib/prompts.js`, server, tests) and replaces every screen. Mobile-first website; a native app wrapper comes later.

## Users

Primary: a grown-up child (20s to 40s) in Bangalore looking after one or both parents' health, often from a different home or city. They keep track of the parents' medicines, BP and sugar readings, doctor visits and lab reports, and want to know quickly when something needs action. The parent often looks at the same phone, so every screen must also work for older eyes and hands. Languages: English, Kannada, Hindi.

## Product Purpose

Kshema keeps a family's medicines, readings, visits and reports in one place, explains them in the family's own language, and says clearly when to get help. Success: no missed doses or refills, dangerous readings acted on the same day, reports understood without a doctor's jargon, and an organised summary to hand the doctor.

## Positioning

Safety rules the AI cannot override: emergency phrases (in three languages and romanised text) and danger readings are fixed, tested code that shows 112 and 108 before any AI answers; lab-report flags are rechecked against the printed range. The AI (Google Gemini, or a local model) works from the patient's own record. Built for Indian prescriptions (1-0-1 notation, weekly and SOS medicines).

## Operating Context

Used at home, at the medicine shop, at the doctor's clinic and on the phone between family members. Prescriptions and lab reports arrive as paper or PDF/WhatsApp photos. Caregivers check in briefly and often; parents look at today's doses. Viva demo on a laptop and a phone.

## Capabilities and Constraints

Existing: today's doses, medicines (1-0-1, weekly, SOS, stock and refill), readings with danger thresholds and first-aid advice, visits with reminders and calendar file, AI chat and lab-report reading, emergency screen, three languages, light/dark, export/restore data.
Adding in the rebuild: family profiles with a medical ID card per person; prescription photo to medicines; trends charts and a printable doctor-visit summary; voice input and a guided symptom checker.
Constraints: data stays in the browser (no accounts); AI via Gemini API key on the server; must work offline except the AI; no prescription changes or diagnoses by the AI.

## Brand Commitments

Name: Kshema (ಕ್ಷೇಮ, "well-being"). No purple or violet, no emoji as icons, no gradient text.

## Evidence on Hand

Fictional sample reports in `samples/`. Test results: 17 automated test groups; 21 of 21 lab values read correctly in testing. No real patients, testimonials or clinical validation exist; never claim them.

## Product Principles

1. Safety first: fixed rules before AI, and every answer points to a doctor or pharmacist for decisions.
2. Calm, not clinical: reassure a worried caregiver; reserve red and urgency for real danger.
3. Readable by a parent: large clear text, icons always with words, one main action per screen.
4. The family's own language and context, not a translated Western app.
5. The data belongs to the family and stays on their device.

## Accessibility & Inclusion

Must-haves: a large-text setting; icons always paired with words and simple wording for slow readers of Kannada or Hindi; works offline apart from the AI; full screen-reader support (TalkBack, VoiceOver). WCAG 2.2 AA contrast, 44px touch targets, reduced motion respected.
