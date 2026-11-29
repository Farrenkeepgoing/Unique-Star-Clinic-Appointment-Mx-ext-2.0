import { Patient, Therapist, Appointment, WaitingListEntry } from '../types';
import { buildInitialsAvatarDataUrl } from '../utils/avatar';

export const INITIAL_THERAPISTS: Therapist[] = [
  {
    id: 'th-1',
    residentCode: 'Resident A',
    name: 'Dr Tan',
    title: 'Resident A · Lead Doctor & Physical Therapy Specialist',
    specialization: 'Physical Therapy & Sports Orthopedics',
    email: 'drtan@uniquestarclinic.my',
    phone: '+60 12-345 8891',
    roomNumber: 'Suite 201 (Movement Studio A)',
    avatarUrl: buildInitialsAvatarDataUrl('Dr Tan', '#0d9488'),
    bio: 'Dr Tan works all clinic operating days (09:00 - 21:00) except Fridays (09:00 - 18:00). Specializing in ACL recovery, spine alignment, and joint mobility.',
    scheduleDescription: 'Tue–Sun: 9am–9pm (Fri: 9am–6pm) · Mon Closed',
    scheduleByDay: {
      0: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Sun
      2: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Tue
      3: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Wed
      4: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Thu
      5: { start: '09:00', end: '18:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Fri: 9am-6pm
      6: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Sat
    },
    defaultSlotDurationMinutes: 30,
    colorBadge: '#0d9488', // teal-600
  },
  {
    id: 'th-2',
    residentCode: 'Resident B',
    name: 'Fiona',
    title: 'Resident B · OTD, Neurological Specialist',
    specialization: 'Occupational & Neuro-Rehabilitation',
    email: 'fiona@uniquestarclinic.my',
    phone: '+60 12-345 8892',
    roomNumber: 'Suite 204 (Sensory & Neuro Lab)',
    avatarUrl: buildInitialsAvatarDataUrl('Fiona', '#2563eb'),
    bio: 'Fiona is available on Wednesdays and Thursdays from 6:00 PM – 9:00 PM. Focusing on fine motor re-education, stroke recovery, and ergonomic adaptation.',
    scheduleDescription: 'Wed & Thu: 6pm–9pm Only',
    scheduleByDay: {
      3: { start: '18:00', end: '21:00' }, // Wed: 6-9pm
      4: { start: '18:00', end: '21:00' }, // Thu: 6-9pm
    },
    defaultSlotDurationMinutes: 30,
    colorBadge: '#2563eb', // blue-600
  },
  {
    id: 'th-3',
    residentCode: 'Resident C',
    name: 'Ms Ooi',
    title: 'Resident C · MS, CCC-SLP Specialist',
    specialization: 'Speech-Language & Cognitive Rehabilitation',
    email: 'msooi@uniquestarclinic.my',
    phone: '+60 12-345 8893',
    roomNumber: 'Suite 208 (Speech Acoustics Suite)',
    avatarUrl: buildInitialsAvatarDataUrl('Ms Ooi', '#7c3aed'),
    bio: 'Ms Ooi is available on Tuesdays from 6:00 PM – 9:00 PM. Expert in vocal chord restoration, dysphagia, cognitive communication, and acoustic voice re-training.',
    scheduleDescription: 'Tuesdays: 6pm–9pm Only',
    scheduleByDay: {
      2: { start: '18:00', end: '21:00' }, // Tue: 6-9pm
    },
    defaultSlotDurationMinutes: 30,
    colorBadge: '#7c3aed', // purple-600
  },
  {
    id: 'th-4',
    residentCode: 'Resident D',
    name: 'Ms Tan',
    title: 'Resident D · Senior Physiotherapist',
    specialization: 'Musculoskeletal & Post-Operative Rehabilitation',
    email: 'mstan@uniquestarclinic.my',
    phone: '+60 12-345 8894',
    roomNumber: 'Suite 202 (Physio Care 1)',
    avatarUrl: buildInitialsAvatarDataUrl('Ms Tan', '#0891b2'),
    bio: 'Ms Tan is available on Tuesdays, Thursdays, and Saturdays from 9:00 AM – 6:00 PM. Focusing on joint mobilization, soft tissue therapy, and personalized movement coaching.',
    scheduleDescription: 'Tue, Thu, Sat: 9am–6pm',
    scheduleByDay: {
      2: { start: '09:00', end: '18:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Tue
      4: { start: '09:00', end: '18:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Thu
      6: { start: '09:00', end: '18:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Sat
    },
    defaultSlotDurationMinutes: 30,
    colorBadge: '#0891b2', // cyan-600
  },
  {
    id: 'th-5',
    residentCode: 'Resident E',
    name: 'Santosh',
    title: 'Resident E · PT, Manual Therapy Specialist',
    specialization: 'Spine Care & Manual Therapy',
    email: 'santosh@uniquestarclinic.my',
    phone: '+60 12-345 8895',
    roomNumber: 'Suite 205 (Spine & Alignment Lab)',
    avatarUrl: buildInitialsAvatarDataUrl('Santosh', '#ea580c'),
    bio: 'Santosh is available on Wednesdays, Fridays, and Sundays from 10:00 AM – 7:00 PM. Specializing in manual spinal manipulation, postural correction, and chronic neck/back pain relief.',
    scheduleDescription: 'Wed, Fri, Sun: 10am–7pm',
    scheduleByDay: {
      0: { start: '10:00', end: '19:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Sun
      3: { start: '10:00', end: '19:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Wed
      5: { start: '10:00', end: '19:00', lunchStart: '13:00', lunchEnd: '14:00' }, // Fri
    },
    defaultSlotDurationMinutes: 30,
    colorBadge: '#ea580c', // orange-600
  },
  {
    id: 'th-6',
    residentCode: 'Resident F',
    name: 'Yvonne Lim',
    title: 'Resident F · MPT, Pediatric & Geriatric Rehab',
    specialization: 'Pediatric & Active Aging Mobility',
    email: 'yvonnelim@uniquestarclinic.my',
    phone: '+60 12-345 8896',
    roomNumber: 'Suite 206 (Mobility & Active Aging Studio)',
    avatarUrl: buildInitialsAvatarDataUrl('Yvonne Lim', '#be185d'),
    bio: 'Yvonne Lim is available on Tuesdays through Fridays from 9:00 AM – 5:00 PM. Expert in developmental physical therapy, pediatric gross motor skills, and senior fall prevention.',
    scheduleDescription: 'Tue–Fri: 9am–5pm',
    scheduleByDay: {
      2: { start: '09:00', end: '17:00', lunchStart: '12:30', lunchEnd: '13:30' }, // Tue
      3: { start: '09:00', end: '17:00', lunchStart: '12:30', lunchEnd: '13:30' }, // Wed
      4: { start: '09:00', end: '17:00', lunchStart: '12:30', lunchEnd: '13:30' }, // Thu
      5: { start: '09:00', end: '17:00', lunchStart: '12:30', lunchEnd: '13:30' }, // Fri
    },
    defaultSlotDurationMinutes: 30,
    colorBadge: '#be185d', // pink-700
  },
];

export const INITIAL_PATIENTS: Patient[] = [];

export const INITIAL_APPOINTMENTS: Appointment[] = [];

export const INITIAL_WAITING_LIST: WaitingListEntry[] = [];
