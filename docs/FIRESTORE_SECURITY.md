# Firestore security migration

## Current rollout state

The rules in this change introduce role-based authorization using Firebase Authentication custom claims:

- `admin`: read and write all supported ERP collections.
- `data_entry`: read all supported collections and create/update purchase records.
- `viewer`: read-only access.
- Deletion remains administrator-only temporarily; soft deletion is a separate application migration.

The existing administrator email is retained as a temporary compatibility fallback so the current deployment is not locked out before custom claims are provisioned. It must be removed after the administrator claim is verified.

## Required custom claims

Set claims from a trusted environment using the Firebase Admin SDK. Never let a browser client assign its own role. Example (run locally in a secured admin environment; do not commit service-account credentials):

```js
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

initializeApp({ credential: applicationDefault() });
await getAuth().setCustomUserClaims('<FIREBASE_AUTH_UID>', { role: 'admin' });
```

For other users, use `{ role: 'data_entry' }` or `{ role: 'viewer' }`. After setting claims, the user must refresh their ID token (sign out/in or force token refresh) before the new role is reflected in Firestore Rules.

## Rollout checklist

1. Confirm the Firebase project and active administrator UID in the Firebase Console.
2. Provision and verify the administrator custom claim before removing the compatibility fallback.
3. Create test accounts for each role and verify read/write behavior in the Firebase Emulator.
4. Verify the purchase and master-data validators against representative legacy and current records.
5. Deploy the rules only after Emulator tests pass and a rollback copy of the current rules is retained.
6. Follow up with application-level soft deletion, audit metadata, and query filtering before enabling non-admin deletion workflows.

## Important compatibility notes

- Existing signed-in users without a role claim are denied unless they match the temporary legacy administrator email.
- Purchase writes require positive numeric `price` and `qty`, a valid ISO date, and non-empty branch/vendor/item identity fields.
- Master-data writes are administrator-only and validate names, optional item codes, and optional non-negative reference prices.
- No catch-all allow rule is present. Unlisted collections are denied.
- The app currently performs hard deletes for some administrator actions. This change restricts those operations to administrators; it does not yet implement recoverable soft deletion.
- Do not deploy until the app's actual record shapes and the Emulator test suite have been checked against these rules.

## Decision score compatibility

The purchase engine score is a weighted diagnostic value, not a percentage. Depending on the configured weights and price history it may be negative or exceed 100. Firestore validation therefore checks that a stored score is numeric rather than constraining it to a percentage range. Grade/status remain restricted to the supported A-D labels.
