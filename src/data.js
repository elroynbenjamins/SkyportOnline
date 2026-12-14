/* ========================================================================
   data.js — static world data. No state, no logic.
   ===================================================================== */

/* Airports: [code, name, country, lat, lon, weight]
   weight drives city-light density, traffic share and landing fees. */
const AIRPORTS = [
  ['LHR','London','UK',51.47,-0.45,10],      ['CDG','Paris','FR',49.01,2.55,10],
  ['AMS','Amsterdam','NL',52.31,4.76,9],     ['FRA','Frankfurt','DE',50.04,8.56,9],
  ['MAD','Madrid','ES',40.47,-3.56,8],       ['BCN','Barcelona','ES',41.30,2.08,8],
  ['FCO','Rome','IT',41.80,12.25,8],         ['MXP','Milan','IT',45.63,8.72,8],
  ['MUC','Munich','DE',48.35,11.79,8],       ['BER','Berlin','DE',52.36,13.50,8],
  ['VIE','Vienna','AT',48.11,16.57,7],       ['ZRH','Zurich','CH',47.46,8.55,7],
  ['CPH','Copenhagen','DK',55.62,12.65,7],   ['ARN','Stockholm','SE',59.65,17.92,7],
  ['OSL','Oslo','NO',60.19,11.10,6],         ['HEL','Helsinki','FI',60.32,24.96,6],
  ['DUB','Dublin','IE',53.42,-6.27,6],       ['LIS','Lisbon','PT',38.77,-9.13,6],
  ['ATH','Athens','GR',37.94,23.95,6],       ['IST','Istanbul','TR',41.26,28.74,9],
  ['WAW','Warsaw','PL',52.17,20.97,7],       ['PRG','Prague','CZ',50.10,14.26,6],
  ['BUD','Budapest','HU',47.44,19.26,6],     ['OTP','Bucharest','RO',44.57,26.08,6],
  ['KBP','Kyiv','UA',50.34,30.89,6],         ['SVO','Moscow','RU',55.97,37.41,9],
  ['LED','St Petersburg','RU',59.80,30.26,7],['RIX','Riga','LV',56.92,23.97,5],
  ['VNO','Vilnius','LT',54.63,25.29,4],      ['TLL','Tallinn','EE',59.41,24.83,4],
  ['GOT','Gothenburg','SE',57.66,12.29,4],   ['HAM','Hamburg','DE',53.63,9.99,6],
  ['DUS','Dusseldorf','DE',51.28,6.76,6],    ['CGN','Cologne','DE',50.87,7.14,5],
  ['STR','Stuttgart','DE',48.69,9.22,5],     ['BRU','Brussels','BE',50.90,4.48,6],
  ['LUX','Luxembourg','LU',49.62,6.21,3],    ['GVA','Geneva','CH',46.24,6.11,5],
  ['LYS','Lyon','FR',45.72,5.08,5],          ['MRS','Marseille','FR',43.44,5.21,5],
  ['TLS','Toulouse','FR',43.63,1.37,4],      ['NTE','Nantes','FR',47.15,-1.61,4],
  ['BOD','Bordeaux','FR',44.83,-0.72,4],     ['MAN','Manchester','UK',53.36,-2.27,6],
  ['EDI','Edinburgh','UK',55.95,-3.37,5],    ['BHX','Birmingham','UK',52.45,-1.75,5],
  ['GLA','Glasgow','UK',55.87,-4.43,4],      ['KEF','Reykjavik','IS',63.98,-22.60,3],
  ['OPO','Porto','PT',41.25,-8.68,4],        ['AGP','Malaga','ES',36.68,-4.50,5],
  ['VLC','Valencia','ES',39.49,-0.48,4],     ['PMI','Palma','ES',39.55,2.74,5],
  ['NAP','Naples','IT',40.88,14.29,5],       ['VCE','Venice','IT',45.50,12.35,5],
  ['TRN','Turin','IT',45.20,7.65,4],         ['BLQ','Bologna','IT',44.53,11.30,4],
  ['SOF','Sofia','BG',42.69,23.41,4],        ['BEG','Belgrade','RS',44.82,20.31,4],
  ['ZAG','Zagreb','HR',45.74,16.07,4],       ['LJU','Ljubljana','SI',46.22,14.46,3],
  ['SKG','Thessaloniki','GR',40.52,22.97,4], ['KRK','Krakow','PL',50.08,19.80,5],
  ['GDN','Gdansk','PL',54.38,18.47,4],       ['WRO','Wroclaw','PL',51.10,16.89,4],
  ['MSQ','Minsk','BY',53.88,28.03,5],        ['ODS','Odesa','UA',46.43,30.68,4],
  ['ESB','Ankara','TR',40.13,32.99,6],       ['ADB','Izmir','TR',38.29,27.16,5],
  ['NCE','Nice','FR',43.66,7.22,4],          ['ALC','Alicante','ES',38.28,-0.56,4],
  ['SVQ','Seville','ES',37.42,-5.89,4],      ['BIO','Bilbao','ES',43.30,-2.91,3],
  ['BRE','Bremen','DE',53.05,8.79,3],        ['HAJ','Hannover','DE',52.46,9.69,4],
  ['LEJ','Leipzig','DE',51.42,12.24,4],      ['NUE','Nuremberg','DE',49.50,11.08,3],
  ['SZG','Salzburg','AT',47.79,13.00,3],     ['INN','Innsbruck','AT',47.26,11.34,3],
  ['BSL','Basel','CH',47.59,7.53,4],         ['AAL','Aalborg','DK',57.09,9.85,3],
  ['AAR','Aarhus','DK',56.31,10.62,3],       ['TRD','Trondheim','NO',63.46,10.92,3],
  ['BGO','Bergen','NO',60.29,5.22,3],        ['SVG','Stavanger','NO',58.88,5.63,3],
  ['TMP','Tampere','FI',61.41,23.60,3],      ['TKU','Turku','FI',60.51,22.27,3],
  ['CLJ','Cluj','RO',46.78,23.69,3],         ['TSR','Timisoara','RO',45.81,21.34,3],
  ['IAS','Iasi','RO',47.18,27.62,3],         ['VAR','Varna','BG',43.23,27.83,3],
  ['SPU','Split','HR',43.54,16.30,3],        ['DBV','Dubrovnik','HR',42.56,18.27,3],
  ['TIA','Tirana','AL',41.41,19.72,3],       ['SKP','Skopje','MK',41.96,21.62,3],
  ['SJJ','Sarajevo','BA',43.82,18.33,3],     ['PRN','Pristina','XK',42.57,21.04,3],
  ['CTA','Catania','IT',37.47,15.07,4],      ['PMO','Palermo','IT',38.18,13.09,4],
  ['CAG','Cagliari','IT',39.25,9.06,3],      ['FAO','Faro','PT',37.01,-7.97,3],
  ['MLA','Malta','MT',35.86,14.48,3],        ['BTS','Bratislava','SK',48.17,17.21,3],
  ['KSC','Kosice','SK',48.66,21.24,2],       ['LPL','Liverpool','UK',53.33,-2.85,3],
  ['NCL','Newcastle','UK',55.04,-1.69,3],    ['BFS','Belfast','UK',54.66,-6.22,3],
  ['ORK','Cork','IE',51.84,-8.49,3],         ['SNN','Shannon','IE',52.70,-8.92,2]
].map(function(a){
  return { code:a[0], city:a[1], cc:a[2], lat:a[3], lon:a[4], w:a[5] };
});

