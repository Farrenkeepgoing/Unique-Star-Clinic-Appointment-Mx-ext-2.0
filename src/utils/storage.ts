import {
  Patient,
  Therapist,
  Appointment,
  AppointmentStatus,
  StatusHistoryStage,
  StatusHistoryEntry,
  WaitingListEntry,
  UserRole,
  CaseType,
} from '../types';
import {
  INITIAL_PATIENTS,
  INITIAL_THERAPISTS,
  INITIAL_APPOINTMENTS,
  INITIAL_WAITING_LIST,
} from '../data/mockData';
import {
  timeToMinutes,
  parseScheduleDescriptionToDays,
  getMalaysiaCurrentDateTime,
  getClinicCurrentDate,
} from './slots';
import { buildInitialsAvatarDataUrl, isCustomUploadedAvatar } from './avatar';

const PATIENTS_KEY = 'kuraclinic_patients_v2';
const THERAPISTS_KEY = 'kuraclinic_therapists_v2';
const APPOINTMENTS_KEY = 'kuraclinic_appointments_v2';
const WAITING_LIST_KEY = 'kuraclinic_waiting_list_v2';
const USER_ROLE_KEY = 'kuraclinic_user_role_v2';
const RESIDENT_ID_KEY = 'kuraclinic_resident_id_v2';

export const DATA_UPDATED_EVENT = 'kuraclinic_data_updated';

function notifyChange(scope: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DATA_UPDATED_EVENT, { detail: { scope } }));
  }
}

// User Role State
export function getCurrentRole(): UserRole {
  try {
    const raw = localStorage.getItem(USER_ROLE_KEY);
    return (raw as UserRole) || 'admin';
  } catch {
    return 'admin';
  }
}

export function setCurrentRole(role: UserRole): void {
  localStorage.setItem(USER_ROLE_KEY, role);
  notifyChange('role');
}

export function getActiveResidentId(): string {
  try {
    const raw = localStorage.getItem(RESIDENT_ID_KEY);
    return raw || 'th-1';
  } catch {
    return 'th-1';
  }
}

export function setActiveResidentId(id: string): void {
  localStorage.setItem(RESIDENT_ID_KEY, id);
  notifyChange('role');
}

// Patients
export function getPatients(): Patient[] {
  try {
    const raw = localStorage.getItem(PATIENTS_KEY);
    if (!raw) {
      localStorage.setItem(PATIENTS_KEY, JSON.stringify(INITIAL_PATIENTS));
      return INITIAL_PATIENTS;
    }
    return JSON.parse(raw);
  } catch {
    return INITIAL_PATIENTS;
  }
}

