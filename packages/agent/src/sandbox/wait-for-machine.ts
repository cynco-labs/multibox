import { SandboxError as SdkError } from "@opencoredev/sandbox-sdk";

const READY_TIMEOUT_MS = 3 * 60_000;
const POLL_MS = 500;

export interface WaitForMachineOptions {
  readonly provider: string;
  readonly sandboxId: string;
  readonly state: () => Promise<string>;
  readonly start: () => Promise<unknown>;
  readonly running: string;
  readonly resting: ReadonlySet<string>;
  readonly broken?: ReadonlySet<string>;
}

export async function waitForMachine({ provider, sandboxId, state, start, running, resting, broken }: WaitForMachineOptions) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let started = false;
  for (;;) {
    const current = await state();
    if (current === running) return;
    if (broken?.has(current)) {
      throw new SdkError(`The machine can't start because its state is ${current}.`, { code: "provider", provider, sandboxId });
    }
    if (Date.now() > deadline) {
      throw new SdkError("The machine did not start within 3 minutes.", { code: "timeout", provider, sandboxId });
    }
    if (resting.has(current) && !started) {
      await start();
      started = true;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
