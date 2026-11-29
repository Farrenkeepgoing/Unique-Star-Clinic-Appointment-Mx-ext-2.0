import React, { useState, useMemo } from 'react';
import { Appointment, Patient, Therapist } from '../types';
import { formatTimeDisplay, isDateInPast, getClinicCurrentDate, formatDateDDMMYYYY } from '../utils/slots';
import { generateFullScheduleIcs, downloadIcsFile } from '../utils/calendarSync';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Calendar as CalendarIcon,
  Filter,
  CheckCircle,
  Clock,
} from 'lucide-react';

interface CalendarViewProps {
  appointments: Appointment[];
  patients: Patient[];
  therapists: Therapist[];
  onSelectAppointment: (appointment: Appointment) => void;
  onBookSlot: (therapistId?: string, date?: string) => void;
}

type CalendarSubMode = 'week' | 'day' | 'month' | 'therapist_columns';

export const CalendarView: React.FC<CalendarViewProps> = ({
  appointments,
  patients,
  therapists,
  onSelectAppointment,
  onBookSlot,
}) => {
  const [subMode, setSubMode] = useState<CalendarSubMode>('week');
  // Default to today's date dynamically
  const [currentDateStr, setCurrentDateStr] = useState<string>(getClinicCurrentDate);
  const [filterTherapistId, setFilterTherapistId] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  const patientMap = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);
  const therapistMap = useMemo(() => new Map(therapists.map((t) => [t.id, t])), [therapists]);

  // Compute week days around currentDateStr (Monday to Sunday)
  const currentWeekDays = useMemo(() => {
    const [y, m, d] = currentDateStr.split('-').map(Number);
    const curr = new Date(y, m - 1, d);
    // Find monday of this week (assuming 1 = Mon)
    const day = curr.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const monday = new Date(curr);
    monday.setDate(curr.getDate() + diffToMon);

    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      const dt = new Date(monday);
      dt.setDate(monday.getDate() + i);
      const str = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
        dt.getDate()
      ).padStart(2, '0')}`;
      week.push(str);
    }
    return week;
  }, [currentDateStr]);

  // Month days for month view
  const monthCalendarData = useMemo(() => {
    const [y, m] = currentDateStr.split('-').map(Number);
    const firstDay = new Date(y, m - 1, 1);
    const lastDay = new Date(y, m, 0);
    const startDayOfWeek = firstDay.getDay() === 0 ? 6 : firstDay.getDay() - 1; // 0=Mon, 6=Sun

    const days: { dateStr: string; dayNum: number; isCurrentMonth: boolean }[] = [];

    // Preceding month padding
    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const d = new Date(y, m - 1, -i);
      days.push({
        dateStr: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        dayNum: d.getDate(),
        isCurrentMonth: false,
      });
    }

    // Current month days
    for (let i = 1; i <= lastDay.getDate(); i++) {
      days.push({
        dateStr: `${y}-${String(m).padStart(2, '0')}-${String(i).padStart(2, '0')}`,
        dayNum: i,
        isCurrentMonth: true,
      });
    }

    // Trailing padding to make complete weeks
    const remaining = (7 - (days.length % 7)) % 7;
    for (let i = 1; i <= remaining; i++) {
      const d = new Date(y, m, i);
      days.push({
        dateStr: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        dayNum: d.getDate(),
        isCurrentMonth: false,
      });
    }

    return days;
  }, [currentDateStr]);

  // Filtered appointments
  const filteredAppointments = useMemo(() => {
    return appointments.filter((apt) => {
      if (filterTherapistId !== 'all' && apt.therapistId !== filterTherapistId) return false;
      if (filterStatus !== 'all' && apt.status !== filterStatus) return false;
      return true;
    });
  }, [appointments, filterTherapistId, filterStatus]);

  const handlePrev = () => {
    const [y, m, d] = currentDateStr.split('-').map(Number);
    const curr = new Date(y, m - 1, d);
    if (subMode === 'month') {
      curr.setMonth(curr.getMonth() - 1);
    } else if (subMode === 'week') {
      curr.setDate(curr.getDate() - 7);
    } else {
      curr.setDate(curr.getDate() - 1);
    }
    setCurrentDateStr(
      `${curr.getFullYear()}-${String(curr.getMonth() + 1).padStart(2, '0')}-${String(curr.getDate()).padStart(2, '0')}`
    );
  };

  const handleNext = () => {
    const [y, m, d] = currentDateStr.split('-').map(Number);
    const curr = new Date(y, m - 1, d);
    if (subMode === 'month') {
      curr.setMonth(curr.getMonth() + 1);
    } else if (subMode === 'week') {
      curr.setDate(curr.getDate() + 7);
    } else {
      curr.setDate(curr.getDate() + 1);
    }
    setCurrentDateStr(
      `${curr.getFullYear()}-${String(curr.getMonth() + 1).padStart(2, '0')}-${String(curr.getDate()).padStart(2, '0')}`
    );
  };

  const handleToday = () => {
    setCurrentDateStr(getClinicCurrentDate());
  };

  const handleExportAllIcs = () => {
    const icsContent = generateFullScheduleIcs(
      filteredAppointments,
      patients,
      therapists,
      'Unique Star Clinic Master Schedule'
    );
    downloadIcsFile(icsContent, `UniqueStarClinic-Schedule-${currentDateStr}.ics`);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'confirmed':
        return 'bg-emerald-500/10 border-emerald-500 text-emerald-900';
      case 'booked':
        return 'bg-blue-500/10 border-blue-500 text-blue-900';
      case 'completed':
        return 'bg-slate-200 border-slate-400 text-slate-700';
      case 'no-show':
        return 'bg-purple-500/10 border-purple-500 text-purple-900';
      case 'cancelled':
        return 'bg-rose-500/10 border-rose-300 text-rose-800 line-through opacity-60';
      case 'rescheduled':
        return 'bg-amber-500/10 border-amber-500 text-amber-900';
      default:
        return 'bg-slate-100 border-slate-300 text-slate-700';
    }
  };

  const hoursTimeline = [
    '09:00',
    '10:00',
    '11:00',
    '12:00',
    '13:00',
    '14:00',
    '15:00',
    '16:00',
    '17:00',
    '18:00',
    '19:00',
    '20:00',
  ];

  return (
    <div className="space-y-4">
      {/* Calendar Control Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 bg-white border border-slate-200 rounded-xl shadow-2xs">
        {/* Navigation & Date Label */}
        <div className="flex items-center gap-3">
          <div className="flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50">
            <button
              onClick={handlePrev}
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded transition-colors"
              title="Previous period"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={handleToday}
              className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-white rounded transition-colors"
            >
              Today
            </button>
            <button
              onClick={handleNext}
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded transition-colors"
              title="Next period"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-teal-700" />
            <span className="text-sm font-bold text-slate-900 font-mono tracking-tight">
              {currentDateStr}
            </span>
            {currentDateStr === getClinicCurrentDate() && (
              <span className="text-[11px] font-medium text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                Current Day
              </span>
            )}
          </div>
        </div>

        {/* View Mode Switcher & Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {/* SubMode Tabs */}
          <div className="flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs font-medium">
            <button
              onClick={() => setSubMode('week')}
              className={`px-3 py-1 rounded-md transition-colors ${
                subMode === 'week' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Week Grid
            </button>
            <button
              onClick={() => setSubMode('therapist_columns')}
              className={`px-3 py-1 rounded-md transition-colors ${
                subMode === 'therapist_columns' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Therapist Agendas
            </button>
            <button
              onClick={() => setSubMode('day')}
              className={`px-3 py-1 rounded-md transition-colors ${
                subMode === 'day' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Day View
            </button>
            <button
              onClick={() => setSubMode('month')}
              className={`px-3 py-1 rounded-md transition-colors ${
                subMode === 'month' ? 'bg-white text-slate-900 shadow-2xs font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Month View
            </button>
          </div>

          {/* Therapist Filter */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={filterTherapistId}
              onChange={(e) => setFilterTherapistId(e.target.value)}
              className="bg-transparent text-slate-700 font-medium focus:outline-hidden"
            >
              <option value="all">All Practitioners</option>
              {therapists.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {/* Calendar Master Export */}
          <button
            onClick={handleExportAllIcs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors shadow-2xs"
            title="Export master schedule (.ics) for Outlook or Apple Calendar"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Schedule (.ics)</span>
          </button>
        </div>
      </div>

      {/* Main Calendar Render */}
      {subMode === 'week' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          {/* Week Day Headers */}
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50/80 text-center text-xs">
            {currentWeekDays.map((dayStr) => {
              const [y, m, d] = dayStr.split('-').map(Number);
              const dateObj = new Date(y, m - 1, d);
              const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'short' });
              const isToday = dayStr === getClinicCurrentDate();
              const isMon = dateObj.getDay() === 1;

              return (
                <div
                  key={dayStr}
                  className={`py-3 px-2 border-r last:border-r-0 border-slate-200 ${
                    isMon
                      ? 'bg-rose-50/50 text-rose-900'
                      : isToday
                      ? 'bg-teal-50/60 font-semibold text-teal-900'
                      : 'text-slate-700'
                  }`}
                >
                  <span className="block text-[11px] uppercase tracking-wider text-slate-500">
                    {dayName} {isMon && <span className="text-rose-600 font-bold lowercase text-[10px]">(closed)</span>}
                  </span>
                  <span className={`inline-block text-base font-bold font-mono mt-0.5 ${isToday ? 'text-teal-700' : ''}`}>
                    {d}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Week Columns with Appointments */}
          <div className="grid grid-cols-7 min-h-[520px] divide-x divide-slate-200 bg-slate-50/20">
            {currentWeekDays.map((dayStr) => {
              const [y, m, d] = dayStr.split('-').map(Number);
              const dateObj = new Date(y, m - 1, d);
              const isMon = dateObj.getDay() === 1;
              const dayAppts = filteredAppointments.filter((apt) => apt.date === dayStr);

              return (
                <div key={dayStr} className={`p-2 space-y-2 relative group min-h-[480px] ${isMon ? 'bg-slate-100/40' : ''}`}>
                  {/* Quick Book Header on Day Column */}
                  <div className="flex items-center justify-between pb-1 border-b border-slate-100 text-[10px] text-slate-400">
                    <span className="font-mono">{dayAppts.length} sessions</span>
                    {isMon ? (
                      <span className="text-rose-600 font-semibold text-[10px]">Closed</span>
                    ) : isDateInPast(dayStr) ? (
                      <span className="text-slate-400 font-medium text-[10px]">Passed</span>
                    ) : (
                      <button
                        onClick={() => onBookSlot(filterTherapistId !== 'all' ? filterTherapistId : undefined, dayStr)}
                        className="text-teal-700 hover:text-teal-900 hover:underline font-semibold"
                      >
                        + Book
                      </button>
                    )}
                  </div>

                  {isMon ? (
                    <div className="h-32 flex flex-col items-center justify-center text-[11px] text-rose-500 bg-rose-50/40 border border-dashed border-rose-200 rounded-lg p-2 text-center">
                      <span className="font-semibold">Clinic Closed</span>
                      <span className="text-[10px] text-rose-400 mt-0.5">Every Monday</span>
                    </div>
                  ) : dayAppts.length === 0 ? (
                    <div className="h-32 flex items-center justify-center text-[11px] text-slate-400 border border-dashed border-slate-200/60 rounded-lg p-2 text-center">
                      No bookings
                    </div>
                  ) : (
                    dayAppts.map((apt) => {
                      const patient = patientMap.get(apt.patientId);
                      const therapist = therapistMap.get(apt.therapistId);

                      return (
                        <div
                          key={apt.id}
                          onClick={() => onSelectAppointment(apt)}
                          className={`p-2.5 rounded-lg border text-left cursor-pointer transition-all hover:shadow-xs hover:translate-y-[-1px] ${getStatusColor(
                            apt.status
                          )}`}
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-mono font-semibold">
                              {formatTimeDisplay(apt.startTime)}
                            </span>
                            <span className="text-[10px] capitalize font-medium opacity-80">
                              {apt.status}
                            </span>
                          </div>
                          <p className="text-xs font-bold truncate mt-1 text-slate-900">
                            {patient?.fullName || 'Patient'}
                          </p>
                          <p className="text-[11px] text-slate-600 truncate mt-0.5">
                            {therapist?.name.split(' ')[1] || 'Therapist'} · {apt.sessionType.split(' ')[0]}
                          </p>
                          {apt.reminderSent && (
                            <div className="mt-1 flex items-center gap-1 text-[10px] text-emerald-700 font-medium">
                              <CheckCircle className="w-2.5 h-2.5" />
                              <span>Reminded</span>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Therapist Side-by-Side Agendas */}
      {subMode === 'therapist_columns' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Therapist Concurrent Day Schedule
              </h3>
              <p className="text-xs text-slate-500">
                Visualizing room utilization and therapist appointments for {currentDateStr}
              </p>
            </div>
            <input
              type="date"
              value={currentDateStr}
              onChange={(e) => setCurrentDateStr(e.target.value)}
              className="text-xs font-mono px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 min-h-[500px]">
            {therapists.map((therapist) => {
              const therapistAppts = filteredAppointments.filter(
                (apt) => apt.therapistId === therapist.id && apt.date === currentDateStr
              );

              return (
                <div key={therapist.id} className="p-4 space-y-3 bg-slate-50/20">
                  {/* Column Header */}
                  <div className="flex items-center gap-3 pb-3 border-b border-slate-200">
                    <img
                      src={therapist.avatarUrl}
                      alt={therapist.name}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full object-cover border border-slate-200"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">{therapist.name}</p>
                      <p className="text-[11px] text-slate-500 truncate">{therapist.specialization}</p>
                      <p className="text-[10px] text-teal-700 font-medium truncate">{therapist.roomNumber}</p>
                    </div>
                    <button
                      onClick={() => onBookSlot(therapist.id, currentDateStr)}
                      className="text-xs px-2 py-1 bg-teal-50 hover:bg-teal-100 text-teal-800 font-semibold rounded border border-teal-200"
                    >
                      + Book
                    </button>
                  </div>

                  {/* Appointments list for this therapist today */}
                  <div className="space-y-2">
                    {therapistAppts.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
                        No appointments booked for this day. Slots fully open!
                      </div>
                    ) : (
                      therapistAppts.map((apt) => {
                        const patient = patientMap.get(apt.patientId);

                        return (
                          <div
                            key={apt.id}
                            onClick={() => onSelectAppointment(apt)}
                            className={`p-3 rounded-lg border text-left cursor-pointer transition-all hover:shadow-xs ${getStatusColor(
                              apt.status
                            )}`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-xs font-bold">
                                {formatTimeDisplay(apt.startTime)} – {formatTimeDisplay(apt.endTime)}
                              </span>
                              <span className="text-[10px] uppercase font-semibold">
                                {apt.status}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-900 mt-1">
                              {patient?.fullName}
                            </p>
                            <p className="text-[11px] text-slate-600 mt-0.5">
                              {apt.sessionType}
                            </p>
                            <div className="mt-2 pt-1.5 border-t border-slate-200/60 flex items-center justify-between text-[10px] text-slate-500">
                              <span>Tel: {patient?.contactNo}</span>
                              {apt.reminderSent ? (
                                <span className="text-emerald-700 font-semibold">✓ 1-Day Reminder Sent</span>
                              ) : (
                                <span className="text-amber-700 font-medium">Reminder Pending</span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Day View */}
      {subMode === 'day' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs p-4">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Detailed Timeline for {currentDateStr}
              </h3>
              <p className="text-xs text-slate-500">
                Hourly view across all practitioners
              </p>
            </div>
            <button
              onClick={() => onBookSlot(filterTherapistId !== 'all' ? filterTherapistId : undefined, currentDateStr)}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs"
            >
              + Book Slot on this Day
            </button>
          </div>

          <div className="space-y-3">
            {hoursTimeline.map((hour) => {
              const hourAppts = filteredAppointments.filter(
                (apt) => apt.date === currentDateStr && apt.startTime.startsWith(hour.split(':')[0])
              );

              return (
                <div key={hour} className="flex gap-4 items-start border-b border-slate-100 pb-3">
                  <div className="w-16 font-mono text-xs font-semibold text-slate-500 pt-1">
                    {formatTimeDisplay(hour)}
                  </div>
                  <div className="flex-1">
                    {hourAppts.length === 0 ? (
                      <div
                        onClick={() => onBookSlot(undefined, currentDateStr)}
                        className="h-10 border border-dashed border-slate-200 rounded-lg flex items-center px-3 text-xs text-slate-400 hover:bg-slate-50 hover:border-slate-300 cursor-pointer transition-colors"
                      >
                        + Open availability (Click to book)
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {hourAppts.map((apt) => {
                          const patient = patientMap.get(apt.patientId);
                          const therapist = therapistMap.get(apt.therapistId);
                          return (
                            <div
                              key={apt.id}
                              onClick={() => onSelectAppointment(apt)}
                              className={`p-2.5 rounded-lg border text-left cursor-pointer hover:shadow-xs ${getStatusColor(
                                apt.status
                              )}`}
                            >
                              <div className="flex items-center justify-between text-xs font-mono font-bold">
                                <span>{formatTimeDisplay(apt.startTime)}</span>
                                <span className="text-[10px] uppercase font-sans font-medium">{apt.status}</span>
                              </div>
                              <p className="text-xs font-semibold text-slate-900 mt-1">{patient?.fullName}</p>
                              <p className="text-[11px] text-slate-600 truncate">{therapist?.name} · {apt.sessionType}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Month View */}
      {subMode === 'month' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-semibold text-slate-600 py-2.5">
            <div>Mon</div>
            <div>Tue</div>
            <div>Wed</div>
            <div>Thu</div>
            <div>Fri</div>
            <div>Sat</div>
            <div>Sun</div>
          </div>
          <div className="grid grid-cols-7 divide-x divide-y divide-slate-200 min-h-[500px]">
            {monthCalendarData.map((cell) => {
              const dayAppts = filteredAppointments.filter((apt) => apt.date === cell.dateStr);
              const isToday = cell.dateStr === getClinicCurrentDate();

              return (
                <div
                  key={cell.dateStr}
                  onClick={() => {
                    setCurrentDateStr(cell.dateStr);
                    setSubMode('day');
                  }}
                  className={`p-2 min-h-[90px] cursor-pointer hover:bg-slate-50 transition-colors ${
                    !cell.isCurrentMonth ? 'bg-slate-50/50 text-slate-300' : 'bg-white'
                  } ${isToday ? 'ring-2 ring-inset ring-teal-500' : ''}`}
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span
                      className={`font-mono font-bold ${
                        isToday
                          ? 'bg-teal-700 text-white w-5 h-5 rounded-full flex items-center justify-center text-[11px]'
                          : 'text-slate-700'
                      }`}
                    >
                      {cell.dayNum}
                    </span>
                    {dayAppts.length > 0 && (
                      <span className="text-[10px] font-mono text-teal-800 bg-teal-50 px-1 rounded">
                        {dayAppts.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1">
                    {dayAppts.slice(0, 2).map((apt) => (
                      <div
                        key={apt.id}
                        className="text-[10px] truncate px-1.5 py-0.5 rounded bg-teal-50 text-teal-900 border border-teal-200 font-medium"
                      >
                        {formatTimeDisplay(apt.startTime).split(' ')[0]} {patientMap.get(apt.patientId)?.fullName.split(' ')[0]}
                      </div>
                    ))}
                    {dayAppts.length > 2 && (
                      <span className="text-[9px] text-slate-400 block text-right font-medium">
                        +{dayAppts.length - 2} more
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
