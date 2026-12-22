import { createFileRoute } from "@tanstack/react-router";

import { LandingPage } from "#/components/landing/landing-page";
import landingCss from "#/landing.css?url";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Kael | Invoke an agent. Close the laptop." },
      {
        name: "description",
        content:
          "Kael is a coding agent that runs on its own cloud computer. Describe a change, walk away, and come back to a pull request.",
      },
    ],
    links: [{ rel: "stylesheet", href: landingCss }],
  }),
  component: LandingPage,
});
