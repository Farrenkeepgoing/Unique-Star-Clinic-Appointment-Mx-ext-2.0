# Security Specification: Unique Star Clinics Firestore Rules

## 1. Data Invariants
1. **Default Deny**: All unspecified collections and list queries are denied by default.
2. **Admin-Only Sheet & Broadcast Writes**: Only verified clinic administrators (`hyingtan98@gmail.com` with `email_verified == true` or UIDs registered in `/admins/{uid}`) may create or update `/clinic_settings/google_sheet`, `/public_clinic/residents`, and `/public_clinic/live_slots`. Non-admin users and public clients cannot modify or delete them.
3. **Singleton Scoping & No Public Listing**:
   - `/clinic_settings/google_sheet` is `get`-only for verified signed-in Google users; `list` is forbidden.
   - `/public_clinic/residents` and `/public_clinic/live_slots` allow public `get` (so a separate Patient Portal app receives real-time practitioner rosters and anonymized slot occupancy without Google sign-in), while `list` is strictly forbidden.
4. **Zero PII in Public Broadcasts & Strict PII Isolation on Portal Requests**:
   - `/public_clinic/residents` and `/public_clinic/live_slots` contain **zero patient PII** (no patient names, phones, emails, or clinical notes) and **no staff personal emails/phones**.
   - `/portal_requests/{requestId}` allows public `create` ONLY when `status == 'pending_approval'` and `adminNote == ''` with strict length/format limits, while `get`, `list`, and `update` are restricted strictly to clinic Admins (`list` checked purely via verified Admin email token without `get()`/`exists()`), and `delete` is forbidden.
5. **Identity & Temporal Integrity**: `updatedByUid` must always equal `request.auth.uid` on authenticated staff documents. `createdAt` and `updatedAt` must equal `request.time` on creation; `createdAt` is immutable on update and `updatedAt` must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read on Sheet Settings**: Anonymous client attempts `get(/clinic_settings/google_sheet)` -> **PERMISSION_DENIED**.
2. **Collection Scraping (List)**: Signed-in or anonymous user attempts `list(/clinic_settings)` or `list(/public_clinic)` or `list(/portal_requests)` as non-admin -> **PERMISSION_DENIED**.
3. **Unauthorized Broadcast Write**: Non-admin signed-in staff or anonymous client attempts `set(/public_clinic/residents, ...)` or `set(/public_clinic/live_slots, ...)` -> **PERMISSION_DENIED**.
4. **Admin Self-Escalation**: Non-admin signed-in user attempts `create(/admins/<ownUid>, { uid: <ownUid>, role: "admin", createdAt: request.time })` -> **PERMISSION_DENIED**.
5. **Email Spoofing**: Unverified account (`email: "hyingtan98@gmail.com", email_verified: false`) attempts write to `/clinic_settings/google_sheet` or `/public_clinic/residents` -> **PERMISSION_DENIED**.
6. **Shadow Field Injection**: Client attempts write with extra undeclared field `isPublic: true` or `ghostAdminFlag: true` -> **PERMISSION_DENIED**.
7. **Arbitrary Singleton ID Creation**: Admin attempts `create(/clinic_settings/other_doc, ...)` or `create(/public_clinic/other_doc, ...)` -> **PERMISSION_DENIED**.
8. **Path Variable Poisoning**: Request attempts `get(/public_clinic/bad$id!with/symbols)` -> **PERMISSION_DENIED**.
9. **Public PII Scraping on Portal Requests**: Anonymous or resident client attempts `get(/portal_requests/req-1)` or `list(/portal_requests)` -> **PERMISSION_DENIED**.
10. **Pre-Confirmed Portal Request Spoofing**: Anonymous patient attempts `create(/portal_requests/req-1, { ..., status: "confirmed", adminNote: "auto-approved" })` -> **PERMISSION_DENIED**.
11. **Timestamp Backdating & Value Poisoning**: Admin attempts update changing `createdAt`, or patient submits `durationMinutes: 999` or oversized `patientName` -> **PERMISSION_DENIED**.
12. **Destructive Delete**: Admin or non-admin attempts `delete(/clinic_settings/google_sheet)`, `delete(/public_clinic/residents)`, or `delete(/portal_requests/req-1)` -> **PERMISSION_DENIED**.
