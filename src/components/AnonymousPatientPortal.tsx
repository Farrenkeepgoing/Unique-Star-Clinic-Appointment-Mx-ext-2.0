import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Therapist, Appointment, CaseType } from '../types';
import {
  computeTherapistSlotsForDate,
  formatTimeDisplay,
  checkDailyCapacity,
  isMondayClosed,
  isDateInPast,
  isDateTimeInPast,
  getClinicCurrentDate,
} from '../utils/slots';
import {
  saveAppointment,
  savePatient,
  addToWaitingList,
  getPatients,
  findConflictingAppointment,
  replaceTherapistsFromCloud,
  getPatientBrowserHistory,
  savePatientBrowserHistory,
  PatientBrowserHistoryEntry,
} from '../utils/storage';
import { getAccessToken } from '../utils/googleAuth';
import {
  getStoredSpreadsheetId,
  checkSlotOccupiedInGoogleSheet,
  fetchGoogleSheetOccupiedSlots,
  getMonthTabFromDate,
} from '../utils/googleSheetsSync';
import {
  subscribePublicResidents,
  subscribePublicLiveSlots,
  submitPortalBookingRequestToFirestore,
  PublicLiveSlotHold,
} from '../utils/firestorePortalSync';
import {
  Calendar as CalendarIcon,
  Clock,
  CheckCircle,
  AlertCircle,
  User,
  AlertTriangle,
} from 'lucide-react';

interface AnonymousPatientPortalProps {
  therapists: Therapist[];
  appointments: Appointment[];
  onBookingComplete: (newAppointment: Appointment) => void;
}

