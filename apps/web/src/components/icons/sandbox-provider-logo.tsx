import type { SandboxBackendName } from "@kael/shared/sandbox-backends";
import { cn } from "@kael/ui/lib/utils";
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

export function E2BLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="15 15 104 30" aria-hidden>
      <path d="M48.3584 15.2402V23.6455H24.5352C24.0977 23.6455 23.7422 24.001 23.7422 24.4385V24.9951C23.7422 25.4326 24.0977 25.7871 24.5352 25.7871H48.3584V34.1934H24.5352C24.0977 34.1934 23.7422 34.5479 23.7422 34.9854V35.542C23.7422 35.9795 24.0977 36.335 24.5352 36.335H48.3584V44.7402H20.7881C17.7776 44.74 15.3372 42.2995 15.3369 39.2891V20.6914C15.3372 17.6809 17.7776 15.2405 20.7881 15.2402H48.3584Z" />
      <path d="M78.0186 15.2402C81.0291 15.2406 83.4697 17.6818 83.4697 20.6924V28.9883C83.4696 31.8661 81.1366 34.1988 78.2588 34.1992H74.3555C74.328 34.1963 74.3003 34.1934 74.2725 34.1934H59.5967C59.1594 34.1936 58.8047 34.548 58.8047 34.9854V35.542C58.8047 35.9793 59.1594 36.3347 59.5967 36.335H83.4551V44.7402H50.3994V30.9922C50.3996 28.1144 52.7326 25.7815 55.6104 25.7812H59.5146C59.5418 25.7841 59.5691 25.7871 59.5967 25.7871H74.2725C74.7096 25.7867 75.0645 25.4324 75.0645 24.9951V24.4385C75.0644 24.0012 74.7096 23.6469 74.2725 23.6465H50.4482V15.2402H78.0186Z" />
      <path d="M113.115 15.2402C116.126 15.2406 118.566 17.681 118.566 20.6914V39.2891C118.566 42.2994 116.126 44.7399 113.115 44.7402H85.54V15.2402H113.115ZM94.7383 34.1934C94.3008 34.1934 93.9453 34.5479 93.9453 34.9854V35.542C93.9453 35.9795 94.3008 36.335 94.7383 36.335H109.368C109.806 36.3348 110.161 35.9794 110.161 35.542V34.9854C110.161 34.5479 109.806 34.1935 109.368 34.1934H94.7383ZM94.7383 23.6455C94.3008 23.6455 93.9453 24.001 93.9453 24.4385V24.9951C93.9453 25.4326 94.3008 25.7871 94.7383 25.7871H109.368C109.806 25.787 110.161 25.4326 110.161 24.9951V24.4385C110.161 24.001 109.806 23.6456 109.368 23.6455H94.7383Z" />
    </svg>
  );
}

export function DaytonaLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="0 0 275 287" aria-hidden>
      <path d="M14.558 193.736h99.717v34.189H14.558zM148.464 74.076h113.962v34.189H148.464zM88.634 84.613 173.246 0l24.176 24.175-84.613 84.613zM89.157 170.084 24.175 105.102 0 129.277l64.982 64.982zM174.629 217.911l-68.496 68.496-24.175-24.175 68.496-68.496zM174.106 132.44l76.554 76.554 24.175-24.175-76.554-76.554zM88.634 48.434v82.623H54.445V48.434zM208.294 168.094V270.66h-34.188V168.094z" />
    </svg>
  );
}

export function FreestyleLogo(props: LogoProps) {
  return (
    <svg {...props} fill="none" stroke="currentColor" strokeWidth={25} strokeLinecap="round" viewBox="0 0 347 280" aria-hidden>
      <path d="M70 267v-31.207C37.493 229.296 13 200.594 13 166.177c0-31.247 20.189-57.778 48.232-67.262C61.928 51.347 100.705 13 148.438 13c35.541 0 66.116 21.258 79.705 51.753a87.6 87.6 0 0 1 18.747-2.02c48.168 0 87.215 39.048 87.215 87.216 0 32.896-18.212 61.539-45.105 76.394V267M146 237v30M215 237v30" />
    </svg>
  );
}

const MARKS: Record<SandboxBackendName, { Logo: (props: LogoProps) => React.JSX.Element; tile: string; mark: string }> = {
  boat: { Logo: BoatLogo, tile: "bg-[#263FA9] text-white", mark: "size-[52%]" },
  e2b: { Logo: E2BLogo, tile: "bg-black text-white", mark: "w-[76%]" },
  daytona: { Logo: DaytonaLogo, tile: "bg-[#121212] text-white", mark: "size-[56%]" },
  freestyle: { Logo: FreestyleLogo, tile: "bg-white text-black", mark: "w-[62%]" },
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
