import type { AgentProvider } from "@kael/backend/convex/lib/projectSettings";
import type { SVGProps } from "react";

import { AnthropicLogo } from "#/components/icons/anthropic-logo";
import { OpenAILogo } from "#/components/icons/openai-logo";

type LogoProps = SVGProps<SVGSVGElement>;

export function GeminiLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81" />
    </svg>
  );
}

export function XaiLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M6.469 8.776 16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9 2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z" />
    </svg>
  );
}

export function OpenRouterLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M16.778 1.844v1.919q-.569-.026-1.138-.032-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237-2.911 2.066-2.731 1.95-4.14 2.75-.396.223-1.342.574-2.185.798-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799 1.41.798 1.228.683 4.14 2.75 2.126 1.509 4.22 2.11 6.148 2.236.88.058 1.716.041 2.555.005v1.918l7.222-4.168-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021-1.364-.09-2.417-.357-3.979-1.465-2.244-1.593-2.866-2.027-3.68-2.508.889-.518 1.449-.906 3.822-2.59 1.56-1.109 2.614-1.377 3.978-1.466.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z" />
    </svg>
  );
}

export function AmpLogo(props: LogoProps) {
  return (
    <svg {...props} fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M15.087 23.18L12.03 24l-2.097-7.823-5.738 5.738-2.251-2.251 5.718-5.719-7.769-2.082.82-3.057 11.294 3.08 3.08 11.295zM19.505 18.762l-3.057.82-2.564-9.573-9.572-2.564.819-3.057 11.295 3.079 3.08 11.295zM23.893 14.374l-3.057.82-2.565-9.572L8.7 3.057 9.52 0l11.295 3.08 3.079 11.294z" />
    </svg>
  );
}

const LOGOS: Record<AgentProvider, (props: LogoProps) => React.JSX.Element> = {
  anthropic: AnthropicLogo,
  openai: OpenAILogo,
  google: GeminiLogo,
  xai: XaiLogo,
  openrouter: OpenRouterLogo,
  amp: AmpLogo,
};

export function AgentProviderLogo({ provider, ...props }: { provider: AgentProvider } & LogoProps) {
  const Logo = LOGOS[provider];
  return <Logo {...props} />;
}