function addDaysToYmd(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

function formatQuickDateLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export const AnonymousPatientPortal: React.FC<AnonymousPatientPortalProps> = ({
  therapists,
  appointments,
  onBookingComplete,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>(getClinicCurrentDate);
  const [selectedCaseType, setSelectedCaseType] = useState<CaseType>('recurring_case');
  const [selectedTherapistId, setSelectedTherapistId] = useState<string>('all');

  // Real-time cloud data (2-app live synchronization via Firestore)
  const [cloudTherapists, setCloudTherapists] = useState<Therapist[] | null>(null);
  const [cloudLiveSlots, setCloudLiveSlots] = useState<PublicLiveSlotHold[]>([]);

  // Same-browser saved history of patient's name & contact no
  const [browserHistory, setBrowserHistory] = useState<PatientBrowserHistoryEntry[]>(
    getPatientBrowserHistory
  );

  // Google Sheet Timetable Occupancy (Read-Only)
  const [sheetOccupiedKeys, setSheetOccupiedKeys] = useState<Set<string>>(new Set());
  const [isLoadingSheetOccupancy, setIsLoadingSheetOccupancy] = useState(false);

  // "Slot is Occupied" popup modal state (Rule: pop out a messages of “slot is occupied” and unable to double booked)
  const [occupiedSlotModal, setOccupiedSlotModal] = useState<{
    therapistName: string;
    time: string;
    date: string;
    occupantName?: string;
    note?: string;
  } | null>(null);

  // Slot booking modal/drawer state
  const [bookingSlot, setBookingSlot] = useState<{
    therapist: Therapist;
    time: string;
    endTime: string;
    duration: number;
  } | null>(null);

  // Patient inputs: ONLY keep name and contact number as requested
  const [patientName, setPatientName] = useState('');
  const [patientPhone, setPatientPhone] = useState('');
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [isSubmittingProposal, setIsSubmittingProposal] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  // Waiting list modal state (when day has >= 20 patients)
  const [isWaitingListModalOpen, setIsWaitingListModalOpen] = useState(false);
  const [waitingName, setWaitingName] = useState('');
  const [waitingPhone, setWaitingPhone] = useState('');
  const [waitingEmail, setWaitingEmail] = useState('');
  const [waitingTimePref, setWaitingTimePref] = useState<'morning' | 'afternoon' | 'evening' | 'any'>('any');
  const [waitingTherapistId, setWaitingTherapistId] = useState<string>('all');
  const [waitingNotes, setWaitingNotes] = useState('');
  const [waitingSubmitted, setWaitingSubmitted] = useState(false);
  const [openSessionInfo, setOpenSessionInfo] = useState<CaseType | null>(null);
  const [activeFieldDropdown, setActiveFieldDropdown] = useState<'name' | 'phone' | null>(null);

  const sessionControlsRef = useRef<HTMLDivElement | null>(null);
  const nameDropdownContainerRef = useRef<HTMLDivElement | null>(null);
  const phoneDropdownContainerRef = useRef<HTMLDivElement | null>(null);

  // Session duration based on case type (Rule: 30m recurring, 1h new)
  const sessionDuration = selectedCaseType === 'new_case' ? 60 : 30;

  // Subscribe to real-time Therapist updates & Live Occupied Slots from Firestore
  useEffect(() => {
    const unsubResidents = subscribePublicResidents(
      (syncedTherapists) => {
        setCloudTherapists(syncedTherapists);
        replaceTherapistsFromCloud(syncedTherapists);
      },
      (err) => {
        console.warn('Public residents live sync warning:', err.message);
      },
      therapists
    );

    const unsubSlots = subscribePublicLiveSlots(
      (slots) => {
        setCloudLiveSlots(slots);
      },
      (err) => {
        console.warn('Public live slots sync warning:', err.message);
      }
    );

    return () => {
      unsubResidents();
      unsubSlots();
    };
  }, []);

  // Keep browser history synchronized across tabs in the same browser
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === 'kuraclinic_patient_browser_history_v1') {
        setBrowserHistory(getPatientBrowserHistory());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Close session info popover or active field dropdown when tapping outside
  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;

      if (
        openSessionInfo &&
        sessionControlsRef.current &&
        !sessionControlsRef.current.contains(target)
      ) {
        setOpenSessionInfo(null);
      }

      if (activeFieldDropdown === 'name') {
        if (
          nameDropdownContainerRef.current &&
          !nameDropdownContainerRef.current.contains(target)
        ) {
          setActiveFieldDropdown(null);
        }
      } else if (activeFieldDropdown === 'phone') {
        if (
          phoneDropdownContainerRef.current &&
          !phoneDropdownContainerRef.current.contains(target)
        ) {
          setActiveFieldDropdown(null);
        }
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [openSessionInfo, activeFieldDropdown]);

  // Independent deduplicated history lists ordered most-recently-saved first
  const savedNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const entry of browserHistory) {
      const trimmed = entry.fullName.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(trimmed);
      }
    }
    return list;
  }, [browserHistory]);

  const savedPhones = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const entry of browserHistory) {
      const trimmed = entry.contactNo.trim();
      if (!trimmed) continue;
      const digits = trimmed.replace(/[^0-9]/g, '');
      const key = digits || trimmed;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(trimmed);
      }
    }
    return list;
  }, [browserHistory]);

  const activeTherapists = useMemo(() => {
    return cloudTherapists && cloudTherapists.length > 0 ? cloudTherapists : therapists;
  }, [cloudTherapists, therapists]);

  // Merge cloud live slot holds with local browser appointments (without patient PII)
  const effectiveAppointments = useMemo<Appointment[]>(() => {
    const map = new Map<string, Appointment>();
    appointments.forEach((apt) => {
      map.set(apt.id, apt);
    });
    cloudLiveSlots.forEach((hold) => {
      if (!map.has(hold.id)) {
        map.set(hold.id, {
          id: hold.id,
          patientId: 'cloud-held',
          therapistId: hold.therapistId,
          date: hold.date,
          startTime: hold.startTime,
          endTime: hold.endTime,
          durationMinutes: hold.durationMinutes,
          caseType: hold.caseType,
          sessionType:
            hold.caseType === 'new_case'
              ? 'New Case Clinical Assessment (1 Hour)'
              : 'Recurring Therapy Session (30 Mins)',
          status: hold.status,
          bookedByRole: 'admin',
          bookedByStaffName: 'Clinic',
          reminderSent: false,
          calendarSynced: false,
          statusHistory: [],
          createdAt: '',
        });
      }
    });
    return Array.from(map.values());
  }, [appointments, cloudLiveSlots]);

  // Read Google Sheet timetable availability (Option B: External portal can read google sheet only)
  useEffect(() => {
    let isCurrent = true;
    const loadSheetOccupancy = async () => {
      const targetSheetId = getStoredSpreadsheetId();
      if (!targetSheetId) return;

      setIsLoadingSheetOccupancy(true);
      try {
        const token = await getAccessToken();
        if (token && isCurrent) {
          const monthTab = getMonthTabFromDate(selectedDate);
          const occupied = await fetchGoogleSheetOccupiedSlots(token, targetSheetId, activeTherapists, monthTab);
          if (isCurrent) {
            setSheetOccupiedKeys(occupied);
          }
        }
      } catch (err) {
        console.warn('Could not read Google Sheet timetable:', err);
      } finally {
        if (isCurrent) setIsLoadingSheetOccupancy(false);
      }
    };

    loadSheetOccupancy();
    return () => {
      isCurrent = false;
    };
  }, [selectedDate, activeTherapists]);

  // Capacity check
  const capacity = useMemo(() => {
    return checkDailyCapacity(selectedDate, effectiveAppointments);
  }, [selectedDate, effectiveAppointments]);

  const isMonday = useMemo(() => isMondayClosed(selectedDate), [selectedDate]);

  // Compute availability for each therapist
  const therapistSlotData = useMemo(() => {
    return activeTherapists.map((therapist) => {
      const result = computeTherapistSlotsForDate(
        therapist,
        selectedDate,
        effectiveAppointments,
        sessionDuration
      );
      return {
        therapist,
        ...result,
      };
    });
  }, [activeTherapists, selectedDate, effectiveAppointments, sessionDuration]);

  const displayedTherapists = useMemo(() => {
    if (selectedTherapistId === 'all') return therapistSlotData;
    return therapistSlotData.filter((t) => t.therapist.id === selectedTherapistId);
  }, [therapistSlotData, selectedTherapistId]);

  // Total available slots across all practitioners on this date (accounting for both local appointments and sheet occupancy)
  const allDoctorsOpenSlots = useMemo(() => {
    return therapistSlotData.reduce((acc, t) => {
      const availableCount = (t.slots || []).filter((s) => {
        if (s.isLunchBreak || !s.isAvailable) return false;
        const sheetKey = `${selectedDate}_${s.time}_${t.therapist.id}`;
        return !sheetOccupiedKeys.has(sheetKey);
      }).length;
      return acc + availableCount;
    }, 0);
  }, [therapistSlotData, selectedDate, sheetOccupiedKeys]);

  const allDoctorsFullyBooked = activeTherapists.length > 0 && allDoctorsOpenSlots === 0;
  const shouldShowWaitingList = !isMonday && (capacity.isAtCapacity || allDoctorsFullyBooked);

  const hasCloudSlotConflict = (
    therapistId: string,
    date: string,
    startTime: string,
    endTime: string
  ): boolean => {
    const toMin = (t: string) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + m;
    };
    const reqStart = toMin(startTime);
    const reqEnd = toMin(endTime);
    return effectiveAppointments.some((apt) => {
      if (apt.status === 'cancelled') return false;
      if (apt.therapistId !== therapistId || apt.date !== date) return false;
      return Math.max(reqStart, toMin(apt.startTime)) < Math.min(reqEnd, toMin(apt.endTime));
    });
  };

  /**
   * Slot click handler: If slot is occupied in Google Sheet or reserved,
   * pop out a message of "Slot is occupied" and prevent double booking.
   */
  const handleSlotClick = async (therapist: Therapist, slot: { time: string; endTime: string; isAvailable: boolean; isLunchBreak?: boolean }) => {
    if (slot.isLunchBreak) return;

    const sheetKey = `${selectedDate}_${slot.time}_${therapist.id}`;
    const isOccupiedInSheet = sheetOccupiedKeys.has(sheetKey);
    const localConflict = findConflictingAppointment(therapist.id, selectedDate, slot.time, slot.endTime);
    const cloudConflict = hasCloudSlotConflict(therapist.id, selectedDate, slot.time, slot.endTime);

    // Rule: if slot occupied in sheet (or already reserved), pop out a message of "slot is occupied" and unable to double booked
    if (!slot.isAvailable || isOccupiedInSheet || Boolean(localConflict) || cloudConflict) {
      setOccupiedSlotModal({
        therapistName: therapist.name,
        time: slot.time,
        date: selectedDate,
      });
      return;
    }

    // Real-time verification with Google Sheet timetable before opening proposal modal
    const targetSheetId = getStoredSpreadsheetId();
    if (targetSheetId) {
      try {
        const token = await getAccessToken();
        const check = await checkSlotOccupiedInGoogleSheet(
          token,
          targetSheetId,
          selectedDate,
          slot.time,
          therapist
        );
        if (check.isOccupied) {
          setOccupiedSlotModal({
            therapistName: therapist.name,
            time: slot.time,
            date: selectedDate,
            occupantName: check.occupantName,
          });
          return;
        }
      } catch (err) {
        console.warn('Real-time sheet check failed:', err);
      }
    }

    // Always pre-fill with most recently saved name and contact number from same browser
    const latestHistory = getPatientBrowserHistory();
    setBrowserHistory(latestHistory);
    setPatientName(latestHistory[0]?.fullName || '');
    setPatientPhone(latestHistory[0]?.contactNo || '');
    setActiveFieldDropdown(null);
    setBookingError(null);

    // Slot is empty -> propose appointment
    setBookingSlot({
      therapist,
      time: slot.time,
      endTime: slot.endTime,
      duration: sessionDuration,
    });
  };

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBookingError(null);

    if (!bookingSlot) return;

    // Rule: only keep name and contact number
    if (!patientName.trim() || !patientPhone.trim()) {
      setBookingError('Please enter your full name and contact number.');
      return;
    }

    // Rule: "In all tab, unable to add appointments on the date and time passed."
    if (isDateInPast(selectedDate) || isDateTimeInPast(selectedDate, bookingSlot.time)) {
      setBookingError('Unable to add appointments on a date and time that has already passed.');
      return;
    }

    // Enforce single proposal/booking per time block under the same practitioner
    const localConflict = findConflictingAppointment(
      bookingSlot.therapist.id,
      selectedDate,
      bookingSlot.time,
      bookingSlot.endTime
    );
    const cloudConflict = hasCloudSlotConflict(
      bookingSlot.therapist.id,
      selectedDate,
      bookingSlot.time,
      bookingSlot.endTime
    );
    if (localConflict || cloudConflict) {
      setBookingSlot(null);
      setOccupiedSlotModal({
        therapistName: bookingSlot.therapist.name,
        time: bookingSlot.time,
        date: selectedDate,
      });
      return;
    }

    // Re-verify capacity
    const currentCap = checkDailyCapacity(selectedDate, effectiveAppointments);
    if (currentCap.isAtCapacity) {
      setBookingError('This date has reached the daily limit of 20 patients. Please join our waiting list below.');
      return;
    }

    setIsSubmittingProposal(true);

    try {
      // Option B Requirement: External portal only reads Google Sheet.
      // Verify slot is still empty in the Google Sheet before proposing.
      const targetSheetId = getStoredSpreadsheetId();
      if (targetSheetId) {
        const token = await getAccessToken();
        const check = await checkSlotOccupiedInGoogleSheet(
          token,
          targetSheetId,
          selectedDate,
          bookingSlot.time,
          bookingSlot.therapist
        );

        if (check.isOccupied) {
          // Rule: pop out a messages of “slot is occupied” and unable to double booked
          setBookingSlot(null);
          setOccupiedSlotModal({
            therapistName: bookingSlot.therapist.name,
            time: bookingSlot.time,
            date: selectedDate,
            occupantName: check.occupantName,
          });
          setIsSubmittingProposal(false);
          return;
        }
      }

      // Save or link patient profile (never merge distinct people with the same name but different contact numbers)
      const existingPatients = getPatients();
      const cleanName = patientName.trim().toLowerCase();
      const cleanPhone = patientPhone.trim().replace(/[^0-9]/g, '');
      let targetPatient = existingPatients.find((p) => {
        const existingPhone = p.contactNo.replace(/[^0-9]/g, '');
        const existingName = p.fullName.trim().toLowerCase();
        if (cleanPhone.length > 0 && existingPhone.length > 0) {
          return existingPhone === cleanPhone && existingName === cleanName;
        }
        return existingName === cleanName;
      });

      if (!targetPatient) {
        targetPatient = savePatient({
          fullName: patientName.trim(),
          contactNo: patientPhone.trim(),
          email: `${patientName.trim().toLowerCase().replace(/[^a-z0-9]/g, '') || 'patient'}@patient.local`,
          dateOfBirth: '',
          gender: 'Other',
          address: '',
          emergencyContact: {
            name: 'Contact on File',
            phone: patientPhone.trim(),
            relationship: 'Emergency Contact',
          },
          medicalNotes: 'Self-scheduled online booking proposal.',
          therapyFocus: selectedCaseType === 'new_case' ? 'New Patient Clinical Evaluation' : 'Recurring Physical Therapy',
          avatarColor: '#0d9488',
        });
      }

      const sessionLabel =
        selectedCaseType === 'new_case'
          ? 'New Case Clinical Assessment (1 Hour)'
          : 'Recurring Therapy Session (30 Mins)';

      // RULE: Slot can be booked by admin and resident worker only.
      // If patient portal would like to book the slot, the confirmation notification should send to admin.
      // Slot only being confirmed if admin agree. Only slot being booked by admin and resident worker can be updated to google sheet.
      const newApt = saveAppointment({
        patientId: targetPatient.id,
        therapistId: bookingSlot.therapist.id,
        date: selectedDate,
        startTime: bookingSlot.time,
        endTime: bookingSlot.endTime,
        durationMinutes: bookingSlot.duration,
        caseType: selectedCaseType,
        sessionType: sessionLabel,
        status: 'pending_approval',
        adminApproved: false,
        bookedByRole: 'anonymous_patient',
        bookedByStaffName: 'Patient Portal',
        reminderSent: false,
        calendarSynced: false,
      });

      // Push booking request to Firestore so separate Admin Portal app receives it in real time
      try {
        await submitPortalBookingRequestToFirestore({
          id: newApt.id,
          patientName: patientName.trim(),
          contactNo: patientPhone.trim(),
          therapistId: bookingSlot.therapist.id,
          date: selectedDate,
          startTime: bookingSlot.time,
          endTime: bookingSlot.endTime,
          durationMinutes: bookingSlot.duration,
          caseType: selectedCaseType,
        });
      } catch (cloudErr) {
        console.warn('Cloud booking request sync warning:', cloudErr);
      }

      // Save entered name and contact number in same-browser history for future bookings
      const updatedHistory = savePatientBrowserHistory(patientName.trim(), patientPhone.trim());
      setBrowserHistory(updatedHistory);

      // User instruction: "After send proposed date and time cancel the pop out message."
      // Cancel the pop-out message completely, close drawer, clear form, and set inline banner notice.
      onBookingComplete(newApt);
      const proposedTime = formatTimeDisplay(bookingSlot.time);
      const proposedDate = selectedDate;
      const docName = bookingSlot.therapist.name;
      setBookingSlot(null);
      setActiveFieldDropdown(null);
      setPatientName('');
      setPatientPhone('');
      setSubmittedNotice(`Proposed appointment for ${proposedDate} at ${proposedTime} with ${docName} sent to admin.`);
      setTimeout(() => setSubmittedNotice(null), 5000);
    } catch (err: any) {
      setBookingError(err.message || 'Failed to submit appointment request.');
    } finally {
      setIsSubmittingProposal(false);
    }
  };

  const handleWaitingListSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!waitingName.trim() || !waitingPhone.trim()) return;

    addToWaitingList({
      patientName: waitingName.trim(),
      contactNo: waitingPhone.trim(),
      email:
        waitingEmail.trim() ||
        `${waitingName.trim().toLowerCase().replace(/[^a-z0-9]/g, '') || 'patient'}@patient.local`,
      preferredTherapistId: waitingTherapistId !== 'all' ? waitingTherapistId : undefined,
      date: selectedDate,
      caseType: selectedCaseType,
      preferredTimeWindow: waitingTimePref,
      notes: waitingNotes.trim() || undefined,
    });

    setWaitingSubmitted(true);
    setTimeout(() => {
      setIsWaitingListModalOpen(false);
      setWaitingSubmitted(false);
      setWaitingName('');
      setWaitingPhone('');
      setWaitingEmail('');
      setWaitingTimePref('any');
      setWaitingTherapistId('all');
      setWaitingNotes('');
    }, 2500);
  };

  return (
    <div className="space-y-6">
      {/* Combined Header & Booking Parameters Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-2xs space-y-4 w-full min-w-0">
        <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
          Schedule Your Physical Therapy Session
        </h1>

        {/* Row 1: 1. Choose Appointment Date & 2. Filter Practitioner (Stacked on mobile, side by side on sm+) */}
        <div className="flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-6 pt-0.5 w-full min-w-0">
          <div className="w-full min-w-0 sm:w-[220px] shrink-0">
            <label className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
              <CalendarIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">1. Choose Appointment Date</span>
            </label>
            <input
              type="date"
              min={getClinicCurrentDate()}
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setBookingSlot(null);
              }}
              className="w-[210px] max-w-full h-[36px] text-xs sm:text-sm font-mono px-3 sm:px-3.5 py-1.5 border border-slate-300 rounded-lg bg-white focus:outline-teal-600"
            />
          </div>

          <div className="w-full min-w-0 sm:w-[266px] shrink-0">
            <label className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">2. Filter Practitioner</span>
            </label>
            <select
              value={selectedTherapistId}
              onChange={(e) => setSelectedTherapistId(e.target.value)}
              className="w-[210px] max-w-full h-[36px] text-xs sm:text-sm px-3 sm:px-3.5 py-1.5 border border-slate-300 rounded-lg bg-white focus:outline-teal-600"
            >
              <option value="all">All Practitioners (Any available)</option>
              {activeTherapists.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.specialization.split('&')[0]})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Row 2: 3. Session (Label on own line on mobile, New Case & Recurring Case side-by-side below) */}
        <div ref={sessionControlsRef} className="flex flex-wrap items-center gap-2 sm:gap-2.5 pt-0.5 w-full min-w-0">
          <div className="basis-full sm:basis-auto flex items-center gap-1.5 text-xs font-semibold text-slate-700 sm:mr-1">
            <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>3. Session</span>
          </div>

          {/* New Case Button */}
          <div className="relative flex-1 min-w-0 sm:flex-none">
            <button
              type="button"
              onClick={() => {
                setSelectedCaseType('new_case');
                setBookingSlot(null);
              }}
              className={`w-full sm:w-[166px] px-2.5 sm:px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-1.5 sm:gap-2 transition-all ${
                selectedCaseType === 'new_case'
                  ? 'border-2 border-teal-600 bg-white text-slate-900 shadow-2xs'
                  : 'border border-slate-200 bg-white hover:border-slate-300 text-slate-700'
              }`}
            >
              <span className="whitespace-nowrap truncate">New Case</span>
              <span
                role="button"
                tabIndex={0}
                title="1 Hour (60m) · Initial evaluation"
                aria-label="New Case session details"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenSessionInfo((prev) => (prev === 'new_case' ? null : 'new_case'));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpenSessionInfo((prev) => (prev === 'new_case' ? null : 'new_case'));
                  }
                }}
                className="w-5 h-5 rounded-full bg-slate-100 hover:bg-teal-50 text-slate-500 hover:text-teal-700 flex items-center justify-center italic font-serif text-[11px] font-semibold transition-colors shrink-0"
              >
                i
              </span>
            </button>
            {openSessionInfo === 'new_case' && (
              <div className="absolute left-0 top-full mt-1.5 z-20 w-48 sm:w-52 p-2.5 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg">
                <p className="font-semibold">1 Hour (60m)</p>
                <p className="text-slate-300 mt-0.5">Initial evaluation</p>
              </div>
            )}
          </div>

          {/* Recurring Case Button */}
          <div className="relative flex-1 min-w-0 sm:flex-none">
            <button
              type="button"
              onClick={() => {
                setSelectedCaseType('recurring_case');
                setBookingSlot(null);
              }}
              className={`w-full sm:w-[166px] px-2.5 sm:px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-1.5 sm:gap-2 transition-all ${
                selectedCaseType === 'recurring_case'
                  ? 'border-2 border-teal-600 bg-white text-slate-900 shadow-2xs'
                  : 'border border-slate-200 bg-white hover:border-slate-300 text-slate-700'
              }`}
            >
              <span className="whitespace-nowrap truncate">Recurring Case</span>
              <span
                role="button"
                tabIndex={0}
                title="30 Minutes · Follow-up treatment"
                aria-label="Recurring Case session details"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenSessionInfo((prev) => (prev === 'recurring_case' ? null : 'recurring_case'));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpenSessionInfo((prev) => (prev === 'recurring_case' ? null : 'recurring_case'));
                  }
                }}
                className="w-5 h-5 rounded-full bg-slate-100 hover:bg-teal-50 text-slate-500 hover:text-teal-700 flex items-center justify-center italic font-serif text-[11px] font-semibold transition-colors shrink-0"
              >
                i
              </span>
            </button>
            {openSessionInfo === 'recurring_case' && (
              <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1.5 z-20 w-48 sm:w-52 p-2.5 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg">
                <p className="font-semibold">30 Minutes</p>
                <p className="text-slate-300 mt-0.5">Follow-up treatment</p>
              </div>
            )}
          </div>
        </div>

        {/* Capacity / Status Banner (kept at bottom of combined card) */}
        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            <span className="text-slate-600">
              Clinic Load:
            </span>
            <span
              className={`font-mono font-bold px-2 py-0.5 rounded border ${
                capacity.isAtCapacity || (!isMonday && allDoctorsFullyBooked)
                  ? 'bg-rose-50 text-rose-800 border-rose-300'
                  : 'bg-slate-100 text-slate-800 border-slate-200'
              }`}
            >
              {capacity.count} / {capacity.max} Patients Booked
            </span>
          </div>
        </div>
      </div>

      {/* Inline Submission Feedback Notice (No intrusive pop out) */}
      {submittedNotice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-950 text-xs flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold">{submittedNotice}</span>
          </div>
          <button
            onClick={() => setSubmittedNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 font-bold p-1"
          >
            ✕
          </button>
        </div>
      )}

      {/* Monday Closed Alert */}
      {isMonday && (
        <div className="p-5 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 space-y-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            <h3 className="font-bold text-sm">Clinic is Closed on Mondays</h3>
          </div>
          <p className="text-xs text-rose-800">
            Unique star clinics operates 6 days a week (Tuesday through Sunday from 9:00 AM to 9:00 PM). Monday is our clinical maintenance and staff development day.
            Please pick Tuesday or another date to reserve a slot.
          </p>
          <button
            onClick={() => {
              const nextOpen = addDaysToYmd(selectedDate, 1);
              setSelectedDate(nextOpen);
              setBookingSlot(null);
            }}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-2xs"
          >
            Switch to Next Open Day ({formatQuickDateLabel(addDaysToYmd(selectedDate, 1))})
          </button>
        </div>
      )}

      {/* Daily 20-Patient Cap Exceeded OR All Available Doctors Fully Booked -> Waiting List Trigger */}
      {shouldShowWaitingList && (
        <div className="p-5 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 space-y-3 shadow-2xs">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs text-amber-800 leading-relaxed">
                {capacity.isAtCapacity ? (
                  <>
                    Daily limit of 20 patients reached for <strong>{selectedDate}</strong>. Join the{' '}
                    <strong>Priority Waiting List</strong> / select another date.
                  </>
                ) : (
                  <>
                    All available doctors are fully booked for <strong>{selectedDate}</strong>. Join the{' '}
                    <strong>Priority Waiting List</strong> / select another date.
                  </>
                )}
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              onClick={() => {
                setWaitingTherapistId(selectedTherapistId || 'all');
                setIsWaitingListModalOpen(true);
              }}
              className="px-4 py-2 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg shadow-xs transition-colors flex items-center gap-1.5"
            >
              <span>Join Waiting List for {selectedDate}</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Available Slots Matrix */}
      {!isMonday && (
        <div className="space-y-6">
          {displayedTherapists.map(({ therapist, isWorkingDay, slots, daySummary }) => (
            <div
              key={therapist.id}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs"
            >
              {/* Practitioner Header */}
              <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src={therapist.avatarUrl}
                    alt={therapist.name}
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                  />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">{therapist.name}</h3>
                    <p className="text-xs text-slate-500">
                      {therapist.specialization} · {therapist.roomNumber}
                    </p>
                  </div>
                </div>

                <div className="flex items-center max-w-full">
                  <span
                    className={`text-[11px] px-2.5 py-1 rounded border font-medium max-w-full sm:whitespace-nowrap ${
                      isWorkingDay
                        ? 'text-teal-800 bg-teal-50 border-teal-200'
                        : 'text-slate-600 bg-slate-100 border-slate-200'
                    }`}
                  >
                    {isWorkingDay ? daySummary.workingHoursText : therapist.scheduleDescription}
                  </span>
                </div>
              </div>

              {/* Slot Buttons Grid */}
              <div className="p-4">
                {slots.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    No slots available
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                    {slots.map((slot) => {
                      if (slot.isLunchBreak) {
                        return (
                          <div
                            key={slot.time}
                            className="p-2 text-center rounded border border-dashed border-slate-200 bg-slate-100/60 text-slate-400 text-[11px]"
                            title="Staff Clinical Break"
                          >
                            <span className="font-mono">{formatTimeDisplay(slot.time)}</span>
                            <span className="block text-[9px]">Break</span>
                          </div>
                        );
                      }

                      const sheetKey = `${selectedDate}_${slot.time}_${therapist.id}`;
                      const isSheetOccupied = sheetOccupiedKeys.has(sheetKey);
                      const isOccupied = !slot.isAvailable || isSheetOccupied;

                      if (isOccupied) {
                        return (
                          <button
                            type="button"
                            key={slot.time}
                            onClick={() => handleSlotClick(therapist, slot)}
                            className="p-2 text-center rounded border border-slate-200 bg-slate-100 hover:bg-rose-50 text-slate-400 hover:text-rose-700 hover:border-rose-300 text-[11px] transition-colors group cursor-pointer"
                            title="This slot is occupied. Click to see details."
                          >
                            <span className="font-mono line-through block">{formatTimeDisplay(slot.time)}</span>
                            <span className="block text-[9px] uppercase font-semibold text-slate-400 group-hover:text-rose-600">
                              {isSheetOccupied ? 'Occupied' : 'Reserved'}
                            </span>
                          </button>
                        );
                      }

                      const isSelected =
                        bookingSlot?.therapist.id === therapist.id && bookingSlot?.time === slot.time;

                      return (
                        <button
                          type="button"
                          key={slot.time}
                          onClick={() => handleSlotClick(therapist, slot)}
                          className={`p-2 text-center rounded border transition-all text-xs font-medium ${
                            isSelected
                              ? 'bg-teal-700 text-white border-teal-800 ring-2 ring-teal-500 shadow-xs'
                              : 'bg-white hover:bg-emerald-50 text-slate-900 border-emerald-300 hover:border-emerald-500'
                          }`}
                        >
                          <span className="font-mono font-bold">{formatTimeDisplay(slot.time)}</span>
                          <span className={`block text-[10px] ${isSelected ? 'text-teal-100' : 'text-emerald-700'}`}>
                            Available
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* "Slot is Occupied" Pop Out Modal (Detail and badge canceled as requested) */}
      {occupiedSlotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-xs bg-white rounded-xl shadow-2xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-center">
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-full mx-auto flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-slate-900">Slot is Occupied</h3>
            </div>
            <div className="shrink-0 p-4 border-t border-slate-100 bg-slate-50">
              <button
                type="button"
                onClick={() => setOccupiedSlotModal(null)}
                className="w-full px-4 py-2 text-xs font-semibold text-white bg-teal-800 hover:bg-teal-900 rounded-lg shadow-sm transition-colors text-center"
              >
                Choose Another Slot
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Propose Empty Slot Drawer / Modal */}
      {bookingSlot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="relative w-full max-w-md bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50 rounded-t-xl">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Propose Your Appointment
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBookingSlot(null);
                  setActiveFieldDropdown(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleBookingSubmit} className="flex flex-col text-xs">
              <div className="p-5 sm:p-6 space-y-4">
                {bookingError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                    <span>{bookingError}</span>
                  </div>
                )}

                {/* Green Box: ONLY keep practitioner name, date and time only */}
                <div className="p-3 bg-teal-50 border border-teal-200 rounded-lg text-teal-900 space-y-1">
                  <p>
                    <strong>Practitioner:</strong> {bookingSlot.therapist.name}
                  </p>
                  <p>
                    <strong>Date & Time:</strong> {selectedDate} at{' '}
                    <span className="font-mono font-bold">
                      {formatTimeDisplay(bookingSlot.time)} – {formatTimeDisplay(bookingSlot.endTime)}
                    </span>
                  </p>
                </div>

                {/* Form Fields: Auto-fill last saved + Independent On-Tap Scrollable Dropdowns */}
                <div ref={nameDropdownContainerRef} className="relative">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Your Full Name *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Jessica Taylor"
                    value={patientName}
                    onFocus={() => {
                      if (savedNames.length > 0) setActiveFieldDropdown('name');
                    }}
                    onClick={() => {
                      if (savedNames.length > 0) setActiveFieldDropdown('name');
                    }}
                    onChange={(e) => setPatientName(e.target.value)}
                    autoComplete="off"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white focus:outline-teal-600"
                    required
                  />
                  {activeFieldDropdown === 'name' && savedNames.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-lg shadow-lg max-h-36 overflow-y-auto py-1">
                      {savedNames.map((nameOption) => (
                        <button
                          key={nameOption}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setPatientName(nameOption);
                            const matchingEntry = browserHistory.find(
                              (entry) =>
                                entry.fullName.trim().toLowerCase() === nameOption.toLowerCase()
                            );
                            if (matchingEntry?.contactNo) {
                              setPatientPhone(matchingEntry.contactNo);
                            }
                            setActiveFieldDropdown(null);
                          }}
                          className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                            patientName.trim().toLowerCase() === nameOption.toLowerCase()
                              ? 'bg-teal-50 text-teal-900 font-semibold'
                              : 'text-slate-700 hover:bg-teal-50 hover:text-teal-900'
                          }`}
                        >
                          {nameOption}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div ref={phoneDropdownContainerRef} className="relative">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Contact Number *
                  </label>
                  <input
                    type="tel"
                    placeholder="+60 12-345 6789"
                    value={patientPhone}
                    onFocus={() => {
                      if (savedPhones.length > 0) setActiveFieldDropdown('phone');
                    }}
                    onClick={() => {
                      if (savedPhones.length > 0) setActiveFieldDropdown('phone');
                    }}
                    onChange={(e) => setPatientPhone(e.target.value)}
                    autoComplete="off"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white focus:outline-teal-600 font-mono"
                    required
                  />
                  {activeFieldDropdown === 'phone' && savedPhones.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-lg shadow-lg max-h-36 overflow-y-auto py-1">
                      {savedPhones.map((phoneOption) => (
                        <button
                          key={phoneOption}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setPatientPhone(phoneOption);
                            setActiveFieldDropdown(null);
                          }}
                          className={`w-full text-left px-3 py-2 text-xs font-mono transition-colors cursor-pointer ${
                            patientPhone.trim() === phoneOption
                              ? 'bg-teal-50 text-teal-900 font-semibold'
                              : 'text-slate-700 hover:bg-teal-50 hover:text-teal-900'
                          }`}
                        >
                          {phoneOption}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50 rounded-b-xl">
                <button
                  type="button"
                  onClick={() => {
                    setBookingSlot(null);
                    setActiveFieldDropdown(null);
                  }}
                  className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                  disabled={isSubmittingProposal}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingProposal}
                  className="px-5 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg shadow-sm"
                >
                  {isSubmittingProposal ? 'Sending...' : 'Send'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Waiting List Modal */}
      {isWaitingListModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-lg bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-amber-50/80">
              <div>
                <h3 className="text-base font-bold text-amber-950">Join Priority Waiting List</h3>
                <p className="text-xs text-amber-800">
                  For {selectedDate} ({capacity.isAtCapacity ? 'Capacity of 20 Reached' : 'All Available Doctors Fully Booked'})
                </p>
              </div>
              <button
                onClick={() => setIsWaitingListModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            {waitingSubmitted ? (
              <div className="flex-1 overflow-y-auto p-8 text-center space-y-3">
                <CheckCircle className="w-10 h-10 text-emerald-600 mx-auto" />
                <h4 className="font-bold text-sm text-slate-900">Added to Priority Waiting List!</h4>
                <p className="text-xs text-slate-600 max-w-sm mx-auto">
                  Our staff will contact you immediately if any appointments is cancelled.
                </p>
              </div>
            ) : (
              <form onSubmit={handleWaitingListSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden text-xs">
                <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Preferred Time Window</label>
                      <select
                        value={waitingTimePref}
                        onChange={(e) => setWaitingTimePref(e.target.value as any)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="any">Any Time (09:00 - 21:00)</option>
                        <option value="morning">Morning (09:00 - 13:00)</option>
                        <option value="afternoon">Afternoon (14:00 - 17:00)</option>
                        <option value="evening">Evening (17:00 - 21:00)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Preferred Practitioner</label>
                      <select
                        value={waitingTherapistId}
                        onChange={(e) => setWaitingTherapistId(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="all">Any Available</option>
                        {activeTherapists.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Your Full Name *</label>
                    <input
                      type="text"
                      value={waitingName}
                      onChange={(e) => setWaitingName(e.target.value)}
                      placeholder="e.g. Liam O’Connor"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      required
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Contact Phone *</label>
                    <input
                      type="tel"
                      value={waitingPhone}
                      onChange={(e) => setWaitingPhone(e.target.value)}
                      placeholder="+60 12-345 6789"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      required
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Notes / Injury Context</label>
                    <input
                      type="text"
                      value={waitingNotes}
                      onChange={(e) => setWaitingNotes(e.target.value)}
                      placeholder="e.g. Acute shoulder pain, available on 1-hour notice"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>

                <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                  <button
                    type="button"
                    onClick={() => setIsWaitingListModalOpen(false)}
                    className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg shadow-sm"
                  >
                    Submit to Waiting List
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