const AIRPORT_BY_CODE = {};
AIRPORTS.forEach(function(a, i){ a.idx = i; AIRPORT_BY_CODE[a.code] = a; });

/* Aircraft. ratePerKm is gross revenue per km at full load.
   burnPerKm is direct operating cost per km. */
const AIRCRAFT = [
  { id:'do228', name:'Dornier 228',  cls:'Turboprop',  seats:18,  cargoT:2.3,  speed:380, range:1100, price:    45000, ratePerKm: 2.20, burnPerKm:0.55, fee:  90, minLevel:1 },
  { id:'at72',  name:'ATR 72-600',   cls:'Turboprop',  seats:70,  cargoT:7.5,  speed:510, range:1500, price:   190000, ratePerKm: 4.60, burnPerKm:1.15, fee: 240, minLevel:3 },
  { id:'dh8f',  name:'Dash 8-400F',  cls:'Freighter',  seats:0,   cargoT:9.0,  speed:560, range:1800, price:   260000, ratePerKm: 5.20, burnPerKm:1.30, fee: 270, minLevel:4 },
  { id:'e190',  name:'Embraer E190', cls:'Regional',   seats:100, cargoT:3.0,  speed:820, range:3300, price:   850000, ratePerKm: 8.40, burnPerKm:2.10, fee: 520, minLevel:6 },
  { id:'a20n',  name:'A320neo',      cls:'Narrowbody', seats:180, cargoT:4.5,  speed:830, range:6300, price:  3200000, ratePerKm:13.50, burnPerKm:3.40, fee: 900, minLevel:9 },
  { id:'b75f',  name:'B757-200F',    cls:'Freighter',  seats:0,   cargoT:32.0, speed:850, range:5800, price:  2400000, ratePerKm:12.00, burnPerKm:3.10, fee: 850, minLevel:11 },
  { id:'a333',  name:'A330-300',     cls:'Widebody',   seats:290, cargoT:15.0, speed:870, range:11000,price:  7500000, ratePerKm:21.00, burnPerKm:5.60, fee:1700, minLevel:14 }
];
const AC_BY_ID = {}; AIRCRAFT.forEach(function(a){ AC_BY_ID[a.id] = a; });

