/** Venue-country flags, including result archives with only a Grand Prix slug. */
export interface FlagRace {
  slug?: string;
  title?: string;
  country?: string;
  city?: string;
}

export interface CountryFlagInfo {
  code: string;
  name: string;
  src: string;
}

const countries: Record<string, [string, string[]]> = {
  ae: ['阿联酋', ['United Arab Emirates', 'UAE', 'Abu Dhabi', 'Yas Marina']],
  ar: ['阿根廷', ['Argentina', 'Argentine', 'Argentinian', 'Buenos Aires']],
  at: ['奥地利', ['Austria', 'Austrian', 'Styria', 'Styrian', 'Spielberg', 'Zeltweg', 'Österreichring']],
  au: ['澳大利亚', ['Australia', 'Australian', 'Melbourne', 'Adelaide']],
  az: ['阿塞拜疆', ['Azerbaijan', 'Baku']],
  be: ['比利时', ['Belgium', 'Belgian', 'Spa', 'Spa-Francorchamps', 'Zolder', 'Nivelles']],
  bh: ['巴林', ['Bahrain', 'Sakhir']],
  br: ['巴西', ['Brazil', 'Brazilian', 'São Paulo', 'Interlagos', 'Rio de Janeiro', 'Jacarepaguá']],
  ca: ['加拿大', ['Canada', 'Canadian', 'Montréal', 'Montreal', 'Mosport', 'Mont Tremblant']],
  ch: ['瑞士', ['Switzerland', 'Swiss', 'Bremgarten', 'Bern', 'Berne']],
  cn: ['中国', ['China', 'Chinese', 'Shanghai']],
  de: ['德国', ['Germany', 'German', 'Eifel', 'Nürburgring', 'Nurburgring', 'Hockenheim', 'Hockenheimring', 'AVUS']],
  es: ['西班牙', ['Spain', 'Spanish', 'Barcelona', 'Barcelona Catalunya', 'Madrid', 'Valencia', 'Jerez', 'Jerez de la Frontera', 'Jarama', 'Montjuïc', 'Pedralbes']],
  fi: ['芬兰', ['Finland', 'Finnish']],
  fr: ['法国', ['France', 'French', 'Le Castellet', 'Paul Ricard', 'Magny Cours', 'Dijon', 'Dijon Prenois', 'Reims', 'Rouen', 'Rouen les Essarts', 'Clermont Ferrand', 'Charade']],
  gb: ['英国', ['Great Britain', 'United Kingdom', 'UK', 'British', 'Silverstone', 'Brands Hatch', 'Donington', 'Donington Park', 'Aintree', '70th Anniversary']],
  hu: ['匈牙利', ['Hungary', 'Hungarian', 'Budapest', 'Hungaroring']],
  in: ['印度', ['India', 'Indian', 'Buddh', 'Greater Noida']],
  it: ['意大利', ['Italy', 'Italian', 'Monza', 'Imola', 'Emilia Romagna', 'Tuscany', 'Tuscan', 'Mugello', 'Pescara', 'San Marino']],
  jp: ['日本', ['Japan', 'Japanese', 'Suzuka', 'Fuji', 'Okayama', 'Aida', 'Pacific']],
  kr: ['韩国', ['Korea', 'South Korea', 'Korean', 'Republic of Korea', 'Yeongam']],
  ma: ['摩洛哥', ['Morocco', 'Moroccan', 'Ain Diab', 'Casablanca']],
  mc: ['摩纳哥', ['Monaco', 'Monte Carlo']],
  mx: ['墨西哥', ['Mexico', 'Mexican', 'Mexico City']],
  my: ['马来西亚', ['Malaysia', 'Malaysian', 'Kuala Lumpur', 'Sepang']],
  nl: ['荷兰', ['Netherlands', 'Dutch', 'Zandvoort']],
  nz: ['新西兰', ['New Zealand', 'New Zealander']],
  pt: ['葡萄牙', ['Portugal', 'Portuguese', 'Portimão', 'Estoril', 'Porto', 'Oporto', 'Monsanto']],
  qa: ['卡塔尔', ['Qatar', 'Lusail', 'Losail']],
  ru: ['俄罗斯', ['Russia', 'Russian', 'Sochi']],
  sa: ['沙特阿拉伯', ['Saudi Arabia', 'Saudi Arabian', 'Jeddah']],
  se: ['瑞典', ['Sweden', 'Swedish', 'Anderstorp']],
  sg: ['新加坡', ['Singapore', 'Marina Bay']],
  tr: ['土耳其', ['Turkey', 'Türkiye', 'Turkish', 'T Rkiye', 'Istanbul']],
  us: ['美国', ['United States', 'United States of America', 'USA', 'US', 'United States West', 'United States East', 'USA West', 'USA East', 'Miami', 'Miami Gardens', 'Las Vegas', 'Austin', 'Dallas', 'Detroit', 'Phoenix', 'Indianapolis', 'Indianapolis 500', 'Long Beach', 'Watkins Glen', 'Sebring', 'Riverside', 'Caesars Palace', 'Caesar s Palace']],
  za: ['南非', ['South Africa', 'South African', 'Kyalami', 'East London']],
};

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\bgrand prix\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = new Map(Object.entries(countries).flatMap(([code, [name, values]]) =>
  [code, name, ...values].map(value => [normalize(value), code] as const).filter(([key]) => key)));

const info = (code: string | undefined): CountryFlagInfo | undefined => code && countries[code]
  ? { code, name: countries[code][0], src: `/flags/${code}.svg` } : undefined;

/** Current national flags identify the venue country; they do not reconstruct period flag designs. */
export function flagForCountry(country = ''): CountryFlagInfo | undefined {
  const chinese = Object.entries(countries).find(([, [name]]) => name === country.trim());
  return info(chinese?.[0] ?? aliases.get(normalize(country)));
}

export function flagForRace(race: FlagRace, year?: number): CountryFlagInfo | undefined {
  const city = flagForCountry(race.city);
  if (city) return city;
  const event = normalize(race.slug || race.title || '');
  // These event names cross national borders. Use the actual venue, never a guessed EU flag.
  if (event === 'europe' || event === 'european') {
    if ([1983, 1985, 1993].includes(year ?? 0)) return info('gb');
    if ([1984, 1995, 1996, 1999, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007].includes(year ?? 0)) return info('de');
    if ([1994, 1997, 2008, 2009, 2010, 2011, 2012].includes(year ?? 0)) return info('es');
    if (year === 2016) return info('az');
    return flagForCountry(race.country);
  }
  if (event === 'luxembourg') return info('de');
  if ((event === 'switzerland' || event === 'swiss') && year === 1982) return info('fr');
  return flagForCountry(race.country) ?? info(aliases.get(event)) ?? flagForCountry(race.title);
}
