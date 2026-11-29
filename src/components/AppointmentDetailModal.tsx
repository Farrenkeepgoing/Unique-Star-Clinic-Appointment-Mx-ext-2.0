import React, { useMemo, useState } from 'react';
import { Appointment, Patient, Therapist, AppointmentStatus, UserRole, StatusHistoryEntry } from '../types';
import {
  updateAppointmentStatus,
  markCalendarSynced,
  approveAndConfirmPatientBooking,
  declinePatientBooking,
  findConflictingAppointment,
  normalizeStatusHistory,
  formatStatusStageLabel,
  updatePatient,
} from '../utils/storage';
import { formatTimeDisplay, formatDateDDMMYYYY } from '../utils/slots';
import { getCachedAccessToken, googleSignIn } from '../utils/googleAuth';
import {
  getStoredSpreadsheetId,
  syncAppointmentToGoogleSheet,
  checkSlotOccupiedInGoogleSheet,
  markAppointmentCompletedInGoogleSheet,
} from '../utils/googleSheetsSync';
import { updatePortalRequestInFirestore } from '../utils/firestorePortalSync';
import { buildSlotConfirmationWhatsAppMessage, buildWhatsAppWebUrl } from '../utils/whatsappReminders';
import {
  X,
  Calendar,
  Clock,
  Phone,
  MapPin,
  Pencil,
  ExternalLink,
  Download,
  Send,
  CheckCircle,
  XCircle,
  AlertTriangle,
  AlertCircle,
  History,
  FileText,
  Check,
  Bell,
  FileSpreadsheet,
} from 'lucide-react';

interface AppointmentDetailModalProps {
  appointment: Appointment | null;
  onClose: () => void;
  patient?: Patient;
  therapist?: Therapist;
  allAppointments?: Appointment[];
  therapists?: Therapist[];
  onRefresh?: () => void;
  currentRole?: UserRole;
  onRequestResidentFollowUp?: (appointment: Appointment, patient: Patient) => void;
}

const GENERIC_THERAPY_PLACEHOLDERS = new Set([
  'recurring physical therapy session',
  'new case comprehensive evaluation',
  'follow-up recurring physical therapy',
  'recurring therapy session (30 mins)',
  'new case clinical assessment (1 hour)',
  'recurring therapy session',
  'new case comprehensive assessment',
  'recurring follow-up session',
  'physical therapy clinical session',
]);

const STAGE_RANK: Record<string, number> = {
  completed: 5,
  'no-show': 5,
  cancelled: 5,
  registered: 4,
  rescheduled: 3,
  confirmed: 2,
  booked: 2,
};

