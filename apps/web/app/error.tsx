"use client";

import { AppErrorRecovery } from "@/components/app-error-recovery";

/** Any page that crashes while rendering: report it and reload once (lib/client-error.ts). */
export default function AppError({ error }: { error: Error & { digest?: string } }) {
  return <AppErrorRecovery error={error} boundary="page" />;
}
