import { Appointment, Patient, Therapist } from '../types';
import { formatTimeDisplay, formatDateDDMMYYYY, getClinicCurrentDate } from './slots';

/**
 * Strips formatting to get clean numeric phone for WhatsApp wa.me links
 */
export function cleanPhoneNumberForWhatsApp(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '60123456789';
  if (digits.startsWith('60')) {
    return digits;
  }
  if (digits.startsWith('0')) {
    return `60${digits.slice(1)}`;
  }
  if (digits.length >= 9 && digits.length <= 10 && digits.startsWith('1')) {
    return `60${digits}`;
  }
  return digits;
}

/**
 * Automatically allocates "morning", "afternoon", or "evening"
 * depending on current time when sending the message.
 * - 05:00 - 11:59: morning
 * - 12:00 - 17:59: afternoon
 * - 18:00 - 04:59: evening
 */
export function getTimeOfDayGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) {
    return 'morning';
  } else if (hour >= 12 && hour < 18) {
    return 'afternoon';
  } else {
    return 'evening';
  }
}

/**
 * Builds the WhatsApp message text for 1-week advance reminder:
 *
 * “ Good [morning/afternoon/evening]! 😊
 *
 * A friendly reminder here from Unique Star that [Child/Patient Name] has an upcoming appointment on **[Date] at [Time]**.
 *
 * We look forward to seeing you! ✨ If you need to reschedule or have any questions, please feel free to contact us.
 *
 * Thank you, and have a lovely day! 💛”
 */
export function build1WeekWhatsAppMessage(
  appointment: Appointment,
  patient: Patient,
  _therapist: Therapist,
  currentSendTime: Date = new Date()
): string {
  const greeting = getTimeOfDayGreeting(currentSendTime);
  const timeStr = formatTimeDisplay(appointment.startTime);

  const formattedDate = formatDateDDMMYYYY(appointment.date);

  return (
    `Good ${greeting}! 😊\n` +
    `A friendly reminder here from Unique Star that ${patient.fullName} has an upcoming appointment on **${formattedDate} at ${timeStr}**.\n\n` +
    `We look forward to seeing you! ✨ If you need to reschedule or have any questions, please feel free to contact us.\n\n` +
    `Thank you, and have a lovely day! 💛`
  );
}

/**
 * Builds the WhatsApp message text for 1-day advance reminder in the exact requested format:
 *
 * “ Good [morning/afternoon/evening]! 😊
 * Just a gentle reminder that [Child/Patient Name]’s appointment at Unique Star is scheduled for **tomorrow, [Date] at [Time]**.
 *
 * 📌 **Appointments are confirmed when registered at least 30 minutes prior to session time.** Please complete your registration through our online platform in advance.
 *
 * We look forward to welcoming you and your little star! ⭐ Thank you for choosing Unique Star. 💛”
 */
export function build1DayWhatsAppMessage(
  appointment: Appointment,
  patient: Patient,
  therapist: Therapist,
  currentSendTime: Date = new Date()
): string {
  const greeting = getTimeOfDayGreeting(currentSendTime);
  const timeStr = formatTimeDisplay(appointment.startTime);
  const formattedDate = formatDateDDMMYYYY(appointment.date);

  return (
    `Good ${greeting}! 😊\n` +
    `Just a gentle reminder that ${patient.fullName}’s appointment at Unique Star is scheduled for **tomorrow, ${formattedDate} at ${timeStr}**.\n\n` +
    `📌 **Appointments are confirmed when registered at least 30 minutes prior to session time.** Please complete your registration through our online platform in advance.\n\n` +
    `We look forward to welcoming you and your little star! ⭐ Thank you for choosing Unique Star. 💛`
  );
}

/**
 * Builds the D-Day reschedule notice reminder in the exact requested format:
 *
 * “ Good **[morning/afternoon/evening]**! 😊
 * A gentle reminder from Unique Star: We haven’t received confirmation of **[Patient Name]’s** registration for today’s **[Time]** session.
 * If you’re facing any delays or need to reschedule, simply reply to this message or contact our clinic. We’re happy to help! 💛
 *
 * _Unique Star Care Team_”
 */
