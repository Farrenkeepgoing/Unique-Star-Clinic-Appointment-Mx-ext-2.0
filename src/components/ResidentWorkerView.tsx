import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Therapist,
  Appointment,
  Patient,
  WaitingListEntry,
  CaseType,
} from '../types';
import {
  computeTherapistSlotsForDate,
  formatTimeDisplay,
  checkDailyCapacity,
  isMondayClosed,
  isDoctorAvailableOnDate,
  isDateInPast,
  isDateTimeInPast,
  getClinicCurrentDate,
  getMalaysiaCurrentDateTime,
  formatDateDDMMYYYY,
  timeToMinutes,
  minutesToTime,
  parseScheduleDescriptionToDays,
  getClinicCurrentTime,
  formatWaitingTimeWindow,
} from '../utils/slots';
import {
  updateAppointmentStatus,
  saveAppointment,
  savePatient,
  updateWaitingListStatus,
  updateTherapist,
  findConflictingAppointment,
  rescheduleAppointment,
  markAppointmentFollowUpAssigned,
  needsAppointmentSheetSync,
} from '../utils/storage';
import { getAccessToken } from '../utils/googleAuth';
import {
  getStoredSpreadsheetId,
  checkSlotOccupiedInGoogleSheet,
  markAppointmentCompletedInGoogleSheet,
  syncAppointmentToGoogleSheet,
} from '../utils/googleSheetsSync';
import { markResidentsUnsyncedLocally } from '../utils/firestorePortalSync';
import {
  Calendar as CalendarIcon,
  Clock,
  User,
  Plus,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  ChevronUp,
  ChevronDown,
  MapPin,
  CalendarCheck,
  Ban,
  ArrowRight,
  Edit3,
  Check,
  CalendarPlus,
  X,
  Bell,
  Camera,
  Upload,
  CloudOff,
} from 'lucide-react';

interface ResidentWorkerViewProps {
  currentResident: Therapist;
  allTherapists: Therapist[];
  appointments: Appointment[];
  patients: Patient[];
  waitingList: WaitingListEntry[];
  onSwitchResident: (therapistId: string) => void;
  onSelectAppointment: (appointment: Appointment) => void;
  onRefresh: () => void;
  onSyncResidentsToPortal?: () => void;
  isSyncingResidents?: boolean;
  hasUnsyncedResidents?: boolean;
  followUpRequest?: {
    appointmentId: string;
    patientId: string;
    nonce: number;
  } | null;
  onConsumeFollowUpRequest?: () => void;
  isGoogleSheetsConnected?: boolean;
}

/**
 * Helper to format operating days & hours into aligned lines from the resident's live scheduleDescription.
 * Rule: "no need mention mon closed. Align operating days and hours in 2 line if different operating time."
 */
