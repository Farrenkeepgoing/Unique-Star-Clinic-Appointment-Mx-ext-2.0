import React, { useState, useMemo } from 'react';
import { Therapist, Appointment, Patient } from '../types';
import { computeTherapistSlotsForDate, formatTimeDisplay, getClinicCurrentDate } from '../utils/slots';
import { Calendar as CalendarIcon, Clock, CheckCircle2, UserCheck, XCircle, Plus } from 'lucide-react';

interface LiveSlotsViewProps {
  therapists: Therapist[];
  appointments: Appointment[];
  patients: Patient[];
  onBookSlot: (therapistId: string, date: string, time?: string) => void;
  onSelectAppointment: (appointment: Appointment) => void;
}

function addDaysToYmd(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export const LiveSlotsView: React.FC<LiveSlotsViewProps> = ({
  therapists,
  appointments,
  patients,
  onBookSlot,
  onSelectAppointment,
}) => {
  const todayDate = getClinicCurrentDate();
  const tomorrowDate = addDaysToYmd(todayDate, 1);
  const dayAfterDate = addDaysToYmd(todayDate, 2);
  const [selectedDate, setSelectedDate] = useState<string>(getClinicCurrentDate);
  const [selectedTherapistTab, setSelectedTherapistTab] = useState<string>('all');

  const patientMap = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);

  // Compute availability for each therapist for the selected date
  const therapistData = useMemo(() => {
    return therapists.map((therapist) => {
      const computation = computeTherapistSlotsForDate(
        therapist,
        selectedDate,
        appointments,
        therapist.defaultSlotDurationMinutes
      );
      const percentAvailable =
        computation.daySummary.total > 0
          ? Math.round((computation.daySummary.available / computation.daySummary.total) * 100)
          : 0;

      return {
        therapist,
        ...computation,
        percentAvailable,
      };
    });
  }, [therapists, selectedDate, appointments]);

  const visibleTherapists = useMemo(() => {
    if (selectedTherapistTab === 'all') return therapistData;
    return therapistData.filter((t) => t.therapist.id === selectedTherapistTab);
  }, [therapistData, selectedTherapistTab]);

  return (
    <div className="space-y-5">
      {/* Date & Filter Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Live Clinical Slot Availability
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Real-time slot matrix. Slot availability automatically frees up upon cancellation and locks upon booking.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5">
              <CalendarIcon className="w-3.5 h-3.5 text-slate-500" />
              <input
                type="date"
                min={getClinicCurrentDate()}
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-xs font-mono font-medium text-slate-800 focus:outline-hidden"
              />
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={() => setSelectedDate(todayDate)}
                className={`text-xs px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
                  selectedDate === todayDate
                    ? 'bg-teal-700 text-white'
                    : 'bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200'
                }`}
              >
                Today ({formatShortDate(todayDate)})
              </button>
              <button
                onClick={() => setSelectedDate(tomorrowDate)}
                className={`text-xs px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
                  selectedDate === tomorrowDate
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Tomorrow ({formatShortDate(tomorrowDate)})
              </button>
              <button
                onClick={() => setSelectedDate(dayAfterDate)}
                className={`text-xs px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
                  selectedDate === dayAfterDate
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {formatShortDate(dayAfterDate)}
              </button>
            </div>
          </div>
        </div>

        {/* Practitioner Tab Switcher */}
        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-slate-100 text-xs overflow-x-auto">
          <button
            onClick={() => setSelectedTherapistTab('all')}
            className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors ${
              selectedTherapistTab === 'all'
                ? 'bg-slate-800 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            All Practitioners ({therapists.length})
          </button>
          {therapists.map((t) => (
            <button
              key={t.id}
              onClick={() => setSelectedTherapistTab(t.id)}
              className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors flex items-center gap-2 ${
                selectedTherapistTab === t.id
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Practitioner Availability Cards */}
      <div className="space-y-5">
        {visibleTherapists.map(({ therapist, isWorkingDay, slots, daySummary, percentAvailable }) => (
          <div
            key={therapist.id}
            className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs"
          >
            {/* Practitioner Header & Availability Gauge */}
            <div className="p-4 bg-slate-50/80 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src={therapist.avatarUrl}
                  alt={therapist.name}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-full object-cover border border-slate-200 shadow-2xs"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{therapist.name}</h3>
                    <span className="text-[11px] text-teal-800 bg-teal-50 px-2 py-0.2 rounded border border-teal-200 font-medium">
                      {therapist.roomNumber}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    <span className="font-semibold text-slate-800">{therapist.residentCode}</span> · {therapist.specialization} · Schedule: <strong className="text-teal-800">{daySummary.workingHoursText}</strong>
                  </p>
                </div>
              </div>

              {/* Availability Metrics */}
              <div className="flex items-center gap-4">
                {isWorkingDay ? (
                  <div className="text-right">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-bold text-slate-800">
                        {daySummary.available} of {daySummary.total} slots open
                      </span>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                        {percentAvailable}% available
                      </span>
                    </div>
                    <div className="w-48 bg-slate-200 h-1.5 rounded-full overflow-hidden mt-1.5 ml-auto">
                      <div
                        className="bg-teal-600 h-full rounded-full transition-all duration-300"
                        style={{ width: `${percentAvailable}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="text-xs font-medium text-amber-800 bg-amber-50 px-3 py-1 rounded border border-amber-200">
                    Non-Working Day
                  </div>
                )}

                <button
                  onClick={() => onBookSlot(therapist.id, selectedDate)}
                  disabled={!isWorkingDay || daySummary.available === 0}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg shadow-2xs transition-colors shrink-0 flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Book Slot</span>
                </button>
              </div>
            </div>

            {/* Slots Grid */}
            <div className="p-4">
              {!isWorkingDay ? (
                <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-lg">
                  {therapist.residentCode} ({therapist.name}) is not on duty on {selectedDate}. Routine schedule: <strong>{therapist.scheduleDescription}</strong>.
                </div>
              ) : slots.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 rounded-lg">
                  No slots configured.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
                  {slots.map((slot) => {
                    if (slot.isLunchBreak) {
                      return (
                        <div
                          key={slot.time}
                          className="p-2.5 rounded-lg border border-dashed border-slate-200 bg-slate-100/60 text-slate-400 text-center"
                        >
                          <div className="font-mono text-xs font-medium text-slate-500">
                            {formatTimeDisplay(slot.time)}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">Staff Lunch</div>
                        </div>
                      );
                    }

                    if (!slot.isAvailable) {
                      const apt = slot.existingAppointment;
                      const patient = apt ? patientMap.get(apt.patientId) : null;

                      return (
                        <div
                          key={slot.time}
                          onClick={() => apt && onSelectAppointment(apt)}
                          className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-left hover:bg-slate-100/80 cursor-pointer transition-colors group relative"
                          title="Click to view appointment details or cancel slot"
                        >
                          <div className="flex items-center justify-between text-xs font-mono font-semibold text-slate-700">
                            <span>{formatTimeDisplay(slot.time)}</span>
                            <span className="text-[9px] uppercase px-1 py-0.2 bg-slate-200 text-slate-600 rounded">
                              Booked
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-900 truncate mt-1">
                            {patient?.fullName || 'Occupied Slot'}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {apt?.sessionType.split(' ')[0]} · {apt?.status}
                          </div>
                        </div>
                      );
                    }

                    // Available Slot
                    return (
                      <button
                        type="button"
                        key={slot.time}
                        onClick={() => onBookSlot(therapist.id, selectedDate, slot.time)}
                        className="p-2.5 rounded-lg border border-emerald-300 bg-emerald-50/50 hover:bg-emerald-100/70 hover:border-emerald-500 text-left transition-all group"
                      >
                        <div className="flex items-center justify-between text-xs font-mono font-bold text-emerald-950">
                          <span>{formatTimeDisplay(slot.time)}</span>
                          <span className="text-[9px] font-sans font-semibold text-emerald-700 bg-emerald-100 px-1 py-0.2 rounded">
                            Open
                          </span>
                        </div>
                        <div className="text-[11px] text-emerald-800 font-medium mt-1 flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                          <span>+ Click to Book</span>
                        </div>
                        <div className="text-[10px] text-emerald-600/80 mt-0.5">
                          {therapist.defaultSlotDurationMinutes} mins
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
