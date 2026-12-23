import { useAuth } from "@workos/authkit-tanstack-react-start/client";
import { useMemo } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { signOutOfApp } from "#/lib/sign-out";
import { useBrowserAlerts } from "#/lib/thread-alerts";

export function SettingsGeneral() {
  const { user, signOut } = useAuth();
  const { enabled, permission, setEnabled } = useBrowserAlerts();
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ");
  const email = user?.email ?? "";
  const facts = useMemo(() => ({ user: { name, email }, alerts: { enabled, permission } }), [email, enabled, name, permission]);
  const asks = {
    alerts: (value: string) => void setEnabled(value === "on"),
    signOut: () => signOutOfApp(signOut),
    leave: (path: string) => window.location.assign(path),
  };
  return <BloodScreen name="settings.general" facts={facts} asks={asks} />;
}
