// Where particular dishes come from, below the country level. TheMealDB only says
// "Italian" or "British"; for dishes with a well-known home town or region we can ask the
// player to find that place. Only origins inside the cuisine's own country are listed, and
// only where the origin is widely agreed (generic dishes stay country-level).
// [pattern, place, region, lat, lng, note?]
export const ORIGINS = {
  CHN: [
    [/kung p(a|o)o?/i, 'Chengdu', 'Sichuan', 30.66, 104.07, 'Named after Ding Baozhen, a governor of Sichuan.'],
    [/ma ?po tofu/i, 'Chengdu', 'Sichuan', 30.66, 104.07, 'Said to be first made by a pockmarked old woman ("ma po") in Chengdu.'],
    [/s(i|ze)chuan/i, 'Chengdu', 'Sichuan', 30.66, 104.07],
    [/chow fun/i, 'Guangzhou', 'Guangdong', 23.13, 113.26, 'Ho fun noodles are named after Shahe, a town in Guangzhou.'],
    [/sweet and sour pork|egg foo young/i, 'Guangzhou', 'Guangdong', 23.13, 113.26, 'A Cantonese classic.'],
  ],
  ITA: [
    [/milanese/i, 'Milan', 'Lombardy', 45.46, 9.19],
    [/margherita/i, 'Naples', 'Campania', 40.85, 14.27, 'Named for Queen Margherita on a visit to Naples in 1889.'],
    [/carbonara/i, 'Rome', 'Lazio', 41.9, 12.5],
    [/alfredo/i, 'Rome', 'Lazio', 41.9, 12.5, 'Alfredo di Lelio served it at his restaurant in Rome.'],
    [/arrabbiata|arrabiata/i, 'Rome', 'Lazio', 41.9, 12.5],
    [/bolognese|lasagne|lasagna/i, 'Bologna', 'Emilia-Romagna', 44.49, 11.34],
    [/ribollita/i, 'Florence', 'Tuscany', 43.77, 11.26],
    [/venetian/i, 'Venice', 'Veneto', 45.44, 12.33],
    [/puttanesca/i, 'Naples', 'Campania', 40.85, 14.27],
    [/cannelloni/i, 'Sorrento', 'Campania', 40.63, 14.38],
  ],
  ESP: [
    [/fideu/i, 'Gandia', 'Valencia', 38.97, -0.18, 'Invented by fishermen in Gandia.'],
    [/paella|arroz al horno/i, 'Valencia', 'Valencian Community', 39.47, -0.38],
    [/crema catalana|tomato bread/i, 'Barcelona', 'Catalonia', 41.39, 2.17],
    [/ensaimada/i, 'Palma', 'Mallorca', 39.57, 2.65],
    [/gazpacho/i, 'Seville', 'Andalusia', 37.39, -5.98],
    [/ajo blanco/i, 'Málaga', 'Andalusia', 36.72, -4.42],
    [/padr[oó]n/i, 'Padrón', 'Galicia', 42.74, -8.66],
    [/romesco/i, 'Tarragona', 'Catalonia', 41.12, 1.25],
    [/pisto/i, 'Ciudad Real', 'La Mancha', 38.99, -3.93],
    [/patatas bravas/i, 'Madrid', 'Community of Madrid', 40.42, -3.7],
  ],
  GBR: [
    [/bakewell/i, 'Bakewell', 'Derbyshire', 53.21, -1.68],
    [/chelsea bun/i, 'London', 'Chelsea', 51.49, -0.17],
    [/eccles/i, 'Eccles', 'Greater Manchester', 53.48, -2.33],
    [/dundee/i, 'Dundee', 'Scotland', 56.46, -2.97],
    [/eton mess/i, 'Eton', 'Berkshire', 51.49, -0.61, 'Served at Eton College’s cricket match against Harrow.'],
    [/lancashire/i, 'Preston', 'Lancashire', 53.76, -2.7],
    [/cumberland/i, 'Carlisle', 'Cumbria', 54.89, -2.93],
    [/parkin|yorkshire/i, 'Leeds', 'Yorkshire', 53.8, -1.55],
    [/scotch pie/i, 'Glasgow', 'Scotland', 55.86, -4.25],
    [/sticky toffee/i, 'Ullswater', 'Cumbria', 54.58, -2.88, 'Popularised at the Sharrow Bay hotel on Ullswater.'],
    [/stilton/i, 'Stilton', 'Cambridgeshire', 52.49, -0.29, 'Named after the village where it was sold to coach travellers.'],
  ],
  CAN: [
    [/montreal/i, 'Montreal', 'Quebec', 45.5, -73.57],
    [/pouding ch[oô]meur/i, 'Montreal', 'Quebec', 45.5, -73.57],
    [/nanaimo/i, 'Nanaimo', 'British Columbia', 49.17, -123.94],
    [/poutine/i, 'Drummondville', 'Quebec', 45.88, -72.48, 'Several towns in central Quebec claim it.'],
    [/tourti[eè]re|sugar pie|pate chinois/i, 'Quebec City', 'Quebec', 46.81, -71.21],
    [/jiggs|figgy duff/i, "St. John's", 'Newfoundland', 47.56, -52.71],
    [/hodge podge/i, 'Halifax', 'Nova Scotia', 44.65, -63.58],
    [/rappie/i, 'Yarmouth', 'Nova Scotia (Acadian)', 43.84, -66.12],
    [/saskatoon/i, 'Saskatoon', 'Saskatchewan', 52.13, -106.67],
    [/flapper/i, 'Winnipeg', 'Prairies', 49.9, -97.14],
    [/butter tart/i, 'Barrie', 'Ontario', 44.39, -79.69],
    [/beavertails/i, 'Killaloe', 'Ontario', 45.56, -77.42, 'The first BeaverTails stand opened here in 1978.'],
    [/timbits/i, 'Hamilton', 'Ontario', 43.26, -79.87, 'Tim Hortons opened its first shop in Hamilton.'],
  ],
  JAM: [
    [/jerk/i, 'Boston Bay', 'Portland Parish', 18.17, -76.33, 'Jerk pits here are said to be the oldest on the island.'],
  ],
  JPN: [
    [/sushi/i, 'Tokyo', 'Kantō', 35.68, 139.69, 'Nigiri sushi took shape as fast food in Edo, today’s Tokyo.'],
    [/tonkatsu|katsu chicken curry/i, 'Tokyo', 'Kantō', 35.68, 139.69],
    [/yaki udon/i, 'Kitakyushu', 'Fukuoka', 33.88, 130.88, 'First cooked in Kokura after the war, when soba was scarce.'],
    [/karaage/i, 'Nakatsu', 'Ōita', 33.6, 131.19, 'Nakatsu calls itself the karaage capital of Japan.'],
  ],
  MYS: [
    [/laksa/i, 'George Town', 'Penang', 5.41, 100.33],
    [/ayam percik/i, 'Kota Bharu', 'Kelantan', 6.13, 102.24],
  ],
  THA: [[/pad thai/i, 'Bangkok', 'Central Thailand', 13.76, 100.5]],
  VNM: [
    [/\bpho\b/i, 'Hanoi', 'Red River Delta', 21.03, 105.85],
    [/b[aá]nh m[iì]/i, 'Ho Chi Minh City', 'Southeast', 10.82, 106.63],
  ],
  TUR: [
    [/adana/i, 'Adana', 'Çukurova', 37.0, 35.32],
    [/kumpir/i, 'Istanbul', 'Ortaköy', 41.05, 29.03],
  ],
  PRT: [
    [/custard tart/i, 'Lisbon', 'Belém', 38.7, -9.21, 'Monks at the Jerónimos Monastery in Belém sold them from 1837.'],
    [/piri-piri chicken/i, 'Guia', 'Algarve', 37.12, -8.3],
  ],
  POL: [[/piernik/i, 'Toruń', 'Kuyavia-Pomerania', 53.01, 18.6, 'Toruń gingerbread has been baked since the Middle Ages.']],
  RUS: [
    [/stroganoff/i, 'Saint Petersburg', 'Northwest', 59.94, 30.31, 'Named after the Stroganov family.'],
    [/olivier/i, 'Moscow', 'Central', 55.76, 37.62, 'Created by Lucien Olivier at the Hermitage restaurant in Moscow.'],
  ],
  EGY: [[/koshari/i, 'Cairo', 'Greater Cairo', 30.04, 31.24]],
  IRL: [[/boxty/i, 'Carrick-on-Shannon', 'Leitrim', 53.95, -8.09]],
  URY: [
    [/chivito/i, 'Punta del Este', 'Maldonado', -34.96, -54.95, 'First served in Punta del Este in 1946.'],
    [/chaj[aá]/i, 'Paysandú', 'Paysandú', -32.32, -58.08],
  ],
  SAU: [[/mutabbaq/i, 'Jeddah', 'Hejaz', 21.49, 39.19]],
  TUN: [[/leblebi|kafteji/i, 'Tunis', 'Tunis', 36.81, 10.18]],
  HRV: [[/peka/i, 'Split', 'Dalmatia', 43.51, 16.44]],
  AUS: [[/lamington/i, 'Brisbane', 'Queensland', -27.47, 153.03, 'Named after Lord Lamington, Governor of Queensland.']],
};

/** The specific origin of a dish, if we know one: { place, region, lat, lng, note }. */
export function originOf(name, cca3) {
  for (const [re, place, region, lat, lng, note] of ORIGINS[cca3] || []) {
    if (re.test(name)) return { place, region, lat, lng, note };
  }
  return null;
}
