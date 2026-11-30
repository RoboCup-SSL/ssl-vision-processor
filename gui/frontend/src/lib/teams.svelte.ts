// Robot height choices in vision.yml's teams block.
//
// On a competition field they're kept by the game controller's team name
// (teams.overrides): the game controller swaps the whole team record, name
// included, when teams switch colors, so a choice keyed by name follows its
// team. Off one (lab use, often with no game controller) they're kept per
// color (teams.by_color). GUI only for now; see gui/internal/config's Teams.
import { without } from "./util";
import { config, type TeamOverride } from "./config.svelte";
import { network } from "./network.svelte";
import { hostAlerts } from "./alerts/hostAlerts.svelte";

export type Color = "yellow" | "blue";

export const COLORS: Color[] = ["yellow", "blue"];

// The GUI's robot height for a team or color with nothing set, in mm: the
// Division A limit. ssl-vision-processor's own fallback is its table's mean.
export const DEFAULT_ROBOT_HEIGHT = 150;

// Issues that only mean the default height applies, as opposed to a choice
// that's been started but not finished.
export function isDefaultHeightIssue(issue: HeightIssue | null): boolean {
  return issue === "notInTable" || issue === "noHeight";
}

export function competitionField(): boolean {
  return config.doc?.competitionField === true;
}

export function setCompetitionField(on: boolean): void {
  if (config.doc) config.doc.competitionField = on || undefined;
}

// The team the game controller currently puts in color: "" if none, or if
// the game controller has gone quiet (its last names may be a past match's).
export function teamName(color: Color): string {
  const state = network.state;

  return state?.gc.receiving && state.referee.heard
    ? state.referee[color].name
    : "";
}

// Whether blue defends the goal at +x, as the game controller says: undefined
// when it's quiet or doesn't say.
export function blueOnPositiveHalf(): boolean | undefined {
  const state = network.state;

  return state?.gc.receiving && state.referee.heard
    ? state.referee.blueOnPositiveHalf
    : undefined;
}

// Where a color's choice is kept right now: by team on a competition field
// (none until the game controller names the team), by color otherwise.
export type Slot = { team: string } | { color: Color };

export function slotFor(color: Color): Slot | null {
  if (!competitionField()) return { color };

  const team = teamName(color);

  return team ? { team } : null;
}

export function choice(slot: Slot | null): TeamOverride | undefined {
  const teams = config.doc?.teams;
  if (!slot) return undefined;

  return "team" in slot
    ? teams?.overrides?.[slot.team]
    : teams?.byColor?.[slot.color];
}

// Replaces a slot's choice; undefined removes it, and emptied blocks go too,
// so vision.yml stays minimal.
function setChoice(slot: Slot, value: TeamOverride | undefined): void {
  const doc = config.doc;
  if (!doc) return;

  const teams = { ...doc.teams };

  if ("team" in slot) {
    const overrides = without(teams.overrides, slot.team);
    if (value) overrides[slot.team] = value;
    teams.overrides = Object.keys(overrides).length ? overrides : undefined;
  } else {
    const byColor = without(teams.byColor, slot.color);
    if (value) byColor[slot.color] = value;
    teams.byColor = Object.keys(byColor).length ? byColor : undefined;
  }

  doc.teams = teams.overrides || teams.byColor ? teams : undefined;
}

// On: no choice, so the height comes from the table (by game controller
// name) or ssl-vision-processor's default. Off: a choice, starting as a custom
// height not entered yet.
export function setFromTable(slot: Slot, on: boolean): void {
  setChoice(slot, on ? undefined : (choice(slot) ?? {}));
}

// Another table entry's height, e.g. when the game controller spells the
// team's name differently.
export function setTeam(slot: Slot, tableName: string): void {
  setChoice(slot, { name: tableName });
}

export function setCustomHeight(slot: Slot, height: number): void {
  setChoice(slot, { height });
}

// Why a color's robots would get ssl-vision-processor's default height, or null
// if they have a known one:
//   notInTable: the game controller's team isn't in the table, no choice
//   noHeight: no game controller team and no choice for the color
//   customMissing: a custom height chosen but not entered yet
//   unsaved: a choice not written to disk yet
export type HeightIssue =
  "notInTable" | "noHeight" | "customMissing" | "unsaved";

// Decided by the host (gui/internal/alerts' HeightIssue), which raises a
// team_default_height alert per affected color.
export function heightIssue(color: Color): HeightIssue | null {
  const alert = hostAlerts.list.find(
    (a) => a.code === "team_default_height" && a.params?.["color"] === color,
  );

  return (alert?.params?.["issue"] as HeightIssue | undefined) ?? null;
}
