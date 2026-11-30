import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ViewTab,
  Appointment,
  Patient,
  Therapist,
  WaitingListEntry,
  UserRole,
} from './types';
import {
  getPatients,
  getTherapists,
  getAppointments,
  getWaitingList,
  getCurrentRole,
  setCurrentRole,
  getActiveResidentId,
  setActiveResidentId,
  addTherapist,
  removeTherapist,
  updateTherapist,
  upsertPortalRequestFromCloud,
  replaceTherapistsFromCloud,
  DATA_UPDATED_EVENT,
  resetClinicDatabase,
  isAppointmentSheetSynced,
} from './utils/storage';
import { Header } from './components/Header';
import { AppointmentsList } from './components/AppointmentsList';
import { CalendarView } from './components/CalendarView';
import { LiveSlotsView } from './components/LiveSlotsView';
import { PatientManagement } from './components/PatientManagement';
import { TherapistDirectory } from './components/TherapistDirectory';
import { SlotBookingModal } from './components/SlotBookingModal';
import { AppointmentDetailModal } from './components/AppointmentDetailModal';
import { AnonymousPatientPortal } from './components/AnonymousPatientPortal';
import { ResidentWorkerView } from './components/ResidentWorkerView';
import { WaitingListManager } from './components/WaitingListManager';
import { GoogleSheetsIntegrationModal } from './components/GoogleSheetsIntegrationModal';
import { ClinicContactFooter } from './components/ClinicContactFooter';
import {
  getClinicCurrentDate,
  getClinicCurrentTime,
  parseScheduleDescriptionToDays,
} from './utils/slots';
import { onAuthStateChanged } from 'firebase/auth';
import {
  getStoredSpreadsheetId,
  setStoredSpreadsheetId,
  syncNewResidentToGoogleSheet,
  syncEditedResidentToGoogleSheet,
} from './utils/googleSheetsSync';
import { auth, getCachedAccessToken, googleSignIn } from './utils/googleAuth';
import { subscribeClinicGoogleSheetSettings } from './utils/firestoreSheetSettings';
import {
  syncResidentsToFirestore,
  syncLiveSlotsToFirestore,
  subscribePendingPortalRequestsForAdmin,
  subscribePublicResidents,
  hasUnsyncedResidentChanges,
  markResidentsUnsyncedLocally,
} from './utils/firestorePortalSync';
import {
  getInitialPortalMode,
  isDedicatedPatientApp,
  getResidentParamFromUrl,
  findTherapistByUrlParam,
  getResidentDirectUrl,
  PortalMode,
} from './utils/portalSecurity';
import {
  Calendar,
  Users,
  Clock,
  RotateCcw,
  Activity,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  Lock,
  Edit3,
  Plus,
  Trash2,
  X,
  Check,
  RefreshCw,
  Link2,
} from 'lucide-react';

