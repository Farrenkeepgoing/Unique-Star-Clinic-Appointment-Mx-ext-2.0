import React, { useState, useEffect, useMemo, useRef } from 'react';
import { User } from 'firebase/auth';
import { Appointment, Patient, Therapist, UserRole } from '../types';
import {
  initAuth,
  googleSignIn,
  logoutGoogle,
  getCachedAccessToken,
} from '../utils/googleAuth';
import {
  getStoredSpreadsheetId,
  setStoredSpreadsheetId,
  getStoredSpreadsheetName,
  getStoredSpreadsheetTab,
  setStoredSpreadsheetTab,
  syncMonthTabAppointments,
  syncAppointmentToGoogleSheet,
  getMonthTabFromDate,
  fetchSpreadsheetMetadata,
  extractSpreadsheetId,
  createUpcomingMonthTabs,
  fetchTabBookedSlotsMap,
  detectDirectSheetImportCandidates,
  DirectSheetImportCandidate,
  parseSheetTimeTo24,
  isTherapistRestingAt,
  SheetTabSlotInspection,
  SHORT_MONTH_NAMES,
} from '../utils/googleSheetsSync';
import {
  ClinicGoogleSheetSettings,
  saveClinicGoogleSheetSettings,
  subscribeClinicGoogleSheetSettings,
} from '../utils/firestoreSheetSettings';
import {
  buildSheetOccupiedLiveHolds,
  setCachedSheetOccupiedHolds,
  syncLiveSlotsToFirestore,
} from '../utils/firestorePortalSync';
import {
  timeToMinutes,
  minutesToTime,
  formatDateDDMMYYYY,
  formatTimeDisplay,
} from '../utils/slots';
import {
  markAppointmentsSheetSynced,
  isAppointmentSheetSynced,
  savePatient,
  saveAppointment,
  findConflictingAppointment,
  getAppointments,
  getPatients,
} from '../utils/storage';
import {
  X,
  FileSpreadsheet,
  CheckCircle,
  ExternalLink,
  RefreshCw,
  LogOut,
  AlertCircle,
  AlertTriangle,
  Link,
  ShieldCheck,
  Table,
  Plus,
  Cloud,
  UserPlus,
  ArrowDownToLine,
} from 'lucide-react';

interface GoogleSheetsIntegrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  appointments: Appointment[];
  patients: Patient[];
  therapists: Therapist[];
  currentRole: UserRole;
  activeResidentId?: string;
  isResidentLocked?: boolean;
  onSheetConfigUpdated?: (sheetId: string | null) => void;
}

interface SheetImportReviewRow {
  candidate: DirectSheetImportCandidate;
  selected: boolean;
  confirmedTherapistId: string;
  isChangingTherapist: boolean;
  durationMinutes: 30 | 60;
  resolutionMode: 'existing' | 'new_patient';
  selectedPatientId: string;
  newPatientName: string;
  newPatientPhone: string;
}

function formatSheetSaveError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.error === 'string') {
      if (parsed.error.toLowerCase().includes('permission')) {
        return 'Only authorized clinic Admin Google accounts can save or change the shared Google Sheet link in Firestore.';
      }
      return parsed.error;
    }
  } catch {
    // not JSON
  }
  return raw || 'Could not save Google Sheet link to Firestore.';
}

const FULL_MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const isMonthTabTitle = (title: string): boolean => {
  const clean = title.trim().toLowerCase();
  if (!clean) return false;
  return (
    SHORT_MONTH_NAMES.some(
      (m) =>
        clean === m.toLowerCase() ||
        clean.startsWith(`${m.toLowerCase()} `) ||
        clean.startsWith(`${m.toLowerCase()}-`)
    ) ||
    FULL_MONTH_NAMES.some(
      (m) => clean === m || clean.startsWith(`${m} `) || clean.startsWith(`${m}-`)
    )
  );
};

