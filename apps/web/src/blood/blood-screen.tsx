import { useConvex, useConvexAuth } from "convex/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { bloodModule, discardBloodModule } from "./module";
import { BloodScreenHost, type Asks, type Facts } from "./screen";

export type BloodScreenName = "settings.appearance" | "settings.drive" | "settings.general" | "settings.git" | "settings.github" | "settings.mcp" | "settings.models" | "settings.project" | "settings.projects" | "settings.sandboxes" | "settings.window";

const NOTHING = {};
const NO_PLACES: ReadonlyMap<string, Element> = new Map();

export function BloodScreen({ name, facts = NOTHING, asks = NOTHING, parts = NOTHING }: {
  name: BloodScreenName;
  facts?: Facts;
  asks?: Asks;
  parts?: Readonly<Record<string, ReactNode>>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [failure, setFailure] = useState<Error>();
  const [places, setPlaces] = useState(NO_PLACES);
  const [host, setHost] = useState<BloodScreenHost>();
  const page = useMemo(() => ({
    convex: isAuthenticated ? convex : null,
    facts,
    asks,
    onParts: setPlaces,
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
  return (
    <>
      <div ref={root} className="contents" />
      {[...places].map(([part, place]) => createPortal(parts[part], place, part))}
    </>
  );
}