export const AppointmentDetailModal: React.FC<AppointmentDetailModalProps> = ({
  appointment,
  onClose,
  patient,
  therapist,
  allAppointments,
  therapists = [],
  onRefresh,
  currentRole,
  onRequestResidentFollowUp,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'details' | 'history'>('details');
  const [statusNote, setStatusNote] = useState('');
  const [cancellationReason, setCancellationReason] = useState('');
  const [showCancelPrompt, setShowCancelPrompt] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [whatsAppConfirmationUrl, setWhatsAppConfirmationUrl] = useState<string | null>(null);
  const [occupiedSlotModal, setOccupiedSlotModal] = useState<{
    therapistName: string;
    date: string;
    time: string;
    occupantName?: string;
  } | null>(null);
  const [isEditingPatient, setIsEditingPatient] = useState(false);
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editDob, setEditDob] = useState('');
  const [patientEditError, setPatientEditError] = useState<string | null>(null);

  const therapistMap = useMemo(
    () => new Map(therapists.map((t) => [t.id, t])),
    [therapists]
  );

  const patientHistoryItems = useMemo(() => {
    if (!appointment) return [];
    const sourceVisits =
      allAppointments && allAppointments.length > 0
        ? allAppointments.filter((a) => a.patientId === appointment.patientId)
        : [appointment];

    const items: Array<{ visit: Appointment; entry: StatusHistoryEntry }> = [];
    for (const visit of sourceVisits) {
      const cleaned = normalizeStatusHistory(visit.statusHistory || []);
      for (const entry of cleaned) {
        items.push({ visit, entry });
      }
    }

    items.sort((a, b) => {
      const tsCmp = (b.entry.timestamp || '').localeCompare(a.entry.timestamp || '');
      if (tsCmp !== 0) return tsCmp;
      const rankCmp = (STAGE_RANK[b.entry.status] || 0) - (STAGE_RANK[a.entry.status] || 0);
      if (rankCmp !== 0) return rankCmp;
      return (b.visit.date || '').localeCompare(a.visit.date || '');
    });

    return items;
  }, [allAppointments, appointment]);

  if (!appointment || !patient || !therapist) return null;

  const explicitTherapyType =
    appointment.therapyType?.trim() ||
    (appointment.sessionType?.trim() &&
    !GENERIC_THERAPY_PLACEHOLDERS.has(appointment.sessionType.trim().toLowerCase())
      ? appointment.sessionType.trim()
      : '');

  const cleanDob = patient.dateOfBirth?.trim() || '';

  const handleOpenEditPatient = () => {
    setEditFullName(patient.fullName);
    setEditPhone(patient.contactNo);
    setEditDob(patient.dateOfBirth?.trim() || '');
    setPatientEditError(null);
    setIsEditingPatient(true);
  };

  const handleSavePatientEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = editFullName.trim();
    const trimmedPhone = editPhone.trim();
    if (!trimmedName || !trimmedPhone) {
      setPatientEditError('Name and contact phone are required.');
      return;
    }
    updatePatient({
      ...patient,
      fullName: trimmedName,
      contactNo: trimmedPhone,
      dateOfBirth: editDob.trim(),
    });
    setPatientEditError(null);
    setIsEditingPatient(false);
    onRefresh?.();
  };

  const handleStatusChange = (newStatus: AppointmentStatus) => {
    setCompletionError(null);
    const authorName =
      currentRole === 'admin'
        ? 'Clinic Admin'
        : 'Dr. ' + therapist.name.replace('Dr. ', '');
    updateAppointmentStatus(
      appointment.id,
      newStatus,
      statusNote.trim() || undefined,
      authorName,
      newStatus === 'cancelled' ? cancellationReason.trim() || undefined : undefined
    );
    setStatusNote('');
    setCancellationReason('');
    setShowCancelPrompt(false);
    onRefresh?.();
  };

  const handleMarkCompletedClick = async () => {
    if (isCompleting) return;
    setCompletionError(null);
    setActionNotice(null);

    if (appointment.status === 'completed') {
      if (currentRole === 'resident_worker' && onRequestResidentFollowUp) {
        onRequestResidentFollowUp(appointment, patient);
      } else {
        setActionNotice('This session is already marked completed.');
      }
      return;
    }

    setIsCompleting(true);
    try {
      const targetSheetId = getStoredSpreadsheetId();
      if (targetSheetId) {
        let token = getCachedAccessToken();
        if (!token) {
          const authRes = await googleSignIn();
          token = authRes?.accessToken || null;
        }
        if (!token) {
          setCompletionError(
            'Google Sign-In is required to mark ✓ completed in your connected Google Sheet.'
          );
          return;
        }
        await markAppointmentCompletedInGoogleSheet(
          token,
          targetSheetId,
          appointment,
          patient.fullName
        );
      }

      const authorName =
        currentRole === 'admin' ? 'Clinic Admin' : therapist.name;
      updateAppointmentStatus(
        appointment.id,
        'completed',
        'Completed by clinician.',
        authorName
      );
      setShowCancelPrompt(false);
      onRefresh?.();

      if (currentRole === 'resident_worker' && onRequestResidentFollowUp) {
        onRequestResidentFollowUp(appointment, patient);
      } else {
        setActionNotice(
          targetSheetId
            ? 'Session marked completed and ✓ updated in Google Sheet.'
            : 'Session marked completed.'
        );
      }
    } catch (err: any) {
      setCompletionError(
        err?.message ||
          'Google Sheet is disconnected or unable to update. Please sign in and try again.'
      );
    } finally {
      setIsCompleting(false);
    }
  };

  const handleApprovePatientBooking = async () => {
    const localConflict = findConflictingAppointment(
      appointment.therapistId,
      appointment.date,
      appointment.startTime,
      appointment.endTime,
      appointment.id
    );
    if (localConflict) {
      setOccupiedSlotModal({
        therapistName: therapist.name,
        date: appointment.date,
        time: appointment.startTime,
      });
      return;
    }

    setIsApproving(true);
    try {
      const targetSheetId = getStoredSpreadsheetId();
      const token = targetSheetId ? getCachedAccessToken() : null;

      if (targetSheetId && token) {
        const sheetCheck = await checkSlotOccupiedInGoogleSheet(
          token,
          targetSheetId,
          appointment.date,
          appointment.startTime,
          therapist
        );
        if (sheetCheck.isOccupied) {
          setOccupiedSlotModal({
            therapistName: therapist.name,
            date: appointment.date,
            time: appointment.startTime,
            occupantName: sheetCheck.occupantName,
          });
          return;
        }
      }

      const confirmedApt = approveAndConfirmPatientBooking(appointment.id, 'Clinic Admin');
      if (confirmedApt) {
        void updatePortalRequestInFirestore(appointment.id, {
          status: 'confirmed',
          adminNote: 'Confirmed by Clinic Admin',
        });
        const sheetNotice = targetSheetId
          ? ' (Detected for Google Sheet — tap "Sync to Sheet" or the dark green Sync button to add)'
          : '';

        // Prepare WhatsApp confirmation for external patient
        const messageText = buildSlotConfirmationWhatsAppMessage(confirmedApt, patient, therapist);
        const waUrl = buildWhatsAppWebUrl(patient.contactNo, messageText);
        setWhatsAppConfirmationUrl(waUrl);

        setActionNotice(`Slot officially confirmed${sheetNotice}! Inform external patient on WhatsApp below.`);
        onRefresh?.();
      }
    } catch (err: any) {
      if (err?.message?.toLowerCase().includes('slot is occupied')) {
        setOccupiedSlotModal({
          therapistName: therapist.name,
          date: appointment.date,
          time: appointment.startTime,
        });
      } else {
        setActionNotice(`Confirmed slot. Google Sheets note: ${err.message}`);
      }
    } finally {
      setIsApproving(false);
    }
  };

  const handleSyncToGoogleSheetNow = async () => {
    const localConflict = findConflictingAppointment(
      appointment.therapistId,
      appointment.date,
      appointment.startTime,
      appointment.endTime,
      appointment.id
    );
    if (localConflict) {
      setOccupiedSlotModal({
        therapistName: therapist.name,
        date: appointment.date,
        time: appointment.startTime,
      });
      return;
    }

    const targetSheetId = getStoredSpreadsheetId();
    if (!targetSheetId) {
      setActionNotice('Please connect your Google Sheet in the integration menu first.');
      return;
    }
    setIsSyncingSheet(true);
    try {
      let token = getCachedAccessToken();
      if (!token) {
        const res = await googleSignIn();
        token = res?.accessToken || null;
      }
      if (!token) {
        setActionNotice('Please sign in with Google to sync this appointment.');
        return;
      }
      await syncAppointmentToGoogleSheet(token, targetSheetId, appointment, patient, therapist);
      setActionNotice(`✓ Successfully added ${patient.fullName} to Mastercopy Schedule under date ${formatDateDDMMYYYY(appointment.date)} at ${formatTimeDisplay(appointment.startTime)}!`);
      onRefresh?.();
    } catch (err: any) {
      if (err?.message?.toLowerCase().includes('slot is occupied')) {
        setOccupiedSlotModal({
          therapistName: therapist.name,
          date: appointment.date,
          time: appointment.startTime,
        });
      } else {
        setActionNotice(`Google Sheets sync error: ${err.message}`);
      }
    } finally {
      setIsSyncingSheet(false);
    }
  };

  const handleDeclinePatientBooking = () => {
    declinePatientBooking(appointment.id, 'Declined by Admin.', 'Clinic Admin');
    void updatePortalRequestInFirestore(appointment.id, {
      status: 'cancelled',
      adminNote: 'Declined by Admin.',
    });
    setActionNotice('Booking request declined. Slot released.');
    onRefresh?.();
    setTimeout(() => onClose(), 800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
      <div className="relative w-full max-w-2xl bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
        {/* Fixed Header — Patient Profile Heading */}
        <div className="shrink-0 px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
          {!isEditingPatient ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h2 className="text-base font-bold text-slate-900 truncate">
                      {patient.fullName}
                    </h2>
                    <button
                      type="button"
                      onClick={handleOpenEditPatient}
                      aria-label="Edit patient information"
                      title="Edit patient information"
                      className="p-1 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded transition-colors cursor-pointer shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600 mt-1">
                    <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                      <Phone className="w-3 h-3 text-teal-700 shrink-0" />
                      <span>{patient.contactNo}</span>
                    </span>
                    {cleanDob && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-600">
                          DOB: <span className="font-mono text-slate-700">{cleanDob}</span>
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          ) : (
            <form onSubmit={handleSavePatientEdit} className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-teal-800">
                  Update Patient Information
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Patient Name *
                  </label>
                  <input
                    type="text"
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900 font-medium focus:outline-teal-600"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Contact Phone *
                  </label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-slate-900 focus:outline-teal-600"
                    required
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <label
                      htmlFor="edit-patient-dob"
                      className="block text-[11px] font-semibold text-slate-600"
                    >
                      Date of Birth (Optional)
                    </label>
                    <button
                      type="button"
                      onClick={() => setEditDob('')}
                      disabled={!editDob}
                      className={`text-[11px] font-semibold transition-colors ${
                        editDob
                          ? 'text-teal-700 hover:text-teal-900 hover:underline cursor-pointer'
                          : 'text-slate-300 cursor-default'
                      }`}
                    >
                      Clear
                    </button>
                  </div>
                  <input
                    id="edit-patient-dob"
                    type="date"
                    value={editDob}
                    onChange={(e) => setEditDob(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-slate-900 focus:outline-teal-600"
                  />
                </div>
              </div>
              {patientEditError && (
                <p className="text-[11px] font-medium text-rose-700">{patientEditError}</p>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditingPatient(false);
                    setPatientEditError(null);
                  }}
                  className="px-3 py-1 font-semibold text-slate-600 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3 py-1 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs transition-colors cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Fixed Sub Navigation */}
        <div className="shrink-0 flex border-b border-slate-200 px-5 sm:px-6 bg-white gap-4 text-xs font-medium text-slate-600 overflow-x-auto">
          <button
            onClick={() => setActiveSubTab('details')}
            className={`py-3 border-b-2 flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'details'
                ? 'border-teal-600 text-teal-800 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Session & Actions</span>
          </button>
          <button
            onClick={() => setActiveSubTab('history')}
            className={`py-3 border-b-2 flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'history'
                ? 'border-teal-600 text-teal-800 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Status History & Audit ({patientHistoryItems.length})</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto">
          <div className="p-5 sm:p-6">
          {activeSubTab === 'details' && (
            <div className="space-y-5">
              {/* Pending Admin Confirmation Banner */}
              {appointment.status === 'pending_approval' && (
                <div className="p-4 bg-amber-50/90 border-2 border-amber-300 rounded-xl space-y-2.5 shadow-2xs">
                  <div className="flex items-center gap-2 text-amber-950">
                    <Bell className="w-4 h-4 text-amber-600 animate-pulse" />
                    <span className="text-xs font-bold uppercase tracking-wider">
                      Patient Portal Booking Request · Requires Admin Agreement
                    </span>
                  </div>
                  <p className="text-xs text-amber-900 leading-relaxed">
                    This slot was requested via the Patient Portal. To prevent unscheduled conflicts, it is held and will only be confirmed and updated to Google Sheets once you agree.
                  </p>
                  <div className="flex items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleApprovePatientBooking}
                      disabled={isApproving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg shadow-2xs transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isApproving ? 'Confirming & Syncing...' : 'Agree & Confirm Slot'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDeclinePatientBooking}
                      disabled={isApproving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Decline</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Single-Line Two-Column Layout: Date & Time (left half) + Scheduled Practitioner (right half) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch">
                {/* Left Half: Date & Time (+ Optional Therapy Type if entered) */}
                <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 flex flex-col justify-between space-y-2.5">
                  <div className="space-y-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Calendar className="w-3 h-3" /> Date & Time
                    </span>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900">
                        {formatDateDDMMYYYY(appointment.date)}
                      </p>
                      <p className="text-xs font-mono font-medium text-slate-700 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                        <span>
                          {formatTimeDisplay(appointment.startTime)} – {formatTimeDisplay(appointment.endTime)}
                        </span>
                      </p>
                    </div>
                  </div>

                  {explicitTherapyType && (
                    <div className="pt-2 border-t border-slate-200/80 text-xs">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 block">
                        Therapy Type
                      </span>
                      <span className="font-medium text-slate-800">{explicitTherapyType}</span>
                    </div>
                  )}

                  {appointment.cancellationReason && (
                    <div className="pt-2 border-t border-rose-100 text-xs text-rose-800 bg-rose-50/50 p-2 rounded">
                      <strong>Cancellation Reason:</strong> {appointment.cancellationReason}
                    </div>
                  )}
                </div>

                {/* Right Half: Scheduled Practitioner */}
                <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      Scheduled Practitioner
                    </span>
                    <span className="text-[10px] text-teal-700 font-medium">Room Assigned</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <img
                      src={therapist.avatarUrl}
                      alt={therapist.name}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-full object-cover border border-slate-200"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{therapist.name}</p>
                      <p className="text-xs text-slate-500 truncate">{therapist.title}</p>
                      <p className="text-[11px] text-slate-600 flex items-center gap-1 mt-0.5 truncate">
                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                        <span>{therapist.roomNumber}</span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Status Update Controls */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Update Status
                  </h4>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleMarkCompletedClick}
                      disabled={isCompleting}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                        appointment.status === 'completed'
                          ? 'text-white bg-emerald-600 hover:bg-emerald-700 border-emerald-700 shadow-2xs'
                          : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-300'
                      }`}
                    >
                      {appointment.status === 'completed' && (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{isCompleting ? 'Completing...' : 'Mark Completed'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleStatusChange('no-show')}
                      disabled={isCompleting}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                        appointment.status === 'no-show'
                          ? 'text-white bg-purple-700 hover:bg-purple-800 border-purple-800 shadow-2xs'
                          : 'text-purple-800 bg-purple-50 hover:bg-purple-100 border-purple-300'
                      }`}
                    >
                      {appointment.status === 'no-show' && (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>Mark No-Show</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCompletionError(null);
                        setShowCancelPrompt((prev) => !prev);
                      }}
                      disabled={isCompleting}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                        appointment.status === 'cancelled'
                          ? 'text-white bg-rose-600 hover:bg-rose-700 border-rose-700 shadow-2xs'
                          : 'text-rose-800 bg-rose-50 hover:bg-rose-100 border-rose-300'
                      }`}
                    >
                      {appointment.status === 'cancelled' && (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>Cancel</span>
                    </button>
                  </div>
                </div>

                {completionError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                    <span>{completionError}</span>
                  </div>
                )}

                {showCancelPrompt && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg space-y-2 mt-2">
                    <p className="text-xs font-semibold text-rose-900">
                      Cancel Appointment and Release Slot Back to Availability Matrix
                    </p>
                    <input
                      type="text"
                      placeholder="Reason for cancellation (optional — e.g. patient ill, conflict)"
                      value={cancellationReason}
                      onChange={(e) => setCancellationReason(e.target.value)}
                      className="w-full text-xs px-2.5 py-1.5 border border-rose-300 rounded bg-white"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCancelPrompt(false)}
                        className="px-3 py-1 text-xs text-slate-600 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        Keep Appointment
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange('cancelled')}
                        className="px-3 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded shadow-xs cursor-pointer"
                      >
                        Confirm Cancellation
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeSubTab === 'history' && (
            <div className="space-y-4">
              {patientHistoryItems.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 border border-slate-200 rounded-lg">
                  No confirmed lifecycle events recorded yet for this patient.
                </div>
              ) : (
                <div className="relative border-l-2 border-slate-200 ml-3 pl-4 space-y-4">
                  {patientHistoryItems.map(({ visit, entry }) => {
                    const visitTherapist = therapistMap.get(visit.therapistId) || (visit.therapistId === therapist.id ? therapist : undefined);
                    const dotColor =
                      entry.status === 'completed'
                        ? 'bg-emerald-600'
                        : entry.status === 'no-show'
                        ? 'bg-purple-600'
                        : entry.status === 'cancelled'
                        ? 'bg-rose-600'
                        : entry.status === 'registered'
                        ? 'bg-teal-600'
                        : entry.status === 'rescheduled'
                        ? 'bg-amber-500'
                        : 'bg-sky-600';

                    return (
                      <div key={`${visit.id}-${entry.id}`} className="relative group">
                        <div className={`absolute -left-[23px] top-1.5 w-3 h-3 rounded-full ${dotColor} ring-4 ring-white`} />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              {formatStatusStageLabel(entry.status)}
                            </span>
                            <span className="text-[11px] text-slate-400">·</span>
                            <span className="text-[11px] font-mono text-slate-500">
                              {entry.timestamp}
                            </span>
                            <span className="text-[11px] text-slate-400">·</span>
                            <span className="text-[11px] text-teal-800 font-medium">
                              by {entry.author}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span className="font-mono font-medium text-slate-700">
                              {formatDateDDMMYYYY(visit.date)} · {formatTimeDisplay(visit.startTime)}
                            </span>
                            {visitTherapist && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span>{visitTherapist.name}</span>
                              </>
                            )}
                            {visit.id === appointment.id && (
                              <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 px-1.5 py-0.2 rounded border border-teal-200">
                                Current Visit
                              </span>
                            )}
                          </div>
                          {entry.note && entry.status !== 'no-show' && (
                            <p className="text-xs text-slate-600 mt-1.5 bg-slate-50 p-2 rounded border border-slate-100">
                              {entry.note}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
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

      {/* Centered Pop-Out Notification Dialog */}
      {(actionNotice || whatsAppConfirmationUrl) && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm bg-white rounded-xl shadow-2xl border border-emerald-200 p-5 space-y-4 text-xs relative"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  <CheckCircle className="w-5 h-5 text-emerald-600" />
                </div>
                <div className="space-y-1 pt-0.5">
                  <p className="text-sm font-bold text-slate-900 leading-snug">
                    {actionNotice || 'Appointment updated'}
                  </p>
                  {whatsAppConfirmationUrl && (
                    <p className="text-xs text-slate-600">
                      Inform <strong>{patient.fullName}</strong> on WhatsApp:
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActionNotice(null);
                  setWhatsAppConfirmationUrl(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors shrink-0"
                aria-label="Close notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              {whatsAppConfirmationUrl && (
                <a
                  href={whatsAppConfirmationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-2xs transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send WhatsApp</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  setActionNotice(null);
                  setWhatsAppConfirmationUrl(null);
                }}
                className="px-3.5 py-1.5 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
