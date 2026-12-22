import { Effect, Option, Redacted, Stream } from "effect";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { deleteAccount as deleteWebAccount } from "../api/account";
import { useAppRuntime } from "../runtime";
import { stopPushOnThisPhone } from "../lib/pushAlerts";
import { ThreadStorage } from "../storage/ThreadStorage";
import { Session, type AuthState } from "./Session";

type AuthContextValue = {
  session: AuthState["session"];
  isLoading: boolean;
  authError: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: (confirmation: string) => Promise<void>;
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const initialState: AuthState = { loading: true, session: null, error: null };

const clearThreadDrafts = ThreadStorage.use((storage) => storage.clearAll).pipe(
  Effect.catch((error) => Effect.logWarning("Could not remove thread drafts at sign-out", error)),
);

export function AuthProvider({ children }: { children: ReactNode }) {
  const runtime = useAppRuntime();
  const [state, setState] = useState(initialState);

  useEffect(() => {
    const fiber = runtime.runFork(Session.use((session) =>
      Stream.runForEach(session.changes, (next) => Effect.sync(() => setState(next)))));
    return () => {
      fiber.interruptUnsafe();
    };
  }, [runtime]);

  const signedOut = !state.loading && state.session === null;
  useEffect(() => {
    if (signedOut) runtime.runFork(stopPushOnThisPhone);
  }, [runtime, signedOut]);

  const signIn = useCallback(() => runtime.runPromise(Session.use((session) => session.signIn)), [runtime]);
  const signOut = useCallback(() => runtime.runPromise(Effect.all([
    Session.use((session) => session.signOut),
    clearThreadDrafts,
  ], { concurrency: "unbounded", discard: true })), [runtime]);
  const deleteAccount = useCallback(
    (confirmation: string) => runtime.runPromise(deleteWebAccount(confirmation).pipe(Effect.andThen(clearThreadDrafts))),
    [runtime],
  );
  const getAccessToken = useCallback(
    (forceRefresh = false) =>
      runtime.runPromise(Session.use((session) => session.accessToken(forceRefresh)).pipe(
        Effect.map(Option.match({ onNone: () => null, onSome: Redacted.value })),
      )),
    [runtime],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ session: state.session, isLoading: state.loading, authError: state.error, signIn, signOut, deleteAccount, getAccessToken }),
    [deleteAccount, getAccessToken, signIn, signOut, state],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}
