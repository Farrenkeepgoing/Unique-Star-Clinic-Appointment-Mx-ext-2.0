/**
 * Generates a self-contained square SVG data URL showing a practitioner's initials.
 * Loads instantaneously offline without external network requests.
 */
export function getNameInitials(name: string): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'DR';
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export function buildInitialsAvatarDataUrl(name: string, bgColor = '#0f766e'): string {
  const initials = getNameInitials(name).replace(/[<>&"']/g, '');
  const safeBg = /^#[0-9a-fA-F]{3,8}$/.test(bgColor.trim()) ? bgColor.trim() : '#0f766e';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" rx="24" fill="${safeBg}"/><text x="50%" y="53%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="60" font-weight="700" letter-spacing="1">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Returns true only when avatarUrl represents a user-uploaded or custom photo
 * rather than a stock asset path, legacy ui-avatars URL, or generated initials SVG.
 */
export function isCustomUploadedAvatar(avatarUrl?: string | null): boolean {
  if (!avatarUrl) return false;
  const trimmed = avatarUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/svg+xml')) return false;
  if (trimmed.startsWith('data:image/')) return true;
  if (
    trimmed.startsWith('/src/assets/images/') ||
    trimmed.startsWith('/assets/avatar_') ||
    trimmed.includes('avatar_dr_tan_') ||
    trimmed.includes('avatar_fiona_') ||
    trimmed.includes('avatar_ms_ooi_') ||
    trimmed.includes('avatar_ms_tan_') ||
    trimmed.includes('avatar_santosh_') ||
    trimmed.includes('avatar_yvonne_lim_') ||
    trimmed.startsWith('https://ui-avatars.com/')
  ) {
    return false;
  }
  return true;
}