export function savePatient(patientData: Omit<Patient, 'id' | 'dateAdded'>): Patient {
  const patients = getPatients();
  const colors = ['#0284c7', '#16a34a', '#d97706', '#4f46e5', '#db2777', '#059669', '#ea580c'];
  const randomColor = colors[patients.length % colors.length];

  const newPatient: Patient = {
    ...patientData,
    id: `pat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    dateAdded: getClinicCurrentDate(),
    avatarColor: patientData.avatarColor || randomColor,
  };

  const updated = [newPatient, ...patients];
  localStorage.setItem(PATIENTS_KEY, JSON.stringify(updated));
  notifyChange('patients');
  return newPatient;
}

export function updatePatient(patient: Patient): void {
  const patients = getPatients();
  const updated = patients.map((p) => (p.id === patient.id ? patient : p));
  localStorage.setItem(PATIENTS_KEY, JSON.stringify(updated));
  notifyChange('patients');
}

const THERAPISTS_VERSION_KEY = 'kuraclinic_therapists_version_v2';
const CURRENT_THERAPISTS_VERSION = 'v2_dr_tan_fiona_ooi_mstan_santosh_yvonne';

// Therapists
export function getTherapists(): Therapist[] {
  try {
    const raw = localStorage.getItem(THERAPISTS_KEY);
    const version = localStorage.getItem(THERAPISTS_VERSION_KEY);

    if (!raw || version !== CURRENT_THERAPISTS_VERSION) {
      localStorage.setItem(THERAPISTS_KEY, JSON.stringify(INITIAL_THERAPISTS));
      localStorage.setItem(THERAPISTS_VERSION_KEY, CURRENT_THERAPISTS_VERSION);
      return INITIAL_THERAPISTS;
    }

    const parsed: Therapist[] = JSON.parse(raw);
    const hasOldStaff = parsed.some(
      (t) => t.name.includes('Elena') || t.name.includes('David Chen') || t.name.includes('Sarah Jenkins')
    );
    if (hasOldStaff || parsed.length === 0) {
      localStorage.setItem(THERAPISTS_KEY, JSON.stringify(INITIAL_THERAPISTS));
      localStorage.setItem(THERAPISTS_VERSION_KEY, CURRENT_THERAPISTS_VERSION);
      return INITIAL_THERAPISTS;
    }

    const initialById = new Map(INITIAL_THERAPISTS.map((t) => [t.id, t]));
    let migrated = false;
    const upgraded = parsed.map((t) => {
      const fallback = initialById.get(t.id);
      let nextAvatar = t.avatarUrl;
      let nextEmail = t.email;
      if (!isCustomUploadedAvatar(nextAvatar)) {
        const expectedInitials =
          fallback?.avatarUrl || buildInitialsAvatarDataUrl(t.name, t.colorBadge);
        if (nextAvatar !== expectedInitials) {
          nextAvatar = expectedInitials;
          migrated = true;
        }
      }
      if (fallback && nextEmail?.endsWith('@kuraclinic.health')) {
        nextEmail = fallback.email;
        migrated = true;
      }
      if (nextAvatar !== t.avatarUrl || nextEmail !== t.email) {
        return { ...t, avatarUrl: nextAvatar, email: nextEmail };
      }
      return t;
    });

    if (migrated) {
      localStorage.setItem(THERAPISTS_KEY, JSON.stringify(upgraded));
    }

    return upgraded;
  } catch {
    return INITIAL_THERAPISTS;
  }
}

export function addTherapist(data: {
  name: string;
  residentCode?: string;
  roomNumber?: string;
  scheduleDescription?: string;
  specialization?: string;
}): Therapist {
  const therapists = getTherapists();
  const nextLetterIndex = therapists.length;
  const letter = String.fromCharCode(65 + (nextLetterIndex % 26));
  const defaultCode = `Resident ${letter}`;
  const colors = ['#0d9488', '#2563eb', '#7c3aed', '#0891b2', '#ea580c', '#db2777', '#059669'];
  const colorBadge = colors[therapists.length % colors.length];

  const cleanName = data.name.trim();
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'resident';

  const cleanScheduleDesc = (data.scheduleDescription || '').trim() || 'Tue–Sun: 9am–9pm';

  const newTherapist: Therapist = {
    id: `th-${Date.now().toString(36)}`,
    residentCode: (data.residentCode || '').trim() || defaultCode,
    name: cleanName,
    title: `${(data.residentCode || '').trim() || defaultCode} · Resident Practitioner`,
    specialization: (data.specialization || '').trim() || 'Physical & Rehabilitation Therapy',
    email: `${slug}@uniquestarclinic.my`,
    phone: '+60 12-345 8899',
    roomNumber: (data.roomNumber || '').trim() || `Suite ${201 + therapists.length}`,
    avatarUrl: buildInitialsAvatarDataUrl(cleanName, colorBadge),
    bio: `${cleanName} provides clinical therapy and rehabilitation sessions.`,
    scheduleDescription: cleanScheduleDesc,
    scheduleByDay: parseScheduleDescriptionToDays(cleanScheduleDesc),
    defaultSlotDurationMinutes: 30,
    colorBadge,
  };

  const updated = [...therapists, newTherapist];
  localStorage.setItem(THERAPISTS_KEY, JSON.stringify(updated));
  notifyChange('therapists');
  return newTherapist;
}

export function removeTherapist(therapistId: string): Therapist[] {
  const therapists = getTherapists();
  if (therapists.length <= 1) {
    return therapists;
  }
  const updated = therapists.filter((t) => t.id !== therapistId);
  localStorage.setItem(THERAPISTS_KEY, JSON.stringify(updated));

  if (getActiveResidentId() === therapistId && updated.length > 0) {
    localStorage.setItem(RESIDENT_ID_KEY, updated[0].id);
  }

  notifyChange('therapists');
  return updated;
}

export function updateTherapist(therapist: Therapist): void {
  const therapists = getTherapists();
  const updated = therapists.map((t) => (t.id === therapist.id ? therapist : t));
  localStorage.setItem(THERAPISTS_KEY, JSON.stringify(updated));
  notifyChange('therapists');
}

export function isTerminalOutcomeStatus(status: AppointmentStatus): boolean {
  return status === 'completed' || status === 'cancelled' || status === 'no-show';
}

export function formatStatusStageLabel(stage: StatusHistoryStage): string {
  switch (stage) {
    case 'booked':
    case 'confirmed':
      return 'Confirmed Appointment';
    case 'registered':
      return 'Registered Appointment';
    case 'completed':
      return 'Completed Appointment';
    case 'no-show':
      return 'No-Show';
    case 'cancelled':
      return 'Cancelled';
    case 'rescheduled':
      return 'Rescheduled';
    case 'pending_approval':
      return 'Pending Approval';
    default:
      return stage;
  }
}

function getNowTimestampStr(): string {
  const { date, time } = getMalaysiaCurrentDateTime();
  const sec = String(new Date().getSeconds()).padStart(2, '0');
  return `${date} ${time}:${sec}`;
}

function addOneDayISO(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2] + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function isLegacyNoiseNote(note?: string): boolean {
  if (!note) return false;
  const lower = note.toLowerCase();
  return (
    lower.includes('whatsapp') ||
    lower.includes('1-week advance') ||
    lower.includes('1-day advance') ||
    lower.includes('d-day check-in') && lower.includes('undone') ||
    lower.includes('failed 30-min confirmation rule') ||
    lower.includes('after appointed start time')
  );
}

const STAGE_ORDER_RANK: Record<string, number> = {
  completed: 5,
  'no-show': 5,
  cancelled: 5,
  registered: 4,
  rescheduled: 3,
  confirmed: 2,
  booked: 2,
  pending_approval: 1,
};

export function normalizeStatusHistory(entries: StatusHistoryEntry[] = []): StatusHistoryEntry[] {
  const mapped: StatusHistoryEntry[] = [];

  for (const entry of entries) {
    if (!entry || entry.status === 'pending_approval') continue;
    if (isLegacyNoiseNote(entry.note)) continue;

    let stage: StatusHistoryStage = entry.status;
    if (stage === 'booked') {
      stage = 'confirmed';
    }
    if (
      stage === 'confirmed' &&
      entry.note &&
      entry.note.toLowerCase().includes('patient registered')
    ) {
      stage = 'registered';
    }

    mapped.push({
      ...entry,
      status: stage,
      note: stage === 'no-show' ? undefined : entry.note,
    });
  }

  // Sort strictly newest-first (descending timestamp, breaking equal-second ties by lifecycle stage rank)
  mapped.sort((a, b) => {
    const cmp = (b.timestamp || '').localeCompare(a.timestamp || '');
    if (cmp !== 0) return cmp;
    return (STAGE_ORDER_RANK[b.status] || 0) - (STAGE_ORDER_RANK[a.status] || 0);
  });

  // Deduplicate consecutive identical stages (keep newest)
  const deduped: StatusHistoryEntry[] = [];
  for (const item of mapped) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.status === item.status) {
      continue;
    }
    deduped.push(item);
  }

  return deduped;
}

function reconcileAppointmentsLifecycle(list: Appointment[]): {
  reconciled: Appointment[];
  changed: boolean;
} {
  const todayMYT = getMalaysiaCurrentDateTime().date;
  let changed = false;

  const reconciled = list.map((apt) => {
    let nextApt = apt;
    const rawHistory = Array.isArray(apt.statusHistory) ? apt.statusHistory : [];
    let normalizedHistory = normalizeStatusHistory(rawHistory);

    if (
      rawHistory.length !== normalizedHistory.length ||
      rawHistory.some(
        (h, idx) =>
          h.status !== normalizedHistory[idx]?.status ||
          h.timestamp !== normalizedHistory[idx]?.timestamp
      )
    ) {
      changed = true;
      nextApt = { ...nextApt, statusHistory: normalizedHistory };
    }

    // Standardize legacy 'booked' active status to 'confirmed'
    if (nextApt.status === 'booked') {
      changed = true;
      nextApt = { ...nextApt, status: 'confirmed' };
    }

    // Automatic Next-Day No-Show recognition:
    // Confirmed/rescheduled appointment on a past date without D-Day registration and without an outcome
    const isPastDate = Boolean(nextApt.date && nextApt.date < todayMYT);
    const hasDdayRegistration =
      Boolean(nextApt.registeredAt) || nextApt.registrationStatus === 'confirmed_on_time';

    if (
      isPastDate &&
      !isTerminalOutcomeStatus(nextApt.status) &&
      nextApt.status !== 'pending_approval' &&
      !hasDdayRegistration
    ) {
      changed = true;
      const nextDayStr = addOneDayISO(nextApt.date);
      const autoTimestamp = `${nextDayStr} 00:00:00`;
      const autoEntry: StatusHistoryEntry = {
        id: `sh-auto-ns-${nextApt.id}`,
        timestamp: autoTimestamp,
        status: 'no-show',
        author: 'System',
      };
      normalizedHistory = normalizeStatusHistory([autoEntry, ...normalizedHistory]);
      nextApt = {
        ...nextApt,
        status: 'no-show',
        statusHistory: normalizedHistory,
      };
    }

    return nextApt;
  });

  return { reconciled, changed };
}

// Appointments
export function getAppointments(): Appointment[] {
  try {
    const raw = localStorage.getItem(APPOINTMENTS_KEY);
    if (!raw) {
      const { reconciled } = reconcileAppointmentsLifecycle(INITIAL_APPOINTMENTS);
      localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(reconciled));
      return reconciled;
    }
    const parsed: Appointment[] = JSON.parse(raw);
    const { reconciled, changed } = reconcileAppointmentsLifecycle(parsed);
    if (changed) {
      localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(reconciled));
    }
    return reconciled;
  } catch {
    return reconcileAppointmentsLifecycle(INITIAL_APPOINTMENTS).reconciled;
  }
}

export function saveAppointment(
  appointmentData: Omit<Appointment, 'id' | 'createdAt' | 'statusHistory'>
): Appointment {
  const appointments = getAppointments();
  const now = new Date();
  const timestampStr = getNowTimestampStr();

  const rawStatus = appointmentData.status || 'confirmed';
  const initialStatus: AppointmentStatus =
    rawStatus === 'booked' ? 'confirmed' : rawStatus;

  const authorName =
    appointmentData.bookedByStaffName ||
    (appointmentData.bookedByRole === 'anonymous_patient'
      ? 'Patient Portal'
      : appointmentData.bookedByRole === 'resident_worker'
      ? 'Resident Worker'
      : 'Clinic Admin');

  const initialHistory: StatusHistoryEntry[] =
    initialStatus === 'pending_approval'
      ? []
      : [
          {
            id: `sh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: timestampStr,
            status: initialStatus,
            note: `Appointment confirmed by ${authorName} (${appointmentData.durationMinutes}m ${
              appointmentData.caseType === 'new_case' ? 'New Case' : 'Recurring'
            }).`,
            author: authorName,
          },
        ];

  // Automatically mark synced if same patient name is booked under same dr at same slot with sheetSynced
  let autoSheetSynced = Boolean(appointmentData.sheetSynced);
  if (!autoSheetSynced) {
    const existingPatients = getPatients();
    const curPat = existingPatients.find((p) => p.id === appointmentData.patientId);
    const curName = (curPat?.fullName || '').trim().toLowerCase();
    if (curName) {
      const isAlreadySyncedSlot = appointments.some((a) => {
        if (!a.sheetSynced || a.status === 'cancelled') return false;
        if (
          a.therapistId !== appointmentData.therapistId ||
          a.date !== appointmentData.date ||
          a.startTime !== appointmentData.startTime
        ) {
          return false;
        }
        const otherPat = existingPatients.find((p) => p.id === a.patientId);
        return (otherPat?.fullName || '').trim().toLowerCase() === curName;
      });
      if (isAlreadySyncedSlot) {
        autoSheetSynced = true;
      }
    }
  }

  const newAppointment: Appointment = {
    ...appointmentData,
    id: `apt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    status: initialStatus,
    sheetSynced: autoSheetSynced,
    statusHistory: initialHistory,
    createdAt: now.toISOString(),
  };

  const updated = [newAppointment, ...appointments];
  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
  return newAppointment;
}

/**
 * Checks live appointments in localStorage for any active (non-cancelled) overlap
 * on the same date & time under the same practitioner.
 */
export function findConflictingAppointment(
  therapistId: string,
  date: string,
  startTime: string,
  endTime: string,
  excludeAppointmentId?: string
): Appointment | undefined {
  const appointments = getAppointments();
  const toMin = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const reqStart = toMin(startTime);
  const reqEnd = toMin(endTime);

  return appointments.find((apt) => {
    if (excludeAppointmentId && apt.id === excludeAppointmentId) return false;
    if (apt.status === 'cancelled') return false;
    if (apt.therapistId !== therapistId || apt.date !== date) return false;
    const aptStart = toMin(apt.startTime);
    const aptEnd = toMin(apt.endTime);
    return Math.max(reqStart, aptStart) < Math.min(reqEnd, aptEnd);
  });
}

/**
 * Helper to determine if an appointment is sheet-synced.
 * Automatically considers an appointment synced if the same patient's name
 * is booked under the same Dr at the same slot and already marked synced.
 */
export function isAppointmentSheetSynced(
  apt: Appointment,
  allAppointments?: Appointment[],
  patientMap?: Map<string, Patient>
): boolean {
  if (apt.sheetSynced) return true;
  if (apt.status === 'cancelled') return false;
  if (!allAppointments || allAppointments.length === 0) return false;

  let cleanPatientName = '';
  if (patientMap) {
    cleanPatientName = (patientMap.get(apt.patientId)?.fullName || '').trim().toLowerCase();
  }

  return allAppointments.some((other) => {
    if (other.id === apt.id || !other.sheetSynced || other.status === 'cancelled') return false;
    if (
      other.therapistId !== apt.therapistId ||
      other.date !== apt.date ||
      other.startTime !== apt.startTime
    ) {
      return false;
    }
    if (other.patientId === apt.patientId) return true;
    if (cleanPatientName && patientMap) {
      const otherName = (patientMap.get(other.patientId)?.fullName || '').trim().toLowerCase();
      if (otherName && otherName === cleanPatientName) return true;
    }
    return false;
  });
}

export function needsAppointmentSheetSync(
  apt: Appointment,
  allAppointments?: Appointment[],
  patientMap?: Map<string, Patient>,
  hasConnectedSheet: boolean = false
): boolean {
  if (!hasConnectedSheet) return false;
  if (apt.status === 'cancelled') return false;
  if (apt.status === 'pending_approval' && !apt.adminApproved) return false;
  return !isAppointmentSheetSynced(apt, allAppointments, patientMap);
}

/**
 * Marks one or more appointments as synced inside the Mastercopy Google Sheet.
 * Also automatically syncs any appointments where the same patient's name is booked
 * under the same Dr at the same date and time slot.
 */
export function markAppointmentsSheetSynced(appointmentIds: string[]): void {
  if (!appointmentIds || appointmentIds.length === 0) return;
  const idSet = new Set(appointmentIds);
  const appointments = getAppointments();
  const patients = getPatients();
  const patientMap = new Map(patients.map((p) => [p.id, p]));
  let changed = false;

  // Track synced slot keys: `${cleanPatientName}__${therapistId}__${date}__${startTime}`
  const syncedSlotKeys = new Set<string>();
  for (const apt of appointments) {
    if (idSet.has(apt.id) || apt.sheetSynced) {
      const name = (patientMap.get(apt.patientId)?.fullName || '').trim().toLowerCase();
      if (name) {
        syncedSlotKeys.add(`${name}__${apt.therapistId}__${apt.date}__${apt.startTime}`);
      }
    }
  }

  const updated = appointments.map((apt) => {
    if (idSet.has(apt.id) && !apt.sheetSynced) {
      changed = true;
      return { ...apt, sheetSynced: true };
    }
    if (!apt.sheetSynced && apt.status !== 'cancelled') {
      const name = (patientMap.get(apt.patientId)?.fullName || '').trim().toLowerCase();
      if (name && syncedSlotKeys.has(`${name}__${apt.therapistId}__${apt.date}__${apt.startTime}`)) {
        changed = true;
        return { ...apt, sheetSynced: true };
      }
    }
    return apt;
  });

  if (changed) {
    localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
    notifyChange('appointments');
  }
}

export function approveAndConfirmPatientBooking(
  appointmentId: string,
  adminName = 'Clinic Admin'
): Appointment | null {
  const appointments = getAppointments();
  const now = new Date();
  const timestampStr = getNowTimestampStr();

  let targetAppointment: Appointment | null = null;

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    const newHistoryEntry: StatusHistoryEntry = {
      id: `sh-${Date.now().toString(36)}`,
      timestamp: timestampStr,
      status: 'confirmed',
      note: `Patient proposed slot confirmed by Admin (${adminName}).`,
      author: adminName,
    };

    const confirmedApt: Appointment = {
      ...apt,
      status: 'confirmed',
      adminApproved: true,
      adminApprovedAt: now.toISOString(),
      adminApprovedBy: adminName,
      statusHistory: normalizeStatusHistory([newHistoryEntry, ...apt.statusHistory]),
    };

    targetAppointment = confirmedApt;
    return confirmedApt;
  });

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
  return targetAppointment;
}

export function declinePatientBooking(
  appointmentId: string,
  reason = 'Declined by Admin.',
  adminName = 'Clinic Admin'
): void {
  const appointments = getAppointments();
  const timestampStr = getNowTimestampStr();

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    const newHistoryEntry: StatusHistoryEntry = {
      id: `sh-${Date.now().toString(36)}`,
      timestamp: timestampStr,
      status: 'cancelled',
      note: `Patient booking request declined by Admin (${adminName}). Reason: ${reason}`,
      author: adminName,
    };

    return {
      ...apt,
      status: 'cancelled' as AppointmentStatus,
      cancellationReason: reason,
      statusHistory: normalizeStatusHistory([newHistoryEntry, ...apt.statusHistory]),
    };
  });

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
}

export function proposeAlternativePatientSlot(
  appointmentId: string,
  newDate: string,
  newStartTime: string,
  newEndTime: string,
  _reason?: string,
  adminName = 'Clinic Admin',
  newTherapistId?: string
): Appointment | null {
  const appointments = getAppointments();

  let updatedAppointment: Appointment | null = null;

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    updatedAppointment = {
      ...apt,
      therapistId: newTherapistId || apt.therapistId,
      date: newDate,
      startTime: newStartTime,
      endTime: newEndTime,
      status: 'pending_approval',
      statusHistory: normalizeStatusHistory(apt.statusHistory),
    };
    return updatedAppointment;
  });

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
  return updatedAppointment;
}

export function updateAppointmentStatus(
  appointmentId: string,
  newStatus: AppointmentStatus,
  note?: string,
  author = 'Clinic Staff',
  cancellationReason?: string
): void {
  const appointments = getAppointments();
  const timestampStr = getNowTimestampStr();

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    const alreadyInStage = apt.status === newStatus;
    const defaultNote =
      newStatus === 'no-show'
        ? undefined
        : newStatus === 'cancelled'
        ? cancellationReason
          ? `Appointment cancelled. Reason: ${cancellationReason}`
          : 'Appointment cancelled.'
        : `Status updated to ${formatStatusStageLabel(newStatus)}.`;

    const nextHistory = alreadyInStage
      ? normalizeStatusHistory(apt.statusHistory)
      : normalizeStatusHistory([
          {
            id: `sh-${Date.now().toString(36)}`,
            timestamp: timestampStr,
            status: newStatus,
            note: newStatus === 'no-show' ? undefined : (note || defaultNote),
            author,
          },
          ...apt.statusHistory,
        ]);

    return {
      ...apt,
      status: newStatus,
      cancellationReason: cancellationReason || apt.cancellationReason,
      statusHistory: nextHistory,
    };
  });

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
}

export function cancelAppointmentRecord(
  appointmentId: string,
  reason: string,
  author = 'Admin Desk',
  mailDispatched = true
): Appointment | null {
  const appointments = getAppointments();
  const timestampStr = getNowTimestampStr();

  let modifiedApt: Appointment | null = null;

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    const newHistoryEntry: StatusHistoryEntry = {
      id: `sh-${Date.now().toString(36)}`,
      timestamp: timestampStr,
      status: 'cancelled',
      note: `Appointment cancelled.${reason ? ` Reason: ${reason}.` : ''} ${mailDispatched ? 'Cancellation email dispatched to patient.' : ''}`.trim(),
      author,
    };

    modifiedApt = {
      ...apt,
      status: 'cancelled',
      cancellationReason: reason,
      cancellationMailSent: mailDispatched,
      cancellationMailSentAt: mailDispatched ? timestampStr : undefined,
      statusHistory: normalizeStatusHistory([newHistoryEntry, ...apt.statusHistory]),
    };

    return modifiedApt;
  });

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
  return modifiedApt;
}


export function rescheduleAppointment(
  appointmentId: string,
  newDate: string,
  newStartTime: string,
  newEndTime: string,
  reason?: string,
  author = 'Clinic Staff',
  newTherapistId?: string
): void {
  const appointments = getAppointments();
  const timestampStr = getNowTimestampStr();

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    const newHistoryEntry: StatusHistoryEntry = {
      id: `sh-${Date.now().toString(36)}`,
      timestamp: timestampStr,
      status: 'rescheduled',
      note: `Rescheduled from ${apt.date} ${apt.startTime} to ${newDate} ${newStartTime}.${
        reason ? ` Reason: ${reason}` : ''
      }`,
      author,
    };

    return {
      ...apt,
      therapistId: newTherapistId || apt.therapistId,
      date: newDate,
      startTime: newStartTime,
      endTime: newEndTime,
      status: 'rescheduled' as AppointmentStatus,
      registeredAt: undefined,
      registrationStatus: undefined,
      rescheduleReminderSent: false,
      rescheduleReminderSentAt: undefined,
      reminderSent: false,
      reminderSentAt: undefined,
      calendarSynced: false,
      sheetSynced: false,
      statusHistory: normalizeStatusHistory([newHistoryEntry, ...apt.statusHistory]),
    };
  });

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
}

/**
 * Registers a patient on the D-Day.
 * Rule: "Appointment confirmed if patient registered before 30 mins of appointed time. If failed, send reminder to patient to reschedule or contact clinics if any inconveniences."
 */
export function registerDDayPatientCheckIn(
  appointmentId: string,
  registrationTimeStr: string,
  author = 'Reception Desk'
): { success: boolean; isConfirmedOnTime: boolean; diffMinutes: number } {
  const appointments = getAppointments();
  const timestampStr = getNowTimestampStr();

  let success = false;
  let isConfirmedOnTime = false;
  let diffMinutes = 0;

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    // Terminal outcome lock: cannot check in after Completed, No-Show, or Cancelled
    if (isTerminalOutcomeStatus(apt.status)) {
      return apt;
    }

    success = true;
    const apptMin = timeToMinutes(apt.startTime);
    const regMin = timeToMinutes(registrationTimeStr);
    diffMinutes = apptMin - regMin;
    isConfirmedOnTime = regMin <= apptMin;

    const newStatus: AppointmentStatus =
      apt.status === 'booked' || apt.status === 'rescheduled' ? 'confirmed' : apt.status;
    const regStatus = isConfirmedOnTime ? ('confirmed_on_time' as const) : ('late_or_missed' as const);

    let nextHistory = normalizeStatusHistory(apt.statusHistory);
    if (isConfirmedOnTime) {
      // Remove any prior active 'registered' entry so editing check-in updates cleanly without duplicate entries
      const withoutOldReg = nextHistory.filter((h) => h.status !== 'registered');
      const regEntry: StatusHistoryEntry = {
        id: `sh-${Date.now().toString(36)}`,
        timestamp: timestampStr,
        status: 'registered',
        note: `Patient registered with clinic desk at ${registrationTimeStr}.`,
        author,
      };
      nextHistory = normalizeStatusHistory([regEntry, ...withoutOldReg]);
    }

    return {
      ...apt,
      registeredAt: registrationTimeStr,
      registrationStatus: regStatus,
      status: newStatus,
      statusHistory: nextHistory,
    };
  });

  if (success) {
    localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
    notifyChange('appointments');
  }
  return { success, isConfirmedOnTime, diffMinutes };
}

/**
 * Undoes a D-Day patient check-in, restoring the appointment to unregistered state.
 * Removes any active 'registered' timeline entry cleanly without stacking extra undo entries.
 */
export function undoDDayPatientCheckIn(
  appointmentId: string,
  _author = 'Admin Desk'
): void {
  const appointments = getAppointments();
  let changed = false;

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;
    if (isTerminalOutcomeStatus(apt.status)) return apt;

    changed = true;
    const cleanedHistory = normalizeStatusHistory(
      apt.statusHistory.filter((h) => h.status !== 'registered')
    );

    return {
      ...apt,
      registeredAt: undefined,
      registrationStatus: undefined,
      statusHistory: cleanedHistory,
    };
  });

  if (changed) {
    localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
    notifyChange('appointments');
  }
}

/**
 * Records WhatsApp reminders sent (1-week, 1-day, or reschedule notice).
 * Reminder flags are updated without appending entries to Status History & Audit.
 */
export function recordWhatsAppReminderSent(
  appointmentId: string,
  type: '1_week' | '1_day' | 'reschedule_inconvenience' | 'slot_confirmed' | 'suggest_reschedule',
  _author = 'Admin Desk'
): void {
  const appointments = getAppointments();
  const timestampStr = getNowTimestampStr();

  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;

    const partial: Partial<Appointment> = {};

    if (type === '1_week') {
      partial.whatsappReminder1WeekSent = true;
      partial.whatsappReminder1WeekSentAt = timestampStr;
    } else if (type === '1_day') {
      partial.whatsappReminder1DaySent = true;
      partial.whatsappReminder1DaySentAt = timestampStr;
    } else if (type === 'suggest_reschedule' || type === 'reschedule_inconvenience') {
      partial.rescheduleReminderSent = true;
      partial.rescheduleReminderSentAt = timestampStr;
    }

    return {
      ...apt,
      ...partial,
    };
  });

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
}

// Waiting List
export function getWaitingList(): WaitingListEntry[] {
  try {
    const raw = localStorage.getItem(WAITING_LIST_KEY);
    if (!raw) {
      localStorage.setItem(WAITING_LIST_KEY, JSON.stringify(INITIAL_WAITING_LIST));
      return INITIAL_WAITING_LIST;
    }
    return JSON.parse(raw);
  } catch {
    return INITIAL_WAITING_LIST;
  }
}

export function addToWaitingList(
  entryData: Omit<WaitingListEntry, 'id' | 'createdAt' | 'status'>
): WaitingListEntry {
  const list = getWaitingList();
  const newEntry: WaitingListEntry = {
    ...entryData,
    id: `wt-${Date.now().toString(36)}`,
    status: 'waiting',
    createdAt: new Date().toISOString(),
  };

  const updated = [newEntry, ...list];
  localStorage.setItem(WAITING_LIST_KEY, JSON.stringify(updated));
  notifyChange('waiting_list');
  return newEntry;
}

export function updateWaitingListStatus(
  id: string,
  newStatus: WaitingListEntry['status']
): void {
  const list = getWaitingList();
  const updated = list.map((item) => (item.id === id ? { ...item, status: newStatus } : item));
  localStorage.setItem(WAITING_LIST_KEY, JSON.stringify(updated));
  notifyChange('waiting_list');
}

export function markCalendarSynced(appointmentId: string): void {
  const appointments = getAppointments();
  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;
    return { ...apt, calendarSynced: true };
  });
  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
}

export function markAppointmentFollowUpAssigned(appointmentId: string): void {
  const appointments = getAppointments();
  const updated = appointments.map((apt) => {
    if (apt.id !== appointmentId) return apt;
    return { ...apt, followUpAssigned: true };
  });
  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(updated));
  notifyChange('appointments');
}

export function resetClinicDatabase(): void {
  localStorage.setItem(PATIENTS_KEY, JSON.stringify(INITIAL_PATIENTS));
  localStorage.setItem(THERAPISTS_KEY, JSON.stringify(INITIAL_THERAPISTS));
  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify(INITIAL_APPOINTMENTS));
  localStorage.setItem(WAITING_LIST_KEY, JSON.stringify(INITIAL_WAITING_LIST));
  notifyChange('all');
}

/**
 * Replaces the active therapist roster from synced cloud data (e.g., Patient Portal subscribing to Firestore).
 */
export function replaceTherapistsFromCloud(cloudTherapists: Therapist[]): void {
  if (!Array.isArray(cloudTherapists) || cloudTherapists.length === 0) return;
  try {
    const currentRaw = localStorage.getItem(THERAPISTS_KEY);
    const nextJson = JSON.stringify(cloudTherapists);
    if (currentRaw === nextJson) return;
    localStorage.setItem(THERAPISTS_KEY, nextJson);
    localStorage.setItem(THERAPISTS_VERSION_KEY, CURRENT_THERAPISTS_VERSION);
    notifyChange('therapists');
  } catch {
    // ignore storage errors
  }
}

/**
 * Merges incoming Patient Portal requests received via Firestore into Admin's local database.
 */
export function upsertPortalRequestFromCloud(req: {
  id: string;
  patientName: string;
  contactNo: string;
  therapistId: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  caseType: CaseType;
  status: AppointmentStatus;
}): boolean {
  const appointments = getAppointments();
  if (appointments.some((a) => a.id === req.id)) {
    return false;
  }

  const patients = getPatients();
  const cleanPhoneDigits = req.contactNo.trim().replace(/[^0-9]/g, '');
  let targetPatient = patients.find(
    (p) =>
      (cleanPhoneDigits.length > 0 && p.contactNo.replace(/[^0-9]/g, '') === cleanPhoneDigits) ||
      p.fullName.toLowerCase() === req.patientName.trim().toLowerCase()
  );

  if (!targetPatient) {
    targetPatient = savePatient({
      fullName: req.patientName.trim(),
      contactNo: req.contactNo.trim(),
      email: `${req.patientName.trim().toLowerCase().replace(/[^a-z0-9]/g, '') || 'patient'}@patient.local`,
      dateOfBirth: '',
      gender: 'Other',
      address: 'Clinic Patient Portal',
      emergencyContact: {
        name: 'Contact on File',
        phone: req.contactNo.trim(),
        relationship: 'Self',
      },
      medicalNotes: 'Self-scheduled online booking proposal.',
      therapyFocus:
        req.caseType === 'new_case' ? 'New Patient Clinical Evaluation' : 'Recurring Physical Therapy',
      avatarColor: '#0d9488',
    });
  }

  const now = new Date();
  const timestampStr = getNowTimestampStr();
  const sessionLabel =
    req.caseType === 'new_case'
      ? 'New Case Clinical Assessment (1 Hour)'
      : 'Recurring Therapy Session (30 Mins)';

  const newAppointment: Appointment = {
    id: req.id,
    patientId: targetPatient.id,
    therapistId: req.therapistId,
    date: req.date,
    startTime: req.startTime,
    endTime: req.endTime,
    durationMinutes: req.durationMinutes,
    caseType: req.caseType,
    sessionType: sessionLabel,
    status: req.status,
    adminApproved: false,
    bookedByRole: 'anonymous_patient',
    bookedByStaffName: 'Patient Portal',
    reminderSent: false,
    calendarSynced: false,
    statusHistory:
      req.status === 'pending_approval'
        ? []
        : [
            {
              id: `sh-${Date.now().toString(36)}`,
              timestamp: timestampStr,
              status: req.status,
              note: 'Appointment confirmed.',
              author: 'Clinic Admin',
            },
          ],
    createdAt: now.toISOString(),
  };

  const latestAppointments = getAppointments();
  if (latestAppointments.some((a) => a.id === req.id)) {
    return false;
  }

  localStorage.setItem(APPOINTMENTS_KEY, JSON.stringify([newAppointment, ...latestAppointments]));
  notifyChange('appointments');
  return true;
}

// Same-Browser Saved History of Patient Name & Contact No (Patient Self-Booking Portal)
export const PATIENT_BROWSER_HISTORY_KEY = 'kuraclinic_patient_browser_history_v1';

export interface PatientBrowserHistoryEntry {
  id: string;
  fullName: string;
  contactNo: string;
  lastBookedAt: string;
  bookingCount: number;
}

export function getPatientBrowserHistory(): PatientBrowserHistoryEntry[] {
  try {
    const raw = localStorage.getItem(PATIENT_BROWSER_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PatientBrowserHistoryEntry =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.fullName === 'string' &&
        typeof item.contactNo === 'string'
    );
  } catch {
    return [];
  }
}

export function savePatientBrowserHistory(
  fullName: string,
  contactNo: string
): PatientBrowserHistoryEntry[] {
  const cleanName = fullName.trim();
  const cleanPhone = contactNo.trim();
  if (!cleanName || !cleanPhone) return getPatientBrowserHistory();

  const normalizeDigits = (val: string) => val.replace(/[^0-9]/g, '');
  const phoneDigits = normalizeDigits(cleanPhone);

  const existing = getPatientBrowserHistory();
  const matched = existing.find((entry) => {
    const entryDigits = normalizeDigits(entry.contactNo);
    const samePhone = phoneDigits.length >= 6 && entryDigits === phoneDigits;
    const sameName = entry.fullName.trim().toLowerCase() === cleanName.toLowerCase();
    return samePhone && sameName;
  });

  const updatedEntry: PatientBrowserHistoryEntry = {
    id: matched?.id || `pbh-${Date.now().toString(36)}`,
    fullName: cleanName,
    contactNo: cleanPhone,
    lastBookedAt: new Date().toISOString(),
    bookingCount: (matched?.bookingCount || 0) + 1,
  };

  const remaining = existing.filter((entry) => entry.id !== updatedEntry.id);
  const nextList = [updatedEntry, ...remaining].slice(0, 10);

  try {
    localStorage.setItem(PATIENT_BROWSER_HISTORY_KEY, JSON.stringify(nextList));
  } catch {
    // ignore storage quota errors
  }
  return nextList;
}

export function removePatientBrowserHistoryEntry(id: string): PatientBrowserHistoryEntry[] {
  const nextList = getPatientBrowserHistory().filter((entry) => entry.id !== id);
  try {
    localStorage.setItem(PATIENT_BROWSER_HISTORY_KEY, JSON.stringify(nextList));
  } catch {
    // ignore
  }
  return nextList;
}

export function clearPatientBrowserHistory(): PatientBrowserHistoryEntry[] {
  try {
    localStorage.removeItem(PATIENT_BROWSER_HISTORY_KEY);
  } catch {
    // ignore
  }
  return [];
}