export function buildRescheduleAssistanceMessage(
  appointment: Appointment,
  patient: Patient,
  therapist: Therapist,
  currentSendTime: Date = new Date()
): string {
  const greeting = getTimeOfDayGreeting(currentSendTime);
  const timeStr = formatTimeDisplay(appointment.startTime);

  return (
    `Good **${greeting}**! 😊\n` +
    `A gentle reminder from Unique Star: We haven’t received confirmation of **${patient.fullName}’s** registration for today’s **${timeStr}** session.\n` +
    `If you’re facing any delays or need to reschedule, simply reply to this message or contact our clinic. We’re happy to help! 💛\n\n` +
    `_Unique Star Care Team_`
  );
}

/**
 * Builds the WhatsApp message text to inform external patient that their proposed slot has been officially confirmed
 */
export function buildSlotConfirmationWhatsAppMessage(
  appointment: Appointment,
  patient: Patient,
  therapist: Therapist,
  currentSendTime: Date = new Date()
): string {
  const greeting = getTimeOfDayGreeting(currentSendTime);
  const timeStr = formatTimeDisplay(appointment.startTime);
  const formattedDate = formatDateDDMMYYYY(appointment.date);

  return (
    `Good ${greeting}, ${patient.fullName}! 😊\n` +
    `Your proposed appointment with **${therapist.name} (${therapist.residentCode})** has been **OFFICIALLY CONFIRMED** by our administration team. ✨\n` +
    `📅 Date: ${formattedDate}\n` +
    `⏱ Time: ${timeStr}\n` +
    `Please arrive at the clinic 10-15 minutes prior to your session time. If you have any inquiries, feel free to reply directly to this message. We look forward to welcoming you! 💛\n` +
    `_Unique Star Team_`
  );
}

/**
 * Builds the WhatsApp message text to suggest an alternative date/time to a patient awaiting approval
 */
export function buildSuggestAlternativeSlotWhatsAppMessage(
  patient: Patient,
  therapist: Therapist,
  originalDate: string,
  originalStartTime: string,
  suggestedDate: string,
  suggestedStartTime: string,
  _reason?: string,
  currentSendTime: Date = new Date()
): string {
  const greeting = getTimeOfDayGreeting(currentSendTime);
  const firstName = patient.fullName?.trim().split(/\s+/)[0] || patient.fullName || 'there';
  const origDateStr = formatDateDDMMYYYY(originalDate);
  const origTimeStr = formatTimeDisplay(originalStartTime);
  const newDateStr = formatDateDDMMYYYY(suggestedDate);
  const newTimeStr = formatTimeDisplay(suggestedStartTime);

  return (
    `Good ${greeting}, ${firstName}! 😊\n` +
    `Thanks for your proposed appointment with **${therapist.name}** on ${origDateStr} at ${origTimeStr}. Unfortunately, that slot isn’t available, but we’d love to offer you this alternative:\n` +
    `📅 Date: ${newDateStr}\n` +
    `⏱ Time: ${newTimeStr}\n` +
    `Please reply directly to this message if this new schedule works for you so we can officially confirm your slot right away. 💛\n\n` +
    `_Unique Star Team_`
  );
}

/**
 * Generates the WhatsApp universal web link
 */
export function buildWhatsAppWebUrl(phone: string, message: string): string {
  const cleanPhone = cleanPhoneNumberForWhatsApp(phone);
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

/**
 * Helper to compute days until appointment from today's date
 */
export function getDaysUntilAppointment(
  appointmentDate: string,
  referenceDateStr = getClinicCurrentDate()
): number {
  const [refY, refM, refD] = referenceDateStr.split('-').map(Number);
  const refDate = new Date(refY, refM - 1, refD);

  const [aptY, aptM, aptD] = appointmentDate.split('-').map(Number);
  const aptDate = new Date(aptY, aptM - 1, aptD);

  const diffTime = aptDate.getTime() - refDate.getTime();
  return Math.round(diffTime / (1000 * 60 * 60 * 24));
}

