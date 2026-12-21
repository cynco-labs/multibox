import { cn } from "@kael/ui/lib/utils"
import { Loader } from "@kael/ui/components/icons"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader role="status" aria-label="Loading" className={cn("size-4 animate-spin", className)} {...props} />
  )
}

export { Spinner }
