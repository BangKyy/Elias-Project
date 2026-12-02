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
];
