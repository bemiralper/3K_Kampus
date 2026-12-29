'use client';

import { PortalError } from '@/components/PortalRouteState';

export default function MuhasebeError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <PortalError {...props} />;
}
