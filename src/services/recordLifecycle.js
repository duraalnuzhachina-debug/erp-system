import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../firebase';

const invoke = (name, payload) => {
  if (!app) throw new Error('Firebase is not configured.');
  return httpsCallable(getFunctions(app), name)(payload);
};

export const softDeleteRecord = (collectionName, recordId) =>
  invoke('softDeleteRecord', { collectionName, recordId });

export const restoreRecord = (collectionName, recordId) =>
  invoke('restoreRecord', { collectionName, recordId });

export const setUserRole = (userId, role) =>
  invoke('setUserRole', { userId, role });