export default function App() {
  const [portalMode, setPortalMode] = useState<PortalMode>(getInitialPortalMode);
  const [lockedResidentParam] = useState<string | null>(() =>
    isDedicatedPatientApp() ? null : getResidentParamFromUrl()
  );
  const isResidentLockedLink = Boolean(lockedResidentParam && portalMode === 'internal');

  const [currentRole, setRoleState] = useState<UserRole>(() => {
    const initMode = getInitialPortalMode();
    if (initMode === 'patient') return 'anonymous_patient';
    if (!isDedicatedPatientApp() && getResidentParamFromUrl()) return 'resident_worker';
    return 'admin';
  });
  const [activeResidentId, setActiveResidentIdState] = useState<string>('th-1');
  const [activeTab, setActiveTab] = useState<ViewTab>(() =>
    !isDedicatedPatientApp() && getResidentParamFromUrl() ? 'therapists' : 'appointments'
  );

  const [patients, setPatients] = useState<Patient[]>([]);
  const [therapists, setTherapists] = useState<Therapist[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [waitingList, setWaitingList] = useState<WaitingListEntry[]>([]);

  // Modals state
  const [isBookingOpen, setIsBookingOpen] = useState(false);
  const [isGoogleSheetsModalOpen, setIsGoogleSheetsModalOpen] = useState(false);
  const [isManageResidentsOpen, setIsManageResidentsOpen] = useState(false);
  const [newResidentName, setNewResidentName] = useState('');
  const [newResidentCode, setNewResidentCode] = useState('');
  const [newResidentRoom, setNewResidentRoom] = useState('');
  const [newOpDayStart, setNewOpDayStart] = useState('Mon');
  const [newOpDayEnd, setNewOpDayEnd] = useState('Fri');
  const [newOpTimeStart, setNewOpTimeStart] = useState('9');
  const [newOpAmPmStart, setNewOpAmPmStart] = useState<'am' | 'pm'>('am');
  const [newOpTimeEnd, setNewOpTimeEnd] = useState('6');
  const [newOpAmPmEnd, setNewOpAmPmEnd] = useState<'am' | 'pm'>('pm');
  const [newResidentHourEntries, setNewResidentHourEntries] = useState<string[]>([]);
  const [isSavingResident, setIsSavingResident] = useState(false);
  const [residentEditNotice, setResidentEditNotice] = useState<string | null>(null);
  const [editingResidentId, setEditingResidentId] = useState<string | null>(null);
  const [editResidentName, setEditResidentName] = useState('');
  const [editResidentCode, setEditResidentCode] = useState('');
  const [editResidentRoom, setEditResidentRoom] = useState('');
  const [editOpDayStart, setEditOpDayStart] = useState('Mon');
  const [editOpDayEnd, setEditOpDayEnd] = useState('Fri');
  const [editOpTimeStart, setEditOpTimeStart] = useState('9');
  const [editOpAmPmStart, setEditOpAmPmStart] = useState<'am' | 'pm'>('am');
  const [editOpTimeEnd, setEditOpTimeEnd] = useState('6');
  const [editOpAmPmEnd, setEditOpAmPmEnd] = useState<'am' | 'pm'>('pm');
  const [editResidentHourEntries, setEditResidentHourEntries] = useState<string[]>([]);
  const [isUpdatingResident, setIsUpdatingResident] = useState(false);
  const [isSyncingResidentsToPortal, setIsSyncingResidentsToPortal] = useState(false);
  const [residentPortalSyncNotice, setResidentPortalSyncNotice] = useState<string | null>(null);
  const [residentSyncVersion, setResidentSyncVersion] = useState(0);
  const [copiedResidentId, setCopiedResidentId] = useState<string | null>(null);
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null);
  const [residentFollowUpRequest, setResidentFollowUpRequest] = useState<{
    appointmentId: string;
    patientId: string;
    nonce: number;
  } | null>(null);
  const [bookingTherapistId, setBookingTherapistId] = useState<string | undefined>();
  const [bookingDate, setBookingDate] = useState<string | undefined>();
  const [bookingPatientId, setBookingPatientId] = useState<string | undefined>();
  const [cloudSheetId, setCloudSheetId] = useState<string | null>(() => getStoredSpreadsheetId());

  // Sync state from storage
  const reloadData = useCallback(() => {
    setPatients(getPatients());
    const loadedTherapists = getTherapists();
    setTherapists(loadedTherapists);
    setAppointments(getAppointments());
    setWaitingList(getWaitingList());
    if (portalMode === 'patient') {
      setRoleState('anonymous_patient');
      setActiveResidentIdState(getActiveResidentId());
    } else if (lockedResidentParam) {
      setRoleState('resident_worker');
      setActiveTab('therapists');
      const matched = findTherapistByUrlParam(loadedTherapists, lockedResidentParam);
      setActiveResidentIdState(matched ? matched.id : getActiveResidentId());
    } else {
      setRoleState(getCurrentRole());
      setActiveResidentIdState(getActiveResidentId());
    }
  }, [portalMode, lockedResidentParam]);

  // Keep plain link defaulted to Admin on initial open
  useEffect(() => {
    if (!isDedicatedPatientApp() && !lockedResidentParam && portalMode === 'internal') {
      setCurrentRole('admin');
      setRoleState('admin');
      setActiveTab('appointments');
    }
  }, [lockedResidentParam, portalMode]);

  useEffect(() => {
    reloadData();
    const handleUpdate = () => reloadData();
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('kuraclinic_')) {
        reloadData();
      }
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
      window.removeEventListener('storage', handleStorage);
    };
  }, [reloadData]);

  // Hydrate resident roster from Firestore on resident-locked direct links
  useEffect(() => {
    if (!isResidentLockedLink) return;
    const unsubscribe = subscribePublicResidents(
      (cloudTherapists) => {
        replaceTherapistsFromCloud(cloudTherapists);
      },
      undefined,
      getTherapists()
    );
    return () => unsubscribe();
  }, [isResidentLockedLink]);

  // Sync pre-saved Google Sheet link & incoming Patient Portal requests from Firebase Firestore when verified Admin is signed in
  useEffect(() => {
    let unsubscribeSheet: (() => void) | null = null;
    let unsubscribePortalReqs: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeSheet) {
        unsubscribeSheet();
        unsubscribeSheet = null;
      }
      if (unsubscribePortalReqs) {
        unsubscribePortalReqs();
        unsubscribePortalReqs = null;
      }

      if (user && user.emailVerified) {
        unsubscribeSheet = subscribeClinicGoogleSheetSettings(
          (settings) => {
            if (settings) {
              setStoredSpreadsheetId(settings.spreadsheetId, settings.spreadsheetName);
              if (settings.availableTabs.length > 0) {
                try {
                  localStorage.setItem(
                    `kuraclinic_sheet_tabs_${settings.spreadsheetId}`,
                    JSON.stringify(settings.availableTabs)
                  );
                } catch {
                  // ignore storage errors
                }
              }
              setCloudSheetId(settings.spreadsheetId);
            } else {
              setCloudSheetId(getStoredSpreadsheetId());
            }
          },
          (err) => {
            console.warn('Firestore sheet settings subscription error:', err);
          }
        );

        if (user.email === 'hyingtan98@gmail.com') {
          unsubscribePortalReqs = subscribePendingPortalRequestsForAdmin(
            (requests) => {
              let insertedAny = false;
              requests.forEach((req) => {
                if (upsertPortalRequestFromCloud(req)) {
                  insertedAny = true;
                }
              });
              if (insertedAny) {
                reloadData();
              }
            },
            (err) => {
              console.warn('Firestore portal requests subscription warning:', err);
            }
          );

          void syncLiveSlotsToFirestore(getAppointments()).catch((err) => {
            console.warn('Initial live slots cloud sync warning:', err);
          });
        }
      }
    });

    return () => {
      if (unsubscribeSheet) unsubscribeSheet();
      if (unsubscribePortalReqs) unsubscribePortalReqs();
      unsubscribeAuth();
    };
  }, [reloadData]);

  // Real-time broadcast of anonymized live occupied slots to Firestore whenever internal staff modify appointments
  useEffect(() => {
    if (portalMode !== 'internal') return;
    const user = auth.currentUser;
    if (!user || !user.emailVerified || user.email !== 'hyingtan98@gmail.com') return;

    void syncLiveSlotsToFirestore(appointments).catch((err) => {
      console.warn('Live slots cloud sync warning:', err);
    });
  }, [appointments, portalMode]);

  // Auto-dismiss the sync pop out box after 6 seconds if not dismissed by tapping OK
  useEffect(() => {
    if (!residentEditNotice) return;
    const timer = setTimeout(() => {
      setResidentEditNotice(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [residentEditNotice]);

  // Check URL parameters for explicit portal segregation (?portal=patient vs ?portal=internal)
  useEffect(() => {
    if (isDedicatedPatientApp()) {
      setPortalMode('patient');
      setRoleState('anonymous_patient');
      return;
    }
    try {
      const params = new URLSearchParams(window.location.search);
      const portalParam = params.get('portal');
      if (portalParam === 'internal' || portalParam === 'staff' || portalParam === 'admin') {
        setPortalMode('internal');
        if (!lockedResidentParam) {
          setRoleState('admin');
        }
      } else if (portalParam === 'patient') {
        setPortalMode('patient');
        setRoleState('anonymous_patient');
      }
    } catch {
      // ignore
    }
  }, [lockedResidentParam]);

  const handleRoleChange = (newRole: UserRole) => {
    setRoleState(newRole);
    setCurrentRole(newRole);
    if (newRole === 'anonymous_patient') {
      setActiveTab('slots');
    } else if (newRole === 'resident_worker') {
      setActiveTab('therapists');
    } else {
      setActiveTab('appointments');
    }
  };

  const handleResidentSwitch = (newResidentId: string) => {
    setActiveResidentIdState(newResidentId);
    setActiveResidentId(newResidentId);
  };

  const activeResident = useMemo(() => {
    return therapists.find((t) => t.id === activeResidentId) || therapists[0];
  }, [therapists, activeResidentId]);

  // Keep selectedAppointment up-to-date with stored state
  const activeSelectedAppointment = useMemo(() => {
    if (!selectedAppointment) return null;
    return appointments.find((a) => a.id === selectedAppointment.id) || selectedAppointment;
  }, [appointments, selectedAppointment]);

  const activeSelectedPatient = useMemo(() => {
    if (!activeSelectedAppointment) return undefined;
    return patients.find((p) => p.id === activeSelectedAppointment.patientId);
  }, [patients, activeSelectedAppointment]);

  const activeSelectedTherapist = useMemo(() => {
    if (!activeSelectedAppointment) return undefined;
    return therapists.find((t) => t.id === activeSelectedAppointment.therapistId);
  }, [therapists, activeSelectedAppointment]);

  const pendingPatientRequestsCount = useMemo(() => {
    return appointments.filter((a) => a.status === 'pending_approval').length;
  }, [appointments]);

  const pendingSheetSyncCount = useMemo(() => {
    const sheetId = cloudSheetId || getStoredSpreadsheetId();
    if (!sheetId) return 0;
    const today = getClinicCurrentDate();
    const isResidentMode = currentRole === 'resident_worker' || Boolean(lockedResidentParam);
    const pMap = new Map(patients.map((p) => [p.id, p]));
    return appointments.filter(
      (a) =>
        a.date >= today &&
        a.status !== 'cancelled' &&
        (a.status !== 'pending_approval' || a.adminApproved) &&
        (!isResidentMode || !a.followUpAssigned) &&
        !isAppointmentSheetSynced(a, appointments, pMap) &&
        (!isResidentMode || a.therapistId === activeResidentId)
    ).length;
  }, [appointments, cloudSheetId, currentRole, lockedResidentParam, activeResidentId, patients]);

  const activeWaitingCount = useMemo(() => {
    return waitingList.filter((w) => w.status === 'waiting').length;
  }, [waitingList]);

  const residentsUnsynced = useMemo(() => {
    void residentSyncVersion;
    return hasUnsyncedResidentChanges(therapists);
  }, [therapists, residentSyncVersion]);

  const handleSyncResidentsToPortal = async () => {
    setIsSyncingResidentsToPortal(true);
    setResidentPortalSyncNotice(null);
    setResidentEditNotice(null);
    try {
      let user = auth.currentUser;
      if (!user || !user.emailVerified) {
        const res = await googleSignIn();
        user = res?.user || null;
      }
      if (!user || !user.emailVerified) {
        const msg = 'Google sign-in is required to sync resident updates to the Patient Portal app.';
        setResidentEditNotice(msg);
        setResidentPortalSyncNotice(msg);
        return;
      }
      const latestTherapists = getTherapists();
      const result = await syncResidentsToFirestore(latestTherapists);
      await syncLiveSlotsToFirestore(getAppointments()).catch(() => null);
      setResidentSyncVersion((v) => v + 1);
      const timeLabel = new Date(result.syncedAt)
        .toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
        .replace(/\b(AM|PM)\b/i, (m) => m.toLowerCase());
      const successMsg = `Synced ${result.syncedCount} resident ${
        result.syncedCount === 1 ? 'practitioner' : 'practitioners'
      } to the patient portal app at ${timeLabel}.`;
      setResidentEditNotice(successMsg);
      setResidentPortalSyncNotice(successMsg);
      setTimeout(() => setResidentPortalSyncNotice(null), 5000);
    } catch (err: any) {
      const msg =
        err?.message?.includes('PERMISSION_DENIED') || err?.message?.includes('permission')
          ? 'Only the authorized Clinic Admin Google account (hyingtan98@gmail.com) can publish updates to the Patient Portal app.'
          : err?.message || 'Failed to sync resident details to the Patient Portal app.';
      setResidentEditNotice(msg);
      setResidentPortalSyncNotice(msg);
    } finally {
      setIsSyncingResidentsToPortal(false);
    }
  };

  // Fast booking triggers
  const handleOpenBooking = (therapistId?: string, date?: string, patientId?: string) => {
    setBookingTherapistId(therapistId);
    setBookingDate(date || getClinicCurrentDate());
    setBookingPatientId(patientId);
    setIsBookingOpen(true);
  };

  const DAY_OPTIONS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

  const normalizeHourInput = (raw: string, fallback: string): string => {
    const cleaned = raw.trim().replace(/[^0-9:.]/g, '').replace('.', ':');
    if (!cleaned) return fallback;
    const parts = cleaned.split(':');
    const h = parseInt(parts[0], 10);
    if (isNaN(h) || h < 1 || h > 12) return fallback;
    if (parts.length > 1 && parts[1] !== '') {
      const mins = parts[1].padStart(2, '0').slice(0, 2);
      return `${h}:${mins}`;
    }
    return `${h}`;
  };

  const formatOperatingHourEntry = (
    startDay: string,
    endDay: string,
    startTimeVal: string,
    startAmPm: 'am' | 'pm',
    endTimeVal: string,
    endAmPm: 'am' | 'pm'
  ): string => {
    const sTime = `${normalizeHourInput(startTimeVal, '9')}${startAmPm}`;
    const eTime = `${normalizeHourInput(endTimeVal, '6')}${endAmPm}`;
    const dayLabel = !endDay || endDay === startDay ? startDay : `${startDay} - ${endDay}`;
    return `${dayLabel}: ${sTime} - ${eTime}`;
  };

  const splitScheduleDescriptionToEntries = (desc: string): string[] => {
    if (!desc || !desc.trim()) return [];
    const parenEntries: string[] = [];
    const main = desc.replace(/\(([^)]+)\)/g, (_m, inner) => {
      const trimmed = inner.trim();
      if (trimmed && !/^closed\s+on\s+mondays?$|^mon(?:day)?\s*closed$/i.test(trimmed)) {
        parenEntries.push(trimmed);
      }
      return '';
    });
    const mainEntries = main
      .split(/[;·|\n]+/)
      .map((s) => s.trim())
      .filter(
        (s) =>
          Boolean(s) &&
          !/^(?:clinic\s+)?closed\s+(?:on\s+)?mondays?$/i.test(s) &&
          !/^mon(?:day)?\s*closed$/i.test(s)
      );
    return [...mainEntries, ...parenEntries];
  };

  const handleAddNewOperatingHour = () => {
    const entry = formatOperatingHourEntry(
      newOpDayStart,
      newOpDayEnd,
      newOpTimeStart,
      newOpAmPmStart,
      newOpTimeEnd,
      newOpAmPmEnd
    );
    setNewResidentHourEntries((prev) => (prev.includes(entry) ? prev : [...prev, entry]));
  };

  const handleAddEditOperatingHour = () => {
    const entry = formatOperatingHourEntry(
      editOpDayStart,
      editOpDayEnd,
      editOpTimeStart,
      editOpAmPmStart,
      editOpTimeEnd,
      editOpAmPmEnd
    );
    setEditResidentHourEntries((prev) => (prev.includes(entry) ? prev : [...prev, entry]));
  };

  // Add new resident + auto-sync new row to Google Sheet (add-only)
  const handleAddResident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newResidentName.trim()) return;
    setIsSavingResident(true);
    setResidentEditNotice(null);

    try {
      const combinedHours =
        newResidentHourEntries.length > 0
          ? newResidentHourEntries.join('; ')
          : formatOperatingHourEntry(
              newOpDayStart,
              newOpDayEnd,
              newOpTimeStart,
              newOpAmPmStart,
              newOpTimeEnd,
              newOpAmPmEnd
            );

      const added = addTherapist({
        name: newResidentName,
        residentCode: newResidentCode,
        roomNumber: newResidentRoom,
        scheduleDescription: combinedHours,
      });

      setNewResidentName('');
      setNewResidentCode('');
      setNewResidentRoom('');
      setNewOpDayStart('Mon');
      setNewOpDayEnd('Fri');
      setNewOpTimeStart('9');
      setNewOpAmPmStart('am');
      setNewOpTimeEnd('6');
      setNewOpAmPmEnd('pm');
      setNewResidentHourEntries([]);
      markResidentsUnsyncedLocally();
      setResidentSyncVersion((v) => v + 1);
      reloadData();

      const sheetId = getStoredSpreadsheetId();
      if (sheetId) {
        const token = getCachedAccessToken();
        if (token) {
          const syncRes = await syncNewResidentToGoogleSheet(
            token,
            sheetId,
            added,
            getClinicCurrentDate(),
            getClinicCurrentTime()
          );
          setResidentEditNotice(
            `Added "${added.name}"${
              syncRes.updatedMonthTabs.length > 0
                ? ` and updated Google Sheet (${syncRes.updatedMonthTabs.join(', ')})`
                : ' to resident list'
            }. Click "Sync" above when ready to update App 2.`
          );
        } else {
          setResidentEditNotice(
            `Added "${added.name}" to resident list. Sign in via Google Sheet Integration or click "Sync" above.`
          );
        }
      } else {
        setResidentEditNotice(`Added "${added.name}" to resident list. Click "Sync" above to update App 2.`);
      }
    } catch (err: any) {
      setResidentEditNotice(`Added resident locally, but Google Sheet row update failed: ${err.message || 'Check connection'}`);
    } finally {
      setIsSavingResident(false);
    }
  };

  // Remove previous resident locally ONLY (never cancel/remove from Google Sheet)
  const handleRemoveResident = (resident: Therapist) => {
    if (therapists.length <= 1) return;
    if (editingResidentId === resident.id) {
      setEditingResidentId(null);
    }
    removeTherapist(resident.id);
    markResidentsUnsyncedLocally();
    setResidentSyncVersion((v) => v + 1);
    reloadData();
    setResidentEditNotice(
      `Removed "${resident.name}" from active resident dropdown (Google Sheet records kept intact). Click "Sync" above to update App 2.`
    );
  };

  const handleStartEditResident = (resident: Therapist) => {
    setResidentEditNotice(null);
    setEditingResidentId(resident.id);
    setEditResidentName(resident.name);
    setEditResidentCode(resident.residentCode);
    setEditResidentRoom(resident.roomNumber);
    setEditOpDayStart('Mon');
    setEditOpDayEnd('Fri');
    setEditOpTimeStart('9');
    setEditOpAmPmStart('am');
    setEditOpTimeEnd('6');
    setEditOpAmPmEnd('pm');
    setEditResidentHourEntries(splitScheduleDescriptionToEntries(resident.scheduleDescription));
  };

  const handleCancelEditResident = () => {
    setEditingResidentId(null);
  };

  const handleSaveEditedResident = async (e: React.FormEvent, target: Therapist) => {
    e.preventDefault();
    const cleanName = editResidentName.trim();
    if (!cleanName) return;

    setIsUpdatingResident(true);
    setResidentEditNotice(null);

    try {
      const savedDate = getClinicCurrentDate();
      const savedTime = getClinicCurrentTime();
      const cleanCode = editResidentCode.trim() || target.residentCode;
      const cleanRoom = editResidentRoom.trim() || target.roomNumber;
      const cleanHours =
        editResidentHourEntries.length > 0
          ? editResidentHourEntries.join('; ')
          : formatOperatingHourEntry(
              editOpDayStart,
              editOpDayEnd,
              editOpTimeStart,
              editOpAmPmStart,
              editOpTimeEnd,
              editOpAmPmEnd
            );

      const parsedSchedule = parseScheduleDescriptionToDays(cleanHours, target.scheduleByDay);
      const baseHistory =
        target.scheduleHistory && target.scheduleHistory.length > 0
          ? [...target.scheduleHistory]
          : [
              {
                effectiveDate: '1970-01-01',
                effectiveTime: '00:00',
                scheduleByDay: target.scheduleByDay,
              },
            ];

      const filteredHistory = baseHistory.filter(
        (entry) =>
          entry.effectiveDate < savedDate ||
          (entry.effectiveDate === savedDate && entry.effectiveTime < savedTime)
      );

      const updatedScheduleHistory = [
        ...filteredHistory,
        {
          effectiveDate: savedDate,
          effectiveTime: savedTime,
          scheduleByDay: parsedSchedule,
        },
      ];

      const updatedResident: Therapist = {
        ...target,
        name: cleanName,
        residentCode: cleanCode,
        title: `${cleanCode} · Resident Practitioner`,
        roomNumber: cleanRoom,
        scheduleDescription: cleanHours,
        scheduleByDay: parsedSchedule,
        scheduleHistory: updatedScheduleHistory,
      };

      updateTherapist(updatedResident);
      markResidentsUnsyncedLocally();
      setResidentSyncVersion((v) => v + 1);
      setEditingResidentId(null);
      reloadData();

      const sheetId = getStoredSpreadsheetId();
      if (sheetId) {
        let token = getCachedAccessToken();
        if (!token) {
          try {
            const authRes = await googleSignIn();
            token = authRes?.accessToken || null;
          } catch {
            token = null;
          }
        }
        if (token) {
          await syncEditedResidentToGoogleSheet(
            token,
            sheetId,
            updatedResident,
            target.name,
            savedDate,
            savedTime
          );
          const timeLabel = new Date()
            .toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            })
            .replace(/\b(AM|PM)\b/i, (m) => m.toLowerCase());
          setResidentEditNotice(
            `Synced 1 resident practitioner to the sheet at ${timeLabel}.`
          );
        } else {
          setResidentEditNotice(
            `Saved "${updatedResident.name}" locally. Sign in with Google to sync changes to your connected Google Sheet.`
          );
        }
      } else {
        setResidentEditNotice(
          `Saved "${updatedResident.name}" locally (previous hours preserved before ${savedDate} ${savedTime}). Click "Sync" above to update App 2.`
        );
      }
    } catch (err: any) {
      setResidentEditNotice(
        `Saved resident locally, but Google Sheet sync failed: ${err?.message || 'Check connection'}`
      );
    } finally {
      setIsUpdatingResident(false);
    }
  };

  const handleCopyResidentLink = async (resident: Therapist) => {
    const url = getResidentDirectUrl(resident, therapists);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
    }
    setCopiedResidentId(resident.id);
    setTimeout(() => {
      setCopiedResidentId((prev) => (prev === resident.id ? null : prev));
    }, 2000);
  };

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 flex flex-col font-sans text-slate-800">
      {/* Top Header with Role Switcher */}
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenBooking={() => handleOpenBooking()}
        onOpenGoogleSheets={() => setIsGoogleSheetsModalOpen(true)}
        isGoogleSheetsConnected={Boolean(cloudSheetId || getStoredSpreadsheetId())}
        pendingSheetSyncCount={pendingSheetSyncCount}
        pendingRequestsCount={pendingPatientRequestsCount}
        currentRole={currentRole}
        onRoleChange={handleRoleChange}
        waitingListCount={activeWaitingCount}
        portalMode={portalMode}
        isResidentLocked={isResidentLockedLink}
        onOpenStaffLogin={() => {
          setPortalMode('internal');
          setRoleState('admin');
        }}
        onLockStaffSession={() => {
          setPortalMode('patient');
          setRoleState('anonymous_patient');
        }}
      />

      {/* Role Notice & Metrics Strip */}
      <section className="bg-white border-b border-slate-200 py-3">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            {/* Context & Operating Info */}
            <div className="flex flex-wrap items-center gap-3 text-slate-600">
              <div className="flex items-start gap-1.5 font-semibold text-slate-900 leading-snug">
                <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <div>Operating hours: 9am - 9pm daily</div>
                  <div>(except Mon closed)</div>
                </div>
              </div>
            </div>

            {/* Role Persona Guidance */}
            {portalMode !== 'patient' && (
              <div className="flex items-center gap-2">
                {currentRole === 'admin' ? (
                  <span className="text-[11px] font-bold text-purple-900 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                    Admin Operations Center
                  </span>
                ) : currentRole === 'resident_worker' && activeResident ? (
                  isResidentLockedLink ? (
                    <span className="text-[11px] font-bold text-blue-900 bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200">
                      {activeResident.residentCode} · {activeResident.name} ({activeResident.roomNumber})
                    </span>
                  ) : (
                    <div className="flex items-center gap-2 bg-slate-50 px-2.5 py-1 rounded-md border border-slate-200 text-xs">
                      <span className="font-semibold text-slate-700">Switch Resident:</span>
                      <select
                        value={activeResidentId}
                        onChange={(e) => {
                          setActiveResidentId(e.target.value);
                          setActiveResidentIdState(e.target.value);
                          reloadData();
                        }}
                        className="bg-white border border-slate-300 rounded px-2 py-0.5 font-bold text-slate-800 focus:outline-hidden text-xs"
                      >
                        {therapists.map((th) => (
                          <option key={th.id} value={th.id}>
                            {th.residentCode} · {th.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          setResidentEditNotice(null);
                          setIsManageResidentsOpen(true);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded transition-colors cursor-pointer"
                        title="Add new or edit resident details"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    </div>
                  )
                ) : null}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main Work Area - Conditional based on User Role */}
      <main
        className={`flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 ${
          currentRole === 'anonymous_patient' ? 'pt-5 pb-4 sm:pt-6 sm:pb-5' : 'py-6'
        }`}
      >
        {/* 1. ANONYMOUS PATIENT VIEW: ONLY Live Slot Viewing and Booking */}
        {currentRole === 'anonymous_patient' && (
          <AnonymousPatientPortal
            therapists={therapists}
            appointments={appointments}
            onBookingComplete={() => reloadData()}
          />
        )}

        {/* 2. RESIDENT WORKER VIEW: ONLY View and Arrange Their Own Patients' Appointments */}
        {currentRole === 'resident_worker' && activeResident && (
          <ResidentWorkerView
            currentResident={activeResident}
            allTherapists={therapists}
            appointments={appointments}
            patients={patients}
            waitingList={waitingList}
            onSwitchResident={handleResidentSwitch}
            onSelectAppointment={(apt) => setSelectedAppointment(apt)}
            onRefresh={reloadData}
            onSyncResidentsToPortal={handleSyncResidentsToPortal}
            isSyncingResidents={isSyncingResidentsToPortal}
            hasUnsyncedResidents={residentsUnsynced}
            followUpRequest={residentFollowUpRequest}
            onConsumeFollowUpRequest={() => setResidentFollowUpRequest(null)}
            isGoogleSheetsConnected={Boolean(cloudSheetId || getStoredSpreadsheetId())}
          />
        )}

        {/* 3. ADMIN VIEW: Full Access to all interfaces */}
        {currentRole === 'admin' && (
          <>
            {activeTab === 'appointments' && (
              <AppointmentsList
                appointments={appointments}
                patients={patients}
                therapists={therapists}
                waitingList={waitingList}
                onSelectAppointment={(apt) => setSelectedAppointment(apt)}
                onOpenBooking={() => handleOpenBooking()}
                onRefresh={reloadData}
                isGoogleSheetsConnected={Boolean(cloudSheetId || getStoredSpreadsheetId())}
              />
            )}

            {activeTab === 'calendar' && (
              <CalendarView
                appointments={appointments}
                patients={patients}
                therapists={therapists}
                onSelectAppointment={(apt) => setSelectedAppointment(apt)}
                onBookSlot={(therapistId, date) => handleOpenBooking(therapistId, date)}
              />
            )}

            {activeTab === 'slots' && (
              <LiveSlotsView
                therapists={therapists}
                appointments={appointments}
                patients={patients}
                onBookSlot={(therapistId, date) => handleOpenBooking(therapistId, date)}
                onSelectAppointment={(apt) => setSelectedAppointment(apt)}
              />
            )}

            {activeTab === 'patients' && (
              <PatientManagement
                patients={patients}
                appointments={appointments}
                therapists={therapists}
                onBookForPatient={(patId) => handleOpenBooking(undefined, undefined, patId)}
                onSelectAppointment={(apt) => setSelectedAppointment(apt)}
              />
            )}

            {activeTab === 'waiting_list' && (
              <WaitingListManager
                waitingList={waitingList}
                therapists={therapists}
                appointments={appointments}
                onRefresh={reloadData}
                onBookDirectSlot={(thId, dt) => handleOpenBooking(thId, dt)}
              />
            )}

            {activeTab === 'therapists' && (
              <TherapistDirectory
                therapists={therapists}
                appointments={appointments}
                patients={patients}
                onBookWithTherapist={(thId) => handleOpenBooking(thId)}
                onSelectAppointment={(apt) => setSelectedAppointment(apt)}
                onManageResidents={() => {
                  setResidentEditNotice(null);
                  setIsManageResidentsOpen(true);
                }}
                onSyncResidentsToPortal={handleSyncResidentsToPortal}
                isSyncingResidents={isSyncingResidentsToPortal}
                hasUnsyncedResidents={residentsUnsynced}
                residentSyncMessage={residentPortalSyncNotice}
              />
            )}
          </>
        )}
      </main>

      {currentRole === 'anonymous_patient' && <ClinicContactFooter />}

      {/* Global Modals */}
      {isBookingOpen && (
        <SlotBookingModal
          isOpen={isBookingOpen}
          onClose={() => {
            setIsBookingOpen(false);
            setBookingTherapistId(undefined);
            setBookingDate(undefined);
            setBookingPatientId(undefined);
          }}
          therapists={therapists}
          patients={patients}
          allAppointments={appointments}
          preselectedTherapistId={bookingTherapistId}
          preselectedDate={bookingDate}
          preselectedPatientId={bookingPatientId}
          currentRole={currentRole}
          currentResidentName={activeResident?.name}
          onSuccess={() => {
            reloadData();
          }}
        />
      )}

      {activeSelectedAppointment && (
        <AppointmentDetailModal
          appointment={activeSelectedAppointment}
          onClose={() => setSelectedAppointment(null)}
          patient={activeSelectedPatient}
          therapist={activeSelectedTherapist}
          allAppointments={appointments}
          therapists={therapists}
          onRefresh={reloadData}
          currentRole={currentRole}
          onRequestResidentFollowUp={(apt, pat) => {
            setSelectedAppointment(null);
            setResidentFollowUpRequest({
              appointmentId: apt.id,
              patientId: pat.id,
              nonce: Date.now(),
            });
          }}
        />
      )}

      {/* Google Sheets Integration Modal */}
      <GoogleSheetsIntegrationModal
        isOpen={isGoogleSheetsModalOpen}
        onClose={() => setIsGoogleSheetsModalOpen(false)}
        appointments={appointments}
        patients={patients}
        therapists={therapists}
        currentRole={currentRole}
        activeResidentId={activeResidentId}
        isResidentLocked={isResidentLockedLink}
        onSheetConfigUpdated={(sheetId) => setCloudSheetId(sheetId)}
      />

      {/* Manage Residents Modal (Add new -> auto update Google Sheet new row; Remove previous -> local only) */}
      {isManageResidentsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-xl bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            {/* Fixed Header */}
            <div className="shrink-0 flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-teal-100 text-teal-800 rounded-lg">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900">Manage Residents</h3>
                  <p className="text-[11px] text-slate-500">
                    Sync Dr name, operating hours & room no to patient portal app
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSyncResidentsToPortal}
                  disabled={isSyncingResidentsToPortal}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border shadow-2xs transition-colors disabled:opacity-60 ${
                    residentsUnsynced
                      ? 'bg-emerald-800 text-white border-emerald-900 hover:bg-emerald-900'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  }`}
                  title="Sync all resident names, operating days/hours & room numbers to the Patient Portal app"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingResidentsToPortal ? 'animate-spin' : ''}`} />
                  <span>
                    {isSyncingResidentsToPortal
                      ? 'Syncing...'
                      : residentsUnsynced
                      ? 'Sync'
                      : 'Synced'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsManageResidentsOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
              {/* Add New Resident Form */}
              <form onSubmit={handleAddResident} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                  Add New Resident
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                  {/* Left column: Resident Name, Room No, and Resident Code below Room No */}
                  <div className="sm:col-span-5 space-y-2.5">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Resident Name *</label>
                      <input
                        type="text"
                        value={newResidentName}
                        onChange={(e) => setNewResidentName(e.target.value)}
                        placeholder="e.g. Dr Wong"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                        required
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Room No</label>
                      <input
                        type="text"
                        value={newResidentRoom}
                        onChange={(e) => setNewResidentRoom(e.target.value)}
                        placeholder={`Suite ${201 + therapists.length}`}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Resident Code</label>
                      <input
                        type="text"
                        value={newResidentCode}
                        onChange={(e) => setNewResidentCode(e.target.value)}
                        placeholder={`Resident ${String.fromCharCode(65 + (therapists.length % 26))}`}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>

                  {/* Right column: Separated Operating Day & Hours with ADD */}
                  <div className="sm:col-span-7 bg-white border border-slate-200 rounded-lg p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-semibold text-slate-700">Operating hours</label>
                      <button
                        type="button"
                        onClick={handleAddNewOperatingHour}
                        className="px-2.5 py-1 text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded-md transition-colors cursor-pointer"
                      >
                        ADD
                      </button>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5">
                        <span className="w-10 shrink-0 font-medium text-slate-600">Day:</span>
                        <select
                          value={newOpDayStart}
                          onChange={(e) => setNewOpDayStart(e.target.value)}
                          aria-label="Start day"
                          className="flex-1 min-w-0 px-2 py-1 border border-slate-300 rounded-md bg-white text-xs text-slate-800"
                        >
                          {DAY_OPTIONS.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                        <span className="text-slate-400 font-semibold">-</span>
                        <select
                          value={newOpDayEnd}
                          onChange={(e) => setNewOpDayEnd(e.target.value)}
                          aria-label="End day"
                          className="flex-1 min-w-0 px-2 py-1 border border-slate-300 rounded-md bg-white text-xs text-slate-800"
                        >
                          {DAY_OPTIONS.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="w-10 shrink-0 font-medium text-slate-600">Time:</span>
                        <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white flex-1 min-w-0">
                          <input
                            type="text"
                            value={newOpTimeStart}
                            onChange={(e) => setNewOpTimeStart(e.target.value)}
                            placeholder="9"
                            aria-label="Start time"
                            className="w-10 min-w-0 px-1.5 py-1 text-center text-xs focus:outline-hidden"
                          />
                          <select
                            value={newOpAmPmStart}
                            onChange={(e) => setNewOpAmPmStart(e.target.value as 'am' | 'pm')}
                            aria-label="Start AM or PM"
                            className="px-1 py-1 bg-slate-50 border-l border-slate-200 text-[11px] font-medium text-slate-700 focus:outline-hidden"
                          >
                            <option value="am">am</option>
                            <option value="pm">pm</option>
                          </select>
                        </div>
                        <span className="text-slate-400 font-semibold">-</span>
                        <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white flex-1 min-w-0">
                          <input
                            type="text"
                            value={newOpTimeEnd}
                            onChange={(e) => setNewOpTimeEnd(e.target.value)}
                            placeholder="6"
                            aria-label="End time"
                            className="w-10 min-w-0 px-1.5 py-1 text-center text-xs focus:outline-hidden"
                          />
                          <select
                            value={newOpAmPmEnd}
                            onChange={(e) => setNewOpAmPmEnd(e.target.value as 'am' | 'pm')}
                            aria-label="End AM or PM"
                            className="px-1 py-1 bg-slate-50 border-l border-slate-200 text-[11px] font-medium text-slate-700 focus:outline-hidden"
                          >
                            <option value="am">am</option>
                            <option value="pm">pm</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    {newResidentHourEntries.length > 0 && (
                      <div className="pt-1.5 border-t border-slate-100 space-y-1">
                        {newResidentHourEntries.map((entry, idx) => (
                          <div
                            key={`${entry}-${idx}`}
                            className="flex items-center justify-between gap-2 px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] font-medium text-slate-800"
                          >
                            <span className="truncate">{entry}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setNewResidentHourEntries((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="text-slate-400 hover:text-rose-600 shrink-0"
                              title="Remove entry"
                              aria-label={`Remove ${entry}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={isSavingResident || !newResidentName.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg shadow-2xs transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isSavingResident ? 'Adding & Syncing...' : 'Add Resident'}</span>
                  </button>
                </div>
              </form>

              {/* Current Residents List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                    Current Residents ({therapists.length})
                  </h4>
                  <span className="text-[10px] text-slate-500">
                    Sheet is add-only · Removing here keeps sheet rows intact
                  </span>
                </div>

                <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                  {therapists.map((th) =>
                    editingResidentId === th.id ? (
                      <form
                        key={th.id}
                        onSubmit={(e) => handleSaveEditedResident(e, th)}
                        className="p-3 bg-teal-50/50 space-y-2.5"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
                          {/* Left column: Resident Name, Room No, and Resident Code below Room No */}
                          <div className="sm:col-span-5 space-y-2">
                            <div>
                              <label className="block font-semibold text-slate-700 mb-0.5 text-[10px]">
                                Resident Name *
                              </label>
                              <input
                                type="text"
                                value={editResidentName}
                                onChange={(e) => setEditResidentName(e.target.value)}
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                                required
                              />
                            </div>
                            <div>
                              <label className="block font-semibold text-slate-700 mb-0.5 text-[10px]">
                                Room No
                              </label>
                              <input
                                type="text"
                                value={editResidentRoom}
                                onChange={(e) => setEditResidentRoom(e.target.value)}
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                              />
                            </div>
                            <div>
                              <label className="block font-semibold text-slate-700 mb-0.5 text-[10px]">
                                Resident Code
                              </label>
                              <input
                                type="text"
                                value={editResidentCode}
                                onChange={(e) => setEditResidentCode(e.target.value)}
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                              />
                            </div>
                          </div>

                          {/* Right column: Separated Operating Day & Hours with ADD */}
                          <div className="sm:col-span-7 bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <label className="font-semibold text-slate-700 text-[10px]">
                                Operating hours
                              </label>
                              <button
                                type="button"
                                onClick={handleAddEditOperatingHour}
                                className="px-2 py-0.5 text-[10px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded transition-colors cursor-pointer"
                              >
                                ADD
                              </button>
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex items-center gap-1">
                                <span className="w-9 shrink-0 font-medium text-slate-600 text-[11px]">Day:</span>
                                <select
                                  value={editOpDayStart}
                                  onChange={(e) => setEditOpDayStart(e.target.value)}
                                  aria-label="Edit start day"
                                  className="flex-1 min-w-0 px-1.5 py-1 border border-slate-300 rounded bg-white text-[11px] text-slate-800"
                                >
                                  {DAY_OPTIONS.map((d) => (
                                    <option key={d} value={d}>
                                      {d}
                                    </option>
                                  ))}
                                </select>
                                <span className="text-slate-400 font-semibold">-</span>
                                <select
                                  value={editOpDayEnd}
                                  onChange={(e) => setEditOpDayEnd(e.target.value)}
                                  aria-label="Edit end day"
                                  className="flex-1 min-w-0 px-1.5 py-1 border border-slate-300 rounded bg-white text-[11px] text-slate-800"
                                >
                                  {DAY_OPTIONS.map((d) => (
                                    <option key={d} value={d}>
                                      {d}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="flex items-center gap-1">
                                <span className="w-9 shrink-0 font-medium text-slate-600 text-[11px]">Time:</span>
                                <div className="flex items-center border border-slate-300 rounded overflow-hidden bg-white flex-1 min-w-0">
                                  <input
                                    type="text"
                                    value={editOpTimeStart}
                                    onChange={(e) => setEditOpTimeStart(e.target.value)}
                                    placeholder="9"
                                    aria-label="Edit start time"
                                    className="w-9 min-w-0 px-1 py-1 text-center text-[11px] focus:outline-hidden"
                                  />
                                  <select
                                    value={editOpAmPmStart}
                                    onChange={(e) => setEditOpAmPmStart(e.target.value as 'am' | 'pm')}
                                    aria-label="Edit start AM or PM"
                                    className="px-1 py-1 bg-slate-50 border-l border-slate-200 text-[10px] font-medium text-slate-700 focus:outline-hidden"
                                  >
                                    <option value="am">am</option>
                                    <option value="pm">pm</option>
                                  </select>
                                </div>
                                <span className="text-slate-400 font-semibold">-</span>
                                <div className="flex items-center border border-slate-300 rounded overflow-hidden bg-white flex-1 min-w-0">
                                  <input
                                    type="text"
                                    value={editOpTimeEnd}
                                    onChange={(e) => setEditOpTimeEnd(e.target.value)}
                                    placeholder="6"
                                    aria-label="Edit end time"
                                    className="w-9 min-w-0 px-1 py-1 text-center text-[11px] focus:outline-hidden"
                                  />
                                  <select
                                    value={editOpAmPmEnd}
                                    onChange={(e) => setEditOpAmPmEnd(e.target.value as 'am' | 'pm')}
                                    aria-label="Edit end AM or PM"
                                    className="px-1 py-1 bg-slate-50 border-l border-slate-200 text-[10px] font-medium text-slate-700 focus:outline-hidden"
                                  >
                                    <option value="am">am</option>
                                    <option value="pm">pm</option>
                                  </select>
                                </div>
                              </div>
                            </div>

                            {editResidentHourEntries.length > 0 && (
                              <div className="pt-1 border-t border-slate-100 space-y-1">
                                {editResidentHourEntries.map((entry, idx) => (
                                  <div
                                    key={`${entry}-${idx}`}
                                    className="flex items-center justify-between gap-2 px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] font-medium text-slate-800"
                                  >
                                    <span className="truncate">{entry}</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditResidentHourEntries((prev) =>
                                          prev.filter((_, i) => i !== idx)
                                        )
                                      }
                                      className="text-slate-400 hover:text-rose-600 shrink-0"
                                      title="Remove entry"
                                      aria-label={`Remove ${entry}`}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={handleCancelEditResident}
                            disabled={isUpdatingResident}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                          >
                            <X className="w-3 h-3" />
                            <span>Cancel</span>
                          </button>
                          <button
                            type="submit"
                            disabled={isUpdatingResident || !editResidentName.trim()}
                            title="Save changes and sync to the connected Google Sheet"
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors"
                          >
                            <Check className="w-3 h-3" />
                            <span>{isUpdatingResident ? 'Syncing Sheet...' : 'Save & Sync'}</span>
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div key={th.id} className="p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">
                            {th.residentCode} · {th.name}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {th.scheduleDescription}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopyResidentLink(th)}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg border transition-colors ${
                              copiedResidentId === th.id
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                            title={`Copy direct Resident Worker link (${getResidentDirectUrl(th, therapists)})`}
                            aria-label={`Copy link for ${th.name}`}
                          >
                            {copiedResidentId === th.id ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Link2 className="w-3 h-3 text-teal-700" />
                                <span>Copy Link</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditResident(th)}
                            className="p-1.5 text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors"
                            title="Edit resident details & operating hours"
                            aria-label={`Edit ${th.name}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveResident(th)}
                            disabled={therapists.length <= 1}
                            className="p-1.5 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                            title={therapists.length <= 1 ? 'At least one resident must remain' : 'Remove resident from app list (keeps Google Sheet intact)'}
                            aria-label={`Remove ${th.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  )}
                </div>
              </div>
            </div>

            {/* Fixed Footer */}
            <div className="shrink-0 flex items-center justify-between gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
              <span className="text-[11px] text-slate-500">
                {residentsUnsynced
                  ? 'Unsynced resident updates — click "Sync" above to publish.'
                  : 'All resident names, rooms & operating hours are synced with the Patient App.'}
              </span>
              <button
                type="button"
                onClick={() => setIsManageResidentsOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {isManageResidentsOpen && residentEditNotice && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[1px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm bg-white rounded-xl shadow-2xl border border-slate-200 p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                <CheckCircle className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 pt-0.5">
                <p className="text-xs text-slate-700 leading-relaxed">
                  {residentEditNotice.includes('to the sheet at') ? (
                    <>
                      Synced updated information to the <strong className="font-bold text-slate-900">sheet</strong> at {residentEditNotice.split('at ')[1]}
                    </>
                  ) : residentEditNotice.includes('to the patient portal app at') ? (
                    <>
                      Synced {residentEditNotice.split(' to ')[0].replace('Synced ', '')} to the <strong className="font-bold text-slate-900">patient portal app</strong> at {residentEditNotice.split('at ')[1]}
                    </>
                  ) : (
                    residentEditNotice
                  )}
                </p>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setResidentEditNotice(null)}
                className="w-full sm:w-auto px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 active:bg-teal-900 rounded-lg shadow-2xs transition-colors cursor-pointer text-center"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
