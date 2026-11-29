import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './googleAuth';
import { handleFirestoreError, OperationType } from './firestoreSheetSettings';
import { Appointment, CaseType, ScheduleHistoryEntry, Therapist } from '../types';
import { INITIAL_THERAPISTS } from '../data/mockData';
import { parseScheduleDescriptionToDays } from './slots';
import { buildInitialsAvatarDataUrl, isCustomUploadedAvatar } from './avatar';

export const PUBLIC_CLINIC_COLLECTION = 'public_clinic';
export const RESIDENTS_DOC_ID = 'residents';
export const LIVE_SLOTS_DOC_ID = 'live_slots';
export const PORTAL_REQUESTS_COLLECTION = 'portal_requests';

const RESIDENTS_DOC_PATH = `${PUBLIC_CLINIC_COLLECTION}/${RESIDENTS_DOC_ID}`;
const LIVE_SLOTS_DOC_PATH = `${PUBLIC_CLINIC_COLLECTION}/${LIVE_SLOTS_DOC_ID}`;

const RESIDENTS_SYNCED_SIG_KEY = 'kuraclinic_residents_synced_signature_v1';
const RESIDENTS_LAST_SYNCED_AT_KEY = 'kuraclinic_residents_last_synced_at_v1';
const RESIDENTS_DIRTY_FLAG_KEY = 'kuraclinic_residents_dirty_v1';
const SHEET_LIVE_HOLDS_STORAGE_KEY = 'kuraclinic_sheet_live_holds_v1';

const SHORT_MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function addThirtyMinutesTo24h(time24: string): string {
  const [hStr, mStr] = time24.split(':');
  const totalMins = (parseInt(hStr || '0', 10) || 0) * 60 + (parseInt(mStr || '0', 10) || 0) + 30;
  const clamped = Math.min(totalMins, 23 * 60 + 59);
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function hhmmToMins(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Converts inspected Google Sheet slotValues (`${dateIso}_${time24}_${therapistId}` -> cellText)
 * into anonymized PublicLiveSlotHold entries with zero patient PII.
 */
export function buildSheetOccupiedLiveHolds(
  slotValues: Map<string, string>
): PublicLiveSlotHold[] {
  const holds: PublicLiveSlotHold[] = [];
  for (const [key, rawVal] of slotValues.entries()) {
    const cleanVal = (rawVal || '').replace(/^[✓✔☑]\s*/, '').trim();
    if (!cleanVal || cleanVal.toLowerCase() === 'rest') continue;

    const firstUnderscore = key.indexOf('_');
    const secondUnderscore = firstUnderscore >= 0 ? key.indexOf('_', firstUnderscore + 1) : -1;
    if (firstUnderscore < 0 || secondUnderscore < 0) continue;

    const date = key.slice(0, firstUnderscore);
    const startTime = key.slice(firstUnderscore + 1, secondUnderscore);
    const therapistId = key.slice(secondUnderscore + 1);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startTime) || !therapistId) {
      continue;
    }

    holds.push({
      id: `sheet_${date}_${startTime.replace(':', '')}_${therapistId}`,
      therapistId,
      date,
      startTime,
      endTime: addThirtyMinutesTo24h(startTime),
      durationMinutes: 30,
      caseType: 'recurring_case',
      status: 'confirmed',
    });
  }

  holds.sort((a, b) =>
    a.date !== b.date
      ? a.date.localeCompare(b.date)
      : a.startTime !== b.startTime
      ? a.startTime.localeCompare(b.startTime)
      : a.therapistId.localeCompare(b.therapistId)
  );

  return holds;
}

export function getCachedSheetOccupiedHolds(): PublicLiveSlotHold[] {
  try {
    const raw = localStorage.getItem(SHEET_LIVE_HOLDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PublicLiveSlotHold =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.therapistId === 'string' &&
        typeof item.date === 'string' &&
        typeof item.startTime === 'string' &&
        typeof item.endTime === 'string'
    );
  } catch {
    return [];
  }
}

/**
 * Updates cached anonymized sheet holds for the inspected month tab (preserving other months)
 * and returns true if the cached hold list changed.
 */
