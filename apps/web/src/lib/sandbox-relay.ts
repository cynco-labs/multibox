export function relaySocketUrl(path: string, ticket?: string) {
  const url = new URL(path, window.location.href);
  if (ticket !== undefined) url.searchParams.set("ticket", ticket);
  url.protocol = url.protocol === "http:" ? "ws:" : url.protocol === "https:" ? "wss:" : url.protocol;
  return url.toString();
}
