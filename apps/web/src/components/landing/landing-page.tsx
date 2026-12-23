import { useEffect, useRef } from "react";

import { mountLanding } from "./mount";
import page from "./page.html?raw";

const markup = { __html: page };

export function LandingPage() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const unmount = new AbortController();
    void mountLanding(root, unmount.signal);
    return () => unmount.abort();
  }, []);

  return <div ref={ref} style={{ display: "contents" }} dangerouslySetInnerHTML={markup} />;
}
