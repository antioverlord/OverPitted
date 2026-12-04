import type { Race, StandingDriver, StandingTeam } from "./types";

/** 历史赛季取最终排名（包括同分决胜）；当前赛季按已返回的成绩保守判断锁冠。 */
export function seasonChampions(
  year: number,
  currentYear: number,
  races: Race[],
  standings: { drivers: StandingDriver[]; teams: StandingTeam[] },
) {
  const { drivers, teams } = standings;
  const driver = drivers.find(d => d.pos === "1");
  const team = teams.find(t => t.pos === "1");
  if (year < currentYear) return { driver: driver?.name ?? "", team: year >= 1958 ? team?.team ?? "" : "" };
  if (year > currentYear || !races.length) return { driver: "", team: "" };

  // 不用系统日期把尚未同步的比赛当作完赛；冲刺与正赛分别计算。
  const remainingDriver = races.reduce((sum, race) => sum
    + (race.results.race.length ? 0 : 25)
    + (race.sprint && !race.results.sprint.length ? 8 : 0), 0);
  const remainingTeam = races.reduce((sum, race) => sum
    + (race.results.race.length ? 0 : 43)
    + (race.sprint && !race.results.sprint.length ? 15 : 0), 0);
  const driverRunnerUp = drivers.find(d => d.pos === "2");
  const teamRunnerUp = teams.find(t => t.pos === "2");
  return {
    driver: driver && driverRunnerUp && (remainingDriver === 0 || Number(driver.points) - Number(driverRunnerUp.points) > remainingDriver) ? driver.name : "",
    team: team && teamRunnerUp && (remainingTeam === 0 || Number(team.points) - Number(teamRunnerUp.points) > remainingTeam) ? team.team : "",
  };
}
