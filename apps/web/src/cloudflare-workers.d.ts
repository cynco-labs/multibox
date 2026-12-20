declare module "cloudflare:workers" {
  export const env: Readonly<Record<string, unknown>>;
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

interface WebSocket {
  accept(): void;
}

interface ResponseInit {
  webSocket?: WebSocket | null;
}

interface Response {
  readonly webSocket: WebSocket | null;
}