export function setCachedSheetOccupiedHolds(
  holdsForTab: PublicLiveSlotHold[],
  tabTitle?: string
): boolean {
  try {
    const prevAll = getCachedSheetOccupiedHolds();
    const prevJson = JSON.stringify(prevAll);

    const monthPrefix = tabTitle
      ? SHORT_MONTH_MAP[tabTitle.trim().toLowerCase().slice(0, 3)]
      : undefined;

    const preservedOtherMonths = monthPrefix
      ? prevAll.filter((h) => h.date.slice(5, 7) !== monthPrefix)
      : [];

    const dedupedMap = new Map<string, PublicLiveSlotHold>();
    for (const h of preservedOtherMonths) {
      dedupedMap.set(h.id, h);
    }
    for (const h of holdsForTab) {
      dedupedMap.set(h.id, h);
    }

    const nextAll = Array.from(dedupedMap.values())
      .sort((a, b) =>
        a.date !== b.date
          ? a.date.localeCompare(b.date)
          : a.startTime !== b.startTime
          ? a.startTime.localeCompare(b.startTime)
          : a.therapistId.localeCompare(b.therapistId)
      )
      .slice(0, 2000);

    const nextJson = JSON.stringify(nextAll);
    if (prevJson === nextJson) {
      return false;
    }

    localStorage.setItem(SHEET_LIVE_HOLDS_STORAGE_KEY, nextJson);
    return true;
  } catch {
    return false;
  }
}

export interface PublicTherapistRecord {
  id: string;
  residentCode: string;
  name: string;
  title: string;
  specialization: string;
  roomNumber: string;
  avatarUrl: string;
  bio: string;
  scheduleDescription: string;
  scheduleByDay: Record<number, { start: string; end: string; lunchStart?: string; lunchEnd?: string }>;
  scheduleHistory?: ScheduleHistoryEntry[];
  defaultSlotDurationMinutes: number;
  colorBadge: string;
}

export interface PublicLiveSlotHold {
  id: string;
  therapistId: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  caseType: CaseType;
  status: 'booked' | 'confirmed' | 'rescheduled' | 'completed' | 'no-show' | 'pending_approval';
}

export interface FirestorePortalRequest {
  id: string;
  patientName: string;
  contactNo: string;
  therapistId: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: 30 | 60;
  caseType: CaseType;
  status: 'pending_approval' | 'confirmed' | 'cancelled';
  adminNote: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/**
 * Strips staff email/phone so public resident broadcasts contain zero PII.
 */
export function toPublicTherapistRecords(therapists: Therapist[]): PublicTherapistRecord[] {
  return therapists.slice(0, 50).map((t) => ({
    id: t.id,
    residentCode: t.residentCode,
    name: t.name,
    title: t.title,
    specialization: t.specialization,
    roomNumber: t.roomNumber,
    avatarUrl: t.avatarUrl,
    bio: t.bio,
    scheduleDescription: t.scheduleDescription,
    scheduleByDay: t.scheduleByDay,
    scheduleHistory: t.scheduleHistory,
    defaultSlotDurationMinutes: t.defaultSlotDurationMinutes || 30,
    colorBadge: t.colorBadge || '#0d9488',
  }));
}

export function hydrateTherapistsFromPublic(
  records: PublicTherapistRecord[],
  existingLocalTherapists: Therapist[] = []
): Therapist[] {
  const localMap = new Map(existingLocalTherapists.map((t) => [t.id, t]));
  const initialMap = new Map(INITIAL_THERAPISTS.map((t) => [t.id, t]));

  const isLocallyDirty = (() => {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(RESIDENTS_DIRTY_FLAG_KEY) === 'true';
    } catch {
      return false;
    }
  })();

  return records.map((rec) => {
    const existing = localMap.get(rec.id) || initialMap.get(rec.id);
    const bundledDefault = initialMap.get(rec.id);
    const parsedScheduleByDay =
      rec.scheduleByDay && typeof rec.scheduleByDay === 'object'
        ? rec.scheduleByDay
        : parseScheduleDescriptionToDays(rec.scheduleDescription || 'Tue–Sun: 9am–9pm');

    const cloudAvatar = isCustomUploadedAvatar(rec.avatarUrl) ? rec.avatarUrl : '';
    const localUploadedAvatar = isCustomUploadedAvatar(existing?.avatarUrl)
      ? existing!.avatarUrl
      : '';
    const shouldPreferLocalPhoto =
      Boolean(localUploadedAvatar) && (isLocallyDirty || !cloudAvatar);
    const resolvedAvatar =
      (shouldPreferLocalPhoto ? localUploadedAvatar : '') ||
      cloudAvatar ||
      localUploadedAvatar ||
      bundledDefault?.avatarUrl ||
      buildInitialsAvatarDataUrl(rec.name, rec.colorBadge || existing?.colorBadge || '#0f766e');

    return {
      id: rec.id,
      residentCode: rec.residentCode || existing?.residentCode || 'Resident',
      name: rec.name,
      title: rec.title || `${rec.residentCode || 'Resident'} · Resident Practitioner`,
      specialization:
        rec.specialization || existing?.specialization || 'Physical & Rehabilitation Therapy',
      email: existing?.email || '',
      phone: existing?.phone || '',
      roomNumber: rec.roomNumber || existing?.roomNumber || 'Suite 101',
      avatarUrl: resolvedAvatar,
      bio: rec.bio || existing?.bio || `${rec.name} provides clinical therapy sessions.`,
      scheduleDescription: rec.scheduleDescription || 'Tue–Sun: 9am–9pm',
      scheduleByDay: parsedScheduleByDay,
      scheduleHistory: rec.scheduleHistory,
      defaultSlotDurationMinutes: rec.defaultSlotDurationMinutes || 30,
      colorBadge: rec.colorBadge || existing?.colorBadge || '#0d9488',
    };
  });
}

