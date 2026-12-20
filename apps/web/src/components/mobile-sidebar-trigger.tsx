import { SidebarContext, SidebarTrigger } from "@multibox/ui/components/sidebar";
import { cn } from "@multibox/ui/lib/utils";
import { use } from "react";

export function MobileSidebarTrigger({ className }: { className?: string }) {
  if (!use(SidebarContext)) return null;
  return (
    <div className={cn("shrink-0 md:hidden", className)}>
      <SidebarTrigger className="size-9 rounded-[10px] text-foreground/80 [&_svg]:size-[18px]" />
    </div>
  );
}
