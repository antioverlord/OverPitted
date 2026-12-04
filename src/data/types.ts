/** formula1.com 抓取结果的结构（见 plugins/f1-fetch.mjs）。 */
export interface Session {
  key: string;
  label: string;
  order: number;
  name: string;
  startUtc: string;
  endUtc: string;
}

export interface ResultRow {
  pos: string;
  no: string;
  driver: string;
  code: string;
  team: string;
  teamLogo: string;
  laps: string;
  time: string;
  points: string;
  q1: string;
  q2: string;
  q3: string;
  img: string;
  color: string;
  cells: string[];
}

export interface RaceResults {
  race: ResultRow[];
  qualifying: ResultRow[];
  sprint: ResultRow[];
  sprintQualifying: ResultRow[];
  practice: ResultRow[];
}

export interface Race {
  round: number;
  raceId: number;
  slug: string;
  tz: string;
  officialName: string;
  title: string;
  city: string;
  country: string;
  image: string;
  startDate: string;
  endDate: string;
  sprint: boolean;
  sessions: Session[];
  results: RaceResults;
}

export interface StandingDriver {
  pos: string;
  name: string;
  code: string;
  nationality: string;
  team: string;
  points: string;
}

export interface StandingTeam {
  pos: string;
  team: string;
  points: string;
}

export interface DriverSeason {
  position: string;
  points: number;
  races: number;
  gpPoints: number;
  wins: number;
  podiums: number;
  poles: number;
  top10: number;
  fastestLaps: number;
  dnfs: number;
  sprintRaces: number;
  sprintPoints: number;
  sprintWins: number;
  sprintPodiums: number;
  sprintPoles: number;
  sprintTop10: number;
}

export interface DriverCareer {
  entries: number;
  points: number;
  highestFinish: string;
  podiums: number;
  highestGrid: string;
  poles: number;
  championships: number;
  dnfs: number;
}

export interface Driver {
  slug: string;
  name: string;
  number: string;
  /** 官网的号码图（白色版，前端用 mask 上色）。 */
  numberImage: string;
  /** 官网给该车手算的可访问色（深色版车队色）。 */
  accent: string;
  team: string;
  flagCountry: string;
  headshot: string;
  dob: string;
  pob: string;
  code: string;
  nationality: string;
  position: string;
  points: string;
  season: DriverSeason;
  career: DriverCareer;
}

export interface TeamSeason {
  position: string;
  points: number;
  races: number;
  gpPoints: number;
  wins: number;
  podiums: number;
  poles: number;
  top10: number;
  fastestLaps: number;
  dnfs: number;
  sprintRaces: number;
  sprintPoints: number;
  sprintWins: number;
}

export interface TeamCareer {
  entries: number;
  points: number;
  highestFinish: string;
  podiums: number;
  highestGrid: string;
  poles: number;
  championships: number;
}

export interface TeamProfile {
  fullName: string;
  base: string;
  teamChief: string;
  technicalChief: string;
  chassis: string;
  powerUnit: string;
  reserveDriver: string;
  firstEntry: string;
}

export interface Team {
  slug: string;
  name: string;
  accent: string;
  carImage: string;
  season: TeamSeason;
  career: TeamCareer;
  profile: TeamProfile;
  drivers: string[];
}

export interface F1Data {
  season: number;
  syncedAt: string;
  tookMs: number;
  source: Record<string, string>;
  races: Race[];
  standings: { drivers: StandingDriver[]; teams: StandingTeam[] };
  teamColors: Record<string, string>;
  teamLogos: Record<string, string>;
  teamAccents: Record<string, string>;
  drivers: Driver[];
  teams: Team[];
}
