export type UserRole = 'admin' | 'resident_worker' | 'anonymous_patient';

export type CaseType = 'recurring_case' | 'new_case'; // 30 mins vs 60 mins

export type AppointmentStatus =
  | 'booked'
  | 'confirmed'
  | 'completed'
  | 'cancelled'
  | 'rescheduled'
  | 'no-show'
  | 'pending_approval';

export type StatusHistoryStage = AppointmentStatus | 'registered';

export interface StatusHistoryEntry {
  id: string;
  timestamp: string;
  status: StatusHistoryStage;
  note?: string;
  author: string;
}

export interface Patient {
  id: string;
  fullName: string;
  contactNo: string;
  email: string;
  dateOfBirth: string;
  gender: 'Female' | 'Male' | 'Non-binary' | 'Other';
  address: string;
  emergencyContact: {
    name: string;
    phone: string;
    relationship: string;
  };
  medicalNotes: string;
  therapyFocus: string;
  dateAdded: string;
  avatarColor: string;
}

export interface DaySchedule {
  start: string; // e.g. "09:00" or "18:00"
  end: string; // e.g. "21:00" or "18:00"
  lunchStart?: string; // e.g. "13:00"
  lunchEnd?: string; // e.g. "14:00"
}

export interface ScheduleHistoryEntry {
  effectiveDate: string; // YYYY-MM-DD
  effectiveTime: string; // HH:MM
  scheduleByDay: Record<number, DaySchedule>;
}

export interface Therapist {
  id: string;
  residentCode: string;
  name: string;
  title: string;
  specialization: string;
  email: string;
  phone: string;
  roomNumber: string;
  avatarUrl: string;
  bio: string;
  scheduleDescription: string;
  // Day of week mapping: 0=Sun, 1=Mon(closed), 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  scheduleByDay: Record<number, DaySchedule>;
  scheduleHistory?: ScheduleHistoryEntry[];
  defaultSlotDurationMinutes: number; // 30 or 60
  colorBadge: string;
}

export interface Appointment {
  id: string;
  patientId: string;
  therapistId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM (e.g., "10:00")
  endTime: string; // HH:MM (e.g., "10:30" or "11:00")
  durationMinutes: number; // 30 or 60
  caseType: CaseType; // 'recurring_case' (30m) or 'new_case' (60m)
  sessionType: string;
  therapyType?: string;
  status: AppointmentStatus;
  statusHistory: StatusHistoryEntry[];
  clinicalNotes?: string;
  reminderSent: boolean;
  reminderSentAt?: string;
  calendarSynced?: boolean;
  sheetSynced?: boolean;
  registeredAt?: string; // Time patient registered/checked in on D-day
  registrationStatus?: 'confirmed_on_time' | 'late_or_missed' | 'pending';
  rescheduleReminderSent?: boolean;
  rescheduleReminderSentAt?: string;
  whatsappReminder1WeekSent?: boolean;
  whatsappReminder1WeekSentAt?: string;
  whatsappReminder1DaySent?: boolean;
  whatsappReminder1DaySentAt?: string;
  cancellationMailSent?: boolean;
  cancellationMailSentAt?: string;
  createdAt: string;
  cancellationReason?: string;
  bookedByRole?: UserRole;
  bookedByStaffName?: string;
  adminApproved?: boolean;
  adminApprovedAt?: string;
  adminApprovedBy?: string;
  followUpAssigned?: boolean;
}

export interface WaitingListEntry {
  id: string;
  patientName: string;
  contactNo: string;
  email: string;
  preferredTherapistId?: string;
  date: string; // YYYY-MM-DD
  caseType: CaseType; // 30 min or 60 min
  preferredTimeWindow?: 'morning' | 'afternoon' | 'evening' | 'any';
  notes?: string;
  status: 'waiting' | 'offered' | 'booked' | 'cancelled';
  createdAt: string;
}

export interface TimeSlot {
  time: string; // "09:00"
  endTime: string; // "09:30" or "10:00"
  durationMinutes: number;
  isAvailable: boolean;
  isLunchBreak?: boolean;
  isClinicClosed?: boolean;
  conflictReason?: string;
  existingAppointment?: Appointment;
}

export type ViewTab =
  | 'appointments'
  | 'calendar'
  | 'slots'
  | 'patients'
  | 'waiting_list'
  | 'therapists';
