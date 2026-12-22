import type { ReactNode, SVGProps } from "react";

import { AmpLogo, XaiLogo } from "#/components/icons/agent-provider-logo";
import { BoatLogo } from "#/components/icons/boat-logo";
import { GitHubLogo } from "#/components/icons/github-logo";
import { OpenAILogo } from "#/components/icons/openai-logo";
import { BoxComputeLogo, BrunyLogo, DaytonaLogo, E2BLogo, FreestyleLogo, SailLogo } from "#/components/icons/sandbox-provider-logo";

import type { Reagent } from "./spells";

type MarkProps = SVGProps<SVGSVGElement>;

function Mark({ children, viewBox = "0 0 24 24", ...props }: MarkProps) {
  return (
    <svg fill="currentColor" viewBox={viewBox} aria-hidden="true" {...props}>
      {children}
    </svg>
  );
}

function ClaudeMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="m4.714 15.956l4.718-2.648l.079-.23l-.08-.128h-.23l-.79-.048l-2.695-.073l-2.337-.097l-2.265-.122l-.57-.121l-.535-.704l.055-.353l.48-.321l.685.06l1.518.104l2.277.157l1.651.098l2.447.255h.389l.054-.158l-.133-.097l-.103-.098l-2.356-1.596l-2.55-1.688l-1.336-.972l-.722-.491L2 6.223l-.158-1.008l.656-.722l.88.06l.224.061l.893.686l1.906 1.476l2.49 1.833l.364.304l.146-.104l.018-.072l-.164-.274l-1.354-2.446l-1.445-2.49l-.644-1.032l-.17-.619a3 3 0 0 1-.103-.729L6.287.133L6.7 0l.995.134l.42.364l.619 1.415L9.735 4.14l1.555 3.03l.455.898l.243.832l.09.255h.159V9.01l.127-1.706l.237-2.095l.23-2.695l.08-.76l.376-.91l.747-.492l.583.28l.48.685l-.067.444l-.286 1.851l-.558 2.903l-.365 1.942h.213l.243-.242l.983-1.306l1.652-2.064l.728-.82l.85-.904l.547-.431h1.032l.759 1.129l-.34 1.166l-1.063 1.347l-.88 1.142l-1.263 1.7l-.79 1.36l.074.11l.188-.02l2.853-.606l1.542-.28l1.84-.315l.832.388l.09.395l-.327.807l-1.967.486l-2.307.462l-3.436.813l-.043.03l.049.061l1.548.146l.662.036h1.62l3.018.225l.79.522l.473.638l-.08.485l-1.213.62l-1.64-.389l-3.825-.91l-1.31-.329h-.183v.11l1.093 1.068l2.003 1.81l2.508 2.33l.127.578l-.321.455l-.34-.049l-2.204-1.657l-.85-.747l-1.925-1.62h-.127v.17l.443.649l2.343 3.521l.122 1.08l-.17.353l-.607.213l-.668-.122l-1.372-1.924l-1.415-2.168l-1.141-1.943l-.14.08l-.674 7.254l-.316.37l-.728.28l-.607-.461l-.322-.747l.322-1.476l.388-1.924l.316-1.53l.285-1.9l.17-.632l-.012-.042l-.14.018l-1.432 1.967l-2.18 2.945l-1.724 1.845l-.413.164l-.716-.37l.066-.662l.401-.589l2.386-3.036l1.439-1.882l.929-1.086l-.006-.158h-.055L4.138 18.56l-1.13.146l-.485-.456l.06-.746l.231-.243l1.907-1.312Z" />
    </Mark>
  );
}

function OpenCodeMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M22 24H2V0h20zM17 4.8H7v14.4h10z" />
    </Mark>
  );
}

