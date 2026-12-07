import catalog from "./season-visuals.json";
import { teamIdentity, colorForTeam } from "../../plugins/team-colors.mjs";
import { contentImage } from './content-overrides';

interface Portrait { name: string; team: string; path: string; source: string }
interface TeamVisual { color: string; path?: string; transparentPath?: string; source?: string }
interface Visuals { drivers: Record<string, Portrait>; teams: Record<string, TeamVisual> }
const seasons = catalog as Record<string, Visuals>;
const normal = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
function builtinPortrait(year: number, name: string, team: string): string {
  const aliases: Record<string, string> = { guanyuzhou: "zhouguanyu", alexalbon: "alexanderalbon" };
  const key = normal(name);
  return seasons[year]?.drivers[`${aliases[key] ?? key}:${teamIdentity(team)}`]?.path ?? "";
}
export const seasonPortrait = (year: number, name: string, team: string): string =>
  contentImage(year, 'driver', name) || builtinPortrait(year, name, team);
const builtinTeamLogo = (year: number, team: string) => {
  const visual = seasons[year]?.teams[teamIdentity(team)];
  return visual?.transparentPath ?? visual?.path ?? "";
};
export const seasonTeamLogo = (year: number, team: string): string =>
  contentImage(year, 'team-logo', team) || builtinTeamLogo(year, team);
export const seasonTeamColor = (year: number, team: string) => colorForTeam(team, year);
export const sameTeam = (a: string, b: string) => !!a && !!b && teamIdentity(a) === teamIdentity(b);
export function isSeasonTeamImage(url: string, year: number, team: string): boolean {
  if (!isSeasonImage(url, year)) return false;
  const match = /\/common\/f1\/(\d{4})\/([^/]+)\//.exec(url);
  if (!match) return true;
  if (Number(match[1]) !== year) return false;
  const asset = match[2]!;
  const aliases: Record<string, string> = { redbullracing: "red bull", kicksauber: "sauber", haasf1team: "haas" };
  return normal(aliases[asset] ?? asset) === normal(teamIdentity(team));
}
/** 赛季资源优先；远程兜底必须带对应年份，不允许回退到现役通用照片。 */
export function seasonPortraitCandidates(year: number, name: string, team: string, remote: string[] = []): string[] {
  return [...new Set([seasonPortrait(year, name, team), builtinPortrait(year, name, team), ...remote.filter(url => isSeasonTeamImage(url, year, team))].filter(Boolean))];
}
export function seasonLogoCandidates(year: number, team: string, remote: string[] = []): string[] {
  return [...new Set([seasonTeamLogo(year, team), builtinTeamLogo(year, team), ...remote.filter(url => isSeasonTeamImage(url, year, team))].filter(Boolean))];
}
/** 只接受明确标注所选赛季的远程图；无年份的旧头像会随车手转会被覆盖。 */
export const isSeasonImage = (url: string, year: number) => new RegExp(`(?:/|_|:)${year}(?:/|[a-zA-Z]|_)`).test(url);
