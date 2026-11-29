import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Appointment, Patient, Therapist, CaseType, WaitingListEntry } from '../types';
import {
  formatTimeDisplay,
  formatDateDDMMYYYY,
  timeToMinutes,
  minutesToTime,
  computeTherapistSlotsForDate,
  checkDailyCapacity,
  isDateInPast,
  isDateTimeInPast,
  getClinicCurrentDate,
  getMalaysiaCurrentDateTime,
  formatWaitingTimeWindow,
  getEffectiveScheduleByDay,
  isMondayClosed,
} from '../utils/slots';
import {
  registerDDayPatientCheckIn,
  undoDDayPatientCheckIn,
  recordWhatsAppReminderSent,
  rescheduleAppointment,
  approveAndConfirmPatientBooking,
  declinePatientBooking,
  proposeAlternativePatientSlot,
  findConflictingAppointment,
  updateWaitingListStatus,
  saveAppointment,
  savePatient,
  getPatients,
  needsAppointmentSheetSync,
  isTerminalOutcomeStatus,
} from '../utils/storage';
import {
  build1WeekWhatsAppMessage,
  build1DayWhatsAppMessage,
  buildRescheduleAssistanceMessage,
  buildSlotConfirmationWhatsAppMessage,
  buildSuggestAlternativeSlotWhatsAppMessage,
  buildWhatsAppWebUrl,
} from '../utils/whatsappReminders';
import { getCachedAccessToken } from '../utils/googleAuth';
import {
  getStoredSpreadsheetId,
  syncAppointmentToGoogleSheet,
  checkSlotOccupiedInGoogleSheet,
} from '../utils/googleSheetsSync';
import { updatePortalRequestInFirestore } from '../utils/firestorePortalSync';
import {
  Calendar,
  Clock,
  User,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  ChevronUp,
  ChevronDown,
  Send,
  MessageSquare,
  Copy,
  ExternalLink,
  RefreshCw,
  X,
  Check,
  DoorOpen,
  Calculator,
  CalendarPlus,
  ArrowRight,
  Info,
  Bell,
  CloudOff,
  Plus,
} from 'lucide-react';

interface AppointmentsListProps {
  appointments: Appointment[];
  patients: Patient[];
  therapists: Therapist[];
  waitingList?: WaitingListEntry[];
  onSelectAppointment: (appointment: Appointment) => void;
  onOpenBooking: () => void;
  onRefresh?: () => void;
  isGoogleSheetsConnected?: boolean;
}

// Helper to add days to a YYYY-MM-DD string
function addDaysToDate(dateStr: string, days: number): string {
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    date.setDate(date.getDate() + days);
    const ny = date.getFullYear();
    const nm = String(date.getMonth() + 1).padStart(2, '0');
    const nd = String(date.getDate()).padStart(2, '0');
    return `${ny}-${nm}-${nd}`;
  } catch {
    return dateStr;
  }
}

// Helper to format date with day name: "Oct 26, 2026 (Mon)"
function formatFriendlyDate(dateStr: string): string {
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      weekday: 'short',
    });
  } catch {
    return dateStr;
  }
}

