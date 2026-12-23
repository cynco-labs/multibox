import { useConvex, useConvexAuth } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { bloodModule, discardBloodModule } from "./module";
import { BloodScreenHost, type Asks, type Facts } from "./screen";

export type BloodScreenName = "settings.general" | "settings.git" | "settings.github" | "settings.mcp" | "settings.models" | "settings.projects" | "settings.sandboxes";

const NOTHING = {};

export function BloodScreen({ name, facts = NOTHING, asks = NOTHING }: { name: BloodScreenName; facts?: Facts; asks?: Asks }) {
  const root = useRef<HTMLDivElement>(null);
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [failure, setFailure] = useState<Error>();
  const [host, setHost] = useState<BloodScreenHost>();
  const page = useMemo(() => ({
    convex: isAuthenticated ? convex : null,
    facts,
    asks,
    onFailure: (error: Error) => {
      discardBloodModule();
      setFailure(error);
    },
  }), [asks, convex, facts, isAuthenticated]);
  const latest = useRef(page);

  useEffect(() => {
    latest.current = page;
    host?.update(page);
  }, [host, page]);

  useEffect(() => {
    let opened: BloodScreenHost | undefined;
    let left = false;
    bloodModule()
      .then((module) => {
        if (left || !root.current) return;
        opened = new BloodScreenHost(name, root.current, module, latest.current);
        setHost(opened);
      })
      .catch((error: unknown) => {
        if (!left) latest.current.onFailure(error instanceof Error ? error : new Error(String(error)));
      });
    return () => {
      left = true;
      opened?.close();
    };
  }, [name, isAuthenticated]);

  if (failure) throw failure;
  return <div ref={root} className="contents" />;
}
