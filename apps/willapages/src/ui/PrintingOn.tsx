import { PROFILES } from "../color/profiles";
import type { CustomProfile, ProfileId } from "../model/types";
import { openProfile } from "../state/files";
import { Select } from "./controls";

export interface Printing {
  profile: ProfileId | null;
  customProfile: CustomProfile | null;
}
const named = (own: CustomProfile | null): [ProfileId, string][] => [
  ...PROFILES.map((p): [ProfileId, string] => [p.id, `${p.name} (${p.hint})`]),
  ...(own ? [["custom", own.name] as [ProfileId, string]] : []),
];
export const profileName = ({ profile, customProfile }: Printing) =>
  profile
    ? (named(customProfile).find(([id]) => id === profile)?.[1] ?? "Unknown profile")
    : "Screen only";

/** Chooses the paper and press that colors are shown and exported for. */
export const PrintingOn = ({
  label = "Printing on",
  value,
  screen = true,
  open = true,
  onChange,
}: {
  label?: string;
  value: Printing;
  /** Offers "Screen only". */
  screen?: boolean;
  /** Offers to open a profile from a file. */
  open?: boolean;
  onChange(profile: ProfileId | null, custom?: CustomProfile): void;
}) => (
  <Select<ProfileId | "screen" | "open">
    label={label}
    value={value.profile ?? "screen"}
    options={[
      ...named(value.customProfile),
      ...(screen ? [["screen", "Screen only"] as const] : []),
      ...(open ? [["open", "Profile from a print shop…"] as const] : []),
    ]}
    onChange={async (v) => {
      if (v === "open") {
        const own = await openProfile();
        if (own) onChange("custom", own);
      } else onChange(v === "screen" ? null : v);
    }}
  />
);
