'use client';

import { usePathname } from 'next/navigation';
import { COACH_OLCME_BASE, MUHASEBE_OLCME_BASE, getOlcmeBasePath, olcmeHref } from '@/lib/olcme-routes';
import { useAuth } from '@/lib/contexts/AuthContext';
import { PermissionChecks } from '@/app/roles/role.permissions';

export function useOlcmePath() {
  const pathname = usePathname();
  const base = getOlcmeBasePath(pathname);
  return {
    base,
    isCoach: base === COACH_OLCME_BASE,
    isMuhasebe: base === MUHASEBE_OLCME_BASE,
    href: (segment?: string) => olcmeHref(base, segment),
  };
}

export function useOlcmePermissions() {
  const { user } = useAuth();
  const perms = user?.permissions || [];
  const canWrite = Boolean(
    user?.is_superuser
    || PermissionChecks.hasAnyPermission(perms, ['olcme.write', 'olcme.manage', 'sistem.admin']),
  );
  const canManageGlobal = Boolean(
    user?.is_superuser
    || PermissionChecks.hasAnyPermission(perms, ['olcme.manage', 'sistem.admin']),
  );
  return { canWrite, canManageGlobal };
}
