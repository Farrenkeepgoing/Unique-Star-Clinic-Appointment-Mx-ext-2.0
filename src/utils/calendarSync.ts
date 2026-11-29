import { Appointment, Patient, Therapist } from '../types';

/**
 * Converts YYYY-MM-DD and HH:MM into a clean string suitable for iCalendar (.ics)
 */
function toICalDateTime(dateStr: string, timeStr: string): string {
  const cleanDate = dateStr.replace(/-/g, '');
  const cleanTime = timeStr.replace(/:/g, '') + '00';
  return `${cleanDate}T${cleanTime}`;
}

/**
 * Generates an RFC 5545 iCalendar (.ics) string for a single appointment
 */
export function generateIcsContent(
  appointment: Appointment,
  patient: Patient,
  therapist: Therapist
): string {
  const dtStart = toICalDateTime(appointment.date, appointment.startTime);
  const dtEnd = toICalDateTime(appointment.date, appointment.endTime);
  const now = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Unique Star Clinic//Appointment Management System//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:uniquestar-${appointment.id}@uniquestarclinic.my`,
    `DTSTAMP:${now}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:Unique Star Clinic: ${appointment.sessionType} - ${therapist.name}`,
    `DESCRIPTION:Patient: ${patient.fullName}\\nPractitioner: ${therapist.name} (${therapist.specialization})\\nRoom: ${therapist.roomNumber}\\nStatus: ${appointment.status.toUpperCase()}`,
    `LOCATION:Unique Star Clinic\\, ${therapist.roomNumber}`,
    `STATUS:${appointment.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`,
    'BEGIN:VALARM',
    'TRIGGER:-P1D',
    'ACTION:DISPLAY',
    'DESCRIPTION:Reminder: Unique Star Clinic Appointment in 24 hours',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

/**
 * Generates a multi-event iCalendar (.ics) file containing all appointments for export
 */
export function generateFullScheduleIcs(
  appointments: Appointment[],
  patients: Patient[],
  therapists: Therapist[],
  title = 'Unique Star Clinic Master Schedule'
): string {
  const now = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const patientMap = new Map(patients.map((p) => [p.id, p]));
  const therapistMap = new Map(therapists.map((t) => [t.id, t]));

  const events = appointments.map((apt) => {
    const patient = patientMap.get(apt.patientId);
    const therapist = therapistMap.get(apt.therapistId);
    const dtStart = toICalDateTime(apt.date, apt.startTime);
    const dtEnd = toICalDateTime(apt.date, apt.endTime);

    return [
      'BEGIN:VEVENT',
      `UID:uniquestar-${apt.id}@uniquestarclinic.my`,
      `DTSTAMP:${now}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:${therapist ? therapist.name : 'Clinic'}: ${apt.sessionType} (${patient?.fullName || 'Patient'})`,
      `DESCRIPTION:Patient: ${patient?.fullName || 'Unknown'} (${patient?.contactNo || ''})\\nPractitioner: ${therapist?.name || ''}\\nRoom: ${therapist?.roomNumber || ''}\\nStatus: ${apt.status}`,
      `LOCATION:Unique Star Clinic\\, ${therapist?.roomNumber || 'Main Floor'}`,
      `STATUS:${apt.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT',
    ].join('\r\n');
  });

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Unique Star Clinic//Appointment Management System//EN',
    `X-WR-CALNAME:${title}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events,
    'END:VCALENDAR',
  ].join('\r\n');
}

/**
 * Triggers a file download in the browser
 */
export function downloadIcsFile(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
