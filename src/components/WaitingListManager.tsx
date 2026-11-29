import React, { useState, useMemo } from 'react';
import { WaitingListEntry, Therapist, Appointment } from '../types';
import { updateWaitingListStatus, saveAppointment, savePatient, getPatients } from '../utils/storage';
import {
  checkDailyCapacity,
  formatTimeDisplay,
  formatDateDDMMYYYY,
  getClinicCurrentDate,
  formatWaitingTimeWindow,
} from '../utils/slots';
import {
  Users,
  Clock,
  Phone,
  Mail,
  Calendar,
  CheckCircle,
  XCircle,
  Plus,
  AlertTriangle,
  ArrowRight,
  Filter,
} from 'lucide-react';

interface WaitingListManagerProps {
  waitingList: WaitingListEntry[];
  therapists: Therapist[];
  appointments: Appointment[];
  onRefresh: () => void;
  onBookDirectSlot: (therapistId?: string, date?: string) => void;
}

export const WaitingListManager: React.FC<WaitingListManagerProps> = ({
  waitingList,
  therapists,
  appointments,
  onRefresh,
  onBookDirectSlot,
}) => {
  const [filterDate, setFilterDate] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [promotingEntry, setPromotingEntry] = useState<WaitingListEntry | null>(null);
  const [assignedTherapistId, setAssignedTherapistId] = useState<string>(therapists[0]?.id || '');
  const [slotTime, setSlotTime] = useState<string>('10:00');
  const [promoteError, setPromoteError] = useState<string | null>(null);

  const therapistMap = useMemo(() => new Map(therapists.map((t) => [t.id, t])), [therapists]);

  const filteredEntries = useMemo(() => {
    return waitingList.filter((entry) => {
      if (filterDate !== 'all' && entry.date !== filterDate) return false;
      if (filterStatus !== 'all' && entry.status !== filterStatus) return false;
      return true;
    });
  }, [waitingList, filterDate, filterStatus]);

  const handlePromoteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPromoteError(null);
    if (!promotingEntry) return;

    const cap = checkDailyCapacity(promotingEntry.date, appointments);
    if (cap.isAtCapacity) {
      setPromoteError(
        `Daily clinic limit reached (20 patients booked across all bookings on ${formatDateDDMMYYYY(
          promotingEntry.date
        )}). Cancel or reschedule an existing booking first.`
      );
      return;
    }

    const duration = promotingEntry.caseType === 'new_case' ? 60 : 30;
    const [h, m] = slotTime.split(':').map(Number);
    const startMin = h * 60 + m;
    const endMin = startMin + duration;
    const endTime = `${Math.floor(endMin / 60).toString().padStart(2, '0')}:${(endMin % 60).toString().padStart(2, '0')}`;

    const existingPatients = getPatients();
    let patient = existingPatients.find(
      (p) => p.email.toLowerCase() === promotingEntry.email.toLowerCase()
    );

    if (!patient) {
      patient = savePatient({
        fullName: promotingEntry.patientName,
        contactNo: promotingEntry.contactNo,
        email: promotingEntry.email,
        dateOfBirth: '',
        gender: 'Other',
        address: '',
        emergencyContact: {
          name: 'Contact on File',
          phone: promotingEntry.contactNo,
          relationship: 'Emergency Contact',
        },
        medicalNotes: promotingEntry.notes || 'Intake via capacity waiting list.',
        therapyFocus: promotingEntry.caseType === 'new_case' ? 'New Evaluation' : 'Recurring Therapy',
        avatarColor: '#0d9488',
      });
    }

    saveAppointment({
      patientId: patient.id,
      therapistId: assignedTherapistId,
      date: promotingEntry.date,
      startTime: slotTime,
      endTime,
      durationMinutes: duration,
      caseType: promotingEntry.caseType,
      sessionType:
        promotingEntry.caseType === 'new_case'
          ? 'New Case Assessment (Promoted from Waiting List)'
          : 'Recurring Session (Promoted from Waiting List)',
      status: 'confirmed',
      clinicalNotes: `Promoted from waiting list. ${promotingEntry.notes || ''}`,
      reminderSent: false,
      calendarSynced: false,
    });

    updateWaitingListStatus(promotingEntry.id, 'booked');
    setPromotingEntry(null);
    onRefresh();
  };

  return (
    <div className="space-y-5">
      {/* Overview Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-300">
                Clinic Capacity Governance (Max 20 Patients / Day)
              </span>
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Priority Patient Waiting List
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              When a day hits the 20-patient quota, patients are queued here. When slots become available due to
              cancellations or rescheduling, clinicians or administrators can directly convert them into confirmed appointments.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-mono font-bold text-slate-700 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200">
              {waitingList.filter((w) => w.status === 'waiting').length} Patients Waiting
            </span>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3 mt-4 pt-3 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="bg-transparent font-medium text-slate-700 focus:outline-hidden"
            >
              <option value="all">All Dates</option>
              {[0, 1, 2, 3].map((offset) => {
                const [y, m, d] = getClinicCurrentDate().split('-').map(Number);
                const dt = new Date(y, (m || 1) - 1, (d || 1) + offset);
                const val = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(
                  2,
                  '0'
                )}-${String(dt.getDate()).padStart(2, '0')}`;
                const lbl = dt.toLocaleDateString('en-US', {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric',
                });
                return (
                  <option key={val} value={val}>
                    {offset === 0 ? `Today (${lbl})` : lbl}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="bg-transparent font-medium text-slate-700 focus:outline-hidden"
            >
              <option value="all">All Statuses</option>
              <option value="waiting">Waiting Only</option>
              <option value="booked">Booked / Promoted</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div>
      </div>

      {/* Waiting List Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider text-[11px]">
            <tr>
              <th className="py-3 px-4">Patient Name & Contact</th>
              <th className="py-3 px-4">Target Date</th>
              <th className="py-3 px-4">Case Type & Window</th>
              <th className="py-3 px-4">Preferred Practitioner</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-400">
                  No waiting list records matching filters.
                </td>
              </tr>
            ) : (
              filteredEntries.map((entry) => {
                const prefTherapist = entry.preferredTherapistId
                  ? therapistMap.get(entry.preferredTherapistId)
                  : null;

                return (
                  <tr key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{entry.patientName}</div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {entry.contactNo}
                      </div>
                      {entry.notes && (
                        <p className="text-[11px] text-slate-600 mt-1 italic">“{entry.notes}”</p>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap font-mono font-medium text-slate-800">
                      {entry.date}
                    </td>

                    <td className="py-3 px-4">
                      <span className="font-semibold text-slate-800 block">
                        {entry.caseType === 'new_case' ? 'New Case (1 Hour)' : 'Recurring (30 Mins)'}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        Window: {formatWaitingTimeWindow(entry.preferredTimeWindow)}
                      </span>
                    </td>

                    <td className="py-3 px-4">
                      {prefTherapist ? (
                        <span className="font-medium text-teal-800">{prefTherapist.name}</span>
                      ) : (
                        <span className="text-slate-500 italic">Any available Dr</span>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded capitalize ${
                          entry.status === 'waiting'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : entry.status === 'booked'
                            ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {entry.status}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {entry.status === 'waiting' && (
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => {
                              setPromoteError(null);
                              setPromotingEntry(entry);
                              if (entry.preferredTherapistId) {
                                setAssignedTherapistId(entry.preferredTherapistId);
                              }
                            }}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs"
                          >
                            Promote to Slot
                          </button>
                          <button
                            onClick={() => {
                              updateWaitingListStatus(entry.id, 'cancelled');
                              onRefresh();
                            }}
                            className="px-2 py-1 text-xs text-slate-500 hover:text-rose-600 rounded"
                            title="Cancel entry"
                          >
                            ✕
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

      {/* Promotion Modal */}
      {promotingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-md bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden text-xs">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900">
                Promote Patient from Waiting List
              </h3>
              <button
                onClick={() => setPromotingEntry(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handlePromoteSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                {promoteError && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{promoteError}</span>
                  </div>
                )}
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-1 text-amber-950">
                  <p className="font-bold text-sm">{promotingEntry.patientName}</p>
                  <p>Phone: {promotingEntry.contactNo}</p>
                  <p>Requested: {promotingEntry.caseType === 'new_case' ? 'New Case (1 Hour)' : 'Recurring (30 Mins)'}</p>
                  <p>Date: {formatDateDDMMYYYY(promotingEntry.date)}</p>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Assign Therapist
                  </label>
                  <select
                    value={assignedTherapistId}
                    onChange={(e) => setAssignedTherapistId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {therapists.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.roomNumber})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Slot Start Time (09:00 – 21:00)
                  </label>
                  <input
                    type="time"
                    value={slotTime}
                    onChange={(e) => setSlotTime(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    required
                  />
                </div>
              </div>

              <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setPromotingEntry(null)}
                  className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-sm"
                >
                  Confirm Promotion & Book
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
