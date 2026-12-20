import { ArrowLeft } from "@multibox/ui/components/icons";

import { MessageResponse } from "#/components/ai-elements/message";

export function LegalPage({ markdown }: { markdown: string }) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[44rem] flex-col gap-10 px-5 py-8 sm:px-8 md:py-14">
      <a
        href="/"
        className="inline-flex items-center gap-2 self-start rounded-md text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to home
      </a>
      <main>
        <MessageResponse isAnimating={false}>{markdown}</MessageResponse>
      </main>
    </div>
  );
}
