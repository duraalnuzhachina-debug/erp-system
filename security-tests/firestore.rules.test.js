import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const projectId = 'demo-erp-system';
const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
let testEnv;

const validPurchase = {
  date: '2026-12-06',
  branch: 'Jeddah',
  vendor: 'Vendor A',
  code: '1029',
  name: 'Test item',
  price: 12.5,
  qty: 2,
  total: 25,
};

async function seedPurchase(id = 'purchase-1', data = validPurchase) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'purchases', id), data);
  });
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  });
});

afterAll(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

describe('Firestore role authorization', () => {
  it('allows an admin to read, create purchases, and manage master data', async () => {
    const db = testEnv.authenticatedContext('admin-1', { role: 'admin' }).firestore();
    await assertSucceeds(getDoc(doc(db, 'purchases', 'missing')));
    await assertSucceeds(setDoc(doc(db, 'purchases', 'admin-purchase'), validPurchase));
    await assertSucceeds(setDoc(doc(db, 'items', 'item-1'), { name: 'Item A', code: '1029', initialPrice: 12 }));
    await assertSucceeds(updateDoc(doc(db, 'items', 'item-1'), { name: 'Item B' }));
  });

  it('allows data_entry to read and write purchases but not master data', async () => {
    const db = testEnv.authenticatedContext('entry-1', { role: 'data_entry' }).firestore();
    await assertSucceeds(setDoc(doc(db, 'purchases', 'entry-purchase'), validPurchase));
    await assertFails(setDoc(doc(db, 'items', 'item-1'), { name: 'Item A' }));
    await assertFails(setDoc(doc(db, 'vendors', 'vendor-1'), { name: 'Vendor A' }));
    await assertFails(setDoc(doc(db, 'branches', 'branch-1'), { name: 'Branch A' }));
  });

  it('keeps viewer read-only', async () => {
    await seedPurchase();
    const db = testEnv.authenticatedContext('viewer-1', { role: 'viewer' }).firestore();
    await assertSucceeds(getDoc(doc(db, 'purchases', 'purchase-1')));
    await assertFails(setDoc(doc(db, 'purchases', 'viewer-purchase'), validPurchase));
    await assertFails(updateDoc(doc(db, 'purchases', 'purchase-1'), { price: 11 }));
    await assertFails(deleteDoc(doc(db, 'purchases', 'purchase-1')));
  });

  it('denies users with no recognized role', async () => {
    const db = testEnv.authenticatedContext('unassigned-user').firestore();
    await assertFails(getDoc(doc(db, 'purchases', 'purchase-1')));
    await assertFails(setDoc(doc(db, 'purchases', 'purchase-1'), validPurchase));
  });
});

describe('Purchase validation and lifecycle protection', () => {
  it('accepts legacy purchases with missing optional scoring fields', async () => {
    await seedPurchase('legacy-purchase', {
      date: '2025-05-10',
      branch: 'Jeddah',
      vendor: 'Vendor A',
      code: '1001',
      name: 'Legacy item',
      price: 10,
      qty: 1,
    });
    const db = testEnv.authenticatedContext('entry-1', { role: 'data_entry' }).firestore();
    await assertSucceeds(getDoc(doc(db, 'purchases', 'legacy-purchase')));
    await assertSucceeds(updateDoc(doc(db, 'purchases', 'legacy-purchase'), { price: 11 }));
  });

  it('rejects invalid prices, quantities, dates, and decision score types', async () => {
    const db = testEnv.authenticatedContext('entry-1', { role: 'data_entry' }).firestore();
    await assertFails(setDoc(doc(db, 'purchases', 'bad-price'), { ...validPurchase, price: -1 }));
    await assertFails(setDoc(doc(db, 'purchases', 'bad-qty'), { ...validPurchase, qty: 0 }));
    await assertFails(setDoc(doc(db, 'purchases', 'bad-date'), { ...validPurchase, date: '06/12/2026' }));
    await assertFails(setDoc(doc(db, 'purchases', 'bad-score'), { ...validPurchase, score: 'high' }));
  });

  it('allows negative numeric engine scores without treating them as percentages', async () => {
    const db = testEnv.authenticatedContext('entry-1', { role: 'data_entry' }).firestore();
    await assertSucceeds(setDoc(doc(db, 'purchases', 'negative-score'), { ...validPurchase, score: -18.5, grade: 'D', status: 'D' }));
  });

  it('prevents browser clients from changing lifecycle metadata or hard deleting', async () => {
    await seedPurchase();
    const adminDb = testEnv.authenticatedContext('admin-1', { role: 'admin' }).firestore();
    const entryDb = testEnv.authenticatedContext('entry-1', { role: 'data_entry' }).firestore();
    await assertFails(updateDoc(doc(adminDb, 'purchases', 'purchase-1'), { isDeleted: true }));
    await assertFails(updateDoc(doc(entryDb, 'purchases', 'purchase-1'), { deletedBy: 'forged-user' }));
    await assertFails(deleteDoc(doc(adminDb, 'purchases', 'purchase-1')));
  });


  it('rejects client-supplied deletion metadata even from an administrator', async () => {
    const db = testEnv.authenticatedContext('admin-1', { role: 'admin' }).firestore();
    await assertFails(setDoc(doc(db, 'purchases', 'forged-delete'), {
      ...validPurchase,
      isDeleted: true,
      deletedBy: 'admin-1',
    }));
    await assertFails(setDoc(doc(db, 'items', 'forged-delete'), {
      name: 'Forged item',
      isDeleted: true,
    }));
  });

  it('allows only administrators to read server audit events', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'auditLogs', 'server-event'), {
        action: 'soft_delete',
        actorUid: 'admin-1',
      });
    });
    const adminDb = testEnv.authenticatedContext('admin-1', { role: 'admin' }).firestore();
    const viewerDb = testEnv.authenticatedContext('viewer-1', { role: 'viewer' }).firestore();
    await assertSucceeds(getDoc(doc(adminDb, 'auditLogs', 'server-event')));
    await assertFails(getDoc(doc(viewerDb, 'auditLogs', 'server-event')));
  });

  it('makes audit logs read-only to clients, including administrators', async () => {
    const adminDb = testEnv.authenticatedContext('admin-1', { role: 'admin' }).firestore();
    await assertFails(setDoc(doc(adminDb, 'auditLogs', 'forged-event'), {
      action: 'soft_delete',
      actorUid: 'admin-1',
    }));
  });
});
