import { api } from "@kael/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { Effect, Option } from "effect";
import { useCallback, useEffect, useState } from "react";

import { PUSH_BLOCKED_MESSAGE, requestPushToken } from "../lib/pushAlerts";
import { useAppRuntime } from "../runtime";
import { Preferences } from "../storage/Preferences";

const storedPushToken = Preferences.use((preferences) => preferences.pushToken).pipe(
  Effect.map(Option.getOrNull),
  Effect.orElseSucceed(() => null),
);

export function usePushAlerts() {
  const runtime = useAppRuntime();
  const register = useMutation(api.pushDevices.register);
  const unregister = useMutation(api.pushDevices.unregister);
  const [token, setToken] = useState<string | null>();
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fiber = runtime.runFork(storedPushToken.pipe(
      Effect.flatMap((stored) => Effect.sync(() => setToken(stored))),
    ));
    return () => fiber.interruptUnsafe();
  }, [runtime]);

  const store = useCallback(async (next: string | null) => {
    await runtime.runPromise(Preferences.use((preferences) => preferences.setPushToken(next)));
    setToken(next);
  }, [runtime]);

  const disable = useCallback(async () => {
    const stored = await runtime.runPromise(storedPushToken);
    if (stored) await unregister({ token: stored });
    await store(null);
  }, [runtime, store, unregister]);

  const enable = useCallback(async () => {
    const next = await requestPushToken({ prompt: true });
    if (!next) throw new Error(PUSH_BLOCKED_MESSAGE);
    await register({ token: next });
    await store(next);
  }, [register, store]);

  const refresh = useCallback(async () => {
    const stored = await runtime.runPromise(storedPushToken);
    const next = stored && await requestPushToken({ prompt: false });
    if (!next) return;
    if (next !== stored) await unregister({ token: stored });
    await register({ token: next });
    if (next !== stored) await store(next);
  }, [register, runtime, store, unregister]);

  const setEnabled = useCallback(async (enabled: boolean) => {
    setChanging(true);
    setError(null);
    try {
      await (enabled ? enable() : disable());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Notifications could not be changed. Try again.");
    } finally {
      setChanging(false);
    }
  }, [disable, enable]);

  return { enabled: Boolean(token), loading: token === undefined, changing, error, setEnabled, disable, refresh };
}
