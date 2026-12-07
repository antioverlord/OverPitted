import snapshot from './hall-of-fame.json';

export interface ChampionPhoto {
  path: string;
  sourceUrl: string;
  caption: string;
  alt: string;
  credit: string;
}

export interface HallChampion {
  slug: string;
  name: string;
  nameZh: string;
  source: string;
  summarySource: string;
  titleYears: number[];
  summary: string;
  /** 根据已核验事实编写的中文生平，不是官方传记的全文翻译。 */
  biography: string[];
  images: ChampionPhoto[];
}

export const hallOfFame = snapshot as {
  source: string;
  syncedAt: string;
  imageCredit: string;
  champions: HallChampion[];
};
