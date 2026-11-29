import React, { useState, useMemo, useEffect } from 'react';
import { Therapist, Patient, Appointment, CaseType, UserRole, AppointmentStatus } from '../types';
import {
  computeTherapistSlotsForDate,
  formatTimeDisplay,
  checkDailyCapacity,
  isMondayClosed,
  isDateInPast,
  isDateTimeInPast,
  getClinicCurrentDate,
  formatDateDDMMYYYY,
  getTherapistAvailableWorkingDates,
  isTherapistWorkingOnDate,
} from '../utils/slots';
import { saveAppointment, savePatient, findConflictingAppointment } from '../utils/storage';
import { getAccessToken } from '../utils/googleAuth';
import {
  getStoredSpreadsheetId,
  getStoredSpreadsheetName,
  syncAppointmentToGoogleSheet,
  checkSlotOccupiedInGoogleSheet,
} from '../utils/googleSheetsSync';
import { X, Calendar as CalendarIcon, Clock, User, Check, ExternalLink, AlertCircle, AlertTriangle, FileSpreadsheet } from 'lucide-react';

interface SlotBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  therapists: Therapist[];
  patients: Patient[];
  allAppointments: Appointment[];
  preselectedTherapistId?: string;
  preselectedDate?: string;
  preselectedPatientId?: string;
  currentRole?: UserRole;
  currentResidentName?: string;
  onSuccess: (appointment: Appointment) => void;
}

