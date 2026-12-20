import { cn } from "@multibox/ui/lib/utils"
import { Loader } from "@multibox/ui/components/icons"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader role="status" aria-label="Loading" className={cn("size-4 animate-spin", className)} {...props} />
  )
}

export { Spinner }
