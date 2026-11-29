import { Therapist } from '../types';

/**
 * Portal Segregation Service
 * Separates the web app into distinct modes:
 * 1. Dedicated Patient Portal (VITE_PORTAL_ONLY=patient or ?portal=patient):
 *    Public-safe patient booking portal only.
 * 2. Internal Admin & Resident Portal (default or ?portal=internal):
 *    Plain URL defaults to Admin; ?resident=<slug-or-id> opens straight to that doctor's
 *    Resident Worker workspace with the Admin switcher hidden.
 */

export type PortalMode = 'patient' | 'internal';

export function isDedicatedPatientApp(): boolean {
  try {
    const mode = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_PORTAL_ONLY;
    return mode === 'patient';
  } catch {
    return false;
  }
}

export function getResidentParamFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const val = params.get('resident');
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function slugifyResidentName(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function findTherapistByUrlParam(
  therapists: Therapist[],
  param: string
): Therapist | undefined {
  const clean = param.trim().toLowerCase();
  if (!clean) return undefined;
  const cleanSlug = slugifyResidentName(clean);

  return (
    therapists.find((t) => t.id.toLowerCase() === clean) ||
    therapists.find((t) => slugifyResidentName(t.name) === cleanSlug) ||
    therapists.find((t) => slugifyResidentName(t.residentCode) === cleanSlug)
  );
}

export function getResidentLinkSlug(
  therapist: Therapist,
  allTherapists: Therapist[]
): string {
  const slug = slugifyResidentName(therapist.name);
  if (!slug) return therapist.id;
  const duplicateCount = allTherapists.filter(
    (t) => slugifyResidentName(t.name) === slug
  ).length;
  return duplicateCount > 1 ? therapist.id : slug;
}

export function getBaseAppUrl(): string {
  try {
    return window.location.origin + window.location.pathname;
  } catch {
    return '';
  }
}

export function getResidentDirectUrl(
  therapist: Therapist,
  allTherapists: Therapist[]
): string {
  const base = getBaseAppUrl();
  const slug = getResidentLinkSlug(therapist, allTherapists);
  return `${base}?resident=${encodeURIComponent(slug)}`;
}

export function isPublicPatientUrlMode(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('portal')?.trim().toLowerCase() === 'patient';
  } catch {
    return false;
  }
}

export function getInitialPortalMode(): PortalMode {
  if (isDedicatedPatientApp()) {
    return 'patient';
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const portal = params.get('portal')?.trim().toLowerCase();
    if (portal === 'patient') {
      return 'patient';
    }
    if (portal === 'internal' || portal === 'staff' || portal === 'admin') {
      return 'internal';
    }
    if (params.get('resident')?.trim()) {
      return 'internal';
    }
  } catch {
    // Fallback
  }
  return 'patient';
}

export function getPublicPatientUrl(): string {
  const base = getBaseAppUrl();
  return `${base}?portal=patient`;
}

export function getInternalStaffUrl(): string {
  const base = getBaseAppUrl();
  return `${base}?portal=internal`;
}
