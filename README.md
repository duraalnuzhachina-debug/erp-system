# ERP Procurement & Purchase Analysis

A bilingual (Arabic/English), RTL-aware procurement management application built with React, Vite, and Firebase.

The application supports:
- Purchase entry and purchase-history review.
- Item, vendor, and branch master data.
- Purchase-price analysis, decision scoring, and root-cause insights.
- Dashboard analytics, date filters, charts, and CSV export.
- Firebase Authentication and Cloud Firestore realtime synchronization.
- Progressive Web App assets and install metadata.

## Requirements

- Node.js 20
- npm
- A Firebase project with Authentication and Cloud Firestore enabled

## Local development

1. Clone the repository and install dependencies:

   ```bash
   npm ci --legacy-peer-deps
   ```

2. Copy `.env.example` to `.env.local` and fill in the Firebase web-app configuration:

   ```bash
   cp .env.example .env.local
   ```

3. Start the development server:

   ```bash
   npm run dev
   ```

## Available scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Create the production bundle in `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm test` | Run Vitest unit tests |
| `npm run lint` | Run ESLint and Stylelint |

## Firebase configuration and security

The browser app reads its Firebase web configuration from the `VITE_FIREBASE_*` variables documented in `.env.example`. These are client configuration values, not server credentials.

Access control must be enforced by Firestore Security Rules, not by hiding UI controls or relying on `VITE_ALLOWED_EMAILS`. Review [docs/FIRESTORE_SECURITY.md](docs/FIRESTORE_SECURITY.md) and provision Firebase Authentication custom claims only from a trusted Admin SDK environment.

**Do not deploy Firestore rules until the role migration has been tested against representative existing records in the Firebase Emulator.** Never commit service-account JSON files or production secrets.

## Continuous integration

Pull requests targeting `main` and pushes to `main` run the same quality gates:
- Unit tests
- ESLint and Stylelint
- Production build

The live Hosting deployment remains a separate workflow and is not triggered by pull requests.

## Project structure

- `src/App.jsx` — application shell and current feature composition
- `src/components/` — reusable UI components
- `src/contexts/` — shared React contexts
- `src/utils/decisionEngine.js` — purchase scoring and analysis functions
- `src/utils/translations.js` — Arabic and English interface strings
- `firestore.rules` — Firestore authorization rules
- `.github/workflows/` — CI and deployment workflows

## Operational notes

- Test with non-production Firebase credentials before changing security rules.
- Keep a rollback copy of deployed Firestore rules.
- Verify Arabic RTL layout, English LTR layout, and responsive behavior on desktop and mobile before release.