/**
 * Computes a deterministic signature of Dr names, room numbers, operating days/hours, resident codes, and avatar photos.
 */
export function computeResidentsSyncSignature(therapists: Therapist[]): string {
  const minimal = therapists.map((t) => ({
    id: t.id,
    residentCode: t.residentCode,
    name: t.name,
    roomNumber: t.roomNumber,
    avatarUrl: t.avatarUrl,
    scheduleDescription: t.scheduleDescription,
    scheduleByDay: t.scheduleByDay,
  }));
  return JSON.stringify(minimal);
}

export function getLastResidentsSyncedAt(): string | null {
  try {
    return localStorage.getItem(RESIDENTS_LAST_SYNCED_AT_KEY);
  } catch {
    return null;
  }
}

export function hasUnsyncedResidentChanges(therapists: Therapist[]): boolean {
  try {
    if (localStorage.getItem(RESIDENTS_DIRTY_FLAG_KEY) === 'true') {
      return true;
    }
    const syncedSig = localStorage.getItem(RESIDENTS_SYNCED_SIG_KEY);
    if (!syncedSig) return true;
    return syncedSig !== computeResidentsSyncSignature(therapists);
  } catch {
    return true;
  }
}

export function markResidentsUnsyncedLocally(): void {
  try {
    localStorage.setItem(RESIDENTS_DIRTY_FLAG_KEY, 'true');
  } catch {
    // ignore storage errors
  }
}

