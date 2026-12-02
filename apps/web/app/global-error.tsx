"use client";

import { AppErrorRecovery } from "@/components/app-error-recovery";

/**
 * Crashes that reach the root layout itself. Replaces Next's default
 * "Application error: a client-side exception has occurred" screen.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="es">
      <body style={{ margin: 0 }}>
        <AppErrorRecovery error={error} boundary="global" />
      </body>
    </html>
  );
}
