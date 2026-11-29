import React from 'react';
import { Therapist, Appointment, Patient } from '../types';
import { formatTimeDisplay, getClinicCurrentDate } from '../utils/slots';
import { Clock, MapPin, Phone, Plus, Edit3, RefreshCw, CheckCircle } from 'lucide-react';

interface TherapistDirectoryProps {
  therapists: Therapist[];
  appointments: Appointment[];
  patients: Patient[];
  onBookWithTherapist: (therapistId: string) => void;
  onSelectAppointment: (appointment: Appointment) => void;
  onManageResidents?: () => void;
  onSyncResidentsToPortal?: () => void;
  isSyncingResidents?: boolean;
  hasUnsyncedResidents?: boolean;
  residentSyncMessage?: string | null;
}

export const TherapistDirectory: React.FC<TherapistDirectoryProps> = ({
  therapists,
  appointments,
  patients,
  onBookWithTherapist,
  onSelectAppointment,
  onManageResidents,
  onSyncResidentsToPortal,
  isSyncingResidents = false,
  hasUnsyncedResidents = false,
  residentSyncMessage = null,
}) => {
  const patientMap = new Map(patients.map((p) => [p.id, p]));

  return (
    <div className="space-y-6">
      {/* Overview Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Clinical Practitioners & Physical Therapy Faculty
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-3xl">
              Appointments are directly associated with certified clinicians. Edit practitioner names, rooms, or operating hours and sync changes directly to the Patient Portal app.
            </p>
          </div>

        </div>
        {residentSyncMessage && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{residentSyncMessage}</span>
          </div>
        )}
      </div>

      {/* Practitioner Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {therapists.map((therapist) => {
          const therapistAppts = appointments.filter(
            (apt) => apt.therapistId === therapist.id && apt.status !== 'cancelled'
          );
          const upcomingAppts = therapistAppts.filter((apt) => apt.date >= getClinicCurrentDate());

          return (
            <div
              key={therapist.id}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs flex flex-col justify-between"
            >
              {/* Profile Header */}
              <div>
                <div className="p-5 border-b border-slate-100 flex items-start gap-4">
                  <img
                    src={therapist.avatarUrl}
                    alt={therapist.name}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 shadow-2xs shrink-0"
                  />
                  <div className="min-w-0 space-y-0.5">
                    {/* Line 1: Name of resident */}
                    <h3 className="text-base font-bold text-slate-900 truncate">
                      {therapist.name}{' '}
                      <span className="text-[10px] font-mono font-semibold text-teal-800 bg-teal-50 px-1.5 py-0.2 rounded border border-teal-200">
                        {therapist.residentCode}
                      </span>
                    </h3>
                    {/* Line 2: Specialty in next line */}
                    <p className="text-xs font-semibold text-teal-800 truncate">
                      {therapist.specialization}
                    </p>
                    {/* Line 3: Room no */}
                    <p className="text-xs text-slate-600 truncate flex items-center gap-1 font-medium pt-0.5">
                      <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>Room No: {therapist.roomNumber}</span>
                    </p>
                    {/* Line 4: Operating days and hours */}
                    <p className="text-xs text-slate-600 truncate flex items-center gap-1 font-medium">
                      <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>Operating Days & Hours: {therapist.scheduleDescription}</span>
                    </p>
                  </div>
                </div>

                {/* Details & Room */}
                <div className="p-5 space-y-3 text-xs">
                  <p className="text-slate-600 text-xs leading-relaxed">
                    {therapist.bio}
                  </p>

                  <div className="pt-2 border-t border-slate-100 space-y-1.5 text-slate-600">
                    <div className="flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <strong className="text-slate-700">Room:</strong>
                      <span>{therapist.roomNumber}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <strong className="text-slate-700">Rostered Hours:</strong>
                      <span className="font-semibold text-teal-900">{therapist.scheduleDescription}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <strong className="text-slate-700">Direct:</strong>
                      <span className="font-mono">{therapist.phone}</span>
                    </div>
                  </div>

                  {/* Upcoming Schedule Mini-List */}
                  <div className="pt-3 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Upcoming Sessions ({upcomingAppts.length})
                      </span>
                    </div>

                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {upcomingAppts.length === 0 ? (
                        <p className="text-[11px] text-slate-400 italic">No upcoming sessions</p>
                      ) : (
                        upcomingAppts.slice(0, 4).map((apt) => {
                          const patient = patientMap.get(apt.patientId);
                          return (
                            <div
                              key={apt.id}
                              onClick={() => onSelectAppointment(apt)}
                              className="p-2 rounded bg-slate-50 hover:bg-slate-100 border border-slate-100 cursor-pointer flex items-center justify-between text-[11px]"
                            >
                              <div className="truncate">
                                <span className="font-semibold text-slate-900">{apt.date}</span>{' '}
                                <span className="font-mono text-slate-500">
                                  {formatTimeDisplay(apt.startTime)}
                                </span>{' '}
                                <span className="text-slate-700">· {patient?.fullName}</span>
                              </div>
                              <span className="capitalize text-[10px] text-slate-500 font-medium shrink-0 ml-1">
                                {apt.status}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Card Footer Action */}
              <div className="p-4 bg-slate-50 border-t border-slate-100">
                <button
                  onClick={() => onBookWithTherapist(therapist.id)}
                  className="w-full py-2 px-3 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs transition-colors flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Book with {therapist.name.split(' ')[1]}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
