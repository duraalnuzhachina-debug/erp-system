const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

if (getApps().length === 0) initializeApp();
const db = getFirestore();

const COLLECTIONS = new Set(['purchases', 'items', 'vendors', 'branches']);
const LEGACY_ADMIN_EMAIL = 'mrmot4333@gmail.com';

function requireIdentity(request) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in is required.');
  }
  return request.auth;
}

function isAdmin(auth) {
  return auth.token?.role === 'admin'
    || String(auth.token?.email || '').toLowerCase() === LEGACY_ADMIN_EMAIL;
}

function requireCanDelete(auth, collectionName) {
  if (collectionName === 'purchases') {
    if (!isAdmin(auth) && auth.token?.role !== 'data_entry') {
      throw new HttpsError('permission-denied', 'You cannot delete purchase records.');
    }
    return;
  }
  if (!isAdmin(auth)) {
    throw new HttpsError('permission-denied', 'Only administrators can change master data.');
  }
}

function requireAdmin(auth) {
  if (!isAdmin(auth)) {
    throw new HttpsError('permission-denied', 'Administrator role is required.');
  }
}

function validateTarget(data) {
  const collectionName = data?.collectionName;
  const recordId = data?.recordId;
  if (!COLLECTIONS.has(collectionName)) {
    throw new HttpsError('invalid-argument', 'Unsupported record collection.');
  }
  if (typeof recordId !== 'string' || !recordId.trim() || recordId.length > 150) {
    throw new HttpsError('invalid-argument', 'A valid record ID is required.');
  }
  return { collectionName, recordId };
}

async function writeLifecycleEvent(transaction, {
  collectionName, recordId, action, actor, before, after, now,
}) {
  const auditRef = db.collection('auditLogs').doc();
  transaction.create(auditRef, {
    schemaVersion: 1,
    entityCollection: collectionName,
    entityId: recordId,
    action,
    actorUid: actor.uid,
    actorEmail: actor.token?.email || null,
    createdAt: now,
    before,
    after,
  });
}

exports.softDeleteRecord = onCall(async (request) => {
  const actor = requireIdentity(request);
  const { collectionName, recordId } = validateTarget(request.data);
  requireCanDelete(actor, collectionName);

  const recordRef = db.collection(collectionName).doc(recordId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(recordRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Record was not found.');

    const before = snapshot.data();
    if (before.isDeleted === true) {
      throw new HttpsError('failed-precondition', 'Record is already in the recycle bin.');
    }

    const now = Timestamp.now();
    const after = { isDeleted: true, deletedAt: now, deletedBy: actor.uid };
    transaction.update(recordRef, after);
    await writeLifecycleEvent(transaction, {
      collectionName, recordId, action: 'soft_delete', actor, before,
      after: { ...before, ...after }, now,
    });
  });

  return { ok: true, collectionName, recordId };
});

exports.restoreRecord = onCall(async (request) => {
  const actor = requireIdentity(request);
  requireAdmin(actor);
  const { collectionName, recordId } = validateTarget(request.data);
  const recordRef = db.collection(collectionName).doc(recordId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(recordRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Record was not found.');

    const before = snapshot.data();
    if (before.isDeleted !== true) {
      throw new HttpsError('failed-precondition', 'Record is not in the recycle bin.');
    }

    const now = Timestamp.now();
    const after = {
      isDeleted: false,
      restoredAt: now,
      restoredBy: actor.uid,
      deletedAt: null,
      deletedBy: null,
    };
    transaction.update(recordRef, after);
    await writeLifecycleEvent(transaction, {
      collectionName, recordId, action: 'restore', actor, before,
      after: { ...before, ...after }, now,
    });
  });

  return { ok: true, collectionName, recordId };
});

exports.setUserRole = onCall(async (request) => {
  const actor = requireIdentity(request);
  requireAdmin(actor);
  const targetUid = request.data?.userId;
  const nextRole = request.data?.role;
  if (typeof targetUid !== 'string' || !targetUid.trim() || targetUid.length > 128) {
    throw new HttpsError('invalid-argument', 'A valid Firebase Auth user ID is required.');
  }
  if (!['admin', 'data_entry', 'viewer'].includes(nextRole)) {
    throw new HttpsError('invalid-argument', 'Role must be admin, data_entry, or viewer.');
  }
  if (targetUid === actor.uid && nextRole !== 'admin') {
    throw new HttpsError('failed-precondition', 'You cannot remove your own administrator role.');
  }

  const auth = getAuth();
  const targetUser = await auth.getUser(targetUid);
  const previousClaims = targetUser.customClaims || {};
  const previousRole = previousClaims.role || null;
  await auth.setCustomUserClaims(targetUid, {
    ...previousClaims,
    role: nextRole,
  });

  try {
    await db.collection('auditLogs').add({
      schemaVersion: 1,
      entityCollection: 'firebaseAuth',
      entityId: targetUid,
      action: 'role_change',
      actorUid: actor.uid,
      actorEmail: actor.token?.email || null,
      createdAt: Timestamp.now(),
      before: { role: previousRole },
      after: { role: nextRole },
    });
  } catch (error) {
    // Avoid leaving an unaudited role update when the audit write fails.
    await auth.setCustomUserClaims(targetUid, previousClaims);
    throw new HttpsError('internal', 'Role update was rolled back because its audit event could not be saved.');
  }

  return { ok: true, userId: targetUid, role: nextRole };
});
