import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-start/server-only", () => ({}));

import { checkedSend, guardedFetch, isPublicAddress, publicHttpsUrl, type SendRequest } from "./mcp-http-server";

const redirectTo = (location: string) => new Response(null, { status: 302, headers: { location } });

describe("MCP server addresses", () => {
  it("must be https with a public host name", () => {
    expect(publicHttpsUrl("https://mcp.example.com/mcp")?.href).toBe("https://mcp.example.com/mcp");
    for (const url of [
      "http://mcp.example.com/mcp", "ftp://mcp.example.com", "file:///etc/passwd", "not a url",
      "https://user:pass@mcp.example.com/", "https://localhost/", "https://app.localhost/", "https://printer.local/",
      "https://metadata.google.internal/", "https://metadata.google.internal./", "https://intranet/", "https://127.0.0.1/", "https://2130706433/",
      "https://0x7f.1/", "https://169.254.169.254/latest/meta-data", "https://10.0.0.1/", "https://[::1]/",
      "https://[::ffff:169.254.169.254]/", "https://8.8.8.8/",
    ]) expect(publicHttpsUrl(url), url).toBeUndefined();
  });

  it("may resolve only to public addresses", () => {
    for (const address of ["93.184.216.34", "2606:4700::6810:85e5"]) expect(isPublicAddress(address), address).toBe(true);
    for (const address of [
      "127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.100.100.200", "198.18.0.1", "224.0.0.1", "255.255.255.255",
      "::1", "::", "fe80::1", "fc00::1", "fd00:ec2::254", "::ffff:10.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::", "2001:0:1::1", "2001:db8::1", "ff02::1", "nonsense",
    ]) expect(isPublicAddress(address), address).toBe(false);
  });

  it("are refused when any resolved address is private, and when none is found", async () => {
    const send = vi.fn<SendRequest>(async () => new Response("ok"));
    const from = (addresses: string[]) => checkedSend(send, async () => addresses)("https://mcp.example.com/", {});
    await expect(from(["93.184.216.34", "10.0.0.1"])).rejects.toMatchObject({ reason: "blocked" });
    await expect(from([])).rejects.toMatchObject({ reason: "unreachable" });
    expect(send).not.toHaveBeenCalled();
    expect(await (await from(["93.184.216.34"])).text()).toBe("ok");
  });
});

describe("the guarded fetch", () => {
  it("never sends to a refused address", async () => {
    const send = vi.fn<SendRequest>(async () => new Response("ok"));
    await expect(guardedFetch(send)("https://169.254.169.254/")).rejects.toMatchObject({ reason: "blocked" });
    await expect(guardedFetch(send)("http://mcp.example.com/")).rejects.toMatchObject({ reason: "blocked" });
    expect(send).not.toHaveBeenCalled();
  });

  it("never lets the platform follow a redirect, and refuses one unless the caller handles it", async () => {
    const send = vi.fn<SendRequest>(async () => redirectTo("https://169.254.169.254/"));
    const guarded = guardedFetch(send);
    for (const redirect of ["error", "follow", undefined] as const) {
      await expect(guarded("https://mcp.example.com/", { redirect })).rejects.toMatchObject({ reason: "redirect" });
    }
    const response = await guarded("https://mcp.example.com/", { redirect: "manual" });
    expect(response.status).toBe(302);
    await expect(guarded(response.headers.get("location")!, { redirect: "manual" })).rejects.toMatchObject({ reason: "blocked" });
    for (const [url, init] of send.mock.calls) {
      expect(url).toBe("https://mcp.example.com/");
      expect(init.redirect).toBe("manual");
    }
  });

  it("stops reading a response that is too large", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const endless = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(chunk) });
    const response = await guardedFetch(async () => new Response(endless))("https://mcp.example.com/");
    await expect(response.text()).rejects.toMatchObject({ reason: "too-large" });
  });

  it("does not open the listening stream an older server may offer", async () => {
    const send = vi.fn<SendRequest>(async () => new Response("ok"));
    expect((await guardedFetch(send)("https://mcp.example.com/", { headers: { Accept: "text/event-stream" } })).status).toBe(405);
    expect(send).not.toHaveBeenCalled();
  });
});
