// Security Rules Verification Specification for Dirty Dozen Payloads
// Intended for execution with @firebase/rules-unit-testing against Firestore Emulator.

export interface DirtyDozenScenario {
  id: number;
  name: string;
  actor: 'anonymous' | 'resident_worker' | 'unverified_spoof' | 'admin';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: DirtyDozenScenario[] = [
  {
    id: 1,
    name: 'Unauthenticated read on google_sheet settings',
    actor: 'anonymous',
    operation: 'get',
    path: 'clinic_settings/google_sheet',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Collection list scraping on public_clinic singletons',
    actor: 'anonymous',
    operation: 'list',
    path: 'public_clinic',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Non-admin attempting to overwrite public_clinic/residents',
    actor: 'resident_worker',
    operation: 'update',
    path: 'public_clinic/residents',
    payload: {
      schemaVersion: 1,
      residentsJson: '[{"id":"th-1","name":"Evil Dr"}]',
      residentCount: 1,
      updatedByUid: 'resident-uid-1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Privilege escalation into admins collection',
    actor: 'resident_worker',
    operation: 'create',
    path: 'admins/resident-uid-1',
    payload: { uid: 'resident-uid-1', role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Unverified admin email spoof attack',
    actor: 'unverified_spoof',
    operation: 'create',
    path: 'clinic_settings/google_sheet',
    payload: {
      spreadsheetId: '1ValidLookingSheetId123456',
      spreadsheetName: 'Spoofed',
      availableTabs: ['Nov'],
      updatedByUid: 'spoof-uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow field injection on public_clinic/live_slots',
    actor: 'admin',
    operation: 'create',
    path: 'public_clinic/live_slots',
    payload: {
      schemaVersion: 1,
      slotsJson: '[]',
      slotCount: 0,
      updatedByUid: 'admin-uid',
      ghostAdminFlag: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Writing arbitrary document ID in public_clinic',
    actor: 'admin',
    operation: 'create',
    path: 'public_clinic/arbitrary_doc',
    payload: {
      schemaVersion: 1,
      residentsJson: '[]',
      residentCount: 1,
      updatedByUid: 'admin-uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Invalid document ID characters',
    actor: 'admin',
    operation: 'get',
    path: 'portal_requests/bad$doc!id',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Public PII scraping via list/get on portal_requests',
    actor: 'anonymous',
    operation: 'list',
    path: 'portal_requests',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Public patient attempting to submit pre-confirmed portal request',
    actor: 'anonymous',
    operation: 'create',
    path: 'portal_requests/req_spoof_1',
    payload: {
      patientName: 'Test Patient',
      contactNo: '0123456789',
      therapistId: 'th-1',
      date: '2026-11-25',
      startTime: '09:00',
      endTime: '09:30',
      durationMinutes: 30,
      caseType: 'recurring_case',
      status: 'confirmed',
      adminNote: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value/type poisoning with invalid durationMinutes on portal_requests',
    actor: 'anonymous',
    operation: 'create',
    path: 'portal_requests/req_poison_1',
    payload: {
      patientName: 'Test Patient',
      contactNo: '0123456789',
      therapistId: 'th-1',
      date: '2026-11-25',
      startTime: '09:00',
      endTime: '09:30',
      durationMinutes: 999,
      caseType: 'recurring_case',
      status: 'pending_approval',
      adminNote: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unauthorized deletion of public_clinic/residents or portal_requests',
    actor: 'admin',
    operation: 'delete',
    path: 'public_clinic/residents',
    expected: 'PERMISSION_DENIED',
  },
];