const getCachedSheetTabs = (sheetId: string | null): string[] => {
  if (!sheetId) return [];
  try {
    const raw = localStorage.getItem(`kuraclinic_sheet_tabs_${sheetId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
      }
    }
  } catch {
    // ignore
  }
  return [];
};

const setCachedSheetTabs = (sheetId: string, tabs: string[]) => {
  try {
    localStorage.setItem(`kuraclinic_sheet_tabs_${sheetId}`, JSON.stringify(tabs));
  } catch {
    // ignore
  }
};

export const GoogleSheetsIntegrationModal: React.FC<GoogleSheetsIntegrationModalProps> = ({
  isOpen,
  onClose,
  appointments,
  patients,
  therapists,
  currentRole,
  activeResidentId,
  isResidentLocked,
  onSheetConfigUpdated,
}) => {
  const isAdminRole = currentRole === 'admin';
  const isResidentMode = currentRole === 'resident_worker' || Boolean(isResidentLocked);
  const effectiveResidentId = isResidentMode ? activeResidentId : undefined;
  const activeResidentTherapist = useMemo(() => {
    return therapists.find((t) => t.id === effectiveResidentId);
  }, [therapists, effectiveResidentId]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Single connected Google Sheet (synced with Firestore clinic_settings/google_sheet)
  const [connectedSheetId, setConnectedSheetId] = useState<string | null>(getStoredSpreadsheetId());
  const [connectedSheetName, setConnectedSheetName] = useState<string>(getStoredSpreadsheetName());
  const [connectedSheetTab, setConnectedSheetTab] = useState<string>(getStoredSpreadsheetTab());
  const [availableTabs, setAvailableTabs] = useState<string[]>(() =>
    getCachedSheetTabs(getStoredSpreadsheetId())
  );
  const [isEditingFile, setIsEditingFile] = useState<boolean>(false);
  const [cloudSheetSettings, setCloudSheetSettings] = useState<ClinicGoogleSheetSettings | null>(null);
  const [hasLoadedCloudSheet, setHasLoadedCloudSheet] = useState<boolean>(false);
  const [isSavingToFirestore, setIsSavingToFirestore] = useState<boolean>(false);
  const autoSyncedInitialRef = useRef<boolean>(false);

  // Method 1: Paste Google Sheet Link or ID
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [isConnectingUrl, setIsConnectingUrl] = useState(false);

  // Sync state
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSettingUpTabs, setIsSettingUpTabs] = useState(false);
  const [isRefreshingTabs, setIsRefreshingTabs] = useState(false);
  const [syncedTabsMap, setSyncedTabsMap] = useState<Record<string, boolean>>({});
  const [sheetSlotInspection, setSheetSlotInspection] = useState<SheetTabSlotInspection | null>(null);
  const [reviewRows, setReviewRows] = useState<SheetImportReviewRow[]>([]);
  const [isImportingRows, setIsImportingRows] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdminRole && isEditingFile) {
      setIsEditingFile(false);
    }
  }, [isAdminRole, isEditingFile]);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, accessToken) => {
        setCurrentUser(user);
        setToken(accessToken);
      },
      () => {
        // Token needs renewal or refreshed in memory; do not wipe currentUser identity
        setToken(null);
      },
      (user, accessToken) => {
        setCurrentUser(user);
        setToken(accessToken);
      }
    );
    return () => unsubscribe();
  }, []);

  // Subscribe to pre-saved Google Sheet link in Firestore when signed in with a verified Google account
  useEffect(() => {
    if (!currentUser || !currentUser.emailVerified) {
      setCloudSheetSettings(null);
      setHasLoadedCloudSheet(false);
      return;
    }

    const unsubscribe = subscribeClinicGoogleSheetSettings(
      (settings) => {
        setCloudSheetSettings(settings);
        setHasLoadedCloudSheet(true);
        if (settings) {
          setStoredSpreadsheetId(settings.spreadsheetId, settings.spreadsheetName);
          setConnectedSheetId(settings.spreadsheetId);
          setConnectedSheetName(settings.spreadsheetName);
          if (settings.availableTabs.length > 0) {
            setAvailableTabs(settings.availableTabs);
            setCachedSheetTabs(settings.spreadsheetId, settings.availableTabs);
          }
          onSheetConfigUpdated?.(settings.spreadsheetId);
        }
      },
      (err) => {
        setHasLoadedCloudSheet(true);
        setErrorMessage(formatSheetSaveError(err));
      }
    );

    return () => unsubscribe();
  }, [currentUser?.uid, currentUser?.emailVerified]);

  // If Admin already had a sheet linked locally before Firestore was added, pre-save it automatically
  useEffect(() => {
    if (
      !isOpen ||
      !isAdminRole ||
      !currentUser?.emailVerified ||
      !hasLoadedCloudSheet ||
      cloudSheetSettings ||
      !connectedSheetId ||
      autoSyncedInitialRef.current
    ) {
      return;
    }

    autoSyncedInitialRef.current = true;
    setIsSavingToFirestore(true);
    saveClinicGoogleSheetSettings({
      spreadsheetId: connectedSheetId,
      spreadsheetName: connectedSheetName || 'Mastercopy Schedule',
      availableTabs,
    })
      .then((saved) => {
        setCloudSheetSettings(saved);
        onSheetConfigUpdated?.(saved.spreadsheetId);
      })
      .catch((err) => {
        setErrorMessage(formatSheetSaveError(err));
      })
      .finally(() => {
        setIsSavingToFirestore(false);
      });
  }, [
    isOpen,
    isAdminRole,
    currentUser?.emailVerified,
    hasLoadedCloudSheet,
    cloudSheetSettings,
    connectedSheetId,
    connectedSheetName,
    availableTabs,
  ]);

  useEffect(() => {
    setAvailableTabs(getCachedSheetTabs(connectedSheetId));
  }, [connectedSheetId]);

  // Manual Trigger Only: avoid idle Google Sheets reads on modal open when tabs are already cached
  useEffect(() => {
    if (isOpen && token && connectedSheetId && availableTabs.length === 0) {
      loadMetadataForConnected(token, connectedSheetId);
    }
  }, [isOpen, token, connectedSheetId, availableTabs.length]);

  const loadMetadataForConnected = async (accessToken: string, sheetId: string, forceRefresh = false) => {
    try {
      const meta = await fetchSpreadsheetMetadata(accessToken, sheetId, forceRefresh);
      setAvailableTabs(meta.tabs);
      setCachedSheetTabs(sheetId, meta.tabs);
      if (meta.title) {
        setConnectedSheetName(meta.title);
        setStoredSpreadsheetId(sheetId, meta.title);
      }
      const monthTabs = meta.tabs.filter(isMonthTabTitle);
      const candidateTabs = monthTabs.length > 0 ? monthTabs : meta.tabs;
      if (
        candidateTabs.length > 0 &&
        (!connectedSheetTab ||
          !candidateTabs.some((t) => t.toLowerCase() === connectedSheetTab.toLowerCase()))
      ) {
        setConnectedSheetTab(candidateTabs[0]);
        setStoredSpreadsheetTab(candidateTabs[0]);
      }

      // Keep Firestore metadata/tabs up-to-date when Admin refreshes metadata
      if (isAdminRole && currentUser?.emailVerified) {
        const tabsChanged =
          !cloudSheetSettings ||
          cloudSheetSettings.spreadsheetId !== sheetId ||
          cloudSheetSettings.spreadsheetName !== (meta.title || 'Mastercopy Schedule') ||
          JSON.stringify(cloudSheetSettings.availableTabs) !== JSON.stringify(meta.tabs);
        if (tabsChanged) {
          saveClinicGoogleSheetSettings({
            spreadsheetId: sheetId,
            spreadsheetName: meta.title || connectedSheetName || 'Mastercopy Schedule',
            availableTabs: meta.tabs,
          })
            .then((saved) => {
              setCloudSheetSettings(saved);
              onSheetConfigUpdated?.(saved.spreadsheetId);
            })
            .catch((err) => {
              console.warn('Could not sync refreshed tabs to Firestore', err);
            });
        }
      }
    } catch (e) {
      console.warn('Could not refresh tabs for connected sheet', e);
    }
  };

  const handleSignIn = async () => {
    setIsLoggingIn(true);
    setErrorMessage(null);
    try {
      const res = await googleSignIn();
      if (res) {
        setCurrentUser(res.user);
        setToken(res.accessToken);
      } else {
        setErrorMessage('Google sign-in was cancelled. Click "Sign in with Google" to connect.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Google sign-in failed');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    await logoutGoogle();
    setCurrentUser(null);
    setToken(null);
  };

  const handleConnectByUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminRole) {
      setErrorMessage('Only Admin can change the Mastercopy Google Sheet link.');
      return;
    }

    const cleanId = extractSpreadsheetId(sheetUrlInput);
    if (!cleanId) {
      setErrorMessage('Please enter a valid Google Sheet URL or spreadsheet ID.');
      return;
    }

    setIsConnectingUrl(true);
    setErrorMessage(null);
    let resolvedId = cleanId;
    let resolvedName = 'Mastercopy Schedule';
    let resolvedTabs = getCachedSheetTabs(cleanId);

    try {
      if (token) {
        const meta = await fetchSpreadsheetMetadata(token, cleanId);
        resolvedId = meta.id;
        resolvedName = meta.title || 'Mastercopy Schedule';
        resolvedTabs = meta.tabs;

        setStoredSpreadsheetId(resolvedId, resolvedName);
        setConnectedSheetId(resolvedId);
        setConnectedSheetName(resolvedName);
        setAvailableTabs(resolvedTabs);
        setCachedSheetTabs(resolvedId, resolvedTabs);

        const monthTabs = meta.tabs.filter(isMonthTabTitle);
        const defaultTab =
          monthTabs[0] ||
          meta.tabs.find((t) => t.toLowerCase().includes('appointment')) ||
          meta.tabs[0] ||
          'Oct';
        setConnectedSheetTab(defaultTab);
        setStoredSpreadsheetTab(defaultTab);
      } else {
        setStoredSpreadsheetId(cleanId, resolvedName);
        setConnectedSheetId(cleanId);
        setConnectedSheetName(resolvedName);
        setAvailableTabs(resolvedTabs);
      }

      if (currentUser?.emailVerified) {
        setIsSavingToFirestore(true);
        try {
          const saved = await saveClinicGoogleSheetSettings({
            spreadsheetId: resolvedId,
            spreadsheetName: resolvedName,
            availableTabs: resolvedTabs,
          });
          setCloudSheetSettings(saved);
        } catch (firestoreErr) {
          setErrorMessage(formatSheetSaveError(firestoreErr));
        } finally {
          setIsSavingToFirestore(false);
        }
      }

      onSheetConfigUpdated?.(resolvedId);
      setIsEditingFile(false);
      setSheetUrlInput('');
    } catch {
      setStoredSpreadsheetId(cleanId, resolvedName);
      setConnectedSheetId(cleanId);
      setConnectedSheetName(resolvedName);
      if (currentUser?.emailVerified) {
        try {
          const saved = await saveClinicGoogleSheetSettings({
            spreadsheetId: cleanId,
            spreadsheetName: resolvedName,
            availableTabs: resolvedTabs,
          });
          setCloudSheetSettings(saved);
        } catch (firestoreErr) {
          setErrorMessage(formatSheetSaveError(firestoreErr));
        }
      }
      onSheetConfigUpdated?.(cleanId);
      setIsEditingFile(false);
      setSheetUrlInput('');
    } finally {
      setIsConnectingUrl(false);
    }
  };

  const handleTabChange = (newTab: string) => {
    setConnectedSheetTab(newTab);
    setStoredSpreadsheetTab(newTab);
    setSheetSlotInspection(null);
    setReviewRows([]);
    setLastCheckedAt(null);
    setImportNotice(null);
  };

  const handleManualRefreshTabs = async () => {
    if (!connectedSheetId) return;
    setErrorMessage(null);
    let activeToken = token || getCachedAccessToken();
    if (!activeToken) {
      const res = await googleSignIn().catch(() => null);
      if (res) {
        setCurrentUser(res.user);
        setToken(res.accessToken);
        activeToken = res.accessToken;
      }
    }
    if (!activeToken) {
      setErrorMessage('Sign in with Google first to refresh spreadsheet tabs.');
      return;
    }
    setIsRefreshingTabs(true);
    try {
      await loadMetadataForConnected(activeToken, connectedSheetId, true);
    } finally {
      setIsRefreshingTabs(false);
    }
  };

  const handleDisconnect = () => {
    if (!isAdminRole) return;
    setIsEditingFile(true);
  };

  const handleSetupUpcomingMonths = async () => {
    if (!connectedSheetId) return;
    setIsSettingUpTabs(true);
    setErrorMessage(null);
    try {
      let activeToken = token || getCachedAccessToken();
      if (!activeToken) {
        const res = await googleSignIn();
        if (res) {
          setCurrentUser(res.user);
          setToken(res.accessToken);
          activeToken = res.accessToken;
        }
      }
      if (!activeToken) {
        setErrorMessage('Please sign in with Google to set up the next month tab.');
        return;
      }

      const currentIdx = SHORT_MONTH_NAMES.findIndex(
        (m) => m.toLowerCase() === (selectedTabValue || connectedSheetTab || 'Nov').toLowerCase()
      );
      const currentMonthNum = currentIdx >= 0 ? currentIdx + 1 : 11;
      const nextMonthNum = (currentMonthNum % 12) + 1;
      const targetYear = currentMonthNum >= 10 && nextMonthNum > currentMonthNum ? 2026 : 2027;

      const created = await createUpcomingMonthTabs(
        activeToken,
        connectedSheetId,
        targetYear,
        [nextMonthNum],
        appointments,
        patients
      );
      await loadMetadataForConnected(activeToken, connectedSheetId);
      const createdTab = created[0] || SHORT_MONTH_NAMES[nextMonthNum - 1];
      setConnectedSheetTab(createdTab);
      setStoredSpreadsheetTab(createdTab);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to setup next month tab');
    } finally {
      setIsSettingUpTabs(false);
    }
  };

  const monthTabOptions = useMemo(() => {
    const sheetMonthTabs = availableTabs.filter(isMonthTabTitle);
    if (sheetMonthTabs.length > 0) {
      return sheetMonthTabs;
    }
    const aptMonths = new Set<string>();
    for (const a of appointments) {
      if (a.status !== 'cancelled' && a.date) {
        aptMonths.add(getMonthTabFromDate(a.date));
      }
    }
    const baseMonths = ['Oct', 'Nov', 'Dec', 'Jan'];
    const extras = Array.from(aptMonths).filter(
      (m) => !baseMonths.some((b) => b.toLowerCase() === m.toLowerCase())
    );
    return [...baseMonths, ...extras];
  }, [availableTabs, appointments]);

  const selectedTabValue = useMemo(() => {
    return (
      monthTabOptions.find(
        (t) => t.toLowerCase() === (connectedSheetTab || '').toLowerCase()
      ) ||
      monthTabOptions[0] ||
      'Oct'
    );
  }, [monthTabOptions, connectedSheetTab]);

  useEffect(() => {
    if (
      monthTabOptions.length > 0 &&
      !monthTabOptions.some((t) => t.toLowerCase() === (connectedSheetTab || '').toLowerCase())
    ) {
      setConnectedSheetTab(monthTabOptions[0]);
      setStoredSpreadsheetTab(monthTabOptions[0]);
    }
  }, [monthTabOptions, connectedSheetTab]);

  const activeTabKey = (selectedTabValue || connectedSheetTab || 'Nov').toLowerCase();

  // Reset transient check banners when modal closes (keeps 0 idle reads on reopen)
  useEffect(() => {
    if (!isOpen) {
      setSheetSlotInspection(null);
      setReviewRows([]);
      setImportNotice(null);
      setLastCheckedAt(null);
    }
  }, [isOpen]);

  const currentTabAllActiveAppointments = useMemo(() => {
    return appointments.filter(
      (a) =>
        a.status !== 'cancelled' &&
        (a.status !== 'pending_approval' || a.adminApproved) &&
        getMonthTabFromDate(a.date).toLowerCase() === activeTabKey &&
        (!effectiveResidentId || a.therapistId === effectiveResidentId)
    );
  }, [appointments, activeTabKey, effectiveResidentId]);

  const currentTabUnsyncedAppointments = useMemo(() => {
    const patientMap = new Map(patients.map((p) => [p.id, p]));
    const therapistMap = new Map(therapists.map((t) => [t.id, t]));

    if (!sheetSlotInspection || !sheetSlotInspection.tabExists) {
      return currentTabAllActiveAppointments.filter(
        (a) => !isAppointmentSheetSynced(a, appointments, patientMap)
      );
    }

    return currentTabAllActiveAppointments.filter((apt) => {
      if (isAppointmentSheetSynced(apt, appointments, patientMap)) {
        return false;
      }

      const normTime = parseSheetTimeTo24(apt.startTime) || apt.startTime;
      const slotKey = `${apt.date}_${normTime}_${apt.therapistId}`;
      const rawCell = sheetSlotInspection.slotValues.get(slotKey);
      const cleanSheetVal = (rawCell || '')
        .replace(/^[✓✔☑]\s*/, '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');

      if (cleanSheetVal === 'rest') {
        return false;
      }

      const cleanPatientName = (patientMap.get(apt.patientId)?.fullName || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');

      if (cleanSheetVal.length > 0) {
        if (
          cleanPatientName &&
          (cleanSheetVal === cleanPatientName ||
            cleanSheetVal.includes(cleanPatientName) ||
            cleanPatientName.includes(cleanSheetVal))
        ) {
          return false;
        }
        return false;
      }

      const therapistObj = therapistMap.get(apt.therapistId);
      if (therapistObj) {
        const [yNum, mNum, dNum] = apt.date.split('-').map(Number);
        const dayOfWeek = new Date(yNum, (mNum || 1) - 1, dNum || 1).getDay();
        if (isTherapistRestingAt(therapistObj, dayOfWeek, timeToMinutes(normTime), apt.date)) {
          return false;
        }
      }

      return true;
    });
  }, [currentTabAllActiveAppointments, sheetSlotInspection, patients, therapists, appointments]);

  const isCurrentTabSynced = useMemo(() => {
    if (!token || !connectedSheetId) return false;
    if (currentTabUnsyncedAppointments.length > 0) return false;
    if (reviewRows.length > 0) return false;
    if (sheetSlotInspection?.tabExists) return true;
    if (syncedTabsMap[`${connectedSheetId}_${activeTabKey}`]) return true;
    try {
      if (localStorage.getItem(`kuraclinic_sheet_synced_${connectedSheetId}_${activeTabKey}`) === 'true') {
        return true;
      }
    } catch {
      // ignore
    }
    return currentTabAllActiveAppointments.length > 0;
  }, [
    token,
    connectedSheetId,
    activeTabKey,
    sheetSlotInspection,
    reviewRows.length,
    currentTabUnsyncedAppointments.length,
    currentTabAllActiveAppointments.length,
    syncedTabsMap,
  ]);

  const buildReviewRowsFromInspection = (
    inspection: SheetTabSlotInspection,
    latestAppointments: Appointment[],
    latestPatients: Patient[]
  ): SheetImportReviewRow[] => {
    const candidates = detectDirectSheetImportCandidates(
      inspection,
      latestAppointments,
      latestPatients,
      therapists,
      effectiveResidentId
    );
    return candidates.map((cand) => {
      const hasSingleMatch = cand.matchingPatients.length === 1;
      const hasMultiMatch = cand.matchingPatients.length > 1;
      return {
        candidate: cand,
        selected: hasSingleMatch && !cand.hasSlotConflict,
        confirmedTherapistId: cand.detectedTherapistId,
        isChangingTherapist: false,
        durationMinutes: cand.durationMinutes,
        resolutionMode: hasSingleMatch || hasMultiMatch ? 'existing' : 'new_patient',
        selectedPatientId: hasSingleMatch ? cand.matchingPatients[0].id : '',
        newPatientName: cand.normalizedName,
        newPatientPhone: cand.extractedPhoneHint || '',
      };
    });
  };

  const handleSyncMonthTab = async (tabName: string, tabApts: Appointment[]) => {
    if (!connectedSheetId) return;
    setErrorMessage(null);
    setImportNotice(null);

    let activeToken = token || getCachedAccessToken();
    if (!activeToken) {
      setIsLoggingIn(true);
      try {
        const res = await googleSignIn();
        if (res) {
          setCurrentUser(res.user);
          setToken(res.accessToken);
          activeToken = res.accessToken;
        } else {
          setErrorMessage('Google sign-in was cancelled. Sign in with Google to check & sync the sheet.');
        }
      } catch (err: any) {
        setErrorMessage(err.message || 'Google sign-in failed');
        setIsLoggingIn(false);
        return;
      } finally {
        setIsLoggingIn(false);
      }
    }

    if (!activeToken) return;

    setIsSyncing(true);
    try {
      // 1. Single cached read pass to inspect current Google Sheet tab without overwriting manual edits
      const inspection = await fetchTabBookedSlotsMap(
        activeToken,
        connectedSheetId,
        tabName,
        therapists
      );

      const latestPatients = getPatients();
      const patientMapLocal = new Map(latestPatients.map((p) => [p.id, p]));
      const therapistMapLocal = new Map(therapists.map((t) => [t.id, t]));

      // 2. Auto-match existing app appointments already present in the Google Sheet
      const newlySyncedIds: string[] = [];
      if (inspection.tabExists && inspection.slotValues.size > 0) {
        for (const apt of appointments) {
          if (apt.sheetSynced || apt.status === 'cancelled') continue;
          const normTime = parseSheetTimeTo24(apt.startTime) || apt.startTime;
          const slotKey = `${apt.date}_${normTime}_${apt.therapistId}`;
          const cellVal = inspection.slotValues.get(slotKey);
          if (!cellVal) continue;
          const cleanCell = cellVal.replace(/^[✓✔☑]\s*/, '').trim().toLowerCase();
          if (!cleanCell || cleanCell === 'rest') continue;
          const cleanName = (patientMapLocal.get(apt.patientId)?.fullName || '').trim().toLowerCase();
          if (
            cleanName &&
            (cleanCell === cleanName || cleanCell.includes(cleanName) || cleanName.includes(cleanCell))
          ) {
            newlySyncedIds.push(apt.id);
          }
        }
        if (newlySyncedIds.length > 0) {
          markAppointmentsSheetSynced(newlySyncedIds);
        }
      }

      const syncedIdSet = new Set(newlySyncedIds);

      // 3. Push ONLY genuinely unsynced App -> Sheet appointments
      const unsyncedToPush = tabApts.filter((apt) => {
        if (syncedIdSet.has(apt.id)) return false;
        if (isAppointmentSheetSynced(apt, appointments, patientMapLocal)) return false;
        if (inspection.tabExists && !inspection.isTabEmpty) {
          const normTime = parseSheetTimeTo24(apt.startTime) || apt.startTime;
          const slotKey = `${apt.date}_${normTime}_${apt.therapistId}`;
          const rawCell = (inspection.slotValues.get(slotKey) || '').trim();
          // Do not overwrite non-empty cells (direct staff edits will appear in review queue below)
          if (rawCell.length > 0) return false;
          const thObj = therapistMapLocal.get(apt.therapistId);
          if (thObj) {
            const [yNum, mNum, dNum] = apt.date.split('-').map(Number);
            const dayOfWeek = new Date(yNum, (mNum || 1) - 1, dNum || 1).getDay();
            if (isTherapistRestingAt(thObj, dayOfWeek, timeToMinutes(normTime), apt.date)) {
              return false;
            }
          }
        }
        return true;
      });

      if (!inspection.tabExists || inspection.isTabEmpty) {
        if (tabApts.length > 0 || !inspection.tabExists) {
          await syncMonthTabAppointments(
            activeToken,
            connectedSheetId,
            tabName,
            tabApts,
            latestPatients,
            therapists
          );
        }
      } else if (unsyncedToPush.length > 0) {
        for (const apt of unsyncedToPush) {
          await syncAppointmentToGoogleSheet(
            activeToken,
            connectedSheetId,
            apt,
            patientMapLocal.get(apt.patientId),
            therapistMapLocal.get(apt.therapistId)
          );
        }
      }

      const finalInspection =
        !inspection.tabExists || inspection.isTabEmpty
          ? await fetchTabBookedSlotsMap(activeToken, connectedSheetId, tabName, therapists)
          : inspection;

      const updatedAppointments = getAppointments();
      setSheetSlotInspection(finalInspection);
      setReviewRows(buildReviewRowsFromInspection(finalInspection, updatedAppointments, latestPatients));
      setLastCheckedAt(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      );

      const tabKey = `${connectedSheetId}_${tabName.toLowerCase()}`;
      localStorage.setItem(`kuraclinic_sheet_synced_${connectedSheetId}`, 'true');
      localStorage.setItem(`kuraclinic_sheet_synced_${tabKey}`, 'true');
      setSyncedTabsMap((prev) => ({ ...prev, [tabKey]: true }));

      if (availableTabs.length === 0) {
        await loadMetadataForConnected(activeToken, connectedSheetId);
      }

      if (finalInspection.tabExists) {
        const sheetHolds = buildSheetOccupiedLiveHolds(finalInspection.slotValues);
        setCachedSheetOccupiedHolds(sheetHolds, tabName);
        if (
          isAdminRole &&
          currentUser?.emailVerified &&
          currentUser.email === 'hyingtan98@gmail.com'
        ) {
          void syncLiveSlotsToFirestore(updatedAppointments).catch(() => null);
        }
      }
    } catch (err: any) {
      setErrorMessage(err.message || `Failed to check & sync appointments for ${tabName}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const updateReviewRow = (
    candidateId: string,
    updater: (row: SheetImportReviewRow) => SheetImportReviewRow
  ) => {
    setReviewRows((prev) =>
      prev.map((row) => (row.candidate.id === candidateId ? updater(row) : row))
    );
  };

  const getRowValidation = (row: SheetImportReviewRow) => {
    const startMin = timeToMinutes(row.candidate.startTime);
    const endTime = minutesToTime(startMin + row.durationMinutes);
    const conflict = findConflictingAppointment(
      row.confirmedTherapistId,
      row.candidate.date,
      row.candidate.startTime,
      endTime
    );
    const hasPatient =
      (row.resolutionMode === 'existing' && Boolean(row.selectedPatientId)) ||
      (row.resolutionMode === 'new_patient' &&
        row.newPatientName.trim().length > 0 &&
        row.newPatientPhone.trim().length >= 3);

    const canImport =
      row.selected &&
      hasPatient &&
      !conflict;

    return { endTime, conflict, hasPatient, canImport };
  };

  const readyToImportRows = useMemo(
    () => reviewRows.filter((row) => getRowValidation(row).canImport),
    [reviewRows, appointments]
  );

  const handleImportSelectedSheetEntries = async () => {
    if (!isAdminRole || readyToImportRows.length === 0) return;
    setErrorMessage(null);
    setImportNotice(null);
    setIsImportingRows(true);

    try {
      const importedCandidateIds = new Set<string>();
      const newlyCreatedPatientKeyMap = new Map<string, string>();
      const batchBookedSlots = new Set<string>();
      let importedCount = 0;

      for (const row of readyToImportRows) {
        const { endTime, conflict } = getRowValidation(row);
        if (conflict) continue;

        const slotOverlapKey = `${row.confirmedTherapistId}_${row.candidate.date}_${row.candidate.startTime}`;
        if (batchBookedSlots.has(slotOverlapKey)) continue;

        let targetPatientId = row.selectedPatientId;

        if (row.resolutionMode === 'new_patient') {
          const cleanName = row.newPatientName.trim();
          const cleanPhone = row.newPatientPhone.trim();
          const dedupeKey = `${cleanName.toLowerCase()}__${cleanPhone.replace(/[^0-9]/g, '')}`;
          const existingInBatch = newlyCreatedPatientKeyMap.get(dedupeKey);
          if (existingInBatch) {
            targetPatientId = existingInBatch;
          } else {
            const createdPat = savePatient({
              fullName: cleanName,
              contactNo: cleanPhone,
              email: `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'patient'}@patient.local`,
              dateOfBirth: '',
              gender: 'Other',
              address: 'Added via Google Sheet Import',
              emergencyContact: {
                name: 'Contact on File',
                phone: cleanPhone,
                relationship: 'Self',
              },
              medicalNotes: `Created during Admin Google Sheet review (${selectedTabValue} tab).`,
              therapyFocus:
                row.durationMinutes === 60
                  ? 'New Patient Clinical Evaluation'
                  : 'Recurring Physical Therapy',
              avatarColor: '#0d9488',
            });
            targetPatientId = createdPat.id;
            newlyCreatedPatientKeyMap.set(dedupeKey, createdPat.id);
          }
        }

        if (!targetPatientId) continue;

        saveAppointment({
          patientId: targetPatientId,
          therapistId: row.confirmedTherapistId,
          date: row.candidate.date,
          startTime: row.candidate.startTime,
          endTime,
          durationMinutes: row.durationMinutes,
          caseType: row.durationMinutes === 60 ? 'new_case' : 'recurring_case',
          sessionType:
            row.durationMinutes === 60
              ? 'New Case Clinical Assessment (1 Hour)'
              : 'Recurring Therapy Session (30 Mins)',
          status: 'confirmed',
          adminApproved: true,
          adminApprovedAt: new Date().toISOString(),
          adminApprovedBy: 'Clinic Admin',
          bookedByRole: 'admin',
          bookedByStaffName: 'Clinic Admin (Google Sheet Import)',
          reminderSent: false,
          calendarSynced: false,
          sheetSynced: true,
        });

        batchBookedSlots.add(slotOverlapKey);
        importedCandidateIds.add(row.candidate.id);
        importedCount++;
      }

      if (importedCount > 0) {
        setReviewRows((prev) => prev.filter((r) => !importedCandidateIds.has(r.candidate.id)));
        setImportNotice(
          `Imported ${importedCount} appointment${importedCount === 1 ? '' : 's'} into the clinic schedule (marked synced).`
        );

        if (
          currentUser?.emailVerified &&
          currentUser.email === 'hyingtan98@gmail.com'
        ) {
          void syncLiveSlotsToFirestore(getAppointments()).catch(() => null);
        }
      } else {
        setErrorMessage('No valid rows were imported. Verify practitioner confirmation and slot conflicts.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to import selected Google Sheet entries.');
    } finally {
      setIsImportingRows(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
      <div
        className={`relative w-full ${
          reviewRows.length > 0 ? 'max-w-3xl' : 'max-w-2xl'
        } bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden transition-[max-width] duration-150`}
      >
        {/* Fixed Header */}
        <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-100 text-emerald-800 rounded-lg">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                <span>Google Sheet Integration</span>
              </h2>
              {isResidentMode && activeResidentTherapist ? (
                <p className="text-[11px] text-teal-800 font-semibold">
                  Resident Sync: {activeResidentTherapist.residentCode} ({activeResidentTherapist.name})
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Admin Mastercopy Timetable Synchronization
                </p>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Section 1: Google Account Authentication ([Authorization] - [Sync Active] - [Sync Account + Sign out]) */}
          <div className="p-3.5 sm:p-4 rounded-lg border border-slate-200 bg-slate-50/50">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5 shrink-0">
                <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <span>1. Google Account Authorization</span>
              </span>

              {currentUser ? (
                <>
                  <div className="flex items-center justify-center shrink-0">
                    {token ? (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-200 flex items-center gap-1 whitespace-nowrap">
                        <CheckCircle className="w-3 h-3 shrink-0" /> Sync Active
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={handleSignIn}
                        disabled={isLoggingIn}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded transition-colors whitespace-nowrap"
                        title="Access token expired or refreshed. Click to re-authorize Google token."
                      >
                        <RefreshCw className={`w-3 h-3 ${isLoggingIn ? 'animate-spin' : ''}`} />
                        <span>{isLoggingIn ? 'Connecting...' : 'Refresh'}</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 min-w-0 ml-auto">
                    <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-slate-200 min-w-0">
                      <div className="w-5 h-5 rounded-full bg-teal-700 text-white flex items-center justify-center font-bold text-[10px] uppercase shrink-0">
                        {currentUser.displayName ? currentUser.displayName[0] : 'U'}
                      </div>
                      <div className="min-w-0 leading-tight">
                        <p className="text-[11px] font-bold text-slate-900 truncate max-w-[105px]">
                          {currentUser.displayName || 'Authorized Google User'}
                        </p>
                        <p className="text-[9px] text-slate-500 truncate max-w-[125px]">{currentUser.email}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="text-[11px] text-rose-700 hover:underline flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>Sign out</span>
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={isLoggingIn}
                  className="inline-flex items-center gap-2 px-3 py-1.5 border border-slate-300 rounded-lg bg-white hover:bg-slate-50 shadow-2xs text-xs font-semibold text-slate-700 transition-colors shrink-0 ml-auto"
                >
                  <svg className="w-4 h-4" viewBox="0 0 48 48">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  <span>{isLoggingIn ? 'Connecting...' : 'Sign in with Google'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Section 2: Mastercopy Schedule File */}
          <div className="p-4 rounded-lg border border-slate-200 bg-white space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Table className="w-4 h-4 text-emerald-700" />
                <span>2. Mastercopy Schedule (Google Sheet)</span>
              </span>
              <div className="flex items-center gap-2">
                {connectedSheetId && cloudSheetSettings?.spreadsheetId === connectedSheetId && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                    <Cloud className="w-3 h-3" />
                    <span>Saved in Firestore</span>
                  </span>
                )}
              </div>
            </div>

            {connectedSheetId && (!isEditingFile || !isAdminRole) ? (
              /* Connected Single File Card (Green Box: Mastercopy Schedule) */
              <div className="p-4 bg-emerald-50/70 border border-emerald-300 rounded-lg space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                    <p className="text-sm font-bold text-slate-900">{connectedSheetName || 'Mastercopy Schedule'}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={`https://docs.google.com/spreadsheets/d/${connectedSheetId}/edit`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-emerald-800 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-50 transition-colors shadow-2xs"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open in Google Sheets</span>
                    </a>
                    {isAdminRole && (
                      <button
                        type="button"
                        onClick={handleDisconnect}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                      >
                        <span>Change link</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Tab selection, manual refresh & Setup next month */}
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  <div className="flex items-center gap-1.5">
                    <label className="text-[11px] font-semibold text-slate-700">Target Tab:</label>
                    <select
                      value={selectedTabValue}
                      onChange={(e) => handleTabChange(e.target.value)}
                      className="text-xs px-2.5 py-1 bg-white border border-slate-300 rounded font-medium text-slate-800"
                    >
                      {monthTabOptions.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleManualRefreshTabs}
                      disabled={isRefreshingTabs}
                      title="Manually refresh tab list from Google Sheet"
                      className="p-1 text-slate-500 hover:text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingTabs ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleSetupUpcomingMonths}
                    disabled={isSettingUpTabs}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded transition-colors shadow-2xs cursor-pointer whitespace-nowrap"
                    title="Initialize the next month tab with clinic operation timetable & dark grey rest hours"
                  >
                    <Plus className={`w-3 h-3 ${isSettingUpTabs ? 'animate-pulse' : ''}`} />
                    <span>{isSettingUpTabs ? 'Setting up...' : 'Setup next month'}</span>
                  </button>
                </div>

                <div className="pt-2 border-t border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="flex items-center gap-2 text-[11px] font-bold text-slate-700">
                      <span>Manual Check &amp; Sync</span>
                      {lastCheckedAt ? (
                        <span className="font-normal text-slate-500 tabular-nums">
                          · Checked {lastCheckedAt}
                        </span>
                      ) : (
                        <span className="font-normal text-slate-500">
                          · 0 API reads until tapped
                        </span>
                      )}
                    </div>
                    {isResidentMode && activeResidentTherapist ? (
                      <p className="text-[11px] text-slate-600">
                        Displaying new appointments added for <strong>{activeResidentTherapist.residentCode} ({activeResidentTherapist.name})</strong> only.
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-600">
                        Across all resident doctors &amp; admin
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleSyncMonthTab(selectedTabValue || 'Nov', currentTabAllActiveAppointments)
                    }
                    disabled={isSyncing}
                    title="Checks the selected tab once and syncs unsynced appointments without overwriting manual sheet edits"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors shrink-0 whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                      isCurrentTabSynced &&
                      !isSyncing &&
                      currentTabUnsyncedAppointments.length === 0 &&
                      sheetSlotInspection?.tabExists
                        ? 'text-emerald-700 bg-emerald-100/70 hover:bg-emerald-100 border border-emerald-200'
                        : 'text-white bg-emerald-800 hover:bg-emerald-900 border border-emerald-900 shadow-2xs'
                    }`}
                  >
                    {isCurrentTabSynced &&
                    !isSyncing &&
                    currentTabUnsyncedAppointments.length === 0 &&
                    sheetSlotInspection?.tabExists ? (
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    )}
                    <span>
                      {isSyncing
                        ? 'Checking & Syncing...'
                        : currentTabUnsyncedAppointments.length > 0
                        ? `Check & Sync (${currentTabUnsyncedAppointments.length})`
                        : sheetSlotInspection?.tabExists && reviewRows.length === 0
                        ? 'Synced · Re-check'
                        : 'Check Sheet & Sync'}
                    </span>
                  </button>
                </div>

                {importNotice && (
                  <div className="p-2.5 bg-white border border-emerald-300 rounded-lg text-xs text-emerald-800 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 shrink-0 text-emerald-700" />
                    <span>{importNotice}</span>
                  </div>
                )}

                {sheetSlotInspection?.tabExists && reviewRows.length === 0 && !importNotice && lastCheckedAt && (
                  <p className="text-[11px] text-emerald-800 pt-1">
                    Checked {selectedTabValue} at {lastCheckedAt} · No unlinked manual Google Sheet edits found.
                  </p>
                )}
              </div>
            ) : null}

            {/* Admin Review Queue: Direct Google Sheet Edits Detected */}
            {connectedSheetId && (!isEditingFile || !isAdminRole) && reviewRows.length > 0 && (
              <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-200">
                <div className="px-3.5 py-2 flex items-center justify-between gap-2 bg-slate-50/80">
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-slate-900 inline-flex w-fit items-center gap-1.5 whitespace-nowrap">
                      <ArrowDownToLine className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <span>Sheet Edits ({reviewRows.length})</span>
                    </h3>
                    {!isAdminRole && (
                      <p className="text-[11px] text-slate-600">
                        Sign in as Clinic Admin to review, confirm practitioners, and import direct Google Sheet entries.
                      </p>
                    )}
                  </div>
                  {isAdminRole && (
                    <div className="flex items-center gap-2 text-[11px] shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setReviewRows((prev) => prev.map((r) => ({ ...r, selected: false })))
                        }
                        className="text-slate-500 hover:text-slate-800 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>

                {isAdminRole && (
                  <>
                    <div className="divide-y divide-slate-200 max-h-80 overflow-y-auto">
                      {reviewRows.map((row) => {
                        const { endTime, conflict, canImport } = getRowValidation(row);
                        const selectedTherapist = therapists.find(
                          (t) => t.id === row.confirmedTherapistId
                        );
                        const hasAnyMatch = row.candidate.matchingPatients.length > 0;
                        const hasMultiMatch = row.candidate.matchingPatients.length > 1;
                        const isReassigned =
                          row.confirmedTherapistId !== row.candidate.detectedTherapistId;

                        return (
                          <div
                            key={row.candidate.id}
                            className={`p-3.5 space-y-2.5 text-xs ${
                              row.selected
                                ? 'bg-white'
                                : 'bg-slate-50/50'
                            }`}
                          >
                            {/* Top metadata row */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="flex items-center gap-2 cursor-pointer min-w-0">
                                <input
                                  type="checkbox"
                                  checked={row.selected}
                                  onChange={(e) =>
                                    updateReviewRow(row.candidate.id, (prev) => ({
                                      ...prev,
                                      selected: e.target.checked,
                                    }))
                                  }
                                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                                />
                                <span className="font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                  {formatDateDDMMYYYY(row.candidate.date)} ·{' '}
                                  {formatTimeDisplay(row.candidate.startTime)}–
                                  {formatTimeDisplay(endTime)}
                                </span>
                              </label>

                              <div className="flex items-center gap-2 shrink-0">
                                <select
                                  value={row.durationMinutes}
                                  onChange={(e) =>
                                    updateReviewRow(row.candidate.id, (prev) => ({
                                      ...prev,
                                      durationMinutes: Number(e.target.value) === 60 ? 60 : 30,
                                    }))
                                  }
                                  className="text-[11px] px-2 py-1 border border-slate-300 rounded bg-white text-slate-700 tabular-nums"
                                  aria-label="Session duration"
                                >
                                  <option value={30}>30m Recurring</option>
                                  <option value={60}>60m New Case</option>
                                </select>
                              </div>
                            </div>

                            {row.resolutionMode === 'existing' && hasAnyMatch && !hasMultiMatch && (
                              <div className="pl-6">
                                <p className="text-[11px] text-slate-600 tabular-nums">
                                  Matched profile:{' '}
                                  <strong className="text-slate-900">
                                    {row.candidate.matchingPatients[0].fullName}
                                  </strong>{' '}
                                  · {row.candidate.matchingPatients[0].contactNo}
                                  {' · '}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateReviewRow(row.candidate.id, (prev) => ({
                                        ...prev,
                                        resolutionMode: 'new_patient',
                                        selected: true,
                                      }))
                                    }
                                    className="text-teal-700 hover:underline font-medium cursor-pointer"
                                  >
                                    Different phone? Create new patient
                                  </button>
                                </p>
                              </div>
                            )}

                            {/* Line 1: Patient Matching & Same-Name Disambiguation */}
                            <div className="pl-6 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                                  {hasAnyMatch && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateReviewRow(row.candidate.id, (prev) => ({
                                          ...prev,
                                          resolutionMode: 'existing',
                                          selected: true,
                                        }))
                                      }
                                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                                        row.resolutionMode === 'existing'
                                          ? 'bg-white text-slate-900 shadow-2xs'
                                          : 'text-slate-600 hover:text-slate-900'
                                      }`}
                                    >
                                      Existing Patient ({row.candidate.matchingPatients.length})
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateReviewRow(row.candidate.id, (prev) => ({
                                        ...prev,
                                        resolutionMode: 'new_patient',
                                        selected: true,
                                      }))
                                    }
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                                      row.resolutionMode === 'new_patient' && row.selected
                                        ? 'bg-white text-slate-900 shadow-2xs'
                                        : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                  >
                                    <UserPlus className="w-3 h-3" />
                                    <span>Create New Patient</span>
                                  </button>
                                </div>

                                {!hasAnyMatch && !row.selected && (
                                  <span className="text-[11px] text-slate-500">
                                    {row.candidate.normalizedName} · No matching app patient
                                  </span>
                                )}
                              </div>

                              {row.resolutionMode === 'existing' && hasMultiMatch && (
                                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                  <span className="text-[11px] text-amber-800 font-medium flex items-center gap-1">
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      Multiple patients named “{row.candidate.normalizedName}” — select Contact No:
                                    </span>
                                  </span>
                                  <select
                                    value={row.selectedPatientId}
                                    onChange={(e) =>
                                      updateReviewRow(row.candidate.id, (prev) => ({
                                        ...prev,
                                        selectedPatientId: e.target.value,
                                        selected: Boolean(e.target.value),
                                      }))
                                    }
                                    className="text-[11px] px-2.5 py-1 border border-amber-300 rounded bg-white text-slate-900 font-medium tabular-nums"
                                  >
                                    <option value="">-- Choose patient by phone --</option>
                                    {row.candidate.matchingPatients.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.fullName} · {p.contactNo}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}

                              {row.resolutionMode === 'new_patient' && row.selected && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <input
                                    type="text"
                                    value={row.newPatientName}
                                    onChange={(e) =>
                                      updateReviewRow(row.candidate.id, (prev) => ({
                                        ...prev,
                                        newPatientName: e.target.value,
                                      }))
                                    }
                                    placeholder="Patient full name"
                                    className="px-2.5 py-1.5 text-[11px] border border-slate-300 rounded bg-white text-slate-900"
                                  />
                                  <input
                                    type="text"
                                    value={row.newPatientPhone}
                                    onChange={(e) =>
                                      updateReviewRow(row.candidate.id, (prev) => ({
                                        ...prev,
                                        newPatientPhone: e.target.value,
                                      }))
                                    }
                                    placeholder="Contact No required (e.g. 012-3456789)"
                                    className="px-2.5 py-1.5 text-[11px] border border-slate-300 rounded bg-white text-slate-900 tabular-nums"
                                  />
                                </div>
                              )}

                              {/* Line 2: Practitioner Assignment */}
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                                <span>
                                  Under{' '}
                                  <strong className="text-slate-900">
                                    {isReassigned && selectedTherapist
                                      ? selectedTherapist.name
                                      : row.candidate.columnHeader}
                                  </strong>
                                </span>
                                {isReassigned && (
                                  <span className="text-amber-700 font-medium">(Reassigned)</span>
                                )}
                                <span className="text-slate-400">·</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateReviewRow(row.candidate.id, (prev) => ({
                                      ...prev,
                                      isChangingTherapist: !prev.isChangingTherapist,
                                    }))
                                  }
                                  className="text-teal-700 hover:underline font-medium cursor-pointer"
                                >
                                  Change Dr?
                                </button>
                                {row.isChangingTherapist && (
                                  <select
                                    value={row.confirmedTherapistId}
                                    onChange={(e) =>
                                      updateReviewRow(row.candidate.id, (prev) => ({
                                        ...prev,
                                        confirmedTherapistId: e.target.value,
                                        isChangingTherapist: false,
                                      }))
                                    }
                                    className="text-[11px] px-2 py-1 border border-slate-300 rounded bg-white text-slate-800 font-medium"
                                    aria-label="Target practitioner"
                                  >
                                    {therapists.map((th) => (
                                      <option key={th.id} value={th.id}>
                                        {th.residentCode} · {th.name}
                                        {th.id === row.candidate.detectedTherapistId ? ' (Sheet col)' : ''}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>

                              {conflict && (
                                <p className="text-[11px] text-rose-700 font-medium flex items-center gap-1">
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    Slot already booked in app under {selectedTherapist?.name || 'this practitioner'} ({formatTimeDisplay(conflict.startTime)}–{formatTimeDisplay(conflict.endTime)}). Reassign practitioner or uncheck.
                                  </span>
                                </p>
                              )}

                              {!conflict &&
                                row.selected &&
                                !canImport && (
                                  <p className="text-[11px] text-amber-800">
                                    {row.resolutionMode === 'existing'
                                      ? 'Select which matching patient contact number applies.'
                                      : 'Enter patient name and valid contact number (min 3 characters).'}
                                  </p>
                                )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="px-4 py-2.5 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={handleImportSelectedSheetEntries}
                        disabled={readyToImportRows.length === 0 || isImportingRows}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                        <span>
                          {isImportingRows
                            ? 'Importing...'
                            : `Confirm & Import (${readyToImportRows.length})`}
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {!(connectedSheetId && (!isEditingFile || !isAdminRole)) &&
              (!isAdminRole ? (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 space-y-1.5">
                  <p className="font-semibold text-slate-800">
                    Mastercopy Google Sheet Not Loaded Yet
                  </p>
                  <p>
                    {currentUser
                      ? 'No pre-saved Google Sheet link was found in Firestore yet. Please ask an Admin to connect the clinic Google Sheet.'
                      : 'Please click Sign in with Google above to load the pre-saved Mastercopy Google Sheet from Firestore, or ask an Admin to connect it.'}
                  </p>
                </div>
              ) : (
                /* Change/Connect Custom Google Sheet Form (Admin Only) */
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-slate-600">
                      Enter a different Google Sheet URL or spreadsheet ID (saves to Firestore for all devices):
                    </p>
                    {connectedSheetId && (
                      <button
                        type="button"
                        onClick={() => setIsEditingFile(false)}
                        className="text-xs text-slate-500 hover:text-slate-800 underline"
                      >
                        Cancel & Keep Current Sheet
                      </button>
                    )}
                  </div>

                  {/* Paste Google Sheet Link or ID */}
                  <form
                    onSubmit={handleConnectByUrl}
                    className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                  >
                    <label className="block text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Link className="w-3.5 h-3.5 text-teal-700" />
                      <span>Paste your Google Sheet Link or ID</span>
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={sheetUrlInput}
                        onChange={(e) => setSheetUrlInput(e.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit"
                        className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                        required
                      />
                      <button
                        type="submit"
                        disabled={isConnectingUrl || isSavingToFirestore}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg shadow-2xs transition-colors shrink-0"
                      >
                        <span>
                          {isConnectingUrl || isSavingToFirestore ? 'Saving...' : 'Connect & Save'}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              ))}
          </div>
        </div>

        {/* Fixed Footer */}
        <div className="shrink-0 flex items-center justify-end px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
