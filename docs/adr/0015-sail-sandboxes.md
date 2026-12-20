# ADR 0015: Sail Sandboxes Beside Boat

**Status:** Accepted. Narrows ADR 0001's "Boat alone": Boat stays the full-featured backend, and Sail Research runs a thread's machine when the user has added a Sail API key.

## Decisions

- `Sandboxes` routes every call by the sandbox id: ids that start with `sail:` go to Sail, the rest to Boat (`packages/agent/src/sandbox/sandboxes.ts`). The prefix is stored with the thread, so a machine keeps its backend for life.
- A new machine runs on the backend the thread names ([ADR 0016](0016-boxcompute-and-bruny-sandboxes.md)); before that, it ran on Sail whenever the user had a Sail key. A snapshot from another backend is skipped and the machine boots from its backend's stock image.
- Each backend says what it supports by implementing `streamUrl` and `hostPort` or leaving them out. Callers ask `Sandboxes.requireFeature` before waking a machine, so no code outside the sandbox layer checks the id prefix.
- Sail has no desktop, browser, terminal or port previews in Multibox, because Sail listeners are public.
- Sail has no labels, so the labels travel in the Sailbox name, URL-encoded and limited to 128 characters.
- Forks and snapshots use Sail checkpoints. A fork's checkpoint expires after an hour and is deleted once the fork exists. A saved snapshot keeps for ten years, Sail's stand-in for no expiry.
- Sail machines get no keep-awake renewal (their `keepAlive` does nothing), and a sleeping Sailbox counts as awake for `inspect`.
- The Sail API key is sealed in Convex with AES-GCM under `MULTIBOX_ENV_SECRET`, bound to the user's id (`packages/backend/convex/lib/sandboxKeys.ts`, shared with BoxCompute and Bruny since ADR 0016), because Convex actions and the agent worker both call Sail themselves.
