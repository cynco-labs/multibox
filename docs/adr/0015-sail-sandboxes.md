# ADR 0015: Sail Sandboxes Beside Boat

**Status:** Accepted. Narrows ADR 0001's "Boat alone": Boat stays the full-featured backend, and Sail Research runs a thread's machine when the user has added a Sail API key.

## Decisions

- `Sandboxes` routes every call by the sandbox id: ids that start with `sail:` go to Sail, the rest to Boat (`packages/agent/src/sandbox/sandboxes.ts`). The prefix is stored with the thread, so a machine keeps its backend for life.
- A new machine runs on the backend the thread names ([ADR 0016](0016-boxcompute-and-bruny-sandboxes.md)); before that, it ran on Sail whenever the user had a Sail key. A snapshot from another backend is skipped and the machine boots from its backend's stock image.
- Each backend says how its previews open: `streamUrl` and `hostPort` when the provider hosts them, `relays` when they go through Multibox. Callers ask `Sandboxes.previewRoute` before waking a machine, so no code outside the sandbox layer checks the id prefix.
- Sail listeners are public URLs, restricted only by IP or Sail-app allowlists, so Multibox never publishes a port on Sail. Its desktop and terminal go through the web Worker instead (`apps/web/src/lib/sandbox-relay-server.ts`), which holds the Sail key and the browser never sees it:
  - The terminal runs `bash -l` in a Sail PTY exec and speaks ttyd's protocol to the client, so the web terminal view is unchanged. The mobile app shows that the terminal opens on the web.
  - The desktop is Xvfb, Openbox and x11vnc, installed with apt the first time Desktop opens and listening only on localhost (display `:99`, port 5999). Sail's image runs its own Xvfb on `:0`, so the start script tracks its processes by pid file, not by name. The Worker copies bytes between a noVNC viewer (`/sandbox-desktop`) and Sail's authenticated port tunnel.
  - The Convex preview action hands out a ticket signed with a key derived from `MULTIBOX_ENV_SECRET`, valid for a minute. The Worker redeems it with its server identity (`sandboxRelay.redeem`), which returns the owner's Sail key.
  - Workers hand binary WebSocket messages over as `Blob` unless a socket's `binaryType` is `arraybuffer`, so the relay sets it on every socket it reads.
  - The live browser and port previews stay closed on Sail.
- Sail has no labels, so the labels travel in the Sailbox name, URL-encoded and limited to 128 characters.
- Forks and snapshots use Sail checkpoints. A fork's checkpoint expires after an hour and is deleted once the fork exists. A saved snapshot keeps for ten years, Sail's stand-in for no expiry.
- Sail machines get no keep-awake renewal (their `keepAlive` does nothing), and a sleeping Sailbox counts as awake for `inspect`.
- The Sail API key is sealed in Convex with AES-GCM under `MULTIBOX_ENV_SECRET`, bound to the user's id (`packages/backend/convex/lib/sandboxKeys.ts`, shared with BoxCompute and Bruny since ADR 0016), because Convex actions and the agent worker both call Sail themselves.