function KaelMark(props: MarkProps) {
  return (
    <Mark viewBox="0 0 16 16" {...props}>
      <path
        fill="#e2c8ff"
        d="M6 4h4v1h4v1h1v3h-1v1h-1v1h-1v3h-1v1h-1v-1H6v1H5v-1H4v-3H3v-1H2V9H1V6h1V5h4zM4 8v2h1V9h6v1h1V8z"
      />
      <path fill="#faffff" d="M5 11h2v2H5zM9 11h2v2H9z" />
      <path fill="#a78bfa" d="M3 1h2v2H3z" />
      <path fill="#22d3ee" d="M7 1h2v2H7z" />
      <path fill="#f5b544" d="M11 1h2v2h-2z" />
    </Mark>
  );
}

function TerminalMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path fillRule="evenodd" d="M1 3h22v18H1zM3.4 5.4v13.2h17.200V5.400z" />
      <path d="M6 8.600 7.700 7l5 5-5 5L6 15.400 9.400 12zM13 14.800h5V17h-5z" />
    </Mark>
  );
}

function EditsMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path fillRule="evenodd" d="M3 1h12.500L21 6.500V23H3zM5.400 3.400v17.200h13.200V7.500l-4.100-4.100z" />
      <path d="M10.900 7h2.200v2.400h2.400v2.200h-2.400V14h-2.200v-2.400H8.500V9.400h2.400zM8.500 15.800h7V18h-7z" />
    </Mark>
  );
}

function DesktopMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path fillRule="evenodd" d="M1 2h22v15.500H1zM3.400 4.400v10.700h17.200V4.400z" />
      <path d="M10 17.500h4V20h3.500v2.200h-11V20H10zM9.500 6.200l6.500 3-2.800 1-1.100 2.800z" />
    </Mark>
  );
}

function SubagentsMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M8.500 1h7v7h-7zM1 16h6v6H1zM9 16h6v6H9zM17 16h6v6h-6z" />
      <path d="M11 8h2v3h8v5h-2v-3h-6v3h-2v-3H5v3H3v-5h8z" />
    </Mark>
  );
}

export interface InventoryItem {
  readonly name: string;
  readonly Logo: (props: MarkProps) => ReactNode;
  readonly tile: string;
  readonly ink: string;
}

const BONE = "#f2f0f7";
const AMBER = "#ffc65c";

export const INVENTORY: Record<Reagent, readonly InventoryItem[]> = {
  sandbox: [
    { name: "BoxCompute", Logo: BoxComputeLogo, tile: "#ce704c", ink: "#ffffff" },
    { name: "Bruny", Logo: BrunyLogo, tile: "#15132e", ink: "#f6f3ec" },
    { name: "Sail", Logo: SailLogo, tile: "#2c4681", ink: "#ffffff" },
    { name: "E2B", Logo: E2BLogo, tile: "#0a0a0a", ink: "#ffffff" },
    { name: "Daytona", Logo: DaytonaLogo, tile: "#121212", ink: "#ffffff" },
    { name: "Freestyle", Logo: FreestyleLogo, tile: "#ffffff", ink: "#0a0a0a" },
    { name: "Boat", Logo: BoatLogo, tile: "#263fa9", ink: "#ffffff" },
  ],
  model: [
    { name: "Claude Code", Logo: ClaudeMark, tile: "#1a1520", ink: "#d97757" },
    { name: "OpenCode", Logo: OpenCodeMark, tile: "#17161d", ink: BONE },
    { name: "Kael", Logo: KaelMark, tile: "#120e1f", ink: "#e2c8ff" },
    { name: "Grok Build", Logo: XaiLogo, tile: "#0c0c10", ink: BONE },
    { name: "Amp", Logo: AmpLogo, tile: "#17161d", ink: BONE },
    { name: "Codex", Logo: OpenAILogo, tile: "#101014", ink: "#ffffff" },
  ],
  tools: [
    { name: "Terminal", Logo: TerminalMark, tile: "#0d0b08", ink: AMBER },
    { name: "Edits", Logo: EditsMark, tile: "#0d0b08", ink: AMBER },
    { name: "Desktop", Logo: DesktopMark, tile: "#0d0b08", ink: AMBER },
    { name: "Subagents", Logo: SubagentsMark, tile: "#0d0b08", ink: AMBER },
    { name: "GitHub", Logo: GitHubLogo, tile: "#0d0b08", ink: AMBER },
  ],
};
