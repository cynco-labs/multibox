import type { SandboxBackendName } from "@multibox/shared/sandbox-backends";
import { cn } from "@multibox/ui/lib/utils";
import type { SVGProps } from "react";

import { BoatLogo } from "#/components/icons/boat-logo";

type LogoProps = SVGProps<SVGSVGElement>;

export function SailLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="0 0 167 149" aria-hidden>
      <path d="M165.371 0.267C158.86 13.343 119.423 89.947 61.288 148.046C60.972 148.361 61.195 148.902 61.642 148.902H165.824C166.1 148.902 166.324 148.678 166.324 148.402V0.528C166.324 -0.004 165.608 -0.209 165.371 0.528Z" />
      <path d="M87.497 49.707C81.025 58.66 40.157 114.303 0.178 148.022C-0.179 148.323 0.037 148.902 0.505 148.902H87.933C88.209 148.902 88.383 148.678 88.383 148.402L88.383 50.041C88.383 49.554 87.782 49.313 87.497 49.707Z" />
    </svg>
  );
}

export function BoxComputeLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="28 28 200 200" aria-hidden>
      <path
        fillRule="evenodd"
        d="M54 28h124l50 50v32l-24 18 24 18v56q0 26-26 26H74l-46-46V54q0-26 26-26ZM64 113h52l58-44h28v30h-18l-38 29 38 29h18v30h-28l-58-44H64v-30Z"
      />
    </svg>
  );
}

export function BrunyLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="96 56 242 140" aria-hidden>
      <path
        fillRule="evenodd"
        d="M208.103 62.5286L234.991 74.6514L254.745 93.3867L247.063 75.7535L269.013 97.7949L285.476 124.245L292.609 137.47L296.999 148.491L318.758 153.233L334.765 158.124L333.875 160.792L317.869 160.347L298.646 161.715L256.941 163.919L261.33 177.144L279.988 191.471H253.648L238.283 177.144H225.114V182.654L233.893 191.471H205.907L187.799 177.144H158.715L152.68 181.552L164.203 191.471H110.271L118.109 174.389L134.571 156.205L100 167.226L119.755 145.184L138.412 133.061L100 136.367L123.047 120.939L151.582 111.02L113.17 104.407L140.607 94.4887L171.336 93.3867L136.217 77.9576L166.947 76.8555L197.676 83.468L169.142 62.5286L199.871 70.2431L226.211 83.468L208.103 62.5286ZM272.516 135.448A4.446 4.446 0 1 0 272.516 144.341A4.446 4.446 0 1 0 272.516 135.448Z"
      />
    </svg>
  );
}

const MARKS: Record<SandboxBackendName, { Logo: (props: LogoProps) => React.JSX.Element; tile: string; mark: string }> = {
  boat: { Logo: BoatLogo, tile: "bg-[#263FA9] text-white", mark: "size-[52%]" },
  sail: { Logo: SailLogo, tile: "bg-[#2C4681] text-white", mark: "size-[54%] translate-y-[-4%]" },
  boxcompute: { Logo: BoxComputeLogo, tile: "bg-[#CE704C] text-white", mark: "size-[58%]" },
  bruny: { Logo: BrunyLogo, tile: "bg-[#15132E] text-[#F6F3EC]", mark: "size-[78%]" },
};

const TILE_SIZES = {
  xs: "size-4 rounded-[4px]",
  sm: "size-5 rounded-[5px]",
  md: "size-7 rounded-md",
  lg: "size-9 rounded-lg",
} as const;

export function SandboxProviderTile({
  backend,
  size = "lg",
  className,
}: {
  backend: SandboxBackendName;
  size?: keyof typeof TILE_SIZES;
  className?: string;
}) {
  const { Logo, tile, mark } = MARKS[backend];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center shadow-[inset_0_0_0_1px_rgb(0_0_0/0.06)] dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]",
        TILE_SIZES[size],
        tile,
        className,
      )}
    >
      <Logo className={mark} />
    </span>
  );
}