/* Buildings at your home airport. Each level: cost, player level gate, effect. */
const BUILDINGS = [
  { id:'office', name:'Office', blurb:'Home of your schedulers. They find flights for your aircraft on their own, even while you are offline.',
    levels:[
      { cost:0,        gate:1,  label:'No scheduler — you plan every flight yourself' },
      { cost:38000,    gate:5,  label:'1 scheduler seat, 15% commission' },
      { cost:260000,   gate:8,  label:'2 scheduler seats, 12% commission' },
      { cost:900000,  gate:11, label:'4 scheduler seats, 10% commission' },
      { cost:2800000,  gate:14, label:'8 scheduler seats, 8% commission' },
      { cost:3000000, gate:17, label:'12 scheduler seats, 7% commission' }
    ]},
  { id:'gates', name:'Gates', blurb:'Stands on your apron. One aircraft needs one stand to be based here.',
    levels:[
      { cost:0,        gate:1,  label:'2 stands' },
      { cost:26000,    gate:2,  label:'4 stands' },
      { cost:150000,   gate:5,  label:'7 stands' },
      { cost:620000,  gate:8,  label:'12 stands' },
      { cost:760000,  gate:12, label:'20 stands' },
      { cost:6400000, gate:16, label:'32 stands' }
    ]},
  { id:'hangar', name:'Hangar', blurb:'Line maintenance. A deeper hangar cuts the turnaround between flights.',
    levels:[
      { cost:0,        gate:1,  label:'Turnaround 45 min' },
      { cost:34000,    gate:3,  label:'Turnaround 35 min' },
      { cost:190000,   gate:6,  label:'Turnaround 28 min' },
      { cost:2100000,  gate:9,  label:'Turnaround 22 min' },
      { cost:2400000,  gate:13, label:'Turnaround 18 min' }
    ]},
  { id:'fuel', name:'Fuel farm', blurb:'Buy jet fuel in bulk and hold it. Cuts the fuel share of every flight you operate.',
    levels:[
      { cost:0,        gate:1,  label:'Fuel at market price' },
      { cost:70000,    gate:2,  label:'Fuel cost −4%' },
      { cost:170000,   gate:5,  label:'Fuel cost −8%' },
      { cost:240000,  gate:9,  label:'Fuel cost −13%' },
      { cost:2500000,  gate:13, label:'Fuel cost −18%' }
    ]},
  { id:'cargo', name:'Cargo shed', blurb:'Handling and bonded storage. Unlocks freight slots and raises what cargo pays you.',
    levels:[
      { cost:0,        gate:1,  label:'No freight handling' },
      { cost:42000,   gate:4,  label:'Freight slots, cargo pay +5%' },
      { cost:700000,   gate:7,  label:'Cargo pay +11%' },
      { cost:950000,  gate:10, label:'Cargo pay +18%' },
      { cost:3000000,  gate:14, label:'Cargo pay +26%' }
    ]}
];
const BLD_BY_ID = {}; BUILDINGS.forEach(function(b){ BLD_BY_ID[b.id] = b; });

/* Name parts for computer-run carriers. */
const CARRIER_A = ['Nord','Mer','Alta','Vela','Cir','Bal','Hal','Sor','Tram','Kest','Lind','Oriel','Pel','Varn','Astra','Juno','Corv','Dal','Fen','Ryk','Sval','Tyr','Mistral','Civet','Hálo','Brann','Skov','Ulven','Granit','Perla'];
const CARRIER_B = ['kap','idian','via','mar','rus','tic','cyon','en','ontana','rel','en','le','ican','er','l','o','id','mar','wick','ka','bard','os','','','','','','','',''];
const CARRIER_C = ['Air','Airways','Air Cargo','Aviation','Jet','Air Service','Air Charter','Airlines','Air Freight','Wings'];
