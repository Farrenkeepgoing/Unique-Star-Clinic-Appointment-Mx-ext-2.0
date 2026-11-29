import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './googleAuth';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface ClinicGoogleSheetSettings {
  spreadsheetId: string;
  spreadsheetName: string;
  availableTabs: string[];
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

const CLINIC_SETTINGS_COLLECTION = 'clinic_settings';
const GOOGLE_SHEET_DOC_ID = 'google_sheet';
const GOOGLE_SHEET_PATH = `${CLINIC_SETTINGS_COLLECTION}/${GOOGLE_SHEET_DOC_ID}`;
const SPREADSHEET_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;

export function sanitizeClinicGoogleSheetPayload(params: {
  spreadsheetId: string;
  spreadsheetName?: string;
  availableTabs?: string[];
}): {
  spreadsheetId: string;
  spreadsheetName: string;
  availableTabs: string[];
} {
  const cleanId = params.spreadsheetId.trim();
  if (!SPREADSHEET_ID_REGEX.test(cleanId)) {
    throw new Error('Invalid Google Spreadsheet ID format.');
  }

  const rawName = (params.spreadsheetName || 'Mastercopy Schedule').trim();
  const cleanName = (rawName || 'Mastercopy Schedule').slice(0, 120);

  const cleanTabs = Array.isArray(params.availableTabs)
    ? params.availableTabs
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 60))
        .slice(0, 36)
    : [];

  return {
    spreadsheetId: cleanId,
    spreadsheetName: cleanName,
    availableTabs: cleanTabs,
  };
}

export function subscribeClinicGoogleSheetSettings(
  onUpdate: (settings: ClinicGoogleSheetSettings | null) => void,
  onUnhandledError?: (error: Error) => void
): Unsubscribe {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    onUpdate(null);
    return () => {};
  }

  const docRef = doc(db, CLINIC_SETTINGS_COLLECTION, GOOGLE_SHEET_DOC_ID);
  return onSnapshot(
    docRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onUpdate(null);
        return;
      }
      const data = snapshot.data();
      const spreadsheetId =
        typeof data.spreadsheetId === 'string' ? data.spreadsheetId.trim() : '';
      if (!spreadsheetId) {
        onUpdate(null);
        return;
      }
      const spreadsheetName =
        typeof data.spreadsheetName === 'string' && data.spreadsheetName.trim()
          ? data.spreadsheetName.trim()
          : 'Mastercopy Schedule';
      const availableTabs = Array.isArray(data.availableTabs)
        ? data.availableTabs.filter(
            (t: unknown): t is string => typeof t === 'string' && t.trim().length > 0
          )
        : [];
      const updatedByUid =
        typeof data.updatedByUid === 'string' ? data.updatedByUid : '';

      onUpdate({
        spreadsheetId,
        spreadsheetName,
        availableTabs,
        updatedByUid,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, GOOGLE_SHEET_PATH);
      } catch (wrapped) {
        if (onUnhandledError && wrapped instanceof Error) {
          onUnhandledError(wrapped);
        }
      }
    }
  );
}

export async function saveClinicGoogleSheetSettings(params: {
  spreadsheetId: string;
  spreadsheetName?: string;
  availableTabs?: string[];
}): Promise<ClinicGoogleSheetSettings> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    throw new Error('Please sign in with an authorized Admin Google account first.');
  }

  const sanitized = sanitizeClinicGoogleSheetPayload(params);
  const docRef = doc(db, CLINIC_SETTINGS_COLLECTION, GOOGLE_SHEET_DOC_ID);

  let existsInCloud = false;
  try {
    const existingSnap = await getDoc(docRef);
    existsInCloud = existingSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, GOOGLE_SHEET_PATH);
  }

  if (!existsInCloud) {
    const createPayload = {
      spreadsheetId: sanitized.spreadsheetId,
      spreadsheetName: sanitized.spreadsheetName,
      availableTabs: sanitized.availableTabs,
      updatedByUid: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(docRef, createPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, GOOGLE_SHEET_PATH);
    }
  } else {
    const updatePayload = {
      spreadsheetId: sanitized.spreadsheetId,
      spreadsheetName: sanitized.spreadsheetName,
      availableTabs: sanitized.availableTabs,
      updatedByUid: currentUser.uid,
      updatedAt: serverTimestamp(),
    };
    try {
      await updateDoc(docRef, updatePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, GOOGLE_SHEET_PATH);
    }
  }

  return {
    spreadsheetId: sanitized.spreadsheetId,
    spreadsheetName: sanitized.spreadsheetName,
    availableTabs: sanitized.availableTabs,
    updatedByUid: currentUser.uid,
  };
}
