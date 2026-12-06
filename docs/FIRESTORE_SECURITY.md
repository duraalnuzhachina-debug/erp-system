# Firestore security migration

## Current rollout state

The rules in this change introduce role-based authorization using Firebase Authentication custom claims:

- `admin`: read and write all supported ERP collections.
- `data_entry`: read all supported collections and create/update purchase records.
- `viewer`: read-only access.
- Purchase deletion is available to `admin` and `data_entry` through trusted callable functions; master-data deletion and all restoration are administrator-only.
- Soft deletion and restoration update records in place, preserving document IDs and data. Each transition creates an immutable server-written audit event.

The existing administrator email is retained as a temporary compatibility fallback so the current deployment is not locked out before custom claims are provisioned. It must be removed after the administrator claim is verified.

## Required custom claims

Provision roles through the administrator-only `setUserRole` callable after the first administrator has been granted the `admin` custom claim from a trusted Admin SDK environment. The callable accepts only `admin`, `data_entry`, or `viewer`, preserves other existing custom claims, and writes a role-change audit event. Never let a browser client assign its own role. Example (run locally in a secured admin environment; do not commit service-account credentials):

```js
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

initializeApp({ credential: applicationDefault() });
await getAuth().setCustomUserClaims('<FIREBASE_AUTH_UID>', { role: 'admin' });
```

For the initial bootstrap, set the first administrator claim through the Admin SDK example above. Then use `setUserRole({ userId, role })` from an authenticated administrator workflow to provision subsequent accounts. After setting claims, the target user must refresh their ID token (sign out/in or force token refresh) before the new role is reflected in Firestore Rules.

## Rollout checklist

1. Confirm the Firebase project and active administrator UID in the Firebase Console.
2. Provision and verify the administrator custom claim before removing the compatibility fallback.
3. Create test accounts for each role and verify read/write behavior in the Firebase Emulator.
4. Verify the purchase and master-data validators against representative legacy and current records.
5. Deploy the rules only after Emulator tests pass and a rollback copy of the current rules is retained.
6. Deploy the callable functions before enabling soft deletion in the UI. Confirm Cloud Functions billing/plan requirements and test delete/restore against the emulator or a staging project.

## Important compatibility notes

- Existing signed-in users without a role claim are denied unless they match the temporary legacy administrator email.
- Purchase writes require positive numeric `price` and `qty`, a valid ISO date, and non-empty branch/vendor/item identity fields.
- Master-data writes are administrator-only and validate names, optional item codes, and optional non-negative reference prices.
- No catch-all allow rule is present. Unlisted collections are denied.
- Client-side hard deletes are denied for purchases and master data. The UI uses `softDeleteRecord` and `restoreRecord` callable functions; the Admin SDK updates records and writes the corresponding `auditLogs` event in the same Firestore transaction.
- `auditLogs` is readable only by administrators and all client writes are denied. Audit entries include actor UID/email, server timestamp, collection/document identity, action, and before/after snapshots.
- Deleted records remain in their original collection with `isDeleted`, `deletedAt`, and `deletedBy`; restore preserves the original document ID. The app excludes deleted records from active purchase/master-data views.
- The application currently subscribes to collection snapshots and filters deleted records client-side so legacy documents without `isDeleted` remain visible. This is a compatibility measure, not a query-level data isolation boundary.
- Do not deploy until the app's actual record shapes and the Emulator test suite have been checked against these rules.

## Decision score compatibility

The purchase engine score is a weighted diagnostic value, not a percentage. Depending on the configured weights and price history it may be negative or exceed 100. Firestore validation therefore checks that a stored score is numeric rather than constraining it to a percentage range. Grade/status remain restricted to the supported A-D labels.


## Callable deployment and verification

The trusted lifecycle endpoints are in `functions/index.js`. Deploy them together with the Firestore rules only after staging verification:

```sh
cd functions
npm install
cd ..
firebase deploy --only functions,firestore:rules
```

The callables enforce the role claim again on the server. `data_entry` may soft-delete purchases; only administrators may soft-delete or restore master data and restore any record. The temporary legacy administrator email fallback is duplicated in the callable authorization and must be removed from both the rules and functions after the administrator custom claim is provisioned and verified.

Run the role matrix and rule validation suite with:

```sh
cd security-tests
npm install
npm test
```

The suite starts the Firestore Emulator and checks admin, data-entry, viewer, unassigned users, legacy-shaped purchase records, validation failures, lifecycle-field protection, and client audit-log write denial. Callable transaction behavior still needs an emulator integration test before production rollout.


The administrator UI includes the latest 100 server audit events. The `auditLogs` collection is read-only to browser clients; lifecycle callables write events using the Admin SDK.
