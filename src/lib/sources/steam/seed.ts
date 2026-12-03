// The games Elias counts on Steam every day (docs/MVP.md, Steam): PC games
// with a following in Indonesia, curated in code. Only these app ids ever
// leave for Steam, never anything about a brand or a user (DM-5). A trend
// gets a line only when it names one of them exactly (./compose). Mobile-only
// games (Mobile Legends, Free Fire, PUBG Mobile, Roblox, Genshin) aren't on
// Steam, so they can't be here; nor can a bare "pubg", which in Indonesia
// mostly means PUBG Mobile. App ids from the Steam store, each confirmed to
// answer with a count by `npm run steam:check` (2 Dec 2026). No imports: the
// tests and the snapshot job read it.

export type SteamGame = {
  appid: number;
  /** The name a line shows */
  name: string;
  /** What a trend may call it, matched exactly after normalising. A single word only matches a tag */
  names: string[];
};

export const STEAM_GAMES: SteamGame[] = [
  { appid: 570, name: 'Dota 2', names: ['dota 2', 'dota2'] },
  { appid: 730, name: 'Counter-Strike 2', names: ['counter strike 2', 'counter strike', 'csgo', 'cs go'] },
  { appid: 578080, name: 'PUBG: Battlegrounds', names: ['pubg battlegrounds', 'pubg pc', 'pubg steam'] },
  { appid: 271590, name: 'Grand Theft Auto V', names: ['grand theft auto v', 'gta v', 'gta 5', 'gta online'] },
  { appid: 1172470, name: 'Apex Legends', names: ['apex legends'] },
  { appid: 2767030, name: 'Marvel Rivals', names: ['marvel rivals'] },
  { appid: 2358720, name: 'Black Myth: Wukong', names: ['black myth wukong', 'black myth'] },
  { appid: 1245620, name: 'Elden Ring', names: ['elden ring'] },
  { appid: 1086940, name: "Baldur's Gate 3", names: ['baldurs gate 3', 'baldur s gate 3'] },
  { appid: 2246340, name: 'Monster Hunter Wilds', names: ['monster hunter wilds'] },
  { appid: 1203220, name: 'Naraka: Bladepoint', names: ['naraka bladepoint', 'naraka'] },
  { appid: 1623730, name: 'Palworld', names: ['palworld'] },
  { appid: 553850, name: 'Helldivers 2', names: ['helldivers 2'] },
  { appid: 2694490, name: 'Path of Exile 2', names: ['path of exile 2'] },
  { appid: 440, name: 'Team Fortress 2', names: ['team fortress 2'] },
  { appid: 413150, name: 'Stardew Valley', names: ['stardew valley'] },
  { appid: 105600, name: 'Terraria', names: ['terraria'] },
  { appid: 230410, name: 'Warframe', names: ['warframe'] },
  { appid: 359550, name: "Tom Clancy's Rainbow Six Siege", names: ['rainbow six siege', 'rainbow six'] },
  { appid: 381210, name: 'Dead by Daylight', names: ['dead by daylight'] },
  { appid: 1085660, name: 'Destiny 2', names: ['destiny 2'] },
  { appid: 236390, name: 'War Thunder', names: ['war thunder'] },
  { appid: 1966720, name: 'Lethal Company', names: ['lethal company'] },
  // Added 3 Dec 2026, each confirmed to answer with a plausible count. Left out on
  // purpose: names that are also something else (Rust the language, Peak, R.E.P.O.,
  // Delta Force, Spider-Man 2 and Ready or Not the films, DreadOut the 2019 film),
  // mobile-first titles a trend usually means on a phone (eFootball, Call of Duty),
  // and games with too few players to say anything (A Space for the Unbound)
  { appid: 227300, name: 'Euro Truck Simulator 2', names: ['euro truck simulator 2', 'ets 2'] },
  { appid: 270880, name: 'American Truck Simulator', names: ['american truck simulator'] },
  { appid: 739630, name: 'Phasmophobia', names: ['phasmophobia'] },
  { appid: 1778820, name: 'Tekken 8', names: ['tekken 8'] },
  { appid: 1364780, name: 'Street Fighter 6', names: ['street fighter 6'] },
  { appid: 1091500, name: 'Cyberpunk 2077', names: ['cyberpunk 2077'] },
  { appid: 1174180, name: 'Red Dead Redemption 2', names: ['red dead redemption 2', 'rdr 2'] },
  { appid: 292030, name: 'The Witcher 3: Wild Hunt', names: ['the witcher 3', 'witcher 3'] },
  { appid: 892970, name: 'Valheim', names: ['valheim'] },
  { appid: 1326470, name: 'Sons of the Forest', names: ['sons of the forest'] },
  { appid: 550, name: 'Left 4 Dead 2', names: ['left 4 dead 2', 'l4d2'] },
  { appid: 4000, name: "Garry's Mod", names: ['garrys mod', 'garry s mod'] },
  { appid: 990080, name: 'Hogwarts Legacy', names: ['hogwarts legacy'] },
  { appid: 2215430, name: 'Ghost of Tsushima', names: ['ghost of tsushima'] },
  { appid: 1771300, name: 'Kingdom Come: Deliverance II', names: ['kingdom come deliverance 2', 'kingdom come deliverance ii'] },
  { appid: 1903340, name: 'Clair Obscur: Expedition 33', names: ['clair obscur expedition 33', 'clair obscur', 'expedition 33'] },
  { appid: 1030300, name: 'Hollow Knight: Silksong', names: ['hollow knight silksong', 'silksong'] },
  { appid: 1551360, name: 'Forza Horizon 5', names: ['forza horizon 5'] },
  { appid: 582010, name: 'Monster Hunter: World', names: ['monster hunter world'] },
  { appid: 1158160, name: 'Coral Island', names: ['coral island'] },
  { appid: 2807960, name: 'Battlefield 6', names: ['battlefield 6'] },
];