export function markResidentsSyncedLocally(therapists: Therapist[], syncedAtIso?: string): void {
  try {
    localStorage.removeItem(RESIDENTS_DIRTY_FLAG_KEY);
    localStorage.setItem(RESIDENTS_SYNCED_SIG_KEY, computeResidentsSyncSignature(therapists));
    localStorage.setItem(
      RESIDENTS_LAST_SYNCED_AT_KEY,
      syncedAtIso || new Date().toISOString()
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Syncs resident practitioners (Dr name, operating days & hours, room no) to Firestore
 * so any separate Patient Portal app receives the updated roster in real time.
 */
export async function syncResidentsToFirestore(
  therapists: Therapist[]
): Promise<{ syncedCount: number; syncedAt: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    throw new Error('Please sign in with an authorized Clinic Admin Google account to sync.');
  }
  if (therapists.length === 0) {
    throw new Error('At least one resident practitioner is required before syncing.');
  }

  const sanitizedRecords = toPublicTherapistRecords(therapists);
  const residentsJson = JSON.stringify(sanitizedRecords);
  if (residentsJson.length < 2 || residentsJson.length > 120000) {
    throw new Error('Resident directory payload exceeds allowed size limits.');
  }

  const docRef = doc(db, PUBLIC_CLINIC_COLLECTION, RESIDENTS_DOC_ID);
  let existsInCloud = false;
  try {
    const snap = await getDoc(docRef);
    existsInCloud = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, RESIDENTS_DOC_PATH);
  }

  if (!existsInCloud) {
    try {
      await setDoc(docRef, {
        schemaVersion: 1,
        residentsJson,
        residentCount: sanitizedRecords.length,
        updatedByUid: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, RESIDENTS_DOC_PATH);
    }
  } else {
    try {
      await updateDoc(docRef, {
        schemaVersion: 1,
        residentsJson,
        residentCount: sanitizedRecords.length,
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, RESIDENTS_DOC_PATH);
    }
  }

  const syncedAt = new Date().toISOString();
  markResidentsSyncedLocally(therapists, syncedAt);
  return { syncedCount: sanitizedRecords.length, syncedAt };
}

/**
 * Real-time public subscription for resident practitioner roster (no login required).
 */
export function subscribePublicResidents(
  onUpdate: (therapists: Therapist[]) => void,
  onError?: (err: Error) => void,
  existingLocalTherapists: Therapist[] = []
): Unsubscribe {
  const docRef = doc(db, PUBLIC_CLINIC_COLLECTION, RESIDENTS_DOC_ID);
  return onSnapshot(
    docRef,
    (snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (typeof data.residentsJson !== 'string') return;
      try {
        const parsed = JSON.parse(data.residentsJson);
        if (!Array.isArray(parsed) || parsed.length === 0) return;
        const hydrated = hydrateTherapistsFromPublic(
          parsed as PublicTherapistRecord[],
          existingLocalTherapists
        );
        onUpdate(hydrated);
      } catch (parseErr) {
        console.warn('Failed to parse public residents JSON:', parseErr);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, RESIDENTS_DOC_PATH);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

/**
 * Publishes anonymized live occupied slots (zero patient PII) to Firestore
 * so separate Patient Portal apps see held/booked/rescheduled/cancelled slots
 * as well as manual Google Sheet blocks in real time with zero patient-side Sheets API calls.
 */
export async function syncLiveSlotsToFirestore(
  appointments: Appointment[]
): Promise<{ syncedCount: number } | null> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    return null;
  }

  const activeAppointments = appointments.filter((a) => a.status !== 'cancelled');

  const activeSlots: PublicLiveSlotHold[] = activeAppointments
    .slice(0, 2000)
    .map((a) => ({
      id: a.id,
      therapistId: a.therapistId,
      date: a.date,
      startTime: a.startTime,
      endTime: a.endTime,
      durationMinutes: a.durationMinutes || 30,
      caseType: a.caseType || 'recurring_case',
      status:
        a.status === 'booked' ||
        a.status === 'confirmed' ||
        a.status === 'rescheduled' ||
        a.status === 'completed' ||
        a.status === 'no-show' ||
        a.status === 'pending_approval'
          ? a.status
          : 'confirmed',
    }));

  // Merge manual Google Sheet blocks cached by Admin without duplicating active appointments
  const sheetHolds = getCachedSheetOccupiedHolds();
  if (sheetHolds.length > 0 && activeSlots.length < 2000) {
    for (const hold of sheetHolds) {
      if (activeSlots.length >= 2000) break;
      const holdStartMin = hhmmToMins(hold.startTime);
      const holdEndMin = Math.max(holdStartMin + 30, hhmmToMins(hold.endTime));
      const alreadyRepresented = activeAppointments.some((a) => {
        if (a.therapistId !== hold.therapistId || a.date !== hold.date) return false;
        const aptStartMin = hhmmToMins(a.startTime);
        const aptEndMin = hhmmToMins(a.endTime);
        return Math.max(holdStartMin, aptStartMin) < Math.min(holdEndMin, aptEndMin);
      });
      if (!alreadyRepresented) {
        activeSlots.push(hold);
      }
    }
  }

  let payloadSlots = activeSlots.slice(0, 2000);
  let slotsJson = JSON.stringify(payloadSlots);
  if (slotsJson.length > 245000) {
    payloadSlots = payloadSlots.slice(0, 1200);
    slotsJson = JSON.stringify(payloadSlots);
  }

  const docRef = doc(db, PUBLIC_CLINIC_COLLECTION, LIVE_SLOTS_DOC_ID);
  let existsInCloud = false;
  try {
    const snap = await getDoc(docRef);
    existsInCloud = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, LIVE_SLOTS_DOC_PATH);
  }

  if (!existsInCloud) {
    try {
      await setDoc(docRef, {
        schemaVersion: 1,
        slotsJson,
        slotCount: payloadSlots.length,
        updatedByUid: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, LIVE_SLOTS_DOC_PATH);
    }
  } else {
    try {
      await updateDoc(docRef, {
        schemaVersion: 1,
        slotsJson,
        slotCount: payloadSlots.length,
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, LIVE_SLOTS_DOC_PATH);
    }
  }

  return { syncedCount: payloadSlots.length };
}

/**
 * Real-time public subscription for anonymized occupied slot timetable (no login required).
 */
export function subscribePublicLiveSlots(
  onUpdate: (slots: PublicLiveSlotHold[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const docRef = doc(db, PUBLIC_CLINIC_COLLECTION, LIVE_SLOTS_DOC_ID);
  return onSnapshot(
    docRef,
    (snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (typeof data.slotsJson !== 'string') return;
      try {
        const parsed = JSON.parse(data.slotsJson);
        if (!Array.isArray(parsed)) return;
        onUpdate(parsed as PublicLiveSlotHold[]);
      } catch (parseErr) {
        console.warn('Failed to parse public live slots JSON:', parseErr);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, LIVE_SLOTS_DOC_PATH);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

/**
 * Submits a patient self-booking proposal directly to Firestore (/portal_requests/{id})
 * so the separate Admin Portal receives it in real time.
 */
export async function submitPortalBookingRequestToFirestore(params: {
  id: string;
  patientName: string;
  contactNo: string;
  therapistId: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  caseType: CaseType;
}): Promise<void> {
  const cleanId = params.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `req-${Date.now().toString(36)}`;
  const cleanName = params.patientName.trim().slice(0, 120);
  const cleanPhone = params.contactNo.trim().slice(0, 40);
  const cleanTherapistId = params.therapistId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

  if (!cleanName || cleanPhone.length < 3 || !cleanTherapistId) {
    throw new Error('Missing required patient booking details.');
  }

  const normalizedDuration: 30 | 60 = params.durationMinutes === 60 ? 60 : 30;
  const normalizedCaseType: CaseType =
    params.caseType === 'new_case' ? 'new_case' : 'recurring_case';

  const docPath = `${PORTAL_REQUESTS_COLLECTION}/${cleanId}`;
  try {
    await setDoc(doc(db, PORTAL_REQUESTS_COLLECTION, cleanId), {
      patientName: cleanName,
      contactNo: cleanPhone,
      therapistId: cleanTherapistId,
      date: params.date.slice(0, 10),
      startTime: params.startTime.slice(0, 5),
      endTime: params.endTime.slice(0, 5),
      durationMinutes: normalizedDuration,
      caseType: normalizedCaseType,
      status: 'pending_approval',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

/**
 * Real-time subscription for Clinic Admin (hyingtan98@gmail.com) to receive incoming
 * Patient Portal booking requests across separate apps/devices.
 */
export function subscribePendingPortalRequestsForAdmin(
  onUpdate: (requests: FirestorePortalRequest[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const currentUser = auth.currentUser;
  if (
    !currentUser ||
    !currentUser.emailVerified ||
    currentUser.email !== 'hyingtan98@gmail.com'
  ) {
    return () => {};
  }

  const reqQuery = query(
    collection(db, PORTAL_REQUESTS_COLLECTION),
    where('status', '==', 'pending_approval')
  );

  return onSnapshot(
    reqQuery,
    (snapshot) => {
      const items: FirestorePortalRequest[] = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (
          typeof d.patientName === 'string' &&
          typeof d.contactNo === 'string' &&
          typeof d.therapistId === 'string' &&
          typeof d.date === 'string' &&
          typeof d.startTime === 'string' &&
          typeof d.endTime === 'string'
        ) {
          items.push({
            id: docSnap.id,
            patientName: d.patientName,
            contactNo: d.contactNo,
            therapistId: d.therapistId,
            date: d.date,
            startTime: d.startTime,
            endTime: d.endTime,
            durationMinutes: d.durationMinutes === 60 ? 60 : 30,
            caseType: d.caseType === 'new_case' ? 'new_case' : 'recurring_case',
            status:
              d.status === 'confirmed' || d.status === 'cancelled'
                ? d.status
                : 'pending_approval',
            adminNote: typeof d.adminNote === 'string' ? d.adminNote : '',
            createdAt: d.createdAt,
            updatedAt: d.updatedAt,
          });
        }
      });
      onUpdate(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, PORTAL_REQUESTS_COLLECTION);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

/**
 * Updates a Patient Portal request in Firestore when Admin confirms, declines, or proposes an alternative.
 */
export async function updatePortalRequestInFirestore(
  requestId: string,
  updates: {
    status: 'pending_approval' | 'confirmed' | 'cancelled';
    therapistId?: string;
    date?: string;
    startTime?: string;
    endTime?: string;
    adminNote?: string;
  }
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    return;
  }
  const cleanId = requestId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanId) return;

  const docPath = `${PORTAL_REQUESTS_COLLECTION}/${cleanId}`;
  const docRef = doc(db, PORTAL_REQUESTS_COLLECTION, cleanId);
  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) return;

    const payload: Record<string, unknown> = {
      status: updates.status,
      adminNote: (updates.adminNote || '').slice(0, 300),
      updatedAt: serverTimestamp(),
    };
    if (updates.therapistId) payload.therapistId = updates.therapistId.slice(0, 64);
    if (updates.date) payload.date = updates.date.slice(0, 10);
    if (updates.startTime) payload.startTime = updates.startTime.slice(0, 5);
    if (updates.endTime) payload.endTime = updates.endTime.slice(0, 5);

    await updateDoc(docRef, payload);
  } catch (error) {
    console.warn('Could not update portal request in Firestore:', docPath, error);
  }
}