function formatLateDuration(lateMinutes: number): string {
  if (lateMinutes < 60) {
    return `${lateMinutes}m late`;
  }
  const hrs = Math.floor(lateMinutes / 60);
  const mins = lateMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m late` : `${hrs}h late`;
}

export const AppointmentsList: React.FC<AppointmentsListProps> = ({
  appointments,
  patients,
  therapists,
  waitingList = [],
  onSelectAppointment,
  onOpenBooking,
  onRefresh,
  isGoogleSheetsConnected,
}) => {
  // D-Day date: Always follows the date today as default
  const [dDayDate, setDDayDate] = useState<string>(getClinicCurrentDate);
  const [mytNow, setMytNow] = useState(() => getMalaysiaCurrentDateTime());

  useEffect(() => {
    const timer = setInterval(() => {
      setMytNow(getMalaysiaCurrentDateTime());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Patient portal booking requests approval state
  const [processingApprovalId, setProcessingApprovalId] = useState<string | null>(null);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);
  const [activeNotificationTab, setActiveNotificationTab] = useState<'portal' | 'waiting' | null>(null);
  const [promotingWaitingEntry, setPromotingWaitingEntry] = useState<WaitingListEntry | null>(null);
  const [reschedulingWaitingEntry, setReschedulingWaitingEntry] = useState<WaitingListEntry | null>(null);
  const [promoSlotTime, setPromoSlotTime] = useState<string>('18:00');
  const [promoTherapistId, setPromoTherapistId] = useState<string>('');
  const [promoError, setPromoError] = useState<string | null>(null);
  const [sheetConflictOccupant, setSheetConflictOccupant] = useState<string | null>(null);
  const [isSubmittingPromo, setIsSubmittingPromo] = useState(false);
  const [occupiedSlotModal, setOccupiedSlotModal] = useState<{
    therapistName: string;
    date: string;
    time: string;
    occupantName?: string;
    detail?: string;
  } | null>(null);

  // Column 1 Registration modal / inputs state
  const [registeringApt, setRegisteringApt] = useState<Appointment | null>(null);
  const [customCheckInTime, setCustomCheckInTime] = useState('09:15');

  // Column 2 Vertical Sliding Date Filter state (hidden by default until black title box is tapped)
  const [slidingSelectedDate, setSlidingSelectedDate] = useState<string>('all');
  const [isFutureDatesOpen, setIsFutureDatesOpen] = useState<boolean>(false);
  const [page, setPage] = useState(1);
  const pageSize = 8; // Exactly 8 entries per page (> 8 entries show in next page)

  // Column 2 Filter State: "all therapists filter" (room filter cancelled)
  const [filterTherapistId, setFilterTherapistId] = useState<string>('all');

  // Daily reminder queue filter state
  const [dailyReminderFilter, setDailyReminderFilter] = useState<
    'all' | '1w_due' | '1d_due' | 'all_due'
  >('all');


  // Reschedule Pop-out Box State
  const [reschedulingApt, setReschedulingApt] = useState<Appointment | null>(null);
  const [rescheduleNewDate, setRescheduleNewDate] = useState<string>('');
  const [rescheduleNewStartTime, setRescheduleNewStartTime] = useState<string>('');
  const [rescheduleTherapistId, setRescheduleTherapistId] = useState<string>('');
  const [rescheduleReason, setRescheduleReason] = useState<string>('Schedule adjustment request');
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [rescheduleSuccessNotice, setRescheduleSuccessNotice] = useState<string | null>(null);

  // WhatsApp reminder modal state
  const [whatsAppModalData, setWhatsAppModalData] = useState<{
    appointment: Appointment;
    patient: Patient;
    therapist: Therapist;
    type: '1_week' | '1_day' | 'reschedule_inconvenience' | 'slot_confirmed' | 'suggest_reschedule';
    messageText: string;
    waUrl: string;
  } | null>(null);

  const [copiedSuccess, setCopiedSuccess] = useState(false);

  // Vertical sliding date picker ref
  const verticalSlidingRef = useRef<HTMLDivElement>(null);

  const patientMap = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);
  const therapistMap = useMemo(() => new Map(therapists.map((t) => [t.id, t])), [therapists]);


  // Target dates for 1-Week (+7 days) and 1-Day (+1 day) from D-Day
  const target1WDate = useMemo(() => addDaysToDate(dDayDate, 7), [dDayDate]);
  const target1DDate = useMemo(() => addDaysToDate(dDayDate, 1), [dDayDate]);

  // Calculated candidates for 1-Week reminder (+7 days ahead, not yet sent)
  const candidates1W = useMemo(() => {
    return appointments.filter(
      (a) =>
        a.date === target1WDate &&
        a.status !== 'cancelled' &&
        a.status !== 'pending_approval' &&
        !a.whatsappReminder1WeekSent
    );
  }, [appointments, target1WDate]);

  // Calculated candidates for 1-Day reminder (+1 day ahead / tomorrow, not yet sent)
  const candidates1D = useMemo(() => {
    return appointments.filter(
      (a) =>
        a.date === target1DDate &&
        a.status !== 'cancelled' &&
        a.status !== 'pending_approval' &&
        !a.whatsappReminder1DaySent
    );
  }, [appointments, target1DDate]);

  // =========================================================================
  // COLUMN 1: D-DAY APPOINTMENTS (D-Day Confirmation Entries)
  // =========================================================================
  const dDayAppointments = useMemo(() => {
    return appointments
      .filter(
        (apt) =>
          apt.date === dDayDate &&
          apt.status !== 'cancelled' &&
          apt.status !== 'pending_approval'
      )
      .sort((a, b) => {
        const timeDiff = timeToMinutes(a.startTime) - timeToMinutes(b.startTime);
        if (timeDiff !== 0) return timeDiff;
        const therapistDiff = a.therapistId.localeCompare(b.therapistId);
        if (therapistDiff !== 0) return therapistDiff;
        return (a.createdAt || '').localeCompare(b.createdAt || '');
      });
  }, [appointments, dDayDate]);

  // =========================================================================
  // COLUMN 2: SCHEDULED APPOINTMENTS OTHER THAN TODAY
  // Rule: Sequences of sooner till later.
  // Rule: If rescheduled, still remain in the list but swap the line to the last of the day with status of rescheduled.
  // =========================================================================
  const baseOtherThanTodayAppointments = useMemo(() => {
    return appointments
      .filter(
        (apt) =>
          apt.date !== dDayDate &&
          apt.status !== 'cancelled' &&
          apt.status !== 'pending_approval'
      )
      .sort((a, b) => {
        // 1. Sort by date first (sooner till later)
        if (a.date !== b.date) {
          return a.date.localeCompare(b.date);
        }
        // 2. On the same day: if an appointment is rescheduled, swap to the LAST of the day!
        const aIsRescheduled = a.status === 'rescheduled';
        const bIsRescheduled = b.status === 'rescheduled';
        if (aIsRescheduled !== bIsRescheduled) {
          return aIsRescheduled ? 1 : -1; // rescheduled item pushed to the last of the day
        }
        // 3. Otherwise sort by start time, then practitioner, then creation time
        const timeDiff = timeToMinutes(a.startTime) - timeToMinutes(b.startTime);
        if (timeDiff !== 0) return timeDiff;
        const therapistDiff = a.therapistId.localeCompare(b.therapistId);
        if (therapistDiff !== 0) return therapistDiff;
        return (a.createdAt || '').localeCompare(b.createdAt || '');
      });
  }, [appointments, dDayDate]);

  // Unique future dates for the vertical sliding date picker
  const availableFutureDates = useMemo(() => {
    const dates = Array.from(new Set(baseOtherThanTodayAppointments.map((a) => a.date)));
    return dates.sort();
  }, [baseOtherThanTodayAppointments]);

  // Apply filters + daily reminder candidates + vertical sliding date to Column 2
  const filteredFutureAppointments = useMemo(() => {
    return baseOtherThanTodayAppointments.filter((apt) => {
      const therapist = therapistMap.get(apt.therapistId);

      // 0. Daily reminder candidates filter
      if (dailyReminderFilter === '1w_due') {
        if (apt.date !== target1WDate) return false;
      } else if (dailyReminderFilter === '1d_due') {
        if (apt.date !== target1DDate) return false;
      } else if (dailyReminderFilter === 'all_due') {
        const is1WDue = apt.date === target1WDate;
        const is1DDue = apt.date === target1DDate;
        if (!is1WDue && !is1DDue) return false;
      }

      // 1. Vertical Sliding date filter (when daily filter is 'all')
      if (dailyReminderFilter === 'all' && slidingSelectedDate !== 'all' && apt.date !== slidingSelectedDate) {
        return false;
      }

      // 2. All Therapists filter
      if (filterTherapistId !== 'all' && apt.therapistId !== filterTherapistId) {
        return false;
      }

      return true;
    });
  }, [
    baseOtherThanTodayAppointments,
    dailyReminderFilter,
    slidingSelectedDate,
    filterTherapistId,
    target1WDate,
    target1DDate,
    therapistMap,
  ]);

  // Paginated future appointments: exactly 8 per page (> 8 entries show in next page)
  const totalPages = Math.ceil(filteredFutureAppointments.length / pageSize) || 1;
  const paginatedFutureAppointments = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredFutureAppointments.slice(start, start + pageSize);
  }, [filteredFutureAppointments, page]);

  const hasConnectedSheet = isGoogleSheetsConnected ?? Boolean(getStoredSpreadsheetId());
  const hasAdminUnsynced = useMemo(() => {
    if (!hasConnectedSheet) return false;
    return (
      dDayAppointments.some((apt) =>
        needsAppointmentSheetSync(apt, appointments, patientMap, hasConnectedSheet)
      ) ||
      filteredFutureAppointments.some((apt) =>
        needsAppointmentSheetSync(apt, appointments, patientMap, hasConnectedSheet)
      )
    );
  }, [hasConnectedSheet, dDayAppointments, filteredFutureAppointments, appointments, patientMap]);

  // Check-in patient submission on D-day
  const handleCheckInSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!registeringApt) return;

    registerDDayPatientCheckIn(registeringApt.id, customCheckInTime, 'Admin Desk');
    setRegisteringApt(null);
  };

  // Undo patient check-in on D-day
  const handleUndoCheckIn = () => {
    if (!registeringApt) return;

    undoDDayPatientCheckIn(registeringApt.id, 'Admin Desk');
    setRegisteringApt(null);
    onRefresh?.();
  };

  // WhatsApp modal trigger
  const openWhatsAppModal = (
    apt: Appointment,
    type: '1_week' | '1_day' | 'reschedule_inconvenience'
  ) => {
    const patient = patientMap.get(apt.patientId);
    const therapist = therapistMap.get(apt.therapistId);
    if (!patient || !therapist) return;

    let messageText = '';
    if (type === '1_week') {
      messageText = build1WeekWhatsAppMessage(apt, patient, therapist);
    } else if (type === '1_day') {
      messageText = build1DayWhatsAppMessage(apt, patient, therapist);
    } else {
      messageText = buildRescheduleAssistanceMessage(apt, patient, therapist);
    }

    const waUrl = buildWhatsAppWebUrl(patient.contactNo, messageText);
    setWhatsAppModalData({
      appointment: apt,
      patient,
      therapist,
      type,
      messageText,
      waUrl,
    });
  };

  // Quick 1W WhatsApp Dispatch: Tap Send 1W -> immediately marked sent with dull tone
  const handleTapSend1WWhatsApp = (apt: Appointment) => {
    const patient = patientMap.get(apt.patientId);
    const therapist = therapistMap.get(apt.therapistId);
    if (!patient || !therapist) return;

    const messageText = build1WeekWhatsAppMessage(apt, patient, therapist);
    const waUrl = buildWhatsAppWebUrl(patient.contactNo, messageText);

    // Record in storage so apt.whatsappReminder1WeekSent becomes true
    recordWhatsAppReminderSent(apt.id, '1_week', 'Admin Staff');

    // Open WhatsApp Web
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  // Quick 1D WhatsApp Dispatch: Tap Send 1D -> immediately marked sent with dull tone
  const handleTapSend1DWhatsApp = (apt: Appointment) => {
    const patient = patientMap.get(apt.patientId);
    const therapist = therapistMap.get(apt.therapistId);
    if (!patient || !therapist) return;

    const messageText = build1DayWhatsAppMessage(apt, patient, therapist);
    const waUrl = buildWhatsAppWebUrl(patient.contactNo, messageText);

    // Record in storage so apt.whatsappReminder1DaySent becomes true
    recordWhatsAppReminderSent(apt.id, '1_day', 'Admin Staff');

    // Open WhatsApp Web
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleConfirmWhatsAppDispatch = () => {
    if (!whatsAppModalData) return;
    recordWhatsAppReminderSent(
      whatsAppModalData.appointment.id,
      whatsAppModalData.type,
      'Admin Staff'
    );
    window.open(whatsAppModalData.waUrl, '_blank', 'noopener,noreferrer');
    setWhatsAppModalData(null);
  };

  const handleCopyMessage = () => {
    if (!whatsAppModalData) return;
    navigator.clipboard.writeText(whatsAppModalData.messageText);
    setCopiedSuccess(true);
    setTimeout(() => setCopiedSuccess(false), 2000);
  };

  // Setup Reschedule Modal
  const handleOpenRescheduleModal = (apt: Appointment, waitingEntry: WaitingListEntry | null = null) => {
    setRescheduleError(null);
    setReschedulingWaitingEntry(waitingEntry);
    setReschedulingApt(apt);
    const initialDate = apt.date > dDayDate ? apt.date : addDaysToDate(dDayDate, 1);
    setRescheduleNewDate(initialDate);
    const duration = apt.durationMinutes || (apt.caseType === 'new_case' ? 60 : 30);
    const otherApts = appointments.filter((a) => a.id !== apt.id);

    const availOnInitial = therapists.filter((t) => {
      const comp = computeTherapistSlotsForDate(t, initialDate, otherApts, duration);
      return comp.isWorkingDay && comp.slots.some((s) => s.isAvailable);
    });

    const chosenTherapist =
      availOnInitial.find((t) => t.id === apt.therapistId) ||
      availOnInitial[0] ||
      null;

    setRescheduleTherapistId(chosenTherapist?.id || '');

    const computed = chosenTherapist
      ? computeTherapistSlotsForDate(chosenTherapist, initialDate, otherApts, duration)
      : null;
    const isOrigTimeAvailable = Boolean(
      computed?.isWorkingDay &&
        computed.slots.some((s) => s.isAvailable && s.time === apt.startTime)
    );
    setRescheduleNewStartTime(isOrigTimeAvailable ? apt.startTime : '');
    setRescheduleReason(
      apt.status === 'pending_approval'
        ? 'Suggesting alternative available date/time'
        : 'Patient requested reschedule'
    );
  };

  const handleSuggestAnotherDateFromWaitingList = () => {
    if (!promotingWaitingEntry) return;
    const entry = promotingWaitingEntry;
    const targetTherapistId =
      promoTherapistId ||
      entry.preferredTherapistId ||
      operatingPromoTherapists[0]?.id ||
      therapists[0]?.id ||
      '';
    const origDate = isDateInPast(entry.date) ? getClinicCurrentDate() : entry.date;
    const origTime = promoSlotTime || '18:00';
    const duration: 30 | 60 = entry.caseType === 'new_case' ? 60 : 30;
    const syntheticApt: Appointment = {
      id: `wl-suggest-${entry.id}`,
      patientId: '',
      therapistId: targetTherapistId,
      date: origDate,
      startTime: origTime,
      endTime: minutesToTime(timeToMinutes(origTime) + duration),
      durationMinutes: duration,
      caseType: entry.caseType,
      sessionType:
        entry.caseType === 'new_case'
          ? 'New Case Assessment (1 Hour)'
          : 'Recurring Therapy Session (30 Mins)',
      status: 'pending_approval',
      reminderSent: false,
      calendarSynced: false,
      statusHistory: [],
      createdAt: entry.createdAt,
    };

    setPromotingWaitingEntry(null);
    setSheetConflictOccupant(null);
    handleOpenRescheduleModal(syntheticApt, entry);
  };

  // Practitioners operating & available on rescheduleNewDate (omits unavailable doctors)
  const availableRescheduleTherapists = useMemo(() => {
    if (!reschedulingApt || !rescheduleNewDate) return [] as Therapist[];
    const duration =
      reschedulingApt.durationMinutes || (reschedulingApt.caseType === 'new_case' ? 60 : 30);
    const otherApts = appointments.filter((a) => a.id !== reschedulingApt.id);
    return therapists.filter((t) => {
      const computed = computeTherapistSlotsForDate(t, rescheduleNewDate, otherApts, duration);
      return computed.isWorkingDay && computed.slots.some((s) => s.isAvailable);
    });
  }, [reschedulingApt, rescheduleNewDate, therapists, appointments]);

  useEffect(() => {
    if (!reschedulingApt) return;
    if (availableRescheduleTherapists.length === 0) {
      if (rescheduleTherapistId !== '') setRescheduleTherapistId('');
      if (rescheduleNewStartTime !== '') setRescheduleNewStartTime('');
      return;
    }
    const stillValid = availableRescheduleTherapists.some((t) => t.id === rescheduleTherapistId);
    if (!stillValid) {
      const nextTherapist = availableRescheduleTherapists[0];
      setRescheduleTherapistId(nextTherapist.id);
      const duration =
        reschedulingApt.durationMinutes || (reschedulingApt.caseType === 'new_case' ? 60 : 30);
      const computed = computeTherapistSlotsForDate(
        nextTherapist,
        rescheduleNewDate,
        appointments.filter((a) => a.id !== reschedulingApt.id),
        duration
      );
      if (
        rescheduleNewStartTime &&
        !(computed.isWorkingDay && computed.slots.some((s) => s.isAvailable && s.time === rescheduleNewStartTime))
      ) {
        setRescheduleNewStartTime('');
      }
    }
  }, [
    reschedulingApt,
    availableRescheduleTherapists,
    rescheduleTherapistId,
    rescheduleNewDate,
    rescheduleNewStartTime,
    appointments,
  ]);

  // Available slots & operation status for selected therapist and reschedule date
  const rescheduleDayAvailability = useMemo(() => {
    if (!reschedulingApt || !rescheduleNewDate || !rescheduleTherapistId) {
      return { isWorkingDay: false, openSlots: [] as ReturnType<typeof computeTherapistSlotsForDate>['slots'] };
    }
    const therapist =
      availableRescheduleTherapists.find((t) => t.id === rescheduleTherapistId) ||
      therapistMap.get(rescheduleTherapistId);
    if (!therapist) {
      return { isWorkingDay: false, openSlots: [] as ReturnType<typeof computeTherapistSlotsForDate>['slots'] };
    }

    const duration =
      reschedulingApt.durationMinutes || (reschedulingApt.caseType === 'new_case' ? 60 : 30);
    const computed = computeTherapistSlotsForDate(
      therapist,
      rescheduleNewDate,
      appointments.filter((a) => a.id !== reschedulingApt.id),
      duration
    );
    return {
      isWorkingDay: computed.isWorkingDay,
      openSlots: (computed.slots || []).filter((s) => s.isAvailable),
    };
  }, [reschedulingApt, rescheduleNewDate, rescheduleTherapistId, availableRescheduleTherapists, therapistMap, appointments]);

  // Execute reschedule
  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRescheduleError(null);
    if (!reschedulingApt || !rescheduleNewDate || !rescheduleNewStartTime) return;

    const targetTherapistId = rescheduleTherapistId || reschedulingApt.therapistId;
    const therapist = therapistMap.get(targetTherapistId);
    if (!therapist || !availableRescheduleTherapists.some((t) => t.id === targetTherapistId)) {
      setRescheduleError('Selected practitioner is not available on this date and time.');
      return;
    }

    if (rescheduleNewDate !== reschedulingApt.date) {
      const cap = checkDailyCapacity(
        rescheduleNewDate,
        appointments.filter((a) => a.id !== reschedulingApt.id)
      );
      if (cap.isAtCapacity) {
        setRescheduleError(
          `Daily clinic limit reached (20 patients booked across all bookings on ${formatDateDDMMYYYY(
            rescheduleNewDate
          )}). Please select another date.`
        );
        return;
      }
    }

    const duration =
      reschedulingApt.durationMinutes || (reschedulingApt.caseType === 'new_case' ? 60 : 30);
    const endMinutes = timeToMinutes(rescheduleNewStartTime) + duration;
    const newEndTime = minutesToTime(endMinutes);

    const localConflict = findConflictingAppointment(
      targetTherapistId,
      rescheduleNewDate,
      rescheduleNewStartTime,
      newEndTime,
      reschedulingApt.id
    );
    if (localConflict) {
      const occupant = patientMap.get(localConflict.patientId)?.fullName;
      setOccupiedSlotModal({
        therapistName: therapist?.name || 'Practitioner',
        date: rescheduleNewDate,
        time: rescheduleNewStartTime,
        occupantName: occupant,
      });
      return;
    }

    const targetSheetId = getStoredSpreadsheetId();
    if (targetSheetId && therapist) {
      const token = getCachedAccessToken();
      if (token) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          token,
          targetSheetId,
          rescheduleNewDate,
          rescheduleNewStartTime,
          therapist
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: therapist.name,
            date: rescheduleNewDate,
            time: rescheduleNewStartTime,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }
    }

    const patient = patientMap.get(reschedulingApt.patientId);

    if (reschedulingApt.status === 'pending_approval') {
      if (reschedulingWaitingEntry) {
        const existingPatients = getPatients();
        const cleanPhone = reschedulingWaitingEntry.contactNo.trim().replace(/[^0-9]/g, '');
        let resolvedPatient = existingPatients.find(
          (p) =>
            (cleanPhone.length > 0 && p.contactNo.replace(/[^0-9]/g, '') === cleanPhone) ||
            p.fullName.toLowerCase() === reschedulingWaitingEntry.patientName.trim().toLowerCase() ||
            (reschedulingWaitingEntry.email &&
              p.email.toLowerCase() === reschedulingWaitingEntry.email.toLowerCase())
        );

        if (!resolvedPatient) {
          resolvedPatient = savePatient({
            fullName: reschedulingWaitingEntry.patientName.trim(),
            contactNo: reschedulingWaitingEntry.contactNo.trim(),
            email:
              reschedulingWaitingEntry.email ||
              `${reschedulingWaitingEntry.patientName
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]/g, '') || 'patient'}@patient.local`,
            dateOfBirth: '',
            gender: 'Other',
            address: '',
            emergencyContact: {
              name: 'Emergency Contact',
              phone: reschedulingWaitingEntry.contactNo.trim(),
              relationship: 'Contact',
            },
            medicalNotes: reschedulingWaitingEntry.notes || 'Clinical intake.',
            therapyFocus:
              reschedulingWaitingEntry.caseType === 'new_case'
                ? 'New Case Assessment'
                : 'General Rehabilitation',
            avatarColor: therapist?.colorBadge || '#0d9488',
          });
        }

        const suggestedApt = saveAppointment({
          patientId: resolvedPatient.id,
          therapistId: targetTherapistId,
          date: rescheduleNewDate,
          startTime: rescheduleNewStartTime,
          endTime: newEndTime,
          durationMinutes: duration,
          caseType: reschedulingWaitingEntry.caseType,
          sessionType:
            reschedulingWaitingEntry.caseType === 'new_case'
              ? 'New Case Assessment (1 Hour)'
              : 'Recurring Therapy Session (30 Mins)',
          status: 'pending_approval',
          clinicalNotes: reschedulingWaitingEntry.notes || rescheduleReason || undefined,
          reminderSent: false,
          calendarSynced: false,
          sheetSynced: false,
          bookedByRole: 'anonymous_patient',
          bookedByStaffName: 'Waiting List (Suggested Slot)',
          adminApproved: false,
        });

        updateWaitingListStatus(reschedulingWaitingEntry.id, 'offered');

        setApprovalNotice(
          `Suggested new date ${formatDateDDMMYYYY(rescheduleNewDate)} at ${formatTimeDisplay(
            rescheduleNewStartTime
          )} for ${resolvedPatient.fullName}.`
        );
        setTimeout(() => setApprovalNotice(null), 5000);

        if (therapist) {
          const messageText = buildSuggestAlternativeSlotWhatsAppMessage(
            resolvedPatient,
            therapist,
            reschedulingApt.date,
            reschedulingApt.startTime,
            rescheduleNewDate,
            rescheduleNewStartTime,
            rescheduleReason
          );
          const waUrl = buildWhatsAppWebUrl(resolvedPatient.contactNo, messageText);
          setWhatsAppModalData({
            appointment: suggestedApt,
            patient: resolvedPatient,
            therapist,
            type: 'suggest_reschedule',
            messageText,
            waUrl,
          });
        }

        setReschedulingApt(null);
        setReschedulingWaitingEntry(null);
        onRefresh?.();
        return;
      }

      const updatedReq = proposeAlternativePatientSlot(
        reschedulingApt.id,
        rescheduleNewDate,
        rescheduleNewStartTime,
        newEndTime,
        rescheduleReason,
        'Clinic Admin',
        targetTherapistId
      );

      void updatePortalRequestInFirestore(reschedulingApt.id, {
        status: 'pending_approval',
        therapistId: targetTherapistId,
        date: rescheduleNewDate,
        startTime: rescheduleNewStartTime,
        endTime: newEndTime,
        adminNote: rescheduleReason || 'Alternative slot suggested by Admin',
      });

      setApprovalNotice(
        `Suggested new date ${formatDateDDMMYYYY(rescheduleNewDate)} at ${formatTimeDisplay(
          rescheduleNewStartTime
        )} for ${patient?.fullName || 'Patient'}.`
      );
      setTimeout(() => setApprovalNotice(null), 5000);

      if (patient && therapist) {
        const messageText = buildSuggestAlternativeSlotWhatsAppMessage(
          patient,
          therapist,
          reschedulingApt.date,
          reschedulingApt.startTime,
          rescheduleNewDate,
          rescheduleNewStartTime,
          rescheduleReason
        );
        const waUrl = buildWhatsAppWebUrl(patient.contactNo, messageText);
        setWhatsAppModalData({
          appointment: updatedReq || reschedulingApt,
          patient,
          therapist,
          type: 'suggest_reschedule',
          messageText,
          waUrl,
        });
      }

      setReschedulingApt(null);
      setReschedulingWaitingEntry(null);
      onRefresh?.();
      return;
    }

    rescheduleAppointment(
      reschedulingApt.id,
      rescheduleNewDate,
      rescheduleNewStartTime,
      newEndTime,
      rescheduleReason,
      'Admin Desk',
      targetTherapistId
    );

    const activeToken = targetSheetId ? getCachedAccessToken() : null;
    if (targetSheetId && activeToken && therapist) {
      try {
        await syncAppointmentToGoogleSheet(
          activeToken,
          targetSheetId,
          {
            ...reschedulingApt,
            therapistId: targetTherapistId,
            date: rescheduleNewDate,
            startTime: rescheduleNewStartTime,
            endTime: newEndTime,
            status: 'rescheduled',
          },
          patient,
          therapist
        );
      } catch (err) {
        console.warn('Could not auto-sync rescheduled slot to Google Sheet:', err);
      }
    }

    setRescheduleSuccessNotice(
      `Appointment for ${patient?.fullName || 'Patient'} successfully rescheduled to ${rescheduleNewDate} at ${formatTimeDisplay(
        rescheduleNewStartTime
      )}. Swapped to the last of the day with status Rescheduled.`
    );
    setTimeout(() => setRescheduleSuccessNotice(null), 5000);

    setReschedulingApt(null);
    onRefresh?.();
  };

  const pendingPatientRequests = useMemo(() => {
    return appointments.filter((a) => a.status === 'pending_approval');
  }, [appointments]);

  const activeWaitingList = useMemo(() => {
    return waitingList.filter((w) => w.status === 'waiting');
  }, [waitingList]);

  const effectiveNotificationTab: 'portal' | 'waiting' | null =
    activeNotificationTab === 'portal' && pendingPatientRequests.length > 0
      ? 'portal'
      : activeNotificationTab === 'waiting' && activeWaitingList.length > 0
      ? 'waiting'
      : null;

  const handleApprovePatientRequest = async (apt: Appointment) => {
    const pat = patientMap.get(apt.patientId);
    const th = therapistMap.get(apt.therapistId);

    const localConflict = findConflictingAppointment(
      apt.therapistId,
      apt.date,
      apt.startTime,
      apt.endTime,
      apt.id
    );
    if (localConflict) {
      setOccupiedSlotModal({
        therapistName: th?.name || 'Practitioner',
        date: apt.date,
        time: apt.startTime,
        occupantName: patientMap.get(localConflict.patientId)?.fullName,
      });
      return;
    }

    setProcessingApprovalId(apt.id);
    try {
      const targetSheetId = getStoredSpreadsheetId();
      const token = targetSheetId ? getCachedAccessToken() : null;

      if (targetSheetId && token && th) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          token,
          targetSheetId,
          apt.date,
          apt.startTime,
          th
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: th.name,
            date: apt.date,
            time: apt.startTime,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }

      const confirmedApt = approveAndConfirmPatientBooking(apt.id, 'Clinic Admin');
      if (confirmedApt) {
        void updatePortalRequestInFirestore(apt.id, {
          status: 'confirmed',
          adminNote: 'Confirmed by Clinic Admin',
        });
        const sheetNotice = targetSheetId
          ? ' (Pending Google Sheet sync — tap the dark green Sync button to add)'
          : '';
        setApprovalNotice(`Confirmed slot for ${pat?.fullName || 'Patient'}${sheetNotice}!`);
        setTimeout(() => setApprovalNotice(null), 6000);
        onRefresh?.();

        // Inform external patient via WhatsApp immediately
        if (pat && th) {
          const messageText = buildSlotConfirmationWhatsAppMessage(confirmedApt, pat, th);
          const waUrl = buildWhatsAppWebUrl(pat.contactNo, messageText);
          setWhatsAppModalData({
            appointment: confirmedApt,
            patient: pat,
            therapist: th,
            type: 'slot_confirmed',
            messageText,
            waUrl,
          });
        }
      }
    } catch (err: any) {
      console.warn('Approval sheet note:', err);
      if (err?.message?.toLowerCase().includes('slot is occupied')) {
        setOccupiedSlotModal({
          therapistName: th?.name || 'Practitioner',
          date: apt.date,
          time: apt.startTime,
          detail: err.message,
        });
      } else {
        setApprovalNotice(`Confirmed slot. Google Sheets note: ${err.message}`);
      }
    } finally {
      setProcessingApprovalId(null);
    }
  };

  const handleDeclinePatientRequest = (apt: Appointment) => {
    declinePatientBooking(apt.id, 'Declined by Admin.', 'Clinic Admin');
    void updatePortalRequestInFirestore(apt.id, {
      status: 'cancelled',
      adminNote: 'Declined by Admin.',
    });
    setApprovalNotice('Patient portal booking request declined. Slot released.');
    setTimeout(() => setApprovalNotice(null), 4000);
    onRefresh?.();
  };

  const operatingPromoTherapists = useMemo(() => {
    if (!promotingWaitingEntry) return therapists;
    const promoDate = isDateInPast(promotingWaitingEntry.date)
      ? getClinicCurrentDate()
      : promotingWaitingEntry.date;
    if (isMondayClosed(promoDate)) return [];

    const [year, month, day] = promoDate.split('-').map(Number);
    const dayOfWeek = new Date(year, month - 1, day).getDay();
    const duration: 30 | 60 = promotingWaitingEntry.caseType === 'new_case' ? 60 : 30;
    const checkTime = promoSlotTime || '23:59';

    return therapists.filter((t) => {
      const effectiveMap = getEffectiveScheduleByDay(t, promoDate, checkTime);
      const daySchedule = effectiveMap?.[dayOfWeek];
      if (!daySchedule) return false;

      if (!promoSlotTime) return true;

      const slotStartMin = timeToMinutes(promoSlotTime);
      const slotEndMin = slotStartMin + duration;
      const workStartMin = timeToMinutes(daySchedule.start);
      const workEndMin = timeToMinutes(daySchedule.end);

      if (slotStartMin < workStartMin || slotEndMin > workEndMin) {
        return false;
      }

      if (daySchedule.lunchStart && daySchedule.lunchEnd) {
        const lunchStartMin = timeToMinutes(daySchedule.lunchStart);
        const lunchEndMin = timeToMinutes(daySchedule.lunchEnd);
        const overlapsLunch =
          (slotStartMin >= lunchStartMin && slotStartMin < lunchEndMin) ||
          (slotEndMin > lunchStartMin && slotEndMin <= lunchEndMin) ||
          (slotStartMin <= lunchStartMin && slotEndMin >= lunchEndMin);
        if (overlapsLunch) return false;
      }

      return true;
    });
  }, [promotingWaitingEntry, therapists, promoSlotTime]);

  useEffect(() => {
    if (!promotingWaitingEntry) return;
    if (operatingPromoTherapists.length === 0) {
      if (promoTherapistId !== '') {
        setPromoTherapistId('');
        setSheetConflictOccupant(null);
      }
      return;
    }
    const stillValid = operatingPromoTherapists.some((t) => t.id === promoTherapistId);
    if (!stillValid) {
      const preferredValid = promotingWaitingEntry.preferredTherapistId
        ? operatingPromoTherapists.find((t) => t.id === promotingWaitingEntry.preferredTherapistId)
        : undefined;
      setPromoTherapistId(preferredValid?.id || operatingPromoTherapists[0].id);
      setSheetConflictOccupant(null);
    }
  }, [promotingWaitingEntry, operatingPromoTherapists, promoTherapistId]);

  const promoPreview = useMemo(() => {
    if (!promotingWaitingEntry) return null;
    const promoDate = isDateInPast(promotingWaitingEntry.date)
      ? getClinicCurrentDate()
      : promotingWaitingEntry.date;
    const selectedTherapist =
      operatingPromoTherapists.find((t) => t.id === promoTherapistId) ||
      operatingPromoTherapists[0] ||
      null;
    const duration: 30 | 60 = promotingWaitingEntry.caseType === 'new_case' ? 60 : 30;
    const promoCap = checkDailyCapacity(promoDate, appointments);

    const occupantNames: string[] = [];
    if (selectedTherapist && promoSlotTime) {
      const [h, m] = promoSlotTime.split(':').map(Number);
      const startMin = (h || 0) * 60 + (m || 0);
      const endMin = startMin + duration;
      appointments.forEach((apt) => {
        if (apt.status === 'cancelled') return;
        if (apt.therapistId !== selectedTherapist.id || apt.date !== promoDate) return;
        const aptStart = timeToMinutes(apt.startTime);
        const aptEnd = timeToMinutes(apt.endTime);
        if (Math.max(startMin, aptStart) < Math.min(endMin, aptEnd)) {
          const name = patientMap.get(apt.patientId)?.fullName || 'another patient';
          if (!occupantNames.includes(name)) {
            occupantNames.push(name);
          }
        }
      });
    }
    if (sheetConflictOccupant && !occupantNames.includes(sheetConflictOccupant)) {
      occupantNames.push(sheetConflictOccupant);
    }

    return {
      promoDate,
      selectedTherapist,
      duration,
      promoCap,
      occupantText: occupantNames.length > 0 ? occupantNames.join(', ') : null,
    };
  }, [
    promotingWaitingEntry,
    promoTherapistId,
    promoSlotTime,
    operatingPromoTherapists,
    appointments,
    patientMap,
    sheetConflictOccupant,
  ]);

  const executePromoteWaitingList = async (allowExtraPatient: boolean = false) => {
    setPromoError(null);
    if (!promotingWaitingEntry || !promoSlotTime) return;

    const selectedTherapist =
      operatingPromoTherapists.find((t) => t.id === promoTherapistId) ||
      operatingPromoTherapists[0];
    if (!selectedTherapist) {
      setPromoError('No resident practitioner operates on the selected day and time.');
      return;
    }

    const promoDate = isDateInPast(promotingWaitingEntry.date)
      ? getClinicCurrentDate()
      : promotingWaitingEntry.date;

    if (isDateInPast(promoDate) || isDateTimeInPast(promoDate, promoSlotTime)) {
      setPromoError('Unable to schedule appointments on a date and time that has already passed.');
      return;
    }

    const promoCap = checkDailyCapacity(promoDate, appointments);
    const duration: 30 | 60 = promotingWaitingEntry.caseType === 'new_case' ? 60 : 30;
    const [h, m] = promoSlotTime.split(':').map(Number);
    const startMin = h * 60 + m;
    const endMin = startMin + duration;
    const endTime = minutesToTime(endMin);

    if (!allowExtraPatient) {
      const localConflict = findConflictingAppointment(
        selectedTherapist.id,
        promoDate,
        promoSlotTime,
        endTime
      );
      if (localConflict) {
        return;
      }
    }

    setIsSubmittingPromo(true);
    try {
      const targetSheetId = getStoredSpreadsheetId();
      const token = targetSheetId ? getCachedAccessToken() : null;
      if (!allowExtraPatient && targetSheetId && token) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          token,
          targetSheetId,
          promoDate,
          promoSlotTime,
          selectedTherapist
        );
        if (sheetCheck.isOccupied) {
          setSheetConflictOccupant(sheetCheck.occupantName || 'another patient');
          return;
        }
      }

      if (!allowExtraPatient && promoCap.isAtCapacity) {
        return;
      }

      const existingPatients = getPatients();
      const cleanPhone = promotingWaitingEntry.contactNo.trim().replace(/[^0-9]/g, '');
      let patient = existingPatients.find(
        (p) =>
          (cleanPhone.length > 0 && p.contactNo.replace(/[^0-9]/g, '') === cleanPhone) ||
          p.fullName.toLowerCase() === promotingWaitingEntry.patientName.trim().toLowerCase() ||
          (promotingWaitingEntry.email &&
            p.email.toLowerCase() === promotingWaitingEntry.email.toLowerCase())
      );

      if (!patient) {
        patient = savePatient({
          fullName: promotingWaitingEntry.patientName.trim(),
          contactNo: promotingWaitingEntry.contactNo.trim(),
          email:
            promotingWaitingEntry.email ||
            `${promotingWaitingEntry.patientName
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '') || 'patient'}@patient.local`,
          dateOfBirth: '',
          gender: 'Other',
          address: '',
          emergencyContact: {
            name: 'Emergency Contact',
            phone: promotingWaitingEntry.contactNo.trim(),
            relationship: 'Contact',
          },
          medicalNotes: promotingWaitingEntry.notes || 'Clinical intake.',
          therapyFocus:
            promotingWaitingEntry.caseType === 'new_case'
              ? 'New Case Assessment'
              : 'General Rehabilitation',
          avatarColor: selectedTherapist.colorBadge || '#0d9488',
        });
      }

      const newApt = saveAppointment({
        patientId: patient.id,
        therapistId: selectedTherapist.id,
        date: promoDate,
        startTime: promoSlotTime,
        endTime,
        durationMinutes: duration,
        caseType: promotingWaitingEntry.caseType,
        sessionType:
          promotingWaitingEntry.caseType === 'new_case'
            ? 'New Case Assessment (1 Hour)'
            : 'Recurring Therapy Session (30 Mins)',
        status: 'confirmed',
        clinicalNotes: promotingWaitingEntry.notes || undefined,
        reminderSent: false,
        calendarSynced: false,
        sheetSynced: false,
        bookedByRole: 'admin',
        bookedByStaffName: 'Clinic Admin',
        adminApproved: true,
      });

      if (targetSheetId && token) {
        try {
          await syncAppointmentToGoogleSheet(
            token,
            targetSheetId,
            newApt,
            patient,
            selectedTherapist
          );
        } catch (err) {
          console.warn('Auto sync to Google Sheet warning:', err);
        }
      }

      updateWaitingListStatus(promotingWaitingEntry.id, 'booked');
      setPromotingWaitingEntry(null);
      setSheetConflictOccupant(null);
      setApprovalNotice(
        `Appointment booked for ${promotingWaitingEntry.patientName} with ${selectedTherapist.name} on ${formatDateDDMMYYYY(
          promoDate
        )} at ${formatTimeDisplay(promoSlotTime)}.`
      );
      setTimeout(() => setApprovalNotice(null), 5000);
      onRefresh?.();

      const messageText = buildSlotConfirmationWhatsAppMessage(
        newApt,
        patient,
        selectedTherapist
      );
      const waUrl = buildWhatsAppWebUrl(patient.contactNo, messageText);
      setWhatsAppModalData({
        appointment: newApt,
        patient,
        therapist: selectedTherapist,
        type: 'slot_confirmed',
        messageText,
        waUrl,
      });
    } finally {
      setIsSubmittingPromo(false);
    }
  };

  const handlePromoteWaitingList = async (e: React.FormEvent) => {
    e.preventDefault();
    await executePromoteWaitingList(Boolean(promoPreview?.occupantText));
  };

  return (
    <div className="space-y-6">
      {/* Pop-out notification for approval & suggestion actions (visible on current screen without scrolling) */}
      {approvalNotice && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-2rem)] max-w-lg bg-emerald-50 border-2 border-emerald-400 text-emerald-950 p-4 rounded-xl text-xs flex items-center justify-between gap-3 shadow-2xl">
          <div className="flex items-center gap-2.5">
            <CheckCircle className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-semibold leading-relaxed">{approvalNotice}</span>
          </div>
          <button
            onClick={() => setApprovalNotice(null)}
            className="text-emerald-800 hover:text-emerald-950 p-1 shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Pop-out notification for successful reschedule */}
      {rescheduleSuccessNotice && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-2rem)] max-w-lg bg-amber-50 border-2 border-amber-400 text-amber-950 p-4 rounded-xl text-xs flex items-center justify-between gap-3 shadow-2xl">
          <div className="flex items-center gap-2.5">
            <CheckCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="font-semibold leading-relaxed">{rescheduleSuccessNotice}</span>
          </div>
          <button
            onClick={() => setRescheduleSuccessNotice(null)}
            className="text-amber-800 hover:text-amber-950 p-1 shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* TOP BOOKMARKS / CARDS ROW: Patient Portal Request (Left) + Waiting List (Right) */}
      {(pendingPatientRequests.length > 0 || activeWaitingList.length > 0) && (
        <div>
          {/* Case A: Both collapsed -> compact side-by-side cards */}
          {effectiveNotificationTab === null && (
            <div className="flex flex-wrap items-start gap-3">
              {pendingPatientRequests.length > 0 && (
                <div className="bg-amber-50/90 border-2 border-amber-300 rounded-xl shadow-xs px-3.5 py-2.5 space-y-2 w-fit max-w-full transition-all">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="p-1.5 bg-amber-600 text-white rounded-lg shrink-0">
                        <Bell className="w-4 h-4 animate-pulse" />
                      </div>
                      <h2 className="text-xs sm:text-sm font-bold text-amber-950 flex items-center gap-2 flex-wrap">
                        <span>Patient Portal Request</span>
                        <button
                          type="button"
                          onClick={() => setActiveNotificationTab('portal')}
                          aria-expanded={false}
                          title="Show patient details"
                          className="inline-flex items-center justify-center p-1 rounded-md text-amber-900 hover:bg-amber-200/80 transition-colors cursor-pointer"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                      </h2>
                    </div>
                  </div>
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-200 text-amber-900 border border-amber-300 whitespace-nowrap">
                      {pendingPatientRequests.length} Awaiting Approval
                    </span>
                  </div>
                </div>
              )}

              {activeWaitingList.length > 0 && (
                <div className="bg-teal-50/90 border-2 border-teal-300 rounded-xl shadow-xs px-3.5 py-2.5 space-y-2 w-fit max-w-full transition-all">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="p-1.5 bg-teal-700 text-white rounded-lg shrink-0">
                        <Clock className="w-4 h-4" />
                      </div>
                      <h2 className="text-xs sm:text-sm font-bold text-teal-950 flex items-center gap-2 flex-wrap">
                        <span>Waiting List</span>
                        <button
                          type="button"
                          onClick={() => setActiveNotificationTab('waiting')}
                          aria-expanded={false}
                          title="Show waiting list"
                          className="inline-flex items-center justify-center p-1 rounded-md text-teal-900 hover:bg-teal-200/80 transition-colors cursor-pointer"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                      </h2>
                    </div>
                  </div>
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-200 text-teal-900 border border-teal-300 whitespace-nowrap">
                      {activeWaitingList.length} Patients Waiting
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Case B: One opened -> bookmark tabs above + expanded full-width box below */}
          {effectiveNotificationTab !== null && (
            <div>
              {/* Top Bookmark Tabs Strip */}
              <div className="flex flex-wrap items-end gap-2">
                {pendingPatientRequests.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveNotificationTab((prev) => (prev === 'portal' ? null : 'portal'))
                    }
                    aria-expanded={effectiveNotificationTab === 'portal'}
                    className={`flex items-center gap-2.5 rounded-t-xl border-2 border-b-0 transition-all cursor-pointer ${
                      effectiveNotificationTab === 'portal'
                        ? 'bg-amber-50 border-amber-300 px-4 py-2.5 text-amber-950 relative z-10 -mb-[2px]'
                        : 'bg-amber-50/75 hover:bg-amber-100/80 border-amber-200 px-3.5 py-2 text-amber-900'
                    }`}
                  >
                    <div
                      className={`p-1.5 rounded-lg shrink-0 ${
                        effectiveNotificationTab === 'portal'
                          ? 'bg-amber-600 text-white'
                          : 'bg-amber-200 text-amber-900'
                      }`}
                    >
                      <Bell
                        className={`w-3.5 h-3.5 ${
                          effectiveNotificationTab === 'portal' ? 'animate-pulse' : ''
                        }`}
                      />
                    </div>
                    <span className="text-xs sm:text-sm font-bold whitespace-nowrap">
                      {effectiveNotificationTab === 'portal'
                        ? 'Patient Portal Request'
                        : `Patient Portal Request (${pendingPatientRequests.length})`}
                    </span>
                    {effectiveNotificationTab === 'portal' && (
                      <ChevronUp className="w-4 h-4 text-amber-900 shrink-0" />
                    )}
                  </button>
                )}

                {activeWaitingList.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveNotificationTab((prev) => (prev === 'waiting' ? null : 'waiting'))
                    }
                    aria-expanded={effectiveNotificationTab === 'waiting'}
                    className={`flex items-center gap-2.5 rounded-t-xl border-2 border-b-0 transition-all cursor-pointer ${
                      effectiveNotificationTab === 'waiting'
                        ? 'bg-teal-50 border-teal-300 px-4 py-2.5 text-teal-950 relative z-10 -mb-[2px]'
                        : 'bg-teal-50/75 hover:bg-teal-100/80 border-teal-200 px-3.5 py-2 text-teal-900'
                    }`}
                  >
                    <div
                      className={`p-1.5 rounded-lg shrink-0 ${
                        effectiveNotificationTab === 'waiting'
                          ? 'bg-teal-700 text-white'
                          : 'bg-teal-200 text-teal-900'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs sm:text-sm font-bold whitespace-nowrap">
                      {effectiveNotificationTab === 'waiting'
                        ? 'Waiting List'
                        : `Waiting List (${activeWaitingList.length})`}
                    </span>
                    {effectiveNotificationTab === 'waiting' && (
                      <ChevronUp className="w-4 h-4 text-teal-900 shrink-0" />
                    )}
                  </button>
                )}
              </div>

              {/* Expanded Body Below */}
              {effectiveNotificationTab === 'portal' && (
                <div className="w-full bg-amber-50 border-2 border-amber-300 rounded-b-xl rounded-tr-xl shadow-xs p-5 space-y-4">
                  <div className="grid grid-cols-1 gap-3">
                    {pendingPatientRequests.map((req) => {
                      const patient = patientMap.get(req.patientId);
                      const therapist = therapistMap.get(req.therapistId);
                      const isProcessing = processingApprovalId === req.id;

                      return (
                        <div
                          key={req.id}
                          className="bg-white rounded-lg border border-amber-200 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs hover:border-amber-300 transition-colors"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-800 font-bold flex items-center justify-center shrink-0 text-sm">
                              {patient?.fullName ? patient.fullName[0] : 'P'}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-slate-900">
                                  {patient?.fullName || 'Patient'}
                                </span>
                                <span className="text-xs font-mono text-slate-500">
                                  ({patient?.contactNo || 'No phone'})
                                </span>
                              </div>
                              <div className="grid grid-cols-[max-content_auto_1fr] gap-x-2 gap-y-0.5 text-xs text-slate-700 items-baseline">
                                <span>Proposed date</span>
                                <span>:</span>
                                <span className="font-semibold text-slate-900">
                                  {formatDateDDMMYYYY(req.date)}
                                  <span className="ml-2.5 inline-block px-2 py-0.5 rounded bg-emerald-700 text-white font-mono font-semibold">
                                    {(() => {
                                      const [hStr, mStr] = (req.startTime || '').split(':');
                                      const h = parseInt(hStr || '0', 10);
                                      const ampm = h >= 12 ? 'pm' : 'am';
                                      const displayH = h % 12 === 0 ? 12 : h % 12;
                                      return `${displayH}.${mStr || '00'}${ampm}`;
                                    })()}
                                  </span>
                                </span>
                                <span>Reserved to meet</span>
                                <span>:</span>
                                <span className="font-semibold text-slate-900">
                                  {therapist?.name || 'Practitioner'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                            <button
                              type="button"
                              onClick={() => handleApprovePatientRequest(req)}
                              disabled={isProcessing}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg shadow-2xs transition-colors"
                            >
                              <Check className="w-4 h-4" />
                              <span>{isProcessing ? 'Confirming...' : 'Confirm Slot'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeclinePatientRequest(req)}
                              disabled={isProcessing}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors"
                            >
                              <X className="w-4 h-4" />
                              <span>Decline</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenRescheduleModal(req)}
                              disabled={isProcessing}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-50 border border-amber-200 rounded-lg transition-colors"
                              title="Suggest another date/time to patient"
                            >
                              <RefreshCw className="w-4 h-4" />
                              <span>Reschedule</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Bottom count badge for Patient Portal Request */}
                  <div className="pt-2 border-t border-amber-200">
                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-200 text-amber-900 border border-amber-300 whitespace-nowrap">
                      {pendingPatientRequests.length} Awaiting Approval
                    </span>
                  </div>
                </div>
              )}

              {effectiveNotificationTab === 'waiting' && (
                <div
                  className={`w-full bg-teal-50 border-2 border-teal-300 rounded-b-xl rounded-tr-xl shadow-xs p-5 space-y-4 ${
                    pendingPatientRequests.length > 0 ? 'rounded-tl-xl' : ''
                  }`}
                >
                  <div className="grid grid-cols-1 gap-3">
                    {activeWaitingList.map((entry) => {
                      const prefTherapist = entry.preferredTherapistId
                        ? therapistMap.get(entry.preferredTherapistId)
                        : null;

                      return (
                        <div
                          key={entry.id}
                          className="bg-white rounded-lg border border-teal-200 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs hover:border-teal-300 transition-colors"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full bg-teal-100 text-teal-800 font-bold flex items-center justify-center shrink-0 text-sm">
                              {entry.patientName ? entry.patientName[0] : 'W'}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-slate-900">
                                  {entry.patientName}
                                </span>
                                <span className="text-xs font-mono text-slate-500">
                                  ({entry.contactNo})
                                </span>
                              </div>
                              <div className="grid grid-cols-[max-content_auto_1fr] gap-x-2 gap-y-0.5 text-xs text-slate-700 items-baseline">
                                <span>Target date</span>
                                <span>:</span>
                                <span className="font-semibold text-slate-900">
                                  {formatDateDDMMYYYY(entry.date)}
                                  <span className="ml-2 px-2 py-0.5 rounded bg-teal-100 text-teal-900 text-[11px] font-semibold">
                                    {formatWaitingTimeWindow(entry.preferredTimeWindow)}
                                  </span>
                                </span>
                                <span>Case & Dr</span>
                                <span>:</span>
                                <span className="font-semibold text-slate-900">
                                  {entry.caseType === 'new_case' ? 'New Case (1h)' : 'Recurring (30m)'} ·{' '}
                                  {prefTherapist ? prefTherapist.name : 'Any available Dr'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                            <button
                              type="button"
                              onClick={() => {
                                setPromoError(null);
                                setSheetConflictOccupant(null);
                                setPromotingWaitingEntry(entry);
                                setPromoSlotTime('18:00');
                                setPromoTherapistId(
                                  entry.preferredTherapistId || therapists[0]?.id || ''
                                );
                              }}
                              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs transition-colors flex items-center gap-1.5"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Offer &amp; Book Slot</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                updateWaitingListStatus(entry.id, 'cancelled');
                                onRefresh?.();
                              }}
                              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors"
                            >
                              <X className="w-4 h-4" />
                              <span>Dismiss</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Bottom count badge for Waiting List */}
                  <div className="pt-2 border-t border-teal-200">
                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-200 text-teal-900 border border-teal-300 whitespace-nowrap">
                      {activeWaitingList.length} Patients Waiting
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TOP ADMIN SUMMARY BAR */}
      <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900 leading-tight">
            Clinic Appointment
          </h1>
        </div>

        {/* TOP RIGHT: D-Day column & + Book Session on the exact same line */}
        <div className="flex items-center gap-2.5 shrink-0">
          {/* D-Day Date Anchor Selector */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-500" />
            <span className="font-semibold text-slate-700">D-Day:</span>
            <input
              type="date"
              value={dDayDate}
              onChange={(e) => {
                setDDayDate(e.target.value);
                setPage(1);
              }}
              className="bg-transparent font-mono font-bold text-slate-900 focus:outline-hidden"
              title="Change D-Day Anchor Date"
            />
            {dDayDate !== getClinicCurrentDate() && (
              <button
                type="button"
                onClick={() => {
                  setDDayDate(getClinicCurrentDate());
                  setPage(1);
                }}
                className="ml-1 px-1.5 py-0.5 text-[10px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded transition-colors"
                title="Reset D-Day and Daily Reminders Queue to today's date"
              >
                Today
              </button>
            )}
          </div>

          {/* Book Slot button on same line at top right */}
          <button
            onClick={onOpenBooking}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-md shadow-2xs transition-colors shrink-0"
          >
            <span className="text-base leading-none font-extrabold">+</span>
            <span>Book Slot</span>
          </button>
        </div>
      </div>

      {/* 2-COLUMN ADMIN LAYOUT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* ========================================================================= */}
        {/* COLUMN 1: APPOINTMENT CONFIRMATION ENTRY ON THE D-DAY (5 of 12 cols)     */}
        {/* ========================================================================= */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs flex flex-col">
          {/* Column 1 Header */}
          <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-1">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <CheckCircle className="w-4 h-4 text-teal-700" />
                <span>1) D-Day Confirmation Entry Gate</span>
              </h2>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              <strong>Rule:</strong> Green <strong>Registered</strong> if checked in before appointed time; red{' '}
              <strong>Failed</strong> if late. Yellow <strong>To remind</strong> appears &lt; 30 mins (MYT) before appointment if unregistered to send a reminder to reschedule or contact clinic.
            </p>
          </div>

          {/* D-Day Appointments Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs table-fixed">
              <thead className="bg-slate-100/70 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-2.5 px-3 w-[24%]">Time</th>
                  <th className="py-2.5 px-3 w-[36%]">Patient & Status</th>
                  <th className="py-2.5 px-3 w-[20%]">Practitioner</th>
                  <th className="py-2.5 px-3 text-right w-[20%] min-w-[85px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {dDayAppointments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-slate-400">
                      No appointments scheduled for D-Day ({formatDateDDMMYYYY(dDayDate)}).
                    </td>
                  </tr>
                ) : (
                  dDayAppointments.map((apt, idx) => {
                    const patient = patientMap.get(apt.patientId);
                    const therapist = therapistMap.get(apt.therapistId);
                    const isRegistered = Boolean(apt.registeredAt);
                    const regMin = apt.registeredAt ? timeToMinutes(apt.registeredAt) : null;
                    const apptMin = timeToMinutes(apt.startTime);
                    const lateMins = regMin !== null ? regMin - apptMin : 0;
                    const isConfirmedOnTime =
                      regMin !== null ? lateMins <= 0 : apt.registrationStatus === 'confirmed_on_time';
                    const isLateOrMissed =
                      regMin !== null ? lateMins > 0 : apt.registrationStatus === 'late_or_missed';
                    const isTerminalLocked = isTerminalOutcomeStatus(apt.status);
                    const isToRemind =
                      !isRegistered &&
                      !isTerminalLocked &&
                      !isConfirmedOnTime &&
                      !isLateOrMissed &&
                      (apt.date < mytNow.date ||
                        (apt.date === mytNow.date && apptMin - mytNow.minutes < 30));

                    const groupKey = `${apt.startTime}__${apt.therapistId}`;
                    const prevApt = idx > 0 ? dDayAppointments[idx - 1] : null;
                    const prevGroupKey = prevApt
                      ? `${prevApt.startTime}__${prevApt.therapistId}`
                      : null;
                    const isGroupStart = groupKey !== prevGroupKey;
                    let groupSize = 1;
                    if (isGroupStart) {
                      for (let i = idx + 1; i < dDayAppointments.length; i++) {
                        const nextApt = dDayAppointments[i];
                        if (`${nextApt.startTime}__${nextApt.therapistId}` === groupKey) {
                          groupSize++;
                        } else {
                          break;
                        }
                      }
                    }
                    const slotHasUnsynced =
                      isGroupStart &&
                      dDayAppointments
                        .slice(idx, idx + groupSize)
                        .some((slotApt) =>
                          needsAppointmentSheetSync(slotApt, appointments, patientMap, hasConnectedSheet)
                        );

                    return (
                      <tr
                        key={apt.id}
                        className={`hover:bg-slate-50/80 transition-colors ${
                          isConfirmedOnTime
                            ? 'bg-emerald-50/30'
                            : isLateOrMissed
                            ? 'bg-rose-50/40'
                            : isToRemind
                            ? 'bg-amber-50/40'
                            : ''
                        }`}
                      >
                        {/* 1. Time */}
                        {isGroupStart && (
                          <td
                            rowSpan={groupSize}
                            className="py-2 px-3 align-middle bg-white border-r border-slate-100"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-900 font-mono text-xs">
                                {formatTimeDisplay(apt.startTime)}
                              </span>
                              {slotHasUnsynced && (
                                <span
                                  title="Unsynced to Google Sheet"
                                  aria-label="Unsynced to Google Sheet"
                                  className="inline-flex items-center shrink-0"
                                >
                                  <CloudOff className="w-3.5 h-3.5 text-amber-600" />
                                </span>
                              )}
                            </div>
                            {groupSize === 1 && (
                              <span className="text-[10px] text-slate-500 font-mono block">
                                {apt.durationMinutes}m ({apt.caseType === 'new_case' ? 'New' : 'Recur'})
                              </span>
                            )}
                          </td>
                        )}

                        {/* 2. Patient's Name & Registration Status */}
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-900 truncate text-xs">
                            {patient?.fullName || 'Patient'}
                          </div>
                          {groupSize > 1 && (
                            <span className="text-[10px] text-slate-500 font-mono block">
                              {apt.durationMinutes}m ({apt.caseType === 'new_case' ? 'New' : 'Recur'})
                            </span>
                          )}

                          {/* Gate Confirmation & Status Badges */}
                          <div className="mt-0.5 flex flex-wrap items-center gap-1">
                            {apt.status === 'completed' && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-800 bg-emerald-100/90 px-1 py-0.2 rounded border border-emerald-300">
                                <Check className="w-2.5 h-2.5 text-emerald-700" />
                                <span>Completed</span>
                              </span>
                            )}
                            {apt.status === 'no-show' && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-purple-800 bg-purple-100/90 px-1 py-0.2 rounded border border-purple-300">
                                <AlertTriangle className="w-2.5 h-2.5 text-purple-700" />
                                <span>No-Show</span>
                              </span>
                            )}
                            {apt.status === 'rescheduled' && !isConfirmedOnTime && !isLateOrMissed && !isToRemind && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-amber-800 bg-amber-100/90 px-1 py-0.2 rounded border border-amber-300">
                                <RefreshCw className="w-2.5 h-2.5 text-amber-700" />
                                <span>Rescheduled</span>
                              </span>
                            )}
                            {isConfirmedOnTime ? (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-800 bg-emerald-100/90 px-1 py-0.2 rounded border border-emerald-300">
                                <Check className="w-2.5 h-2.5 text-emerald-700" />
                                <span>Registered ({apt.registeredAt})</span>
                              </span>
                            ) : isLateOrMissed ? (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-rose-800 bg-rose-100/90 px-1 py-0.2 rounded border border-rose-300">
                                <AlertTriangle className="w-2.5 h-2.5 text-rose-700" />
                                <span>Failed{lateMins > 0 ? ` (${formatLateDuration(lateMins)})` : ''}</span>
                              </span>
                            ) : isToRemind ? (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-amber-900 bg-amber-100 px-1.5 py-0.2 rounded border border-amber-300">
                                <Bell className="w-2.5 h-2.5 text-amber-700" />
                                <span>To remind</span>
                              </span>
                            ) : null}
                          </div>
                        </td>

                        {/* 3. Scheduled Practitioner */}
                        {isGroupStart && (
                          <td
                            rowSpan={groupSize}
                            className="py-2 px-3 align-middle bg-white border-x border-slate-100"
                          >
                            <span
                              className="font-semibold text-teal-900 block truncate whitespace-nowrap text-xs"
                              title={`${therapist?.residentCode || ''} · ${therapist?.name || ''}`}
                            >
                              {therapist?.name || therapist?.residentCode}
                            </span>
                          </td>
                        )}

                        {/* 4. Shortened Actions */}
                        <td className="py-2 px-3 text-right space-y-1">
                          {/* Check-In / Register Button — Locked after Completed, No-Show, or Cancelled */}
                          {isTerminalLocked ? (
                            <span
                              className="inline-block text-[10px] font-medium text-slate-400"
                              title="Check-in is locked after an appointment outcome is recorded"
                            >
                              {apt.registeredAt ? `Locked (${apt.registeredAt})` : 'Locked'}
                            </span>
                          ) : !isRegistered ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRegisteringApt(apt);
                                const apptStartMin = timeToMinutes(apt.startTime);
                                setCustomCheckInTime(minutesToTime(apptStartMin - 40));
                              }}
                              className="px-2 py-0.5 text-[10px] font-bold text-white bg-teal-700 hover:bg-teal-800 rounded shadow-2xs transition-colors shrink-0"
                            >
                              Check-In
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setRegisteringApt(apt);
                                setCustomCheckInTime(apt.registeredAt || '09:00');
                              }}
                              className="text-[10px] text-slate-500 hover:text-slate-800 underline block ml-auto"
                            >
                              Edit ({apt.registeredAt})
                            </button>
                          )}

                          {/* To remind Gate action: send reminder to patient to reschedule or contact clinic */}
                          {isToRemind && (
                            <div>
                              <button
                                type="button"
                                onClick={() => openWhatsAppModal(apt, 'reschedule_inconvenience')}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors shrink-0"
                                title="Send reschedule notification to patient"
                              >
                                <Send className="w-2.5 h-2.5" />
                                <span>Reschedule</span>
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* COLUMN 2: SCHEDULED APPOINTMENTS OTHER THAN TODAY (7 of 12 cols)          */}
        {/* Requirements:                                                             */}
        {/* 1) Cancel status column.                                                 */}
        {/* 2) Add another action of WhatsApp reminder to remind before 1 day.       */}
        {/* 3) Add function to refresh daily on candidates for reminder 1w & 1d ago. */}
        {/* ========================================================================= */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs flex flex-col">
          {/* Column 2 Header */}
          <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-teal-700" />
                  <span>2) Scheduled Appointments Other Than Today</span>
                </h2>
              </div>

              {/* Conditional [icon] Unsynced key in retired Daily Refresh Candidates slot */}
              {hasAdminUnsynced && (
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 shrink-0"
                  title="Appointments marked with this icon are not yet synced to Google Sheet"
                >
                  <CloudOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Unsynced</span>
                </span>
              )}
            </div>

            {/* DAILY REMINDER CANDIDATE TRACKER BAR */}
            <div className="p-2.5 bg-gradient-to-r from-teal-50/80 via-emerald-50/60 to-purple-50/60 border border-teal-200/90 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-800 flex items-center gap-1">
                  <Bell className="w-3.5 h-3.5 text-teal-700" />
                  <span>Daily Reminders Queue ({formatDateDDMMYYYY(dDayDate)}):</span>
                </span>

                {/* Filter buttons to filter by daily candidate queue */}
                <div className="flex items-center gap-1 text-[10px]">
                  <button
                    type="button"
                    onClick={() => {
                      setDailyReminderFilter((prev) => (prev === '1w_due' ? 'all' : '1w_due'));
                      setPage(1);
                    }}
                    className={`px-2 py-0.5 rounded font-semibold flex items-center gap-1 transition-colors ${
                      dailyReminderFilter === '1w_due'
                        ? 'bg-emerald-700 text-white shadow-2xs'
                        : 'bg-white text-emerald-900 border border-emerald-200 hover:bg-emerald-50'
                    }`}
                    title={`Appointments on ${target1WDate} pending 1-Week reminder`}
                  >
                    <span>1W Due Today:</span>
                    <strong className="font-mono bg-emerald-100 text-emerald-900 px-1 rounded">
                      {candidates1W.length}
                    </strong>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDailyReminderFilter((prev) => (prev === '1d_due' ? 'all' : '1d_due'));
                      setPage(1);
                    }}
                    className={`px-2 py-0.5 rounded font-semibold flex items-center gap-1 transition-colors ${
                      dailyReminderFilter === '1d_due'
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'bg-white text-teal-900 border border-teal-200 hover:bg-teal-50'
                    }`}
                    title={`Appointments on ${formatDateDDMMYYYY(target1DDate)} pending 1-Day reminder (checked from ${formatDateDDMMYYYY(dDayDate)})`}
                  >
                    <span>1D Due ({formatDateDDMMYYYY(target1DDate)}):</span>
                    <strong className="font-mono bg-teal-100 text-teal-900 px-1 rounded">
                      {candidates1D.length}
                    </strong>
                  </button>
                </div>
              </div>
            </div>

            {/* BLACK BOX + PRACTITIONER FILTER ON SAME LINE */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsFutureDatesOpen((prev) => !prev)}
                    className="text-[11px] font-bold flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 transition-colors shrink-0"
                    title="Tap to show or hide future dates"
                  >
                    <Calendar className="w-3.5 h-3.5 text-teal-400" />
                    <span>
                      {slidingSelectedDate === 'all'
                        ? 'Future dates (All)'
                        : `Future dates (${formatDateDDMMYYYY(slidingSelectedDate)})`}
                    </span>
                    {isFutureDatesOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-300" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-300" />
                    )}
                  </button>
                  {slidingSelectedDate !== 'all' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSlidingSelectedDate('all');
                        setDailyReminderFilter('all');
                        setPage(1);
                      }}
                      className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors shrink-0"
                    >
                      All
                    </button>
                  )}
                </div>

                {/* FILTER TOOLBAR: Practitioner Filter at right end of same line */}
                <div className="flex items-center gap-1.5 ml-auto text-xs">
                  <label className="text-[10px] font-semibold text-slate-500 shrink-0">
                    Practitioner Filter:
                  </label>
                  <select
                    value={filterTherapistId}
                    onChange={(e) => {
                      setFilterTherapistId(e.target.value);
                      setPage(1);
                    }}
                    className="px-2 py-1 bg-white border border-slate-300 rounded text-xs text-slate-800 focus:outline-hidden max-w-[190px]"
                  >
                    <option value="all">All Practitioners</option>
                    {therapists.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.residentCode} ({t.name})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Contained vertical sliding container (only visible when black title box is tapped) */}
              {isFutureDatesOpen && (
                <div
                  ref={verticalSlidingRef}
                  className="max-h-36 max-w-[318px] overflow-y-auto space-y-1 pr-1.5 scroll-smooth"
                >
                  {/* Vertical dates list */}
                  {availableFutureDates.map((dateStr) => {
                    const count = baseOtherThanTodayAppointments.filter((a) => a.date === dateStr).length;
                    const isSelected = slidingSelectedDate === dateStr && dailyReminderFilter === 'all';
                    const dateObj = new Date(dateStr + 'T00:00:00');
                    const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'short' });

                    return (
                      <button
                        type="button"
                        key={dateStr}
                        onClick={() => {
                          setSlidingSelectedDate(dateStr);
                          setDailyReminderFilter('all');
                          setPage(1);
                          setIsFutureDatesOpen(false);
                        }}
                        className={`w-[300px] max-w-full text-left px-3 py-1.5 rounded-md text-xs font-semibold flex items-center justify-between transition-colors ${
                          isSelected
                            ? 'bg-teal-700 text-white shadow-2xs'
                            : 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[10px] font-mono uppercase font-bold px-1.5 py-0.5 rounded ${
                              isSelected ? 'bg-teal-800 text-teal-100' : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {dayName}
                          </span>
                          <span className="font-mono">{formatDateDDMMYYYY(dateStr)}</span>
                        </div>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                            isSelected ? 'bg-teal-800 text-teal-100 font-bold' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {count} {count === 1 ? 'apt' : 'apts'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* CLEAN FOCUSED TABLE: Status and Room columns CANCELLED as requested! */}
          {/* Actions: Contains both 1-Week and 1-Day WhatsApp reminder actions! */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs table-fixed">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-2.5 px-2.5 w-[22%]">Date & Time</th>
                  <th className="py-2.5 px-2.5 w-auto">Patient</th>
                  <th className="py-2.5 pl-2 pr-2 w-[200px]">Practitioner</th>
                  <th className="py-2.5 pl-2 pr-1 ml-0 text-left w-[150.859375px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {paginatedFutureAppointments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-slate-400">
                      No future appointments matching the selected filters.
                    </td>
                  </tr>
                ) : (
                  paginatedFutureAppointments.map((apt, idx) => {
                    const patient = patientMap.get(apt.patientId);
                    const therapist = therapistMap.get(apt.therapistId);
                    const isRescheduled = apt.status === 'rescheduled';
                    const is1WDue = apt.date === target1WDate && !apt.whatsappReminder1WeekSent;
                    const is1DDue = apt.date === target1DDate && !apt.whatsappReminder1DaySent;

                    const groupKey = `${apt.date}__${isRescheduled ? 'resch' : 'norm'}__${apt.startTime}__${apt.therapistId}`;
                    const prevApt = idx > 0 ? paginatedFutureAppointments[idx - 1] : null;
                    const prevGroupKey = prevApt
                      ? `${prevApt.date}__${prevApt.status === 'rescheduled' ? 'resch' : 'norm'}__${prevApt.startTime}__${prevApt.therapistId}`
                      : null;
                    const isGroupStart = groupKey !== prevGroupKey;
                    let groupSize = 1;
                    if (isGroupStart) {
                      for (let i = idx + 1; i < paginatedFutureAppointments.length; i++) {
                        const nextApt = paginatedFutureAppointments[i];
                        const nextKey = `${nextApt.date}__${nextApt.status === 'rescheduled' ? 'resch' : 'norm'}__${nextApt.startTime}__${nextApt.therapistId}`;
                        if (nextKey === groupKey) {
                          groupSize++;
                        } else {
                          break;
                        }
                      }
                    }
                    const slotHasUnsynced =
                      isGroupStart &&
                      paginatedFutureAppointments
                        .slice(idx, idx + groupSize)
                        .some((slotApt) =>
                          needsAppointmentSheetSync(slotApt, appointments, patientMap, hasConnectedSheet)
                        );

                    return (
                      <tr
                        key={apt.id}
                        className={`hover:bg-slate-50/80 transition-colors ${
                          isRescheduled ? 'bg-amber-50/40' : ''
                        }`}
                      >
                        {/* 1. Date & Time */}
                        {isGroupStart && (
                          <td
                            rowSpan={groupSize}
                            className="py-1.5 px-2.5 align-middle bg-white border-r border-slate-100"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-900 font-mono text-xs leading-tight">
                                {formatDateDDMMYYYY(apt.date)}
                              </span>
                              {slotHasUnsynced && (
                                <span
                                  title="Unsynced to Google Sheet"
                                  aria-label="Unsynced to Google Sheet"
                                  className="inline-flex items-center shrink-0"
                                >
                                  <CloudOff className="w-3.5 h-3.5 text-amber-600" />
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-slate-600 text-[11px] block leading-tight mt-0.5">
                              {formatTimeDisplay(apt.startTime)}
                            </span>
                          </td>
                        )}

                        {/* 2. Patient Name & Concise Status */}
                        <td
                          className="py-1.5 px-2.5 font-bold text-slate-900 cursor-pointer hover:text-teal-800 align-middle"
                          onClick={() => onSelectAppointment(apt)}
                        >
                          <div className="space-y-0.5 min-w-0">
                            <span className="block truncate text-xs leading-tight">{patient?.fullName || 'Patient'}</span>
                            <div className="flex items-center gap-1 flex-wrap">
                              {apt.status === 'no-show' && (
                                <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-purple-800 bg-purple-100/90 px-1 py-0.2 rounded border border-purple-300">
                                  <AlertTriangle className="w-2.5 h-2.5 text-purple-700" />
                                  <span>No-Show</span>
                                </span>
                              )}
                              {isRescheduled && (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-amber-900 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
                                    <RefreshCw className="w-2.5 h-2.5 text-amber-700" />
                                    <span>Rescheduled</span>
                                  </span>
                                )}
                                {is1WDue && (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-800 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-300">
                                    <Bell className="w-2.5 h-2.5 text-emerald-600" />
                                    <span>1W Due</span>
                                  </span>
                                )}
                                {is1DDue && (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-teal-800 bg-teal-50 px-1 py-0.2 rounded border border-teal-300">
                                    <Clock className="w-2.5 h-2.5 text-teal-600" />
                                    <span>1D Due</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                        {/* 3. Practitioner */}
                        {isGroupStart && (
                          <td
                            rowSpan={groupSize}
                            className="py-1.5 px-2 align-middle bg-white border-x border-slate-100"
                          >
                            <span
                              className="font-semibold text-teal-900 block truncate whitespace-nowrap text-xs leading-tight"
                              title={`${therapist?.residentCode || ''} · ${therapist?.name || ''}`}
                            >
                              {therapist?.name || therapist?.residentCode}
                            </span>
                          </td>
                        )}

                        {/* 4. Shortened Actions: WhatsApp Reminders (1W & 1D), Sheet, and Reschedule below */}
                        <td className="py-1.5 pl-2 pr-1 text-left align-middle">
                          <div className="flex flex-col items-start gap-1">
                            <div className="flex items-center justify-start gap-1 shrink-0">
                            {/* ACTION 1: 1-Week WhatsApp Reminder */}
                            {apt.whatsappReminder1WeekSent ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openWhatsAppModal(apt, '1_week');
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded border border-slate-200 bg-slate-100 text-slate-400 hover:bg-slate-200/60 cursor-pointer transition-colors shadow-none shrink-0"
                                title="WhatsApp 1-week reminder already sent. Click to review."
                              >
                                <Check className="w-2.5 h-2.5 text-slate-400" />
                                <span>1W</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTapSend1WWhatsApp(apt);
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs transition-colors shrink-0"
                                title="Send 1-Week Advance WhatsApp Reminder"
                              >
                                <MessageSquare className="w-2.5 h-2.5 text-emerald-100" />
                                <span>1W</span>
                              </button>
                            )}

                            {/* ACTION 2: 1-Day WhatsApp Reminder */}
                            {apt.whatsappReminder1DaySent ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openWhatsAppModal(apt, '1_day');
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded border border-slate-200 bg-slate-100 text-slate-400 hover:bg-slate-200/60 cursor-pointer transition-colors shadow-none shrink-0"
                                title="WhatsApp 1-day reminder already sent. Click to review."
                              >
                                <Check className="w-2.5 h-2.5 text-slate-400" />
                                <span>1D</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTapSend1DWhatsApp(apt);
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded bg-teal-600 hover:bg-teal-700 text-white shadow-2xs transition-colors shrink-0"
                                title="Send 1-Day Advance WhatsApp Reminder"
                              >
                                <Clock className="w-2.5 h-2.5 text-teal-100" />
                                <span>1D</span>
                              </button>
                            )}

                            </div>
                            {/* ACTION 4: Reschedule below 1W / 1D (text only, no box) */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenRescheduleModal(apt);
                              }}
                              className="inline-flex items-center gap-0.5 p-0 text-[10px] font-medium text-teal-700 hover:text-teal-900 hover:underline bg-transparent border-0 transition-colors cursor-pointer shrink-0 leading-tight"
                              title="Reschedule this patient"
                            >
                              <span>Reschedule ✎</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls (> 8 entries show in next page) */}
          <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 mt-auto">
            <span>
              Showing{' '}
              <strong className="text-slate-900">
                {paginatedFutureAppointments.length > 0 ? (page - 1) * pageSize + 1 : 0}–
                {Math.min(page * pageSize, filteredFutureAppointments.length)}
              </strong>{' '}
              of {filteredFutureAppointments.length} entries (8 per page)
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-2.5 py-1 rounded bg-white border border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 font-medium"
              >
                Previous
              </button>
              <span className="font-mono px-2 font-bold text-slate-800">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="px-2.5 py-1 rounded bg-white border border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 font-medium"
              >
                Next Page
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODAL 1: CHECK-IN PATIENT ON D-DAY (30-min window verification)          */}
      {/* ========================================================================= */}
      {registeringApt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-[350px] max-w-full bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900">
                D-day registration gate
              </h3>
              <button
                onClick={() => setRegisteringApt(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCheckInSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                <div className="w-[300px] max-w-full p-3 bg-teal-50 border border-teal-200 rounded-lg text-teal-950 space-y-0.5">
                  <p className="font-bold text-sm text-slate-900">
                    {patientMap.get(registeringApt.patientId)?.fullName || 'Patient'}
                  </p>
                  <p className="text-[11px] text-teal-800">
                    Practitioner: <strong className="text-teal-950">{therapistMap.get(registeringApt.therapistId)?.name}</strong> ({therapistMap.get(registeringApt.therapistId)?.residentCode})
                  </p>
                </div>

                {/* Box of time check in same line followed by arrival timestamp on the right */}
                <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 items-stretch">
                  <div className="p-2.5 sm:p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-col justify-center">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1 whitespace-nowrap">
                      Time Check
                    </label>
                    <div className="font-mono font-bold text-slate-900 text-sm whitespace-nowrap">
                      {formatTimeDisplay(registeringApt.startTime)}
                    </div>
                  </div>

                  <div className="w-[191.796875px] max-w-full p-2.5 sm:p-3 bg-white border border-slate-300 rounded-lg min-w-0">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Arrival Timestamp
                    </label>
                    <input
                      type="time"
                      value={customCheckInTime}
                      onChange={(e) => setCustomCheckInTime(e.target.value)}
                      className="block w-[135.796875px] max-w-full box-border px-1.5 py-1 border border-slate-300 rounded font-sans font-bold tracking-tight text-slate-900 text-xs bg-white focus:outline-teal-600"
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                {isTerminalOutcomeStatus(registeringApt.status) ? (
                  <span className="text-xs font-medium text-slate-500 py-1">
                    Check-in is locked once the appointment is {registeringApt.status}.
                  </span>
                ) : (
                  <>
                    {registeringApt.registeredAt && (
                      <button
                        type="button"
                        onClick={handleUndoCheckIn}
                        className="px-3.5 py-1.5 font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors"
                        title="Undo this check-in and restore to unregistered"
                      >
                        Undo Check-In
                      </button>
                    )}
                    <button
                      type="submit"
                      className="px-4 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-sm"
                    >
                      Record Check-In
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: RESCHEDULE APPOINTMENT POP-OUT BOX                               */}
      {/* Requirement: Pop out a box to enable select new date and time,            */}
      {/* then still remain in the list but swap the line to the last of the day    */}
      {/* with the status of rescheduled.                                           */}
      {/* ========================================================================= */}
      {reschedulingApt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-lg bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-amber-100 text-amber-900 rounded-lg">
                  <RefreshCw className="w-4 h-4 text-amber-700" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {reschedulingApt.status === 'pending_approval'
                      ? 'Suggest Another Date / Time to Patient'
                      : 'Reschedule Patient Appointment'}
                  </h3>
                </div>
              </div>
              <button
                onClick={() => {
                  setReschedulingApt(null);
                  setReschedulingWaitingEntry(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            {/* Form to Select New Date & Time */}
            <form onSubmit={handleConfirmReschedule} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {rescheduleError && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{rescheduleError}</span>
                  </div>
                )}
                {/* Unified Box containing Date/Time & Practitioner */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                    {/* 2. Pick New Date */}
                    <div className="shrink-0">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Select New Date:
                      </label>
                      <input
                        type="date"
                        min={dDayDate}
                        value={rescheduleNewDate}
                        onChange={(e) => {
                          setRescheduleNewDate(e.target.value);
                          setRescheduleNewStartTime('');
                        }}
                        className="w-40 px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono text-xs"
                        required
                      />
                    </div>

                    {/* Pick New Time */}
                    <div className="min-w-0 flex-1">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Select New Time:
                      </label>
                      {rescheduleDayAvailability.isWorkingDay && rescheduleDayAvailability.openSlots.length > 0 ? (
                        <select
                          value={rescheduleNewStartTime}
                          onChange={(e) => setRescheduleNewStartTime(e.target.value)}
                          className="w-full min-w-0 px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono text-xs"
                          required
                        >
                          <option value="">-- Choose available slot --</option>
                          {rescheduleDayAvailability.openSlots.map((slot) => (
                            <option key={slot.time} value={slot.time}>
                              {formatTimeDisplay(slot.time)} – {formatTimeDisplay(slot.endTime)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <select
                          disabled
                          value=""
                          className="w-full min-w-0 px-3 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-400 font-mono text-xs cursor-not-allowed"
                        >
                          <option value="">no available slot</option>
                        </select>
                      )}
                    </div>
                  </div>

                  {/* 3. Assign Practitioner */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Assign Practitioner:
                    </label>
                    {availableRescheduleTherapists.length > 0 ? (
                      <select
                        value={rescheduleTherapistId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setRescheduleTherapistId(nextId);
                          const nextTherapist = therapistMap.get(nextId);
                          if (nextTherapist && reschedulingApt && rescheduleNewDate && rescheduleNewStartTime) {
                            const dur =
                              reschedulingApt.durationMinutes ||
                              (reschedulingApt.caseType === 'new_case' ? 60 : 30);
                            const computed = computeTherapistSlotsForDate(
                              nextTherapist,
                              rescheduleNewDate,
                              appointments.filter((a) => a.id !== reschedulingApt.id),
                              dur
                            );
                            const stillOpen =
                              computed.isWorkingDay &&
                              computed.slots.some((s) => s.isAvailable && s.time === rescheduleNewStartTime);
                            if (!stillOpen) {
                              setRescheduleNewStartTime('');
                            }
                          }
                        }}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                        required
                      >
                        {availableRescheduleTherapists.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.residentCode})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        disabled
                        value=""
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-400 text-xs cursor-not-allowed"
                      >
                        <option value="">No practitioner available on this date</option>
                      </select>
                    )}
                  </div>
                </div>
              </div>

              {/* Reschedule Confirmation Action */}
              <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => {
                    setReschedulingApt(null);
                    setReschedulingWaitingEntry(null);
                  }}
                  className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    !rescheduleNewDate ||
                    !rescheduleNewStartTime ||
                    !rescheduleTherapistId ||
                    !rescheduleDayAvailability.isWorkingDay
                  }
                  className="px-4 py-2 font-bold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-sm"
                >
                  <span>Confirm &amp; notify patient</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: WHATSAPP REMINDER DISPATCH MODAL (1-Week, 1-Day, Reschedule)      */}
      {/* ========================================================================= */}
      {whatsAppModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-lg bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 bg-emerald-100 text-emerald-800 rounded-lg shrink-0">
                  <MessageSquare className="w-4 h-4 text-emerald-700" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    {whatsAppModalData.type === '1_week'
                      ? 'WhatsApp 1-Week Advance Reminder'
                      : whatsAppModalData.type === '1_day'
                      ? 'WhatsApp 1-Day Advance Reminder (Tomorrow)'
                      : whatsAppModalData.type === 'slot_confirmed'
                      ? 'WhatsApp Confirmation (Inform External Patient)'
                      : whatsAppModalData.type === 'suggest_reschedule'
                      ? 'WhatsApp Suggest Alternative Date / Time'
                      : 'WhatsApp Reschedule & Inconvenience Assistance'}
                  </h3>
                  <p className="text-[11px] text-slate-500 font-mono truncate">
                    Recipient: {whatsAppModalData.patient.fullName} ({whatsAppModalData.patient.contactNo})
                  </p>
                </div>
              </div>
              <button
                onClick={() => setWhatsAppModalData(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded shrink-0"
              >
                ✕
              </button>
            </div>

            {/* Scrollable Message Preview */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">Pre-Formatted WhatsApp Message:</span>
                <button
                  type="button"
                  onClick={handleCopyMessage}
                  className="text-emerald-700 hover:text-emerald-900 flex items-center gap-1 font-semibold"
                >
                  {copiedSuccess ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSuccess ? 'Copied!' : 'Copy Text'}</span>
                </button>
              </div>

              <div className="p-3 bg-emerald-50/40 border border-emerald-200 rounded-lg whitespace-pre-wrap font-sans text-slate-800 leading-relaxed">
                {whatsAppModalData.messageText}
              </div>
            </div>

            {/* Fixed Action buttons */}
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setWhatsAppModalData(null)}
                className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Close
              </button>

              <button
                type="button"
                onClick={handleConfirmWhatsAppDispatch}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-sm transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>
                  {whatsAppModalData.type === 'slot_confirmed'
                    ? 'Send WhatsApp to Inform Patient'
                    : whatsAppModalData.type === 'suggest_reschedule'
                    ? 'Send Suggested Slot via WhatsApp'
                    : 'Open in WhatsApp & Mark as Sent'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: SLOT IS OCCUPIED WARNING POPUP                                  */}
      {/* ========================================================================= */}
      {occupiedSlotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-sm bg-white rounded-xl shadow-2xl border-2 border-rose-300 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="flex-1 overflow-y-auto p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-700 mx-auto flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-slate-900">Slot is occupied</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  The time slot{' '}
                  <strong className="font-mono text-slate-900">{formatTimeDisplay(occupiedSlotModal.time)}</strong>{' '}
                  on <strong className="text-slate-900">{formatDateDDMMYYYY(occupiedSlotModal.date)}</strong>{' '}
                  under <strong>{occupiedSlotModal.therapistName}</strong> is already occupied
                  {occupiedSlotModal.occupantName ? ` by ${occupiedSlotModal.occupantName}` : ''}.
                </p>
                <p className="text-[11px] font-semibold text-rose-700">
                  Only one booking is allowed per time block. Please select a different slot.
                </p>
              </div>
            </div>
            <div className="shrink-0 p-4 border-t border-slate-100 bg-slate-50">
              <button
                type="button"
                onClick={() => setOccupiedSlotModal(null)}
                className="w-full py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 5: OFFER & BOOK SLOT FROM ADMIN WAITING LIST                        */}
      {/* ========================================================================= */}
      {promotingWaitingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-md bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900">
                Schedule Waiting List Patient: {promotingWaitingEntry.patientName}
              </h3>
              <button
                type="button"
                onClick={() => setPromotingWaitingEntry(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handlePromoteWaitingList} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {(promoError || promoPreview?.promoCap.isAtCapacity || promoPreview?.occupantText) && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 space-y-2">
                    {promoError && (
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>{promoError}</span>
                      </div>
                    )}
                    {promoPreview?.promoCap.isAtCapacity && (
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>
                          Daily clinic limit reached (20 patients booked across all bookings on{' '}
                          {formatDateDDMMYYYY(promoPreview.promoDate)}). Please select another date.
                        </span>
                      </div>
                    )}
                    {promoPreview?.occupantText && (
                      <div
                        className={`flex items-start gap-2 ${
                          promoError || promoPreview?.promoCap.isAtCapacity
                            ? 'pt-2 border-t border-rose-200'
                            : ''
                        }`}
                      >
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <span className="font-semibold text-slate-900">
                          This time slot have been booked by {promoPreview.occupantText}, do you want to add extra patient to the same slot?
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Slot Time:
                  </label>
                  <input
                    type="time"
                    value={promoSlotTime}
                    onChange={(e) => {
                      setPromoSlotTime(e.target.value);
                      setSheetConflictOccupant(null);
                    }}
                    className="w-[396px] px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Assign Resident:
                  </label>
                  <select
                    value={promoTherapistId}
                    onChange={(e) => {
                      setPromoTherapistId(e.target.value);
                      setSheetConflictOccupant(null);
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    required
                  >
                    {operatingPromoTherapists.length === 0 ? (
                      <option value="">No resident operating at this day/time</option>
                    ) : (
                      operatingPromoTherapists.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.residentCode})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div className="shrink-0 flex justify-between items-center gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={handleSuggestAnotherDateFromWaitingList}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Suggest Another Date</span>
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPromo || operatingPromoTherapists.length === 0}
                  className="px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg shadow-sm"
                >
                  {isSubmittingPromo ? 'Booking...' : 'Confirm Booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