function formatOperatingScheduleLines(desc: string): string[] {
  if (!desc || !desc.trim()) return [];

  const parenEntries: string[] = [];
  const main = desc.replace(/\(([^)]+)\)/g, (_m, inner) => {
    const trimmedInner = inner.trim();
    if (trimmedInner && !/^closed\s+on\s+mondays?$|^mon(?:day)?\s*closed$/i.test(trimmedInner)) {
      parenEntries.push(trimmedInner);
    }
    return '';
  });

  // Strip any mention of monday closed
  const cleaned = main
    .replace(/;\s*clinics?\s+operate\s+all\s+days[^\n;]*/gi, '')
    .replace(/[;·]\s*clinic\s+closed\s+on\s+mondays?/gi, '')
    .replace(/[;·]\s*mon(?:day)?\s*closed/gi, '')
    .replace(/clinic\s+closed\s+on\s+mondays?/gi, '')
    .replace(/closed\s+on\s+mondays?/gi, '')
    .replace(/closed\s+mondays?/gi, '')
    .replace(/\bmon(?:day)?\s+closed\b/gi, '')
    .trim();

  const parts = cleaned
    .split(/[;·|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const combined = [...parts, ...parenEntries];
  return combined.length > 0 ? combined : [desc.trim()];
}

function formatLateDuration(lateMinutes: number): string {
  if (lateMinutes < 60) {
    return `${lateMinutes}m late`;
  }
  const hrs = Math.floor(lateMinutes / 60);
  const mins = lateMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m late` : `${hrs}h late`;
}

export const ResidentWorkerView: React.FC<ResidentWorkerViewProps> = ({
  currentResident,
  allTherapists,
  appointments,
  patients,
  waitingList,
  onSwitchResident,
  onSelectAppointment,
  onRefresh,
  onSyncResidentsToPortal,
  isSyncingResidents = false,
  hasUnsyncedResidents = false,
  followUpRequest,
  onConsumeFollowUpRequest,
  isGoogleSheetsConnected,
}) => {
  const currentDate = getClinicCurrentDate();
  const [mytNow, setMytNow] = useState(() => getMalaysiaCurrentDateTime());

  useEffect(() => {
    const timer = setInterval(() => {
      setMytNow(getMalaysiaCurrentDateTime());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Vertical sliding date ref
  const verticalSlidingRef = useRef<HTMLDivElement>(null);

  // Default initial date
  const defaultInitialDate = useMemo(() => {
    const [y, m, d] = currentDate.split('-').map(Number);
    for (let i = 0; i < 14; i++) {
      const cur = new Date(y, m - 1, d + i);
      const curStr = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(
        cur.getDate()
      ).padStart(2, '0')}`;
      const avail = isDoctorAvailableOnDate(currentResident, curStr);
      if (avail.isAvailable) {
        return curStr;
      }
    }
    return currentDate;
  }, [currentResident, currentDate]);

  // Selected date: 'current' (today & future), 'all', or specific date YYYY-MM-DD
  const [selectedDate, setSelectedDate] = useState<string>('current');
  const [isFutureDatesOpen, setIsFutureDatesOpen] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'booked_appointments' | 'waiting_list'>('booked_appointments');

  // Profile Edit Modal State: "keep room no and operating days, hour editable in profile"
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [editRoomNumber, setEditRoomNumber] = useState(currentResident.roomNumber);
  const [editScheduleLine1, setEditScheduleLine1] = useState('');
  const [editScheduleLine2, setEditScheduleLine2] = useState('');

  // Profile Photo Edit Modal State
  const [isEditingPhoto, setIsEditingPhoto] = useState(false);
  const [photoDraftUrl, setPhotoDraftUrl] = useState(currentResident.avatarUrl);
  const [hasNewPhotoUpload, setHasNewPhotoUpload] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);
  const photoFileInputRef = useRef<HTMLInputElement>(null);

  // Sync edit state when doctor switches
  useEffect(() => {
    setEditRoomNumber(currentResident.roomNumber);
    const lines = formatOperatingScheduleLines(currentResident.scheduleDescription);
    setEditScheduleLine1(lines[0] || '');
    setEditScheduleLine2(lines[1] || '');
    setPhotoDraftUrl(currentResident.avatarUrl);
    setHasNewPhotoUpload(false);
    setPhotoError(null);
  }, [currentResident]);

  const handleOpenPhotoModal = () => {
    setPhotoDraftUrl(currentResident.avatarUrl);
    setHasNewPhotoUpload(false);
    setPhotoError(null);
    setIsEditingPhoto(true);
  };

  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setPhotoError('Please choose a valid image file (JPG, PNG, WebP, etc.).');
      return;
    }

    setPhotoError(null);
    setIsProcessingPhoto(true);

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        setPhotoError('Could not read the selected image.');
        setIsProcessingPhoto(false);
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const targetSize = 160;
          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const minSide = Math.min(img.width, img.height);
            const sx = (img.width - minSide) / 2;
            const sy = (img.height - minSide) / 2;
            ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);
            setPhotoDraftUrl(canvas.toDataURL('image/jpeg', 0.78));
            setHasNewPhotoUpload(true);
          } else {
            setPhotoDraftUrl(rawDataUrl);
            setHasNewPhotoUpload(true);
          }
        } catch {
          setPhotoDraftUrl(rawDataUrl);
        } finally {
          setIsProcessingPhoto(false);
        }
      };
      img.onerror = () => {
        setPhotoError('Could not load the selected image.');
        setIsProcessingPhoto(false);
      };
      img.src = rawDataUrl;
    };
    reader.onerror = () => {
      setPhotoError('Failed to read image file.');
      setIsProcessingPhoto(false);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfilePhoto = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = photoDraftUrl.trim();
    if (!cleaned || !hasNewPhotoUpload) {
      setPhotoError('Please upload a photo from your device first.');
      return;
    }
    updateTherapist({
      ...currentResident,
      avatarUrl: cleaned,
    });
    markResidentsUnsyncedLocally();
    setIsEditingPhoto(false);
    setActionSuccessNotice(`Updated profile photo for ${currentResident.name}.`);
    setTimeout(() => setActionSuccessNotice(null), 4000);
    onRefresh();
  };

  // Arrange / Book new appointment modal
  const [isArrangeModalOpen, setIsArrangeModalOpen] = useState(false);
  const [arrangeDate, setArrangeDate] = useState<string>(
    selectedDate !== 'all' && selectedDate !== 'current' ? selectedDate : defaultInitialDate
  );
  const [arrangeTime, setArrangeTime] = useState<string>('');
  const [caseType, setCaseType] = useState<CaseType>('recurring_case');
  const [selectedPatientId, setSelectedPatientId] = useState<string>(patients[0]?.id || '');
  const [isNewPatient, setIsNewPatient] = useState(false);
  const [newPatientName, setNewPatientName] = useState('');
  const [newPatientPhone, setNewPatientPhone] = useState('');
  const [newPatientEmail, setNewPatientEmail] = useState('');
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [arrangeError, setArrangeError] = useState<string | null>(null);

  // Modal: "After mark completed, dr can pick to assign new appointment date."
  const [assignNewDateModal, setAssignNewDateModal] = useState<{
    patient: Patient;
    completedAppointmentId?: string;
  } | null>(null);
  const [assignTargetDate, setAssignTargetDate] = useState<string>(defaultInitialDate);
  const [assignTargetTime, setAssignTargetTime] = useState<string>('');
  const [assignCaseType, setAssignCaseType] = useState<CaseType>('recurring_case');
  const [assignNotes, setAssignNotes] = useState<string>('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const [actionSuccessNotice, setActionSuccessNotice] = useState<string | null>(null);
  const [occupiedSlotModal, setOccupiedSlotModal] = useState<{
    therapistName: string;
    date: string;
    time: string;
    occupantName?: string;
  } | null>(null);
  const [sheetDisconnectedModal, setSheetDisconnectedModal] = useState<string | null>(null);

  // Promoting waiting list patient modal
  const [promotingWaitingEntry, setPromotingWaitingEntry] = useState<WaitingListEntry | null>(null);
  const [promoSlotTime, setPromoSlotTime] = useState<string>('');
  const [promoError, setPromoError] = useState<string | null>(null);

  // Reschedule booked appointment modal
  const [reschedulingApt, setReschedulingApt] = useState<Appointment | null>(null);
  const [rescheduleNewDate, setRescheduleNewDate] = useState<string>('');
  const [rescheduleNewStartTime, setRescheduleNewStartTime] = useState<string>('');
  const [rescheduleReason, setRescheduleReason] = useState<string>('Schedule adjustment request');
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  const patientMap = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);

  useEffect(() => {
    if (!followUpRequest) return;
    const pat =
      patientMap.get(followUpRequest.patientId) ||
      patients.find((p) => p.id === followUpRequest.patientId);
    if (pat) {
      setAssignNewDateModal({
        patient: pat,
        completedAppointmentId: followUpRequest.appointmentId,
      });
      setAssignTargetDate(defaultInitialDate);
      setAssignTargetTime('');
      setAssignCaseType('recurring_case');
      setAssignNotes('');
      setAssignError(null);
    }
    onConsumeFollowUpRequest?.();
  }, [followUpRequest, patientMap, patients, defaultInitialDate, onConsumeFollowUpRequest]);

  // Operating schedule lines formatted from live scheduleDescription, with no mention of Monday closed
  const operatingScheduleLines = useMemo(() => {
    return formatOperatingScheduleLines(currentResident.scheduleDescription);
  }, [currentResident]);

  // Generate sequence of dates for vertical sliding picker (next 21 days)
  const slidingDates = useMemo(() => {
    const dates: Array<{
      dateStr: string;
      dayLabel: string;
      weekdayLabel: string;
      isAvailable: boolean;
      reason?: string;
      workingHoursText?: string;
    }> = [];

    const [y, m, d] = currentDate.split('-').map(Number);
    for (let i = 0; i < 21; i++) {
      const targetDate = new Date(y, m - 1, d + i);
      const dateStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(targetDate.getDate()).padStart(2, '0')}`;
      const weekdayLabel = targetDate.toLocaleDateString('en-US', { weekday: 'short' });
      const dayLabel = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

      const check = isDoctorAvailableOnDate(currentResident, dateStr);

      dates.push({
        dateStr,
        dayLabel,
        weekdayLabel,
        isAvailable: check.isAvailable,
        reason: check.reason,
        workingHoursText: check.workingHoursText,
      });
    }
    return dates;
  }, [currentDate, currentResident]);

  // Vertical sliding scroll controls
  const scrollVertical = (direction: 'up' | 'down') => {
    if (verticalSlidingRef.current) {
      const offset = direction === 'up' ? -80 : 80;
      verticalSlidingRef.current.scrollBy({ top: offset, behavior: 'smooth' });
    }
  };

  // All booked appointments for this resident doctor strictly sorted from sooner to latest
  const myBookedAppointmentsSoonerToLatest = useMemo(() => {
    return appointments
      .filter(
        (apt) =>
          apt.therapistId === currentResident.id &&
          apt.status !== 'cancelled' &&
          !apt.followUpAssigned
      )
      .sort((a, b) => {
        if (a.date !== b.date) {
          return a.date.localeCompare(b.date);
        }
        return timeToMinutes(a.startTime) - timeToMinutes(b.startTime);
      });
  }, [appointments, currentResident.id]);

  // Filtered by selected date / range ('current' = today onwards, 'all' = all dates, or YYYY-MM-DD)
  const displayedAppointments = useMemo(() => {
    if (selectedDate === 'current') {
      return myBookedAppointmentsSoonerToLatest.filter((apt) => apt.date >= currentDate);
    }
    if (selectedDate === 'all') {
      return myBookedAppointmentsSoonerToLatest;
    }
    return myBookedAppointmentsSoonerToLatest.filter((apt) => apt.date === selectedDate);
  }, [myBookedAppointmentsSoonerToLatest, selectedDate, currentDate]);

  const hasConnectedSheet = isGoogleSheetsConnected ?? Boolean(getStoredSpreadsheetId());
  const hasResidentUnsynced = useMemo(() => {
    if (!hasConnectedSheet) return false;
    return displayedAppointments.some((apt) =>
      needsAppointmentSheetSync(apt, appointments, patientMap, hasConnectedSheet)
    );
  }, [hasConnectedSheet, displayedAppointments, appointments, patientMap]);

  // Unique booked dates for date picker dropdown
  const availableBookedDates = useMemo(() => {
    const filtered =
      selectedDate === 'all'
        ? myBookedAppointmentsSoonerToLatest
        : myBookedAppointmentsSoonerToLatest.filter((a) => a.date >= currentDate);
    const dates = Array.from(new Set(filtered.map((a) => a.date)));
    return dates.sort();
  }, [myBookedAppointmentsSoonerToLatest, selectedDate, currentDate]);

  // Waiting list entries for this resident
  const relevantWaitingList = useMemo(() => {
    return waitingList.filter(
      (w) =>
        w.status === 'waiting' &&
        (!w.preferredTherapistId || w.preferredTherapistId === currentResident.id)
    );
  }, [waitingList, currentResident.id]);

  // Clinic-wide daily capacity for the Arrange Appointment modal date (all roles combined)
  const arrangeDateCapacity = useMemo(() => {
    return checkDailyCapacity(arrangeDate, appointments);
  }, [arrangeDate, appointments]);

  // Open available slots for arrange modal
  const arrangeAvailableSlots = useMemo(() => {
    const duration = caseType === 'new_case' ? 60 : 30;
    const computed = computeTherapistSlotsForDate(
      currentResident,
      arrangeDate,
      appointments,
      duration
    );
    return computed.slots.filter(
      (s) => s.isAvailable && !isDateTimeInPast(arrangeDate, s.time)
    );
  }, [currentResident, arrangeDate, appointments, caseType]);

  // Open available slots for assign new appointment modal
  const assignAvailableSlots = useMemo(() => {
    const duration = assignCaseType === 'new_case' ? 60 : 30;
    const computed = computeTherapistSlotsForDate(
      currentResident,
      assignTargetDate,
      appointments,
      duration
    );
    return computed.slots.filter(
      (s) => s.isAvailable && !isDateTimeInPast(assignTargetDate, s.time)
    );
  }, [currentResident, assignTargetDate, appointments, assignCaseType]);

  // Save profile changes (room no, operating days & hours)
  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const combinedSchedule = [editScheduleLine1.trim(), editScheduleLine2.trim()]
      .filter(Boolean)
      .join('; ') || currentResident.scheduleDescription;

    const savedDate = getClinicCurrentDate();
    const savedTime = getClinicCurrentTime();
    const parsedSchedule = parseScheduleDescriptionToDays(
      combinedSchedule,
      currentResident.scheduleByDay
    );
    const baseHistory =
      currentResident.scheduleHistory && currentResident.scheduleHistory.length > 0
        ? [...currentResident.scheduleHistory]
        : [
            {
              effectiveDate: '1970-01-01',
              effectiveTime: '00:00',
              scheduleByDay: currentResident.scheduleByDay,
            },
          ];
    const filteredHistory = baseHistory.filter(
      (entry) =>
        entry.effectiveDate < savedDate ||
        (entry.effectiveDate === savedDate && entry.effectiveTime < savedTime)
    );

    const updated: Therapist = {
      ...currentResident,
      roomNumber: editRoomNumber.trim() || currentResident.roomNumber,
      scheduleDescription: combinedSchedule,
      scheduleByDay: parsedSchedule,
      scheduleHistory: [
        ...filteredHistory,
        {
          effectiveDate: savedDate,
          effectiveTime: savedTime,
          scheduleByDay: parsedSchedule,
        },
      ],
    };

    updateTherapist(updated);
    setIsEditingProfile(false);
    setActionSuccessNotice(
      'Room no & operating hours saved. Tap "Sync to Patient App" to publish updates to the Patient Portal.'
    );
    setTimeout(() => setActionSuccessNotice(null), 5000);
    onRefresh();
  };

  // Mark Completed action: "After mark completed, dr can pick to assign new appointment date."
  const handleMarkCompleted = async (apt: Appointment) => {
    const patient = patientMap.get(apt.patientId);
    if (!patient) return;

    const targetSheetId = getStoredSpreadsheetId();
    if (targetSheetId) {
      try {
        const token = await getAccessToken();
        if (!token) {
          setSheetDisconnectedModal(
            'Google Sheet is disconnected or access token expired. Reconnect your Google Sheet and try again.'
          );
          return;
        }
        await markAppointmentCompletedInGoogleSheet(token, targetSheetId, apt, patient.fullName);
      } catch (err: any) {
        setSheetDisconnectedModal(
          err.message || 'Google Sheet is disconnected or unable to edit. Reconnect your Google Sheet and try again.'
        );
        return;
      }
    }

    // 1. Mark status as completed
    updateAppointmentStatus(apt.id, 'completed', 'Completed by clinician.', currentResident.name);
    onRefresh();

    // 2. Pop out box allowing doctor to pick and assign a new follow-up appointment date
    setAssignNewDateModal({
      patient,
      completedAppointmentId: apt.id,
    });
    setAssignTargetDate(defaultInitialDate);
    setAssignTargetTime('');
    setAssignCaseType('recurring_case');
    setAssignNotes('');
    setAssignError(null);
  };

  // Open assign new date modal directly for any patient
  const handleOpenAssignNewDate = (apt: Appointment) => {
    const patient = patientMap.get(apt.patientId);
    if (!patient) return;

    setAssignNewDateModal({
      patient,
      completedAppointmentId: apt.id,
    });
    setAssignTargetDate(defaultInitialDate);
    setAssignTargetTime('');
    setAssignCaseType('recurring_case');
    setAssignNotes('');
    setAssignError(null);
  };

  // Reschedule available slots for selected reschedule date
  const rescheduleDayAvailability = useMemo(() => {
    if (!reschedulingApt || !rescheduleNewDate) {
      return { isWorkingDay: false, openSlots: [] as ReturnType<typeof computeTherapistSlotsForDate>['slots'] };
    }
    const duration =
      reschedulingApt.durationMinutes || (reschedulingApt.caseType === 'new_case' ? 60 : 30);
    const computed = computeTherapistSlotsForDate(
      currentResident,
      rescheduleNewDate,
      appointments.filter((a) => a.id !== reschedulingApt.id),
      duration
    );
    return {
      isWorkingDay: computed.isWorkingDay,
      openSlots: (computed.slots || []).filter(
        (s) => s.isAvailable && !isDateTimeInPast(rescheduleNewDate, s.time)
      ),
    };
  }, [reschedulingApt, rescheduleNewDate, currentResident, appointments]);

  // Open reschedule modal from booked appointment status
  const handleOpenRescheduleModal = (apt: Appointment) => {
    setReschedulingApt(apt);
    const initialDate = apt.date >= currentDate ? apt.date : defaultInitialDate;
    setRescheduleNewDate(initialDate);
    setRescheduleNewStartTime('');
    setRescheduleReason(
      apt.registrationStatus === 'late_or_missed'
        ? 'Failed D-day 30-min check-in window — rescheduling session'
        : 'Schedule adjustment request'
    );
    setRescheduleError(null);
  };

  // Confirm reschedule submission
  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reschedulingApt || !rescheduleNewDate || !rescheduleNewStartTime) {
      setRescheduleError('Please select both a valid date and an available time slot.');
      return;
    }

    if (
      isDateInPast(rescheduleNewDate) ||
      isDateTimeInPast(rescheduleNewDate, rescheduleNewStartTime)
    ) {
      setRescheduleError('Unable to reschedule appointments to a date and time that has already passed.');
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
    const newEndTime = minutesToTime(timeToMinutes(rescheduleNewStartTime) + duration);

    const localConflict = findConflictingAppointment(
      currentResident.id,
      rescheduleNewDate,
      rescheduleNewStartTime,
      newEndTime,
      reschedulingApt.id
    );
    if (localConflict) {
      const occupant = patientMap.get(localConflict.patientId)?.fullName;
      setOccupiedSlotModal({
        therapistName: currentResident.name,
        date: rescheduleNewDate,
        time: rescheduleNewStartTime,
        occupantName: occupant,
      });
      return;
    }

    const targetSheetId = getStoredSpreadsheetId();
    let activeToken: string | null = null;
    if (targetSheetId) {
      activeToken = await getAccessToken();
      if (activeToken) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          activeToken,
          targetSheetId,
          rescheduleNewDate,
          rescheduleNewStartTime,
          currentResident
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: currentResident.name,
            date: rescheduleNewDate,
            time: rescheduleNewStartTime,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }
    }

    rescheduleAppointment(
      reschedulingApt.id,
      rescheduleNewDate,
      rescheduleNewStartTime,
      newEndTime,
      rescheduleReason.trim() || undefined,
      currentResident.name
    );

    const patient = patientMap.get(reschedulingApt.patientId);

    if (targetSheetId && activeToken) {
      try {
        await syncAppointmentToGoogleSheet(
          activeToken,
          targetSheetId,
          {
            ...reschedulingApt,
            date: rescheduleNewDate,
            startTime: rescheduleNewStartTime,
            endTime: newEndTime,
            status: 'rescheduled',
          },
          patient,
          currentResident
        );
      } catch (err) {
        console.warn('Could not sync rescheduled slot to Google Sheet:', err);
      }
    }

    setActionSuccessNotice(
      `Rescheduled ${patient?.fullName || 'Patient'} to ${formatDateDDMMYYYY(
        rescheduleNewDate
      )} at ${formatTimeDisplay(rescheduleNewStartTime)}.`
    );
    setTimeout(() => setActionSuccessNotice(null), 5000);
    setReschedulingApt(null);
    onRefresh();
  };

  // Submit new assigned appointment
  const handleConfirmAssignNewAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignNewDateModal || !assignTargetDate || !assignTargetTime) {
      setAssignError('Please select both a valid date and available time slot.');
      return;
    }

    if (isDateInPast(assignTargetDate) || isDateTimeInPast(assignTargetDate, assignTargetTime)) {
      setAssignError('Unable to schedule appointments in the past.');
      return;
    }

    const assignCap = checkDailyCapacity(assignTargetDate, appointments);
    if (assignCap.isAtCapacity) {
      setAssignError(
        `Daily clinic limit reached (20 patients booked across all bookings on ${formatDateDDMMYYYY(
          assignTargetDate
        )}). Please select another date.`
      );
      return;
    }

    const duration = assignCaseType === 'new_case' ? 60 : 30;
    const [h, m] = assignTargetTime.split(':').map(Number);
    const startMin = h * 60 + m;
    const endMin = startMin + duration;
    const endTime = minutesToTime(endMin);

    const localConflict = findConflictingAppointment(
      currentResident.id,
      assignTargetDate,
      assignTargetTime,
      endTime
    );
    if (localConflict) {
      const occupant = patientMap.get(localConflict.patientId)?.fullName;
      setOccupiedSlotModal({
        therapistName: currentResident.name,
        date: assignTargetDate,
        time: assignTargetTime,
        occupantName: occupant,
      });
      return;
    }

    const targetSheetId = getStoredSpreadsheetId();
    let assignToken: string | null = null;
    if (targetSheetId) {
      assignToken = await getAccessToken();
      if (assignToken) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          assignToken,
          targetSheetId,
          assignTargetDate,
          assignTargetTime,
          currentResident
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: currentResident.name,
            date: assignTargetDate,
            time: assignTargetTime,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }
    }

    const assignedApt = saveAppointment({
      patientId: assignNewDateModal.patient.id,
      therapistId: currentResident.id,
      date: assignTargetDate,
      startTime: assignTargetTime,
      endTime,
      durationMinutes: duration,
      caseType: assignCaseType,
      sessionType:
        assignCaseType === 'new_case'
          ? 'New Case Comprehensive Evaluation'
          : 'Follow-up Recurring Physical Therapy',
      status: 'confirmed',
      clinicalNotes: assignNotes.trim() || 'Follow-up assigned after session completion.',
      reminderSent: false,
      calendarSynced: false,
      sheetSynced: false,
      bookedByRole: 'resident_worker',
      bookedByStaffName: currentResident.name,
      adminApproved: true,
    });

    if (targetSheetId && assignToken) {
      try {
        await syncAppointmentToGoogleSheet(
          assignToken,
          targetSheetId,
          assignedApt,
          assignNewDateModal.patient,
          currentResident
        );
      } catch (err) {
        console.warn('Could not auto-sync assigned appointment to Google Sheet:', err);
      }
    }

    if (assignNewDateModal.completedAppointmentId) {
      markAppointmentFollowUpAssigned(assignNewDateModal.completedAppointmentId);
    }

    setActionSuccessNotice(
      `New follow-up appointment assigned for ${assignNewDateModal.patient.fullName} on ${assignTargetDate} at ${formatTimeDisplay(
        assignTargetTime
      )}.`
    );
    setTimeout(() => setActionSuccessNotice(null), 5000);

    setAssignNewDateModal(null);
    onRefresh();
  };

  // Submit Arrange Appointment
  const handleArrangeAppointmentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setArrangeError(null);

    if (!arrangeTime) {
      setArrangeError('Please select a valid time slot within doctor working hours.');
      return;
    }

    if (isDateInPast(arrangeDate) || isDateTimeInPast(arrangeDate, arrangeTime)) {
      setArrangeError('Unable to add appointments on a date and time that has already passed.');
      return;
    }

    const arrangeCap = checkDailyCapacity(arrangeDate, appointments);
    if (arrangeCap.isAtCapacity) {
      setArrangeError(
        `Daily clinic limit reached (20 patients booked across all bookings on ${formatDateDDMMYYYY(
          arrangeDate
        )}). Please select another date.`
      );
      return;
    }

    const duration = caseType === 'new_case' ? 60 : 30;
    const [h, m] = arrangeTime.split(':').map(Number);
    const startMin = h * 60 + m;
    const endMin = startMin + duration;
    const endTime = minutesToTime(endMin);

    const localConflict = findConflictingAppointment(
      currentResident.id,
      arrangeDate,
      arrangeTime,
      endTime
    );
    if (localConflict) {
      const occupant = patientMap.get(localConflict.patientId)?.fullName;
      setOccupiedSlotModal({
        therapistName: currentResident.name,
        date: arrangeDate,
        time: arrangeTime,
        occupantName: occupant,
      });
      return;
    }

    const targetSheetId = getStoredSpreadsheetId();
    let arrangeToken: string | null = null;
    if (targetSheetId) {
      arrangeToken = await getAccessToken();
      if (arrangeToken) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          arrangeToken,
          targetSheetId,
          arrangeDate,
          arrangeTime,
          currentResident
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: currentResident.name,
            date: arrangeDate,
            time: arrangeTime,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }
    }

    let targetPatientId = selectedPatientId;
    let targetPatientObj: Patient | undefined = patients.find((p) => p.id === selectedPatientId);

    if (isNewPatient) {
      if (!newPatientName.trim() || !newPatientPhone.trim()) {
        setArrangeError('Please provide patient name and contact number.');
        return;
      }
      const created = savePatient({
        fullName: newPatientName.trim(),
        contactNo: newPatientPhone.trim(),
        email: `${newPatientName.trim().toLowerCase().replace(/[^a-z0-9]/g, '')}@clinic.local`,
        dateOfBirth: '',
        gender: 'Other',
        address: 'Clinic Client',
        emergencyContact: {
          name: 'Contact on File',
          phone: newPatientPhone.trim(),
          relationship: 'Emergency Contact',
        },
        medicalNotes: clinicalNotes ? `Initial: ${clinicalNotes}` : 'Scheduled by resident clinician.',
        therapyFocus: 'General Physical Therapy',
        avatarColor: currentResident.colorBadge,
      });
      targetPatientId = created.id;
      targetPatientObj = created;
    }

    const arrangedApt = saveAppointment({
      patientId: targetPatientId,
      therapistId: currentResident.id,
      date: arrangeDate,
      startTime: arrangeTime,
      endTime,
      durationMinutes: duration,
      caseType,
      sessionType:
        caseType === 'new_case'
          ? 'New Case Comprehensive Evaluation'
          : 'Recurring Physical Therapy Session',
      status: 'confirmed',
      clinicalNotes: clinicalNotes.trim() || undefined,
      reminderSent: false,
      calendarSynced: false,
      sheetSynced: false,
      bookedByRole: 'resident_worker',
      bookedByStaffName: currentResident.name,
      adminApproved: true,
    });

    if (targetSheetId && arrangeToken) {
      try {
        await syncAppointmentToGoogleSheet(
          arrangeToken,
          targetSheetId,
          arrangedApt,
          targetPatientObj,
          currentResident
        );
      } catch (err) {
        console.warn('Could not auto-sync arranged appointment to Google Sheet:', err);
      }
    }

    setIsArrangeModalOpen(false);
    setArrangeTime('');
    setClinicalNotes('');
    setIsNewPatient(false);
    setActionSuccessNotice('Appointment successfully arranged.');
    onRefresh();
  };

  // Promote waiting list patient
  const handlePromoteWaitingList = async (e: React.FormEvent) => {
    e.preventDefault();
    setPromoError(null);
    if (!promotingWaitingEntry || !promoSlotTime) return;

    const promoDate = defaultInitialDate;
    if (isDateInPast(promoDate) || isDateTimeInPast(promoDate, promoSlotTime)) {
      setPromoError('Unable to schedule appointments in the past.');
      return;
    }

    const promoCap = checkDailyCapacity(promoDate, appointments);
    if (promoCap.isAtCapacity) {
      setPromoError(
        `Daily clinic limit reached (20 patients booked across all bookings on ${formatDateDDMMYYYY(
          promoDate
        )}). Please select another date.`
      );
      return;
    }

    const duration = promotingWaitingEntry.caseType === 'new_case' ? 60 : 30;
    const [h, m] = promoSlotTime.split(':').map(Number);
    const startMin = h * 60 + m;
    const endMin = startMin + duration;
    const endTime = minutesToTime(endMin);

    const localConflict = findConflictingAppointment(
      currentResident.id,
      promoDate,
      promoSlotTime,
      endTime
    );
    if (localConflict) {
      const occupant = patientMap.get(localConflict.patientId)?.fullName;
      setOccupiedSlotModal({
        therapistName: currentResident.name,
        date: promoDate,
        time: promoSlotTime,
        occupantName: occupant,
      });
      return;
    }

    const targetSheetId = getStoredSpreadsheetId();
    let promoToken: string | null = null;
    if (targetSheetId) {
      promoToken = await getAccessToken();
      if (promoToken) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          promoToken,
          targetSheetId,
          promoDate,
          promoSlotTime,
          currentResident
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: currentResident.name,
            date: promoDate,
            time: promoSlotTime,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }
    }

    let patient = patients.find(
      (p) => p.email.toLowerCase() === promotingWaitingEntry.email.toLowerCase()
    );
    if (!patient) {
      patient = savePatient({
        fullName: promotingWaitingEntry.patientName,
        contactNo: promotingWaitingEntry.contactNo,
        email: promotingWaitingEntry.email,
        dateOfBirth: '',
        gender: 'Other',
        address: '',
        emergencyContact: {
          name: 'Emergency Contact',
          phone: promotingWaitingEntry.contactNo,
          relationship: 'Contact',
        },
        medicalNotes: promotingWaitingEntry.notes || 'Promoted from priority waiting list.',
        therapyFocus: 'Rehabilitation Focus',
        avatarColor: currentResident.colorBadge,
      });
    }

    const promoApt = saveAppointment({
      patientId: patient.id,
      therapistId: currentResident.id,
      date: promoDate,
      startTime: promoSlotTime,
      endTime,
      durationMinutes: duration,
      caseType: promotingWaitingEntry.caseType,
      sessionType:
        promotingWaitingEntry.caseType === 'new_case'
          ? 'New Case (Promoted from Waiting List)'
          : 'Recurring Session (Promoted from Waiting List)',
      status: 'confirmed',
      clinicalNotes: `Promoted from waiting list. ${promotingWaitingEntry.notes || ''}`,
      reminderSent: false,
      calendarSynced: false,
      sheetSynced: false,
      bookedByRole: 'resident_worker',
      bookedByStaffName: currentResident.name,
      adminApproved: true,
    });

    if (targetSheetId && promoToken) {
      try {
        await syncAppointmentToGoogleSheet(
          promoToken,
          targetSheetId,
          promoApt,
          patient,
          currentResident
        );
      } catch (err) {
        console.warn('Could not auto-sync promoted waiting list appointment to Google Sheet:', err);
      }
    }

    updateWaitingListStatus(promotingWaitingEntry.id, 'booked');
    setPromotingWaitingEntry(null);
    setActionSuccessNotice(`Waiting list patient ${promotingWaitingEntry.patientName} successfully scheduled.`);
    setTimeout(() => setActionSuccessNotice(null), 4000);
    onRefresh();
  };

  return (
    <div className="space-y-6">
      {/* Pop out box for Action Success */}
      {actionSuccessNotice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm bg-white rounded-xl shadow-2xl border border-slate-200 p-5 space-y-3 text-xs relative animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  <CheckCircle className="w-5 h-5 text-emerald-600" />
                </div>
                <span className="text-sm font-bold text-slate-900">{actionSuccessNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionSuccessNotice(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* RESIDENT PROFILE CARD                                                     */}
      {/* Rules:                                                                    */}
      {/* - Keep room no and operating days, hour editable in profile.              */}
      {/* - No need mention mon closed.                                             */}
      {/* - Align operating days and hours in 2 line if different operating time.   */}
      {/* - Cancel specialty, keep waiting list only.                               */}
      {/* ========================================================================= */}
      <div
        className="relative rounded-xl p-5 bg-white border border-slate-200 text-slate-800 shadow-2xs"
      >
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-5">
          <div className="flex items-start gap-4">
            <img
              src={currentResident.avatarUrl}
              alt={currentResident.name}
              referrerPolicy="no-referrer"
              role="button"
              tabIndex={0}
              title="Tap to edit profile photo"
              onClick={handleOpenPhotoModal}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleOpenPhotoModal();
                }
              }}
              className="w-16 h-16 rounded-xl object-cover border border-slate-200 shadow-2xs shrink-0 cursor-pointer hover:ring-2 hover:ring-teal-500 hover:brightness-95 transition-all"
            />
            <div className="space-y-1.5">
              {/* Line 1: Name of resident */}
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
                  {currentResident.name}
                </h1>
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded border text-teal-800 bg-teal-50 border-teal-200">
                  {currentResident.residentCode}
                </span>
              </div>

              {/* Specialty cancelled as requested ("Cancel specialty") */}

              {/* Line 2: Room No (Editable) */}
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <span>
                  Room No: <strong className="text-slate-800">{currentResident.roomNumber}</strong>
                </span>
              </div>

              {/* Line 3 & 4: Operating Days & Hours */}
              <div className="flex items-start gap-1.5 text-xs font-medium pt-0.5 text-slate-600">
                <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                <div className="flex flex-wrap sm:flex-nowrap items-start gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-slate-800 shrink-0 leading-4">Operating Days & Hours:</span>
                  <div className="space-y-0.5 font-mono text-[11px] leading-4 text-slate-700">
                    {operatingScheduleLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`flex items-center gap-1.5 ${idx === 1 ? 'mr-0 pr-0 pt-0' : ''}`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-teal-600" />
                        <span>{line}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>


        </div>

        {/* View mode switcher & Arrange Appointment Button row */}
        {/* Requirement: Only 1 plus symbol followed by arrange appointment and move this button up to replace green box of "available hours...". Cancel the "selected date..." in front of arrange appointment button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-4 pt-3.5 border-t border-slate-100 text-xs">
          {/* Tabs: "keep waiting list only" */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('booked_appointments')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1.5 ${
                activeTab === 'booked_appointments'
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              <span>Booked ({myBookedAppointmentsSoonerToLatest.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('waiting_list')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-colors relative flex items-center gap-1.5 ${
                activeTab === 'waiting_list'
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Waiting List</span>
              {relevantWaitingList.length > 0 && (
                <span className="ml-1 px-1.5 py-0.2 text-[10px] font-bold bg-amber-200 text-amber-900 rounded-full tabular-nums">
                  {relevantWaitingList.length}
                </span>
              )}
            </button>
          </div>

          {/* "+ Arrange Appointment" button ONLY 1 plus symbol, replaces green box, no "selected date..." in front */}
          <button
            type="button"
            onClick={() => {
              setIsArrangeModalOpen(true);
              setArrangeError(null);
              setArrangeDate(
                selectedDate !== 'all' && selectedDate !== 'current'
                  ? selectedDate
                  : defaultInitialDate
              );
              setArrangeTime('');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Arrange Appointment</span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION: MY BOOKED APPOINTMENTS VIEW                                      */}
      {/* ========================================================================= */}
      {activeTab === 'booked_appointments' && (
        <div className="space-y-4">
          {/* ===================================================================== */}
          {/* REQUIREMENT: "Date selection filter place above the table"            */}
          {/* "Date selection in sliding vertically to pick and choose in one box only" */}
          {/* ===================================================================== */}
          <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 shadow-2xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsFutureDatesOpen((prev) => !prev)}
                  className="text-[11px] font-bold flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 transition-colors shrink-0"
                  title="Tap to show or hide booked dates"
                >
                  <CalendarIcon className="w-3.5 h-3.5 text-teal-400" />
                  <span>
                    {selectedDate === 'current'
                      ? 'Current (Today & Future)'
                      : selectedDate === 'all'
                      ? 'All Dates'
                      : `Future dates (${formatDateDDMMYYYY(selectedDate)})`}
                  </span>
                  {isFutureDatesOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-300" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-300" />
                  )}
                </button>
                <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate('current');
                      setIsFutureDatesOpen(false);
                    }}
                    className={`text-[11px] font-semibold px-2.5 py-0.5 rounded transition-colors ${
                      selectedDate === 'current'
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Current
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate('all');
                      setIsFutureDatesOpen(false);
                    }}
                    className={`text-[11px] font-semibold px-2.5 py-0.5 rounded transition-colors ${
                      selectedDate === 'all'
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All
                  </button>
                </div>
              </div>
            </div>

            {/* Contained vertical sliding container (only visible when black title box is tapped) */}
            {isFutureDatesOpen && (
              <div
                ref={verticalSlidingRef}
                className="max-h-36 max-w-[318px] overflow-y-auto space-y-1 pr-1.5 scroll-smooth"
              >
                {availableBookedDates.length === 0 ? (
                  <p className="text-[11px] text-slate-400 px-1 py-1.5">
                    No booked dates found.
                  </p>
                ) : (
                  availableBookedDates.map((dateStr) => {
                    const count = myBookedAppointmentsSoonerToLatest.filter((a) => a.date === dateStr).length;
                    const isSelected = selectedDate === dateStr;
                    const dateObj = new Date(dateStr + 'T00:00:00');
                    const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'short' });

                    return (
                      <button
                        type="button"
                        key={dateStr}
                        onClick={() => {
                          setSelectedDate(dateStr);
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
                  })
                )}
              </div>
            )}
          </div>

          {/* ===================================================================== */}
          {/* NARROWED COMPACT APPOINTMENTS TABLE                                   */}
          {/* Rules:                                                                */}
          {/* - Cancel room, patient’s contact number, “cancel” action & case type. */}
          {/* - Only keep time to combine duration and recurring in front within    */}
          {/*   the table so that to narrow down the table to fit to avoid sliding  */}
          {/*   horizontally to right.                                              */}
          {/* - After mark completed, dr can pick to assign new appointment date.   */}
          {/* ===================================================================== */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="p-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <CalendarCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <span className="font-bold text-slate-900">
                  Booked Appointments (Sooner to Latest)
                </span>
                <span className="font-mono font-bold text-teal-900 bg-teal-50 px-2 py-0.5 rounded border border-teal-200 text-[11px]">
                  {displayedAppointments.length} Bookings
                </span>
              </div>
              {hasResidentUnsynced && (
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 shrink-0"
                  title="Appointments marked with this icon are not yet synced to Google Sheet"
                >
                  <CloudOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Unsynced</span>
                </span>
              )}
            </div>

            {/* Compact Table */}
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-xs table-fixed">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    {/* 1. Time */}
                    <th className="py-2.5 px-2.5 w-[27%]">Time & Session (In Front)</th>
                    {/* 2. Patient & Status (Combined as per Admin 1) D-Day Gate) */}
                    <th className="py-2.5 px-2.5 w-[35%]">Patient & Status</th>
                    {/* 3. Actions: Mark Completed & Reschedule in one line */}
                    <th className="py-2.5 px-2.5 w-[38%] text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {displayedAppointments.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-10 text-center text-slate-400">
                        No appointments found for the selected view. Use the &quot;+ Arrange Appointment&quot; button above.
                      </td>
                    </tr>
                  ) : (
                    displayedAppointments.map((apt) => {
                      const patient = patientMap.get(apt.patientId);
                      const isCompleted = apt.status === 'completed';
                      const isNoShow = apt.status === 'no-show';
                      const isRescheduled = apt.status === 'rescheduled';
                      const isCancelled = apt.status === 'cancelled';
                      const regMin = apt.registeredAt ? timeToMinutes(apt.registeredAt) : null;
                      const apptMin = timeToMinutes(apt.startTime);
                      const lateMins = regMin !== null ? regMin - apptMin : 0;
                      const isConfirmedOnTime =
                        regMin !== null ? lateMins <= 0 : apt.registrationStatus === 'confirmed_on_time';
                      const isLateOrMissed =
                        regMin !== null ? lateMins > 0 : apt.registrationStatus === 'late_or_missed';
                      const isToRemind =
                        !apt.registeredAt &&
                        !isCompleted &&
                        !isNoShow &&
                        !isCancelled &&
                        !isConfirmedOnTime &&
                        !isLateOrMissed &&
                        (apt.date < mytNow.date ||
                          (apt.date === mytNow.date && apptMin - mytNow.minutes < 30));

                      const rowNeedsSheetSync = needsAppointmentSheetSync(
                        apt,
                        appointments,
                        patientMap,
                        hasConnectedSheet
                      );

                      return (
                        <tr
                          key={apt.id}
                          onClick={() => onSelectAppointment(apt)}
                          className={`hover:bg-slate-50/80 cursor-pointer transition-colors ${
                            isCompleted
                              ? 'bg-emerald-50/20'
                              : isNoShow
                              ? 'bg-purple-50/25'
                              : isConfirmedOnTime
                              ? 'bg-emerald-50/30'
                              : isLateOrMissed
                              ? 'bg-rose-50/30'
                              : isToRemind
                              ? 'bg-amber-50/40'
                              : isRescheduled
                              ? 'bg-amber-50/20'
                              : ''
                          }`}
                        >
                          {/* 1. Time & Date */}
                          <td className="py-2.5 px-2.5 align-middle">
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-slate-900 text-[11px] leading-tight">
                                  {formatTimeDisplay(apt.startTime)} – {formatTimeDisplay(apt.endTime)}
                                </span>
                                {rowNeedsSheetSync && (
                                  <span
                                    title="Unsynced to Google Sheet"
                                    aria-label="Unsynced to Google Sheet"
                                    className="inline-flex items-center shrink-0"
                                  >
                                    <CloudOff className="w-3.5 h-3.5 text-amber-600" />
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-slate-500 font-mono">
                                📅 {formatDateDDMMYYYY(apt.date)}
                              </span>
                            </div>
                          </td>

                          {/* 2. Patient Name & Status (Combined in one column like Admin 1) D-Day Gate) */}
                          <td className="py-2.5 px-2.5 align-middle">
                            <div className="font-bold text-slate-900 truncate text-xs">
                              {patient?.fullName || 'Patient'}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              {isCompleted ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300 leading-tight">
                                  <Check className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
                                  <span>Completed</span>
                                </span>
                              ) : isNoShow ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-purple-800 bg-purple-100 px-1.5 py-0.5 rounded border border-purple-300 leading-tight">
                                  <AlertTriangle className="w-2.5 h-2.5 text-purple-700 shrink-0" />
                                  <span>No-Show</span>
                                </span>
                              ) : isCancelled ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-800 bg-rose-100 px-1.5 py-0.5 rounded border border-rose-300 leading-tight">
                                  <X className="w-2.5 h-2.5 text-rose-700 shrink-0" />
                                  <span>Cancelled</span>
                                </span>
                              ) : isConfirmedOnTime ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300 leading-tight">
                                  <Check className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
                                  <span>Registered{apt.registeredAt ? ` (${apt.registeredAt})` : ''}</span>
                                </span>
                              ) : isLateOrMissed ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-800 bg-rose-100 px-1.5 py-0.5 rounded border border-rose-300 leading-tight">
                                  <AlertTriangle className="w-2.5 h-2.5 text-rose-700 shrink-0" />
                                  <span>Failed{lateMins > 0 ? ` (${formatLateDuration(lateMins)})` : ''}</span>
                                </span>
                              ) : isToRemind ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300 leading-tight">
                                  <Bell className="w-2.5 h-2.5 text-amber-700 shrink-0" />
                                  <span>To remind</span>
                                </span>
                              ) : isRescheduled ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300 leading-tight">
                                  <RefreshCw className="w-2.5 h-2.5 text-amber-700 shrink-0" />
                                  <span>Rescheduled</span>
                                </span>
                              ) : apt.status === 'pending_approval' ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 leading-tight">
                                  <Clock className="w-2.5 h-2.5 text-amber-700 shrink-0" />
                                  <span>Pending Approval</span>
                                </span>
                              ) : apt.status === 'confirmed' ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-800 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200 leading-tight">
                                  <Check className="w-2.5 h-2.5 text-teal-700 shrink-0" />
                                  <span>Confirmed</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 leading-tight">
                                  <Clock className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                                  <span>{apt.date === currentDate ? 'Pending Check-In' : 'Booked'}</span>
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 3. Actions */}
                          <td className="py-2.5 px-2.5 text-right whitespace-nowrap align-middle">
                            <div className="flex flex-nowrap items-center justify-end gap-1.5">
                              {!isCompleted ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleMarkCompleted(apt);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded shadow-2xs transition-colors shrink-0"
                                    title="Mark session as completed and assign next appointment date"
                                  >
                                    <Check className="w-3 h-3" />
                                    <span>Mark Completed</span>
                                  </button>
                                  {!isCancelled && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleOpenRescheduleModal(apt);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded shadow-2xs transition-colors cursor-pointer shrink-0"
                                      title="Reschedule this appointment to a new date and time"
                                    >
                                      <RefreshCw className="w-2.5 h-2.5 text-amber-700" />
                                      <span>Reschedule</span>
                                    </button>
                                  )}
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenAssignNewDate(apt);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded transition-colors shrink-0"
                                  title="Assign new appointment date for this patient"
                                >
                                  <CalendarPlus className="w-3 h-3 text-teal-700" />
                                  <span>+ New Date</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION: WAITING LIST VIEW ("keep waiting list only")                      */}
      {/* ========================================================================= */}
      {activeTab === 'waiting_list' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Priority Waiting List for {currentResident.residentCode}
              </h3>
              <p className="text-xs text-slate-500">
                Patients seeking appointments under {currentResident.name}
              </p>
            </div>
            <span className="text-xs font-bold text-amber-900 bg-amber-50 px-2.5 py-1 rounded border border-amber-300">
              {relevantWaitingList.length} Waiting
            </span>
          </div>

          {relevantWaitingList.length === 0 ? (
            <p className="text-xs text-slate-400 py-10 text-center">
              No patients currently waiting on the priority list.
            </p>
          ) : (
            <div className="space-y-3">
              {relevantWaitingList.map((entry) => (
                <div
                  key={entry.id}
                  className="p-4 border border-amber-200 rounded-xl bg-amber-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm">{entry.patientName}</span>
                      <span className="text-[10px] font-semibold text-amber-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
                        {entry.caseType === 'new_case' ? 'New Case (1h)' : 'Recurring (30m)'}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        Window: {formatWaitingTimeWindow(entry.preferredTimeWindow)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-slate-600">
                      <span className="font-mono">{entry.contactNo}</span>
                    </div>
                    {entry.notes && (
                      <p className="text-slate-600 text-[11px] italic">“{entry.notes}”</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setPromoError(null);
                        setPromotingWaitingEntry(entry);
                        setPromoSlotTime('18:00');
                      }}
                      className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs transition-colors flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Offer & Book Slot</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: EDIT ROOM NO & OPERATING HOURS IN PROFILE                         */}
      {/* Rule: "keep room no and operating days, hour editable in profile,         */}
      {/* no need mention mon closed. Align operating days and hours in 2 line if   */}
      {/* different operating time."                                               */}
      {/* ========================================================================= */}
      {isEditingProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-md bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-teal-100 text-teal-900 rounded-lg">
                  <Edit3 className="w-4 h-4 text-teal-700" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Edit Clinician Profile: {currentResident.residentCode}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Update room location and operating days & shift hours
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEditingProfile(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {/* Room No Input */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Room Number:
                  </label>
                  <input
                    type="text"
                    value={editRoomNumber}
                    onChange={(e) => setEditRoomNumber(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    placeholder="e.g. Room 101 (Floor 1)"
                    required
                  />
                </div>

                {/* Operating Days & Hours Line 1 */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Operating Days & Hours (Line 1):
                  </label>
                  <input
                    type="text"
                    value={editScheduleLine1}
                    onChange={(e) => setEditScheduleLine1(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    placeholder="e.g. Tue – Thu, Sat – Sun: 9:00 AM – 9:00 PM"
                    required
                  />
                </div>

                {/* Operating Days & Hours Line 2 (Optional, if different operating time) */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Operating Days & Hours (Line 2 - if different operating time):
                  </label>
                  <input
                    type="text"
                    value={editScheduleLine2}
                    onChange={(e) => setEditScheduleLine2(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    placeholder="e.g. Fri: 9:00 AM – 6:00 PM"
                  />
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    Leave blank if single operating time. (No need to mention Monday closed).
                  </span>
                </div>
              </div>

              <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setIsEditingProfile(false)}
                  className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-sm"
                >
                  Save Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: ASSIGN NEW APPOINTMENT DATE (Triggered after Mark Completed)    */}
      {/* Rule: "After mark completed, dr can pick to assign new appointment date." */}
      {/* ========================================================================= */}
      {assignNewDateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-lg bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-emerald-100 text-emerald-800 rounded-lg">
                  <CalendarPlus className="w-4 h-4 text-emerald-700" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Session Completed! Assign New Appointment Date
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Schedule next follow-up appointment with {currentResident.residentCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAssignNewDateModal(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmAssignNewAppointment} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {assignError && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{assignError}</span>
                  </div>
                )}

                {/* Patient Header Card */}
                <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg text-emerald-950 space-y-1">
                  <div className="flex items-center justify-between">
                    <strong className="text-sm font-bold text-slate-900">
                      {assignNewDateModal.patient.fullName}
                    </strong>
                    <span className="text-[10px] font-mono text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded font-bold">
                      Patient on File
                    </span>
                  </div>
                  <p className="text-slate-700">
                    Doctor: <strong>{currentResident.name}</strong> ({currentResident.residentCode} ·{' '}
                    {currentResident.roomNumber})
                  </p>
                </div>

                {/* Session Type */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Session Type & Duration:
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAssignCaseType('recurring_case');
                        setAssignTargetTime('');
                      }}
                      className={`p-2 rounded-lg border text-left transition-all ${
                        assignCaseType === 'recurring_case'
                          ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600 font-bold'
                          : 'border-slate-200'
                      }`}
                    >
                      <span>Recurring Case</span>
                      <span className="block font-mono text-teal-700 text-[11px] mt-0.5">30 Minutes</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAssignCaseType('new_case');
                        setAssignTargetTime('');
                      }}
                      className={`p-2 rounded-lg border text-left transition-all ${
                        assignCaseType === 'new_case'
                          ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600 font-bold'
                          : 'border-slate-200'
                      }`}
                    >
                      <span>New Evaluation</span>
                      <span className="block font-mono text-teal-700 text-[11px] mt-0.5">1 Hour (60m)</span>
                    </button>
                  </div>
                </div>

                {/* Date & Time Selectors */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Pick New Date */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Select Follow-up Date:
                    </label>
                    <input
                      type="date"
                      min={currentDate}
                      value={assignTargetDate}
                      onChange={(e) => {
                        setAssignTargetDate(e.target.value);
                        setAssignTargetTime('');
                      }}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                      required
                    />
                  </div>

                  {/* Pick Available Slot */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Select Available Slot:
                    </label>
                    {assignAvailableSlots.length > 0 ? (
                      <select
                        value={assignTargetTime}
                        onChange={(e) => setAssignTargetTime(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                        required
                      >
                        <option value="">-- Choose time slot --</option>
                        {assignAvailableSlots.map((slot) => (
                          <option key={slot.time} value={slot.time}>
                            {formatTimeDisplay(slot.time)} – {formatTimeDisplay(slot.endTime)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="p-2 bg-amber-50 border border-amber-200 rounded text-amber-800 text-[11px]">
                        No open slots on {assignTargetDate}.
                      </p>
                    )}
                  </div>
                </div>

                {/* Clinical Notes */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Follow-up Clinical Notes:
                  </label>
                  <input
                    type="text"
                    value={assignNotes}
                    onChange={(e) => setAssignNotes(e.target.value)}
                    placeholder="e.g. Next session to assess strength exercises and range of motion"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setAssignNewDateModal(null)}
                  className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
                >
                  Done (No Follow-up)
                </button>
                <button
                  type="submit"
                  disabled={!assignTargetDate || !assignTargetTime}
                  className="px-4 py-2 font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg shadow-sm flex items-center gap-1.5"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span>Confirm New Appointment</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: ARRANGE APPOINTMENT (+ Arrange Appointment button)              */}
      {/* ========================================================================= */}
      {isArrangeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-lg bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Arrange Session with {currentResident.name}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  {currentResident.residentCode} · {currentResident.roomNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsArrangeModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleArrangeAppointmentSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden text-xs">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {arrangeError && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{arrangeError}</span>
                  </div>
                )}

                {arrangeDateCapacity.isAtCapacity && (
                  <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg text-amber-950 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Daily clinic limit reached ({arrangeDateCapacity.count} / {arrangeDateCapacity.max} patients booked across patient portal, admin, and doctors on {formatDateDDMMYYYY(arrangeDate)}).
                    </span>
                  </div>
                )}

                {/* Date & Session Type on the same line */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  {/* Date Selection (shrunk box) */}
                  <div className="sm:col-span-5">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Appointment Date:
                    </label>
                    <input
                      type="date"
                      min={currentDate}
                      value={arrangeDate}
                      onChange={(e) => {
                        setArrangeDate(e.target.value);
                        setArrangeTime('');
                      }}
                      className="w-[168.5px] h-[48px] px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono text-xs"
                      required
                    />
                  </div>

                  {/* Case Type selection */}
                  <div className="sm:col-span-7">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Session Type *
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCaseType('recurring_case');
                          setArrangeTime('');
                        }}
                        className={`p-2 rounded-lg border text-left transition-all ${
                          caseType === 'recurring_case'
                            ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600 font-bold'
                            : 'border-slate-200'
                        }`}
                      >
                        <span className="truncate block">Recurring Case</span>
                        <span className="block font-mono text-teal-700 font-semibold mt-0.5 text-[10px]">30 Min</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCaseType('new_case');
                          setArrangeTime('');
                        }}
                        className={`p-2 rounded-lg border text-left transition-all ${
                          caseType === 'new_case'
                            ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600 font-bold'
                            : 'border-slate-200'
                        }`}
                      >
                        <span className="truncate block">New Case</span>
                        <span className="block font-mono text-teal-700 font-semibold mt-0.5 text-[10px]">1 Hour</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Time Slot Selection */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Select Available Time Slot *
                  </label>
                  {arrangeAvailableSlots.length === 0 ? (
                    <p className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-[11px]">
                      No open, non-past slots available on {arrangeDate} during {currentResident.residentCode}&apos;s shift.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto p-1 border border-slate-200 rounded-lg">
                      {arrangeAvailableSlots.map((slot) => {
                        const isSelected = arrangeTime === slot.time;

                        return (
                          <button
                            type="button"
                            key={slot.time}
                            onClick={() => setArrangeTime(slot.time)}
                            className={`p-2 rounded text-center font-mono text-xs transition-colors border ${
                              isSelected
                                ? 'bg-teal-700 text-white font-bold border-teal-800 shadow-2xs'
                                : 'bg-white border-slate-200 hover:bg-teal-50 text-slate-800'
                            }`}
                          >
                            {formatTimeDisplay(slot.time)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Patient Selection */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold text-slate-700">Patient *</label>
                    <button
                      type="button"
                      onClick={() => setIsNewPatient(!isNewPatient)}
                      className="text-teal-700 underline font-medium"
                    >
                      {isNewPatient ? 'Select Existing Patient' : '+ New Patient'}
                    </button>
                  </div>

                  {!isNewPatient ? (
                    <select
                      value={selectedPatientId}
                      onChange={(e) => setSelectedPatientId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName} ({p.contactNo})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="space-y-2 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <input
                        type="text"
                        placeholder="Full Name"
                        value={newPatientName}
                        onChange={(e) => setNewPatientName(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                        required
                      />
                      <div>
                        <input
                          type="tel"
                          placeholder="Contact No"
                          value={newPatientPhone}
                          onChange={(e) => setNewPatientPhone(e.target.value)}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                          required
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Clinical Notes */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Clinical Therapy Notes (Optional)
                  </label>
                  <textarea
                    value={clinicalNotes}
                    onChange={(e) => setClinicalNotes(e.target.value)}
                    placeholder="e.g., Progress review, gait assessment, movement therapy"
                    rows={2}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setIsArrangeModalOpen(false)}
                  className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!arrangeTime || arrangeAvailableSlots.length === 0 || arrangeDateCapacity.isAtCapacity}
                  className="px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg shadow-sm"
                >
                  Confirm & Schedule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Promoted Waiting List Modal */}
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
                {promoError && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{promoError}</span>
                  </div>
                )}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Slot Time:
                  </label>
                  <input
                    type="time"
                    value={promoSlotTime}
                    onChange={(e) => setPromoSlotTime(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    required
                  />
                </div>
              </div>

              <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setPromotingWaitingEntry(null)}
                  className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-sm"
                >
                  Confirm Booking
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Booked Appointment Modal */}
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
                    Reschedule Appointment
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReschedulingApt(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmReschedule} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {rescheduleError && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{rescheduleError}</span>
                  </div>
                )}

                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg space-y-1 text-amber-950">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-sm font-bold text-slate-900 truncate">
                      {patientMap.get(reschedulingApt.patientId)?.fullName || 'Patient'}
                    </strong>
                    <span className="font-mono text-[11px] text-amber-800 bg-amber-100 px-2 py-0.5 rounded font-bold shrink-0">
                      {reschedulingApt.caseType === 'new_case' ? 'New Case (60m)' : 'Recurring (30m)'}
                    </span>
                  </div>
                  <p className="text-slate-700">
                    Current Time:{' '}
                    <span className="font-mono font-bold">{formatDateDDMMYYYY(reschedulingApt.date)}</span> at{' '}
                    <span className="font-mono font-bold">{formatTimeDisplay(reschedulingApt.startTime)}</span>
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                  <div className="shrink-0">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Select New Date:
                    </label>
                    <input
                      type="date"
                      min={currentDate}
                      value={rescheduleNewDate}
                      onChange={(e) => {
                        setRescheduleNewDate(e.target.value);
                        setRescheduleNewStartTime('');
                      }}
                      className="w-40 px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono text-xs"
                      required
                    />
                  </div>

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
                        <option value="">No available slot</option>
                      </select>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Reschedule Reason (Optional):
                  </label>
                  <input
                    type="text"
                    value={rescheduleReason}
                    onChange={(e) => setRescheduleReason(e.target.value)}
                    placeholder="e.g., Patient arrived late / requested new date"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setReschedulingApt(null)}
                  className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!rescheduleNewDate || !rescheduleNewStartTime || !rescheduleDayAvailability.isWorkingDay}
                  className="px-4 py-2 font-bold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-sm flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Confirm Reschedule</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Slot is Occupied Modal Popup */}
      {occupiedSlotModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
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
      {/* Sheet Disconnected Modal Popup */}
      {sheetDisconnectedModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-sm bg-white rounded-xl shadow-2xl border-2 border-amber-300 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="flex-1 overflow-y-auto p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-800 mx-auto flex items-center justify-center">
                <AlertTriangle className="w-6 h-6 text-amber-700" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-slate-900">Reconnect Google Sheet</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {sheetDisconnectedModal}
                </p>
              </div>
            </div>
            <div className="shrink-0 p-4 border-t border-slate-100 bg-slate-50">
              <button
                type="button"
                onClick={() => setSheetDisconnectedModal(null)}
                className="w-full py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                Reconnect Again
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Edit Profile Photo Modal */}
      {isEditingPhoto && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-xs bg-white rounded-xl shadow-2xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 bg-teal-100 text-teal-800 rounded-lg shrink-0">
                  <Camera className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  Edit Profile Photo
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsEditingPhoto(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded shrink-0"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveProfilePhoto} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {photoError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{photoError}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-4">
                  <img
                    src={photoDraftUrl || currentResident.avatarUrl}
                    alt={currentResident.name}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 shadow-xs shrink-0 bg-slate-100"
                  />
                  <div className="flex-1 flex justify-end">
                    <input
                      ref={photoFileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={isProcessingPhoto}
                      onClick={() => photoFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isProcessingPhoto ? 'Processing...' : 'Upload Photo'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="shrink-0 flex justify-end gap-2 px-4 py-2.5 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setIsEditingPhoto(false)}
                  className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isProcessingPhoto || !hasNewPhotoUpload || !photoDraftUrl.trim()}
                  className="px-4 py-1.5 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-sm whitespace-nowrap"
                >
                  Save Photo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