export const SlotBookingModal: React.FC<SlotBookingModalProps> = ({
  isOpen,
  onClose,
  therapists,
  patients,
  allAppointments,
  preselectedTherapistId,
  preselectedDate,
  preselectedPatientId,
  currentRole = 'admin',
  currentResidentName,
  onSuccess,
}) => {
  const [selectedTherapistId, setSelectedTherapistId] = useState<string>(
    preselectedTherapistId || therapists[0]?.id || ''
  );

  const selectedTherapist = useMemo(
    () => therapists.find((t) => t.id === selectedTherapistId) || therapists[0],
    [therapists, selectedTherapistId]
  );

  // Auto filter available working dates for selected practitioner (excluding Monday closures and off-duty days)
  const availableWorkingDates = useMemo(() => {
    return getTherapistAvailableWorkingDates(selectedTherapist, getClinicCurrentDate(), 30);
  }, [selectedTherapist]);

  // Default date follows doctor's available working dates
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const defaultTherapist = therapists.find((t) => t.id === (preselectedTherapistId || therapists[0]?.id)) || therapists[0];
    const working = getTherapistAvailableWorkingDates(defaultTherapist, getClinicCurrentDate(), 30);
    if (preselectedDate && isTherapistWorkingOnDate(defaultTherapist, preselectedDate)) {
      return preselectedDate;
    }
    return working[0] || getClinicCurrentDate();
  });

  // Whenever selected doctor changes, auto-switch to their available working date
  useEffect(() => {
    if (selectedTherapist && !isTherapistWorkingOnDate(selectedTherapist, selectedDate)) {
      if (availableWorkingDates.length > 0) {
        setSelectedDate(availableWorkingDates[0]);
        setSelectedSlotTime(null);
      }
    }
  }, [selectedTherapist, availableWorkingDates]);

  const [selectedSlotTime, setSelectedSlotTime] = useState<string | null>(null);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(
    preselectedPatientId || (patients[0]?.id || '')
  );

  // New patient mode toggle - Only Name and Contact Number as requested
  const [isCreatingNewPatient, setIsCreatingNewPatient] = useState(false);
  const [newPatientName, setNewPatientName] = useState('');
  const [newPatientPhone, setNewPatientPhone] = useState('');

  // Session parameters
  const [sessionType, setSessionType] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [clinicalNotes, setClinicalNotes] = useState('');

  // Booking success confirmation state
  const [confirmedAppointment, setConfirmedAppointment] = useState<Appointment | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [occupiedSlotModal, setOccupiedSlotModal] = useState<{
    therapistName: string;
    date: string;
    time: string;
    occupantName?: string;
  } | null>(null);
  const [sheetsSyncStatus, setSheetsSyncStatus] = useState<{
    synced: boolean;
    sheetName: string;
    url?: string;
    error?: string;
    heldForApproval?: boolean;
    pendingManualSync?: boolean;
  } | null>(null);

  // Dynamic slot computation: recalculates automatically whenever therapist, date, or appointments change
  const slotComputation = useMemo(() => {
    if (!selectedTherapist || !selectedDate) {
      return { isWorkingDay: false, slots: [], daySummary: { total: 0, available: 0, booked: 0, breakTime: '' } };
    }
    return computeTherapistSlotsForDate(selectedTherapist, selectedDate, allAppointments, durationMinutes);
  }, [selectedTherapist, selectedDate, allAppointments, durationMinutes]);

  const selectedSlot = useMemo(() => {
    if (!selectedSlotTime) return null;
    return slotComputation.slots.find((s) => s.time === selectedSlotTime);
  }, [slotComputation, selectedSlotTime]);

  if (!isOpen) return null;

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBookingError(null);

    if (!selectedSlotTime || !selectedSlot) {
      setBookingError('Please choose an available appointment slot.');
      return;
    }

    if (!selectedSlot.isAvailable) {
      setOccupiedSlotModal({
        therapistName: selectedTherapist.name,
        date: selectedDate,
        time: selectedSlot.time,
      });
      return;
    }

    // Rule: "In all tab, unable to add appointments on the date and time passed."
    if (isDateInPast(selectedDate) || isDateTimeInPast(selectedDate, selectedSlot.time)) {
      setBookingError('Unable to add appointments on a date and time that has already passed.');
      return;
    }

    // Check local appointments overlap first (same date, time, practitioner)
    const localConflict = findConflictingAppointment(
      selectedTherapist.id,
      selectedDate,
      selectedSlot.time,
      selectedSlot.endTime
    );
    if (localConflict) {
      const occupant = patients.find((p) => p.id === localConflict.patientId)?.fullName;
      setOccupiedSlotModal({
        therapistName: selectedTherapist.name,
        date: selectedDate,
        time: selectedSlot.time,
        occupantName: occupant,
      });
      return;
    }

    // Check connected Google Sheet cell before booking
    const targetSheetId = getStoredSpreadsheetId();
    let token: string | null = null;
    if (targetSheetId) {
      token = await getAccessToken();
      if (token) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          token,
          targetSheetId,
          selectedDate,
          selectedSlot.time,
          selectedTherapist
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: selectedTherapist.name,
            date: selectedDate,
            time: selectedSlot.time,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }
    }

    let finalPatientId = selectedPatientId;

    if (isCreatingNewPatient) {
      if (!newPatientName.trim() || !newPatientPhone.trim()) {
        setBookingError('Please provide patient name and contact number.');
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
        medicalNotes: 'Clinical intake.',
        therapyFocus: 'General Rehabilitation',
        avatarColor: '#0d9488',
      });
      finalPatientId = created.id;
    }

    if (!finalPatientId) {
      setBookingError('Please select or create a patient profile.');
      return;
    }

    const capacity = checkDailyCapacity(selectedDate, allAppointments);
    if (capacity.isAtCapacity) {
      setBookingError(`Daily capacity limit reached (20 patients booked on ${selectedDate}). Please select another date or add patient to the waiting list.`);
      return;
    }

    if (isMondayClosed(selectedDate)) {
      setBookingError('The clinic is closed on Mondays. Please choose Tuesday through Sunday.');
      return;
    }

    const isPatientPortal = currentRole === 'anonymous_patient';
    const initialStatus: AppointmentStatus = isPatientPortal ? 'pending_approval' : 'confirmed';
    const bookedByStaff = isPatientPortal
      ? 'Patient Portal'
      : currentRole === 'resident_worker'
      ? (currentResidentName || selectedTherapist.name)
      : 'Clinic Admin';

    const calculatedCaseType: CaseType = durationMinutes === 60 ? 'new_case' : 'recurring_case';

    const newApt = saveAppointment({
      patientId: finalPatientId,
      therapistId: selectedTherapist.id,
      date: selectedDate,
      startTime: selectedSlot.time,
      endTime: selectedSlot.endTime,
      durationMinutes,
      caseType: calculatedCaseType,
      sessionType: sessionType || (calculatedCaseType === 'new_case' ? 'New Case Assessment (1 Hour)' : 'Recurring Therapy Session (30 Mins)'),
      status: initialStatus,
      clinicalNotes: clinicalNotes.trim() || undefined,
      reminderSent: false,
      calendarSynced: false,
      sheetSynced: false,
      bookedByRole: currentRole,
      bookedByStaffName: bookedByStaff,
      adminApproved: !isPatientPortal,
    });

    setConfirmedAppointment(newApt);
    onSuccess(newApt);

    // Staff clinician bookings write straight away into Google Sheet when signed in;
    // patient portal requests are held for Admin confirmation and manual Sync (number)
    if (!isPatientPortal) {
      if (targetSheetId && token) {
        const pat = patients.find((p) => p.id === finalPatientId);
        syncAppointmentToGoogleSheet(token, targetSheetId, newApt, pat, selectedTherapist)
          .then((res) => {
            setSheetsSyncStatus({
              synced: true,
              sheetName: getStoredSpreadsheetName(),
              url: res.url,
            });
          })
          .catch((err) => {
            console.warn('Auto sync to Google Sheet warning:', err);
            setSheetsSyncStatus({
              synced: false,
              sheetName: getStoredSpreadsheetName(),
              error: err.message,
            });
          });
      } else if (targetSheetId) {
        setSheetsSyncStatus({
          synced: false,
          sheetName: getStoredSpreadsheetName(),
          pendingManualSync: true,
        });
      }
    } else {
      // Patient portal request: Held pending admin agreement
      setSheetsSyncStatus({
        synced: false,
        sheetName: getStoredSpreadsheetName(),
        heldForApproval: true,
      });
    }
  };

  const currentPatient = patients.find(
    (p) => p.id === (confirmedAppointment ? confirmedAppointment.patientId : selectedPatientId)
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
      <div
        className={`relative w-full ${
          confirmedAppointment ? 'max-w-md' : 'max-w-2xl'
        } bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden`}
      >
        {/* Fixed Modal Header */}
        <div
          className={`shrink-0 flex items-center justify-between ${
            confirmedAppointment ? 'px-4 sm:px-5 py-3.5' : 'px-5 sm:px-6 py-4'
          } border-b border-slate-200 bg-slate-50`}
        >
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {confirmedAppointment
                ? confirmedAppointment.status === 'pending_approval'
                  ? 'Booking Request Submitted'
                  : 'Appointment Confirmed'
                : currentRole === 'anonymous_patient'
                ? 'Request Therapy Appointment'
                : 'Schedule Therapy Appointment'}
            </h2>
            {!confirmedAppointment && (
              <p className="text-xs text-slate-500 mt-0.5">
                {currentRole === 'anonymous_patient'
                  ? 'Patient portal booking requests require clinic admin confirmation.'
                  : 'Direct clinician booking: automatically updates to Google Sheets.'}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {confirmedAppointment ? (
          /* Compact Confirmation State */
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {confirmedAppointment.status === 'pending_approval' ? (
                <div className="p-4 bg-amber-50 border border-amber-300 rounded-lg text-amber-950">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-amber-600 text-white rounded-lg mt-0.5">
                      <Clock className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="font-bold text-sm text-amber-950">
                        Booking Request Dispatched to Admin!
                      </h3>
                      <p className="text-xs text-amber-900 leading-relaxed">
                        Your requested session with <strong>{selectedTherapist.name}</strong> on{' '}
                        <span className="font-semibold">{formatDateDDMMYYYY(confirmedAppointment.date)}</span> at{' '}
                        <span className="font-semibold font-mono">{formatTimeDisplay(confirmedAppointment.startTime)}</span> ({selectedTherapist.roomNumber}) has been submitted to clinic administration.
                      </p>
                      <p className="text-xs text-amber-800">
                        Patient: <strong>{currentPatient?.fullName || 'Registered Patient'}</strong> · {currentPatient?.contactNo}
                      </p>
                      <div className="mt-3 p-2.5 bg-white/90 rounded border border-amber-200 text-[11px] text-amber-950 space-y-1">
                        <p className="font-bold flex items-center gap-1.5">
                          <span>📋 Clinic Admin Agreement Required</span>
                        </p>
                        <p className="text-amber-900 leading-relaxed">
                          In accordance with clinic rules, <strong>slots requested via the Patient Portal are only confirmed once an admin agrees</strong>. Only slots booked by admin and resident workers are updated to Google Sheets. Once approved, your slot will be officially locked and synced.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 bg-teal-50 border border-teal-200 rounded-lg text-teal-900">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-teal-600 text-white rounded-lg shrink-0">
                      <Check className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-sm">Successfully Booked!</h3>
                    </div>
                  </div>
                </div>
              )}

              {/* Google Sheets Sync Confirmation Banner */}
              {sheetsSyncStatus && (
                <div
                  className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
                    sheetsSyncStatus.heldForApproval
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : sheetsSyncStatus.synced || sheetsSyncStatus.pendingManualSync
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      : 'bg-rose-50 border-rose-300 text-rose-950'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet
                      className={`w-4 h-4 shrink-0 ${
                        sheetsSyncStatus.heldForApproval
                          ? 'text-amber-700'
                          : sheetsSyncStatus.synced || sheetsSyncStatus.pendingManualSync
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    />
                    <div>
                      <span className="font-bold">
                        {sheetsSyncStatus.heldForApproval
                          ? 'Google Sheet Sync: Held for Admin Agreement'
                          : sheetsSyncStatus.pendingManualSync
                          ? 'New Appointment Detected for Google Sheet'
                          : sheetsSyncStatus.synced
                          ? 'Google Sheet Updated'
                          : 'Google Sheet Sync'}
                      </span>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {sheetsSyncStatus.heldForApproval
                          ? `Patient portal request is awaiting admin approval. Once an admin confirms, it will appear under the dark green Sync button to add to "${sheetsSyncStatus.sheetName}".`
                          : sheetsSyncStatus.pendingManualSync
                          ? `Slot for "${currentPatient?.fullName || 'Patient'}" under ${selectedTherapist.name} (${formatDateDDMMYYYY(confirmedAppointment.date)}) is ready. Tap the dark green Sync button in Google Sheets to add it to "${sheetsSyncStatus.sheetName}".`
                          : sheetsSyncStatus.synced
                          ? `Patient name "${currentPatient?.fullName || 'Patient'}" entered under ${selectedTherapist.name} for ${formatDateDDMMYYYY(confirmedAppointment.date)} in "${sheetsSyncStatus.sheetName}".`
                          : `Notice: ${sheetsSyncStatus.error || 'Could not auto-write cell.'}`}
                      </p>
                    </div>
                  </div>
                  {sheetsSyncStatus.url && (
                    <a
                      href={sheetsSyncStatus.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-emerald-900 bg-white border border-emerald-300 rounded hover:bg-emerald-100/70 transition-colors shrink-0 shadow-2xs"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>View in Google Sheets</span>
                    </a>
                  )}
                </div>
              )}
            </div>

            <div className="shrink-0 flex justify-end px-4 sm:px-5 py-2.5 border-t border-slate-200 bg-slate-50">
              <button
                onClick={onClose}
                className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Close & Return
              </button>
            </div>
          </div>
        ) : (
          /* Booking Form */
          <form onSubmit={handleBookingSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
            {currentRole === 'anonymous_patient' && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-950 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Patient Portal Booking Request</p>
                  <p className="text-[11px] text-amber-900 mt-0.5">
                    Slots requested via the Patient Portal are sent directly to clinic administration for review. The slot is only confirmed and updated to Google Sheets once an admin agrees.
                  </p>
                </div>
              </div>
            )}

            {bookingError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{bookingError}</span>
              </div>
            )}

            {/* 1. Therapist Selection */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                1. Select Assigned Therapist
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {therapists.map((therapist) => {
                  const isSelected = therapist.id === selectedTherapistId;
                  return (
                    <button
                      type="button"
                      key={therapist.id}
                      onClick={() => {
                        setSelectedTherapistId(therapist.id);
                        setSelectedSlotTime(null);
                      }}
                      className={`text-left p-3 rounded-lg border transition-all ${
                        isSelected
                          ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <img
                          src={therapist.avatarUrl}
                          alt={therapist.name}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-full object-cover shrink-0 border border-slate-200"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">
                            {therapist.name}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {therapist.specialization.split('&')[0]}
                          </p>
                          <p className="text-[10px] text-teal-700 mt-0.5 truncate">
                            {therapist.roomNumber.split('(')[0]}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Date Selection & Duration */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <CalendarIcon className="w-3.5 h-3.5 text-slate-500" />
                  <span>2. Appointment Date</span>
                </label>
                <select
                  value={selectedDate}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    setSelectedSlotTime(null);
                  }}
                  className="w-full text-xs font-mono px-3 py-2 border border-slate-300 rounded-lg focus:outline-teal-600 bg-white"
                >
                  {availableWorkingDates.map((dStr) => {
                    const parts = dStr.split('-').map(Number);
                    const dObj = new Date(parts[0], parts[1] - 1, parts[2]);
                    const weekday = dObj.toLocaleDateString('en-US', { weekday: 'short' });
                    return (
                      <option key={dStr} value={dStr}>
                        {formatDateDDMMYYYY(dStr)} ({weekday})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  <span>Duration</span>
                </label>
                <select
                  value={durationMinutes}
                  onChange={(e) => {
                    const dur = Number(e.target.value);
                    setDurationMinutes(dur);
                    setSessionType(dur === 60 ? 'New Case Comprehensive Evaluation' : 'Recurring Physical Therapy Session');
                    setSelectedSlotTime(null);
                  }}
                  className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-teal-600 bg-white"
                >
                  <option value={30}>30 Minutes (Recurring Case)</option>
                  <option value={60}>60 Minutes / 1 Hour (New Case)</option>
                </select>
              </div>
            </div>

            {/* 3. Live Slot Availability Matrix */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-semibold text-slate-700">
                  3. Available Appointment Slots ({formatDateDDMMYYYY(selectedDate)})
                </label>
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-100 border border-emerald-400 inline-block"></span>
                    Available ({slotComputation.daySummary.available})
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-slate-100 border border-slate-300 inline-block"></span>
                    Booked ({slotComputation.daySummary.booked})
                  </span>
                </div>
              </div>

              {!slotComputation.isWorkingDay ? (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-xs">
                  {selectedTherapist.name} is not scheduled to work on this day of the week. Please select another date.
                </div>
              ) : slotComputation.slots.length === 0 ? (
                <div className="p-4 bg-slate-100 rounded-lg text-slate-600 text-xs text-center">
                  No slots configured for this duration.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-48 overflow-y-auto p-1 border border-slate-200 rounded-lg bg-slate-50/40">
                  {slotComputation.slots.map((slot) => {
                    const isSelected = selectedSlotTime === slot.time;

                    if (slot.isLunchBreak) {
                      return (
                        <div
                          key={slot.time}
                          className="p-2 text-center rounded border border-dashed border-slate-200 bg-slate-100 text-slate-400 text-[11px]"
                          title="Staff clinical break"
                        >
                          <span className="font-mono">{formatTimeDisplay(slot.time)}</span>
                          <span className="block text-[9px] text-slate-400">Break</span>
                        </div>
                      );
                    }

                    if (!slot.isAvailable) {
                      return (
                        <button
                          type="button"
                          key={slot.time}
                          onClick={() =>
                            setOccupiedSlotModal({
                              therapistName: selectedTherapist.name,
                              date: selectedDate,
                              time: slot.time,
                            })
                          }
                          className="p-2 text-center rounded border border-slate-200 bg-slate-100/70 text-slate-400 text-[11px] cursor-not-allowed hover:bg-rose-50 hover:border-rose-200 transition-colors"
                          title={slot.conflictReason || 'Slot is occupied'}
                        >
                          <span className="font-mono line-through">{formatTimeDisplay(slot.time)}</span>
                          <span className="block text-[9px] text-slate-400 truncate">Booked</span>
                        </button>
                      );
                    }

                    return (
                      <button
                        type="button"
                        key={slot.time}
                        onClick={() => setSelectedSlotTime(slot.time)}
                        className={`p-2 text-center rounded border transition-all text-[11px] font-medium ${
                          isSelected
                            ? 'bg-teal-700 text-white border-teal-800 ring-2 ring-teal-500 shadow-xs'
                            : 'bg-white hover:bg-emerald-50 text-slate-800 border-emerald-300 hover:border-emerald-500 shadow-2xs'
                        }`}
                      >
                        <span className="font-mono font-semibold">{formatTimeDisplay(slot.time)}</span>
                        <span className={`block text-[9px] ${isSelected ? 'text-teal-100' : 'text-emerald-700'}`}>
                          Free Slot
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 4. Patient Profile Selection or Inline Creation */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-slate-500" />
                  <span>4. Patient Profile</span>
                </label>
                <button
                  type="button"
                  onClick={() => setIsCreatingNewPatient(!isCreatingNewPatient)}
                  className="text-xs text-teal-700 hover:text-teal-900 font-medium underline"
                >
                  {isCreatingNewPatient ? 'Select Existing Patient' : '+ Register New Patient'}
                </button>
              </div>

              {isCreatingNewPatient ? (
                <div className="p-3 border border-teal-200 bg-teal-50/30 rounded-lg space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-0.5">Full Name *</label>
                    <input
                      type="text"
                      placeholder="e.g. Eleanor Rigby"
                      value={newPatientName}
                      onChange={(e) => setNewPatientName(e.target.value)}
                      className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-0.5">Contact No *</label>
                    <input
                      type="tel"
                      placeholder="+60 12-345 6789"
                      value={newPatientPhone}
                      onChange={(e) => setNewPatientPhone(e.target.value)}
                      className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      required
                    />
                  </div>
                </div>
              ) : (
                <select
                  value={selectedPatientId}
                  onChange={(e) => setSelectedPatientId(e.target.value)}
                  className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-teal-600 bg-white"
                >
                  {patients.map((pat) => (
                    <option key={pat.id} value={pat.id}>
                      {pat.fullName} · {pat.contactNo}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 5. Session Type & Clinical Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Therapy Type (Optional)</label>
                <select
                  value={sessionType}
                  onChange={(e) => setSessionType(e.target.value)}
                  className="w-full text-xs px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Not specified (Optional)</option>
                  <option value="Physical Therapy Clinical Session">Physical Therapy Clinical Session</option>
                  <option value="Initial Comprehensive Intake">Initial Comprehensive Intake</option>
                  <option value="Occupational Fine Motor Rehabilitation">Occupational Fine Motor Rehabilitation</option>
                  <option value="Speech-Language & Voice Acoustics">Speech-Language & Voice Acoustics</option>
                  <option value="Vestibular & Balance Training">Vestibular & Balance Training</option>
                  <option value="Post-Op Follow-up & Progression">Post-Op Follow-up & Progression</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Intake / Preparation Notes</label>
                <input
                  type="text"
                  placeholder="e.g. Bring recent MRI or surgical discharge summary"
                  value={clinicalNotes}
                  onChange={(e) => setClinicalNotes(e.target.value)}
                  className="w-full text-xs px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            </div>

            {/* Fixed Modal Actions */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
              <div className="text-xs text-slate-500">
                {selectedSlot ? (
                  <span>
                    Selected: <strong className="text-slate-900 font-mono">{formatTimeDisplay(selectedSlot.time)}</strong> on{' '}
                    <strong className="text-slate-900">{formatDateDDMMYYYY(selectedDate)}</strong>
                  </span>
                ) : (
                  <span>Please choose a time slot above</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!selectedSlotTime}
                  className={`px-4 py-2 text-xs font-semibold text-white rounded-lg shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                    currentRole === 'anonymous_patient'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                >
                  {currentRole === 'anonymous_patient'
                    ? 'Send Booking Request to Admin'
                    : 'Confirm & Reserve Slot'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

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
                  Only one booking is allowed per time block. Please choose a different time.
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
    </div>
  );
};
