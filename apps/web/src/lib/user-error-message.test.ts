import { ConvexError } from "convex/values";
import { describe, expect, it } from "vite-plus/test";

import { userErrorMessage } from "./user-error-message";

describe("userErrorMessage", () => {
  it("shows a Convex error's own message instead of the request text around it", () => {
    expect(userErrorMessage(new ConvexError({ code: "SANDBOX_DESKTOP_FAILED", message: "The desktop did not start." }), "Could not open the desktop."))
      .toBe("The desktop did not start.");
    expect(userErrorMessage(new ConvexError({ code: "UNAUTHORIZED" }), "Could not open the desktop.")).toBe("Could not open the desktop.");
  });

  it("keeps plain errors and falls back for anything else", () => {
    expect(userErrorMessage(new Error("Network down"), "fallback")).toBe("Network down");
    expect(userErrorMessage("nope", "fallback")).toBe("fallback");
  });
});
