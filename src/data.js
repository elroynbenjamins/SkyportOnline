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
  ['ORK','Cork','IE',51.84,-8.49,3],         ['SNN','Shannon','IE',52.70,-8.92,2],

  /* The rest of the world. Append only: an airport's position in this list
     is its idx on the server, and the market is drawn by walking it. */
  ['ATL','Atlanta','US',33.64,-84.43,9], ['JFK','New York','US',40.64,-73.78,10],
  ['LAX','Los Angeles','US',33.94,-118.41,10], ['ORD','Chicago','US',41.98,-87.90,9],
  ['DFW','Dallas','US',32.90,-97.04,8], ['DEN','Denver','US',39.86,-104.67,7],
  ['SFO','San Francisco','US',37.62,-122.38,8], ['SEA','Seattle','US',47.45,-122.31,7],
  ['MIA','Miami','US',25.79,-80.29,8], ['BOS','Boston','US',42.36,-71.01,7],
  ['IAD','Washington','US',38.94,-77.46,7], ['PHL','Philadelphia','US',39.87,-75.24,5],
  ['DTW','Detroit','US',42.21,-83.35,5], ['MSP','Minneapolis','US',44.88,-93.22,5],
  ['IAH','Houston','US',29.98,-95.34,7], ['PHX','Phoenix','US',33.43,-112.01,6],
  ['LAS','Las Vegas','US',36.08,-115.15,6], ['MCO','Orlando','US',28.43,-81.31,6],
  ['CLT','Charlotte','US',35.21,-80.94,5], ['BNA','Nashville','US',36.12,-86.68,4],
  ['MSY','New Orleans','US',29.99,-90.26,4], ['PDX','Portland','US',45.59,-122.60,4],
  ['SLC','Salt Lake City','US',40.79,-111.98,4], ['MCI','Kansas City','US',39.30,-94.71,3],
  ['ANC','Anchorage','US',61.17,-149.99,4], ['HNL','Honolulu','US',21.32,-157.92,5],
  ['YYZ','Toronto','CA',43.68,-79.63,8], ['YUL','Montreal','CA',45.47,-73.74,6],
  ['YVR','Vancouver','CA',49.19,-123.18,6], ['YYC','Calgary','CA',51.11,-114.02,4],
  ['YOW','Ottawa','CA',45.32,-75.67,3], ['YWG','Winnipeg','CA',49.91,-97.24,3],
  ['YHZ','Halifax','CA',44.88,-63.51,3], ['MEX','Mexico City','MX',19.44,-99.07,9],
  ['GDL','Guadalajara','MX',20.52,-103.31,5], ['MTY','Monterrey','MX',25.78,-100.11,4],
  ['CUN','Cancun','MX',21.04,-86.87,5], ['GUA','Guatemala City','GT',14.58,-90.53,3],
  ['SJO','San Jose','CR',9.99,-84.21,3], ['PTY','Panama City','PA',9.07,-79.38,5],
  ['HAV','Havana','CU',22.99,-82.41,4], ['SDQ','Santo Domingo','DO',18.43,-69.67,4],
  ['SJU','San Juan','PR',18.44,-66.00,4], ['KIN','Kingston','JM',17.94,-76.79,3],
  ['CUR','Willemstad','CW',12.19,-68.96,2], ['PBM','Paramaribo','SR',5.45,-55.19,2],
  ['BOG','Bogota','CO',4.70,-74.15,7], ['MDE','Medellin','CO',6.16,-75.42,4],
  ['CCS','Caracas','VE',10.60,-66.99,4], ['UIO','Quito','EC',-0.13,-78.36,4],
  ['GYE','Guayaquil','EC',-2.16,-79.88,3], ['LIM','Lima','PE',-12.02,-77.11,6],
  ['CUZ','Cusco','PE',-13.54,-71.94,3], ['VVI','Santa Cruz','BO',-17.64,-63.14,3],
  ['SCL','Santiago','CL',-33.39,-70.79,6], ['EZE','Buenos Aires','AR',-34.82,-58.54,7],
  ['COR','Cordoba','AR',-31.32,-64.21,3], ['MVD','Montevideo','UY',-34.84,-56.03,3],
  ['ASU','Asuncion','PY',-25.24,-57.52,3], ['GRU','Sao Paulo','BR',-23.43,-46.47,9],
  ['GIG','Rio de Janeiro','BR',-22.81,-43.25,7], ['BSB','Brasilia','BR',-15.87,-47.92,5],
  ['SSA','Salvador','BR',-12.91,-38.32,4], ['REC','Recife','BR',-8.13,-34.92,4],
  ['MAO','Manaus','BR',-3.04,-60.05,3], ['POA','Porto Alegre','BR',-29.99,-51.17,4],
  ['CMN','Casablanca','MA',33.37,-7.59,5], ['RAK','Marrakesh','MA',31.61,-8.04,4],
  ['ALG','Algiers','DZ',36.69,3.22,5], ['TUN','Tunis','TN',36.85,10.23,4],
  ['CAI','Cairo','EG',30.12,31.41,8], ['LPA','Las Palmas','ES',27.93,-15.39,4],
  ['DSS','Dakar','SN',14.67,-17.07,4], ['ACC','Accra','GH',5.61,-0.17,4],
  ['ABJ','Abidjan','CI',5.26,-3.93,4], ['LOS','Lagos','NG',6.58,3.32,7],
  ['ABV','Abuja','NG',9.01,7.26,4], ['ADD','Addis Ababa','ET',8.98,38.80,6],
  ['NBO','Nairobi','KE',-1.32,36.93,6], ['EBB','Entebbe','UG',0.04,32.44,3],
  ['KGL','Kigali','RW',-1.97,30.14,3], ['DAR','Dar es Salaam','TZ',-6.88,39.20,4],
  ['FIH','Kinshasa','CD',-4.39,15.44,5], ['LAD','Luanda','AO',-8.86,13.23,4],
  ['LUN','Lusaka','ZM',-15.33,28.45,3], ['HRE','Harare','ZW',-17.93,31.09,3],
  ['JNB','Johannesburg','ZA',-26.13,28.24,8], ['CPT','Cape Town','ZA',-33.97,18.60,6],
  ['DUR','Durban','ZA',-29.61,31.12,4], ['WDH','Windhoek','NA',-22.48,17.47,2],
  ['TNR','Antananarivo','MG',-18.80,47.48,3], ['MRU','Mauritius','MU',-20.43,57.68,3],
  ['TLV','Tel Aviv','IL',32.01,34.89,6], ['AMM','Amman','JO',31.72,35.99,4],
  ['BEY','Beirut','LB',33.82,35.49,4], ['LCA','Larnaca','CY',34.88,33.62,3],
  ['AYT','Antalya','TR',36.90,30.79,5], ['BGW','Baghdad','IQ',33.26,44.23,4],
  ['IKA','Tehran','IR',35.42,51.15,7], ['TBS','Tbilisi','GE',41.67,44.95,4],
  ['EVN','Yerevan','AM',40.15,44.40,3], ['GYD','Baku','AZ',40.47,50.05,4],
  ['DXB','Dubai','AE',25.25,55.36,10], ['AUH','Abu Dhabi','AE',24.43,54.65,6],
  ['DOH','Doha','QA',25.27,51.61,7], ['KWI','Kuwait City','KW',29.23,47.97,4],
  ['RUH','Riyadh','SA',24.96,46.70,6], ['JED','Jeddah','SA',21.68,39.16,6],
  ['MCT','Muscat','OM',23.59,58.28,4], ['ALA','Almaty','KZ',43.35,77.04,4],
  ['NQZ','Astana','KZ',51.02,71.47,3], ['TAS','Tashkent','UZ',41.26,69.28,4],
  ['SVX','Yekaterinburg','RU',56.74,60.80,4], ['OVB','Novosibirsk','RU',55.01,82.65,4],
  ['VVO','Vladivostok','RU',43.40,132.15,3], ['KHI','Karachi','PK',24.91,67.16,7],
  ['LHE','Lahore','PK',31.52,74.40,5], ['ISB','Islamabad','PK',33.55,72.83,4],
  ['DEL','Delhi','IN',28.56,77.10,10], ['BOM','Mumbai','IN',19.09,72.87,9],
  ['BLR','Bengaluru','IN',13.20,77.71,7], ['MAA','Chennai','IN',12.99,80.17,6],
  ['HYD','Hyderabad','IN',17.24,78.43,6], ['CCU','Kolkata','IN',22.65,88.45,6],
  ['CMB','Colombo','LK',7.18,79.88,4], ['KTM','Kathmandu','NP',27.70,85.36,3],
  ['DAC','Dhaka','BD',23.84,90.40,6], ['MLE','Male','MV',4.19,73.53,2],
  ['PEK','Beijing','CN',40.08,116.58,10], ['PVG','Shanghai','CN',31.14,121.81,10],
  ['CAN','Guangzhou','CN',23.39,113.30,9], ['CTU','Chengdu','CN',30.58,103.95,7],
  ['XIY',"Xi'an",'CN',34.45,108.75,5], ['WUH','Wuhan','CN',30.78,114.21,5],
  ['KMG','Kunming','CN',25.10,102.93,5], ['URC','Urumqi','CN',43.91,87.47,3],
  ['HKG','Hong Kong','HK',22.31,113.91,9], ['TPE','Taipei','TW',25.08,121.23,7],
  ['ICN','Seoul','KR',37.46,126.44,9], ['PUS','Busan','KR',35.18,128.94,5],
  ['HND','Tokyo','JP',35.55,139.78,10], ['KIX','Osaka','JP',34.43,135.24,8],
  ['FUK','Fukuoka','JP',33.59,130.45,5], ['CTS','Sapporo','JP',42.78,141.69,5],
  ['OKA','Okinawa','JP',26.20,127.65,3], ['NGO','Nagoya','JP',34.86,136.81,5],
  ['UBN','Ulaanbaatar','MN',47.65,106.82,2], ['BKK','Bangkok','TH',13.69,100.75,9],
  ['HKT','Phuket','TH',8.11,98.32,4], ['CNX','Chiang Mai','TH',18.77,98.96,3],
  ['SGN','Ho Chi Minh City','VN',10.82,106.65,7], ['HAN','Hanoi','VN',21.22,105.81,6],
  ['DAD','Da Nang','VN',16.04,108.20,3], ['PNH','Phnom Penh','KH',11.55,104.84,3],
  ['VTE','Vientiane','LA',17.99,102.56,2], ['RGN','Yangon','MM',16.91,96.13,4],
  ['KUL','Kuala Lumpur','MY',2.75,101.71,7], ['PEN','Penang','MY',5.30,100.28,3],
  ['BKI','Kota Kinabalu','MY',5.94,116.05,3], ['SIN','Singapore','SG',1.36,103.99,9],
  ['CGK','Jakarta','ID',-6.13,106.66,9], ['DPS','Bali','ID',-8.75,115.17,5],
  ['SUB','Surabaya','ID',-7.38,112.79,4], ['UPG','Makassar','ID',-5.06,119.55,3],
  ['MNL','Manila','PH',14.51,121.02,8], ['CEB','Cebu','PH',10.31,123.98,4],
  ['SYD','Sydney','AU',-33.95,151.18,8], ['MEL','Melbourne','AU',-37.67,144.84,7],
  ['BNE','Brisbane','AU',-27.38,153.12,5], ['PER','Perth','AU',-31.94,115.97,5],
  ['ADL','Adelaide','AU',-34.95,138.53,4], ['CNS','Cairns','AU',-16.89,145.76,3],
  ['DRW','Darwin','AU',-12.41,130.88,3], ['CBR','Canberra','AU',-35.31,149.19,3],
  ['HBA','Hobart','AU',-42.84,147.51,2], ['AKL','Auckland','NZ',-37.01,174.79,5],
  ['WLG','Wellington','NZ',-41.33,174.81,3], ['CHC','Christchurch','NZ',-43.49,172.53,3],
  ['NAN','Nadi','FJ',-17.76,177.44,2], ['POM','Port Moresby','PG',-9.44,147.22,2],
  ['PPT','Papeete','PF',-17.55,-149.61,2]
].map(function(a){
  return { code:a[0], city:a[1], cc:a[2], lat:a[3], lon:a[4], w:a[5] };
});

const AIRPORT_BY_CODE = {};
AIRPORTS.forEach(function(a, i){ a.idx = i; AIRPORT_BY_CODE[a.code] = a; });

/* Aircraft. ratePerKm is gross revenue per km at full load.
   burnPerKm is direct operating cost per km. */
const AIRCRAFT = [
  { id:'do228', name:'Dornier 228',  cls:'Turboprop',  seats:18,  cargoT:2.3,  speed:380, range:1400, price:  150000, ratePerKm:11.0, burnPerKm:4.2, fee: 260, minLevel:1 },
  { id:'at72',  name:'ATR 72-600',   cls:'Turboprop',  seats:70,  cargoT:7.5,  speed:510, range:1500, price:  480000, ratePerKm:24.0, burnPerKm:9.5, fee: 650, minLevel:3 },
  { id:'dh8f',  name:'Dash 8-400F',  cls:'Freighter',  seats:0,   cargoT:9.0,  speed:560, range:1800, price:  560000, ratePerKm:26.0, burnPerKm:10.0, fee: 700, minLevel:4 },
  { id:'e190',  name:'Embraer E190', cls:'Regional',   seats:100, cargoT:3.0,  speed:820, range:3300, price: 1600000, ratePerKm:34.0, burnPerKm:14.5, fee:1300, minLevel:6 },
  { id:'a20n',  name:'A320neo',      cls:'Narrowbody', seats:180, cargoT:4.5,  speed:830, range:6300, price: 4200000, ratePerKm:46.0, burnPerKm:19.0, fee:2400, minLevel:9 },
  { id:'b75f',  name:'B757-200F',    cls:'Freighter',  seats:0,   cargoT:32.0, speed:850, range:5800, price: 4000000, ratePerKm:48.0, burnPerKm:20.0, fee:2400, minLevel:11 },
  { id:'a333',  name:'A330-300',     cls:'Widebody',   seats:290, cargoT:15.0, speed:870, range:11000,price: 9500000, ratePerKm:72.0, burnPerKm:31.0, fee:4600, minLevel:14 }
];
const START_CASH = 100000;                 // euros; aerovia.start_cash() holds the same in cents
const AC_BY_ID = {}; AIRCRAFT.forEach(function(a){ AC_BY_ID[a.id] = a; });

/* Condition: 100 is as good as new. Flying wears an aircraft, faster once it
   has hours behind it, and a service puts it right again. care is the price
   of one missing point, at home and before the hangar has its say.
   Mirrored in 0014_condition.sql. */
const CARE = { do228:160, at72:460, dh8f:550, e190:1100, a20n:1500, b75f:1600, a333:2450 };
const BANDS = [                            // the best first; fuel is what it burns extra
  { id:'good',     name:'Good',     from:70, fuel:0 },
  { id:'worn',     name:'Worn',     from:40, fuel:.08 },
  { id:'poor',     name:'Poor',     from:15, fuel:.22 },
  { id:'grounded', name:'Grounded', from:0,  fuel:.22 }
];
const USED_GATE = 3;                       // the level that opens the second-hand market

/* Buildings at your home airport. Each level: cost, player level gate, effect. */
const BUILDINGS = [
  { id:'office', name:'Office', blurb:'Home of your schedulers. They find flights for your aircraft on their own, even while you are offline.',
    levels:[
      { cost:0,        gate:1,  label:'No scheduler, you plan every flight yourself' },
      { cost:120000,   gate:5,  label:'1 scheduler seat, 20% commission' },
      { cost:520000,   gate:8,  label:'3 scheduler seats, 16% commission' },
      { cost:1700000,  gate:11, label:'5 scheduler seats, 13% commission' },
      { cost:4600000,  gate:14, label:'8 scheduler seats, 10% commission' },
      { cost:9800000,  gate:17, label:'12 scheduler seats, 8% commission' }
    ]},
  { id:'gates', name:'Gates', blurb:'Stands on your apron. One aircraft needs one stand to be based here.',
    levels:[
      { cost:0,        gate:1,  label:'2 stands' },
      { cost:60000,    gate:2,  label:'4 stands' },
      { cost:320000,   gate:5,  label:'7 stands' },
      { cost:1100000,  gate:8,  label:'12 stands' },
      { cost:3200000,  gate:12, label:'20 stands' },
      { cost:8500000,  gate:16, label:'32 stands' }
    ]},
  { id:'hangar', name:'Hangar', blurb:'Where your aircraft are looked after. A better hangar gets them away sooner after landing, and makes a service at home quicker and cheaper.',
    levels:[
      { cost:0,        gate:1,  label:'Turnaround 45 min' },
      { cost:75000,    gate:3,  label:'Turnaround 35 min, service 5% cheaper and 15% quicker' },
      { cost:380000,   gate:6,  label:'Turnaround 28 min, service 10% cheaper and 30% quicker' },
      { cost:1400000,  gate:9,  label:'Turnaround 22 min, service 15% cheaper and 40% quicker' },
      { cost:4200000,  gate:13, label:'Turnaround 18 min, service 20% cheaper and 50% quicker' }
    ]},
  { id:'fuel', name:'Fuel farm', blurb:'Buy jet fuel in bulk and hold it. Cuts the fuel share of every flight you operate.',
    levels:[
      { cost:0,        gate:1,  label:'Fuel at market price' },
      { cost:65000,    gate:2,  label:'Fuel cost −4%' },
      { cost:340000,   gate:5,  label:'Fuel cost −8%' },
      { cost:1300000,  gate:9,  label:'Fuel cost −13%' },
      { cost:4000000,  gate:13, label:'Fuel cost −18%' }
    ]},
  { id:'cargo', name:'Cargo shed', blurb:'Handling and bonded storage. Unlocks freight slots and raises what cargo pays you.',
    levels:[
      { cost:0,        gate:1,  label:'No freight handling' },
      { cost:90000,    gate:4,  label:'Freight slots, cargo pay +5%' },
      { cost:450000,   gate:7,  label:'Cargo pay +11%' },
      { cost:1600000,  gate:10, label:'Cargo pay +18%' },
      { cost:4800000,  gate:14, label:'Cargo pay +26%' }
    ]}
];
const BLD_BY_ID = {}; BUILDINGS.forEach(function(b){ BLD_BY_ID[b.id] = b; });

/* Six empty lots across the road. The price depends on how many you own
   already, not on which one you pick. */
const LAND_PRICES = [
  { cost:20000,   gate:2 },
  { cost:60000,   gate:4 },
  { cost:180000,  gate:7 },
  { cost:500000,  gate:10 },
  { cost:1400000, gate:13 },
  { cost:3500000, gate:17 }
];
/* What can stand on them: one of each, and more kinds than there are lots.
   fx is what each level does, read by lotFx() in sim.js and mirrored in
   0010_lots.sql. */
const LOT_BUILDINGS = [
  { id:'solar', name:'Solar field', blurb:'Power for lights and ground equipment. Cuts the fixed fee you pay on every flight.', fx:[.25,.45,.65],
    levels:[
      { cost:35000,   gate:2,  label:'Flight fees −25%' },
      { cost:160000,  gate:6,  label:'Flight fees −45%' },
      { cost:520000,  gate:10, label:'Flight fees −65%' }
    ]},
  { id:'mail', name:'Air mail office', blurb:'Letters and parcels travel along in the hold of your passenger flights.', fx:[250,600,1200],
    levels:[
      { cost:60000,   gate:3,  label:'€250 extra for every passenger flight' },
      { cost:240000,  gate:7,  label:'€600 extra for every passenger flight' },
      { cost:800000,  gate:11, label:'€1,200 extra for every passenger flight' }
    ]},
  { id:'shops', name:'Shops and cafés', blurb:'Travellers spend money while they wait. Pays on passenger flights from or to your home airport.', fx:[.08,.14,.20],
    levels:[
      { cost:80000,   gate:4,  label:'Passenger flights from or to home pay +8%' },
      { cost:320000,  gate:8,  label:'Passenger flights from or to home pay +14%' },
      { cost:1100000, gate:12, label:'Passenger flights from or to home pay +20%' }
    ]},
  { id:'school', name:'Flight academy', blurb:'Your crews train at home, so your airline learns more from every flight.', fx:[.10,.20,.30],
    levels:[
      { cost:70000,   gate:5,  label:'+10% XP from every flight' },
      { cost:280000,  gate:9,  label:'+20% XP from every flight' },
      { cost:900000,  gate:13, label:'+30% XP from every flight' }
    ]},
  { id:'weather', name:'Weather station', blurb:'Your own forecasts find the best winds, so your aircraft get there sooner.', fx:[.04,.07,.10],
    levels:[
      { cost:110000,  gate:6,  label:'Flying takes 4% less time' },
      { cost:420000,  gate:10, label:'Flying takes 7% less time' },
      { cost:1400000, gate:14, label:'Flying takes 10% less time' }
    ]},
  { id:'hotel', name:'Airport hotel', blurb:'Earns money around the clock, even while you are away. Come by to collect it: the safe holds 8 hours.', fx:[8000,20000,45000],
    levels:[
      { cost:150000,  gate:7,  label:'€8,000 an hour' },
      { cost:560000,  gate:11, label:'€20,000 an hour' },
      { cost:1700000, gate:15, label:'€45,000 an hour' }
    ]},
  { id:'cold', name:'Cold store', blurb:'Fish, flowers and medicine stay fresh. Pays on freight flights from or to your home airport.', fx:[.10,.18,.26],
    levels:[
      { cost:130000,  gate:8,  label:'Freight from or to home pays +10%' },
      { cost:480000,  gate:12, label:'Freight from or to home pays +18%' },
      { cost:1500000, gate:16, label:'Freight from or to home pays +26%' }
    ]},
  { id:'bus', name:'Bus and coach station', blurb:'City buses and regional coaches pull up at the door, so travellers without a car can still reach you.', fx:[.02,.035,.05],
    levels:[
      { cost:90000,   gate:5,  label:'All passenger flights pay +2%' },
      { cost:330000,  gate:9,  label:'All passenger flights pay +3.5%' },
      { cost:1000000, gate:13, label:'All passenger flights pay +5%' }
    ]},
  { id:'rail', name:'Train station', blurb:'Travellers from the whole region can reach you, so your aircraft leave fuller everywhere.', fx:[.04,.07,.11],
    levels:[
      { cost:400000,  gate:12, label:'All passenger flights pay +4%' },
      { cost:1300000, gate:16, label:'All passenger flights pay +7%' },
      { cost:3500000, gate:20, label:'All passenger flights pay +11%' }
    ]}
];
const LOT_BY_ID = {}; LOT_BUILDINGS.forEach(function(b){ LOT_BY_ID[b.id] = b; });
/* Surface access: the bus station and the train station do the same job, so
   they share one capped bonus instead of stacking without limit. Read by
   Sim.surfaceFx() and mirrored by aerovia.surface_cap() in 0017_surface_access.sql.
   At the top of both, 11% + 5% is held back to 15%; with shops (+20% at home)
   that keeps permanent passenger uplift at the 35% ceiling in
   docs/LONG_TERM_BALANCE.md. */
const SURFACE_CAP = .15;
const SURFACE_LOTS = ['bus', 'rail'];
const HOTEL_HOURS = 8;                                  // real hours the safe holds

/* Contracts: fly one route a number of times before a deadline. Clients
   trust you more with every one you finish, and then offer bigger ones.
   need and rep are reputation points, hours are real, extra is on top of
   the pay of every flight and bonus is a share of the whole contract.
   Mirrored in 0011_contracts.sql. */
const CONTRACT_GATE = 4, CONTRACT_MAX = 2;
const CONTRACT_TIERS = [
  { name:'Bronze',   need:0,  legs:4,  hours:3,  extra:.10, bonus:.15, rep:2 },
  { name:'Silver',   need:2,  legs:6,  hours:6,  extra:.15, bonus:.20, rep:3 },
  { name:'Gold',     need:8,  legs:10, hours:12, extra:.20, bonus:.25, rep:4 },
  { name:'Platinum', need:20, legs:16, hours:24, extra:.25, bonus:.35, rep:5 }
];
const CLIENTS = [
  { name:'Fjordlink',        what:'Commuters and crews' },
  { name:'Meridian Travel',  what:'Business trips' },
  { name:'Casa Sol',         what:'Holidaymakers' },
  { name:'Kestrel Express',  what:'Parcels and freight', cargo:true },
  { name:'Silk & Sail',      what:'Tours and cruises' }
];

/* What an airline can be painted in. Stored by name, never as a value, so
   nothing another player sends can end up in a style. White lettering reads
   on all of them, and none is the yellow of a pick-up. Names are mirrored
   in 0013_identity.sql. */
const PAINTS = [
  { id:'green',  name:'Green',  hex:'#0a8558' }, { id:'teal',   name:'Teal',     hex:'#0b7a8a' },
  { id:'blue',   name:'Blue',   hex:'#1f63c6' }, { id:'violet', name:'Violet',   hex:'#5a4fcf' },
  { id:'plum',   name:'Plum',   hex:'#8a3fa6' }, { id:'rose',   name:'Rose',     hex:'#c2306b' },
  { id:'red',    name:'Red',    hex:'#c0392b' }, { id:'slate',  name:'Graphite', hex:'#46535e' }
];
function paintOf(id) { return PAINTS.filter(function (p) { return p.id === id; })[0] || PAINTS[0]; }

/* ---- what is happening in the world ----
   Events are not stored anywhere. Event number n opens at n * EVENT_STEP
   and runs for EVENT_LIVE steps, so exactly EVENT_LIVE of them are running
   at any moment and a new one starts every step. Which kind it is and where
   it lands fall out of a hash of n, like everything else in this world.

   pax and cargo are what they do to the pay of a job that touches the host
   airport or anything within km of it. Mirrored in 0019_world_events_and_focus.sql. */
const EVENT_LIVE = 12;                     // running at once, worldwide
const EVENT_STEP_H = 1;                    // game hours between two starts
const EVENTS = [
  { id:'fair',     name:'Trade fair',        what:'Exhibitors and buyers fly in for the week.',            pax: .32, cargo: .08, km:420, w:10 },
  { id:'final',    name:'Cup final',         what:'Two cities empty out towards one stadium.',             pax: .44, cargo:   0, km:300, w: 7 },
  { id:'festival', name:'Music festival',    what:'A field outside town fills up for three days.',         pax: .26, cargo: .06, km:260, w: 9 },
  { id:'harvest',  name:'Harvest rush',      what:'Flowers, fruit and fish have to be in a shop tomorrow.', pax:  0, cargo: .36, km:380, w: 9 },
  { id:'relief',   name:'Relief airlift',    what:'Aid agencies are chartering everything with a hold.',   pax: .10, cargo: .48, km:440, w: 5 },
  { id:'holiday',  name:'Holiday season',    what:'Half the region is going somewhere warm.',              pax: .22, cargo: .04, km:480, w: 8 },
  { id:'summit',   name:'State summit',      what:'Delegations, press and security, all at short notice.', pax: .38, cargo:-.05, km:240, w: 5 },
  { id:'strike',   name:'Ground crew strike', what:'Half the stands are closed and nobody wants to turn round here.', pax:-.24, cargo:-.20, km:220, w: 6 },
  { id:'fog',      name:'Fog',               what:'Low visibility, slots slip and passengers rebook.',     pax:-.18, cargo:-.12, km:300, w: 7 },
  { id:'works',    name:'Runway works',      what:'One runway is dug up, so fewer movements get in.',      pax:-.28, cargo:-.26, km:160, w: 4 }
];
const EVENT_BY_ID = {}; EVENTS.forEach(function(e){ EVENT_BY_ID[e.id] = e; });

/* ---- what kind of airline yours is ----
   One choice, free the first time and chargeable after that, that makes a
   run play differently: the same board pays you a different amount from the
   way the airline next door reads it. No building, no level, no unlock —
   only a trade. fx keys: pax, cargo, short (under SHORT_KM), long (from
   LONG_KM), rush (jobs posted at 45% more), all, xp.
   Mirrored in 0019_world_events_and_focus.sql. */
const FOCUS_GATE = 5;                      // level you may choose one from
const FOCUS_FEE = 25000;                   // times level squared, to change later
const SHORT_KM = 700, LONG_KM = 1800;
const FOCUSES = [
  { id:'regional', name:'Regional network', blurb:'Many short legs, flown well. Feeder work and commuter traffic pay for themselves; nobody asks you to cross an ocean.',
    fx:{ short: .16, long:-.12 } },
  { id:'freight',  name:'Freight division', blurb:'Holds before seats. Shippers know your name, travel agents do not.',
    fx:{ cargo: .17, pax:-.07 } },
  { id:'longhaul', name:'Long haul',        blurb:'Thin, long routes other carriers will not keep open. The short stuff is beneath your cost base.',
    fx:{ long: .22, short:-.14 } },
  { id:'charter',  name:'Charter and tours', blurb:'A phone that rings at midnight. Rush jobs are your bread; scheduled freight is somebody else\u2019s.',
    fx:{ rush: .38, cargo:-.10 } },
  { id:'academy',  name:'Training airline',  blurb:'Every flight is a lesson. You learn faster than anyone and charge a little less for the privilege.',
    fx:{ xp: .13, all:-.05 } }
];
const FOCUS_BY_ID = {}; FOCUSES.forEach(function(f){ FOCUS_BY_ID[f.id] = f; });

/* Computer airlines: they fill the world while there are few players. Online,
   one leaves for every active player, from the end of this list, until
   NPC_MIN are left; so the first twelve are spread over the world.
   Mirrored in 0012_computer_airlines.sql. */
const NPC_MIN = 12;
const NPCS = [
  ['Tulpen Air','AMS'], ['Harborline','JFK'], ['Azulejo Air','LIS'], ['Kirin Wings','KIX'],
  ['Savanna Hopper','NBO'], ['Pampero Air','EZE'], ['Dune Falcon','DXB'], ['Monsoon Lines','BOM'],
  ['Wattle Air','SYD'], ['Polder & Peak','ZRH'], ['Lagoon Express','SIN'], ['Nordlys Fly','OSL'],
  ['Rivet Air','MAN'], ['Cactus Jet','PHX'], ['Paprika Air','BUD'], ['Little Comet','BER'],
  ['Baobab Air','DSS'], ['Maple Hop','YYZ'], ['Tramontana','BCN'], ['Jade Heron','HKG'],
  ['Copper Kite','SCL'], ['Bosphorus Blue','IST'], ['Kiwi Parcel','AKL'], ['Amber Coast Air','GDN'],
  ['Olive Branch Air','ATH'], ['Mile High Freight','DEN'], ['Breizh Wings','NTE'], ['Saffron Sky','DEL'],
  ['Samba Cargo','GRU'], ['Lighthouse Air','EDI'], ['Table Bay Air','CPT'], ['Rotor & Sons','DUS'],
  ['Gulf Pearl Air','DOH'], ['Pierogi Jet','KRK'], ['Bayou Air','MSY'], ['Cherry Blossom Air','HND'],
  ['Vesuvio Voli','NAP'], ['Geyser Air','KEF'], ['Mangrove Air','BKK'], ['Alpenglow','INN'],
  ['Atlas Runner','CMN'], ['Lone Pine Air','SEA'], ['Danube Dash','VIE'], ['Cenote Air','CUN'],
  ['Baltic Post','RIX'], ['Outback Parcel','PER'], ['Petit Nuage','LYS'], ['Han River Air','ICN'],
  ['Emerald Post','DUB'], ['Mariachi Jet','MEX'], ['Sauna Air','HEL'], ['Rift Valley Cargo','ADD'],
  ['Carpathian Air','CLJ'], ['Condor & Co','BOG'], ['Adriatica Jet','SPU'], ['Lucky Panda Air','CTU'],
  ['Brunel Air','BHX'], ['Sunset Strip Air','LAX'], ['Smorrebrod Air','CPH'], ['Zeppelin Freight','HAM']
];

/* Name parts for computer-run carriers. */
const CARRIER_A = ['Nord','Mer','Alta','Vela','Cir','Bal','Hal','Sor','Tram','Kest','Lind','Oriel','Pel','Varn','Astra','Juno','Corv','Dal','Fen','Ryk','Sval','Tyr','Mistral','Civet','Hálo','Brann','Skov','Ulven','Granit','Perla'];
const CARRIER_B = ['kap','idian','via','mar','rus','tic','cyon','en','ontana','rel','en','le','ican','er','l','o','id','mar','wick','ka','bard','os','','','','','','','',''];
const CARRIER_C = ['Air','Airways','Air Cargo','Aviation','Jet','Air Service','Air Charter','Airlines','Air Freight','Wings'];

/* ---------------------------------------------------------------------
   Personnel. Pilots and cabin crew are assigned to an aircraft, mechanics
   work in your hangar. They are people, not multipliers: this first pass
   gives them names, experience and training, and changes no fare, cost,
   flight time or XP anywhere in the game. Bonuses are a later pass, and
   the budget for them is in docs/PERSONNEL.md.

   Salaries, recruitment fees and rest rules are deliberately absent: an
   airline should never come back from a night away to find it in debt.
   Mirrored in 0018_personnel.sql. */
const CREW_GATE = 3;                     // level you can start recruiting
const CREW_ROLES = [
  { id:'pilot', name:'Pilot',      many:'Pilots',      where:'aircraft', what:'Flies the aircraft they are assigned to.' },
  { id:'cabin', name:'Cabin crew', many:'Cabin crew',  where:'aircraft', what:'Looks after the passengers on board.' },
  { id:'mech',  name:'Mechanic',   many:'Mechanics',   where:'hangar',   what:'Keeps the whole fleet airworthy from your hangar.' }
];
const CREW_BY_ROLE = {}; CREW_ROLES.forEach(function (r) { CREW_BY_ROLE[r.id] = r; });
/* Experience for one star, two stars, and so on. A short hop is worth
   around 30, so the top of the ladder is a career, not an afternoon. */
const CREW_STARS = [0, 180, 600, 1500, 3200];
/* What each star is called. The rank is the star, said out loud: it is
   derived, never stored, and carries no authority of its own. */
const CREW_RANKS = {
  pilot: ['First officer', 'Senior first officer', 'Captain', 'Senior captain', 'Training captain'],
  cabin: ['Cabin crew', 'Senior cabin crew', 'Purser', 'Senior purser', 'Cabin service manager'],
  mech:  ['Mechanic', 'Technician', 'Senior technician', 'Licensed engineer', 'Chief engineer']
};
/* Courses. hours are game hours, so an hour of training is a minute of
   yours, and it finishes whether or not the page is open. Each person may
   take each course once: money buys a head start, never a career. */
const CREW_COURSES = [
  { id:'refresh', hours:6,  cost:4000,  xp:140,  star:1,
    names:{ pilot:'Simulator refresher', cabin:'Service refresher', mech:'Toolroom refresher' },
    blurb:'A few days going back over the basics.' },
  { id:'rating',  hours:20, cost:18000, xp:460,  star:2,
    names:{ pilot:'Type rating', cabin:'Purser course', mech:'Avionics course' },
    blurb:'A full course, and a line in their licence.' },
  { id:'command', hours:48, cost:65000, xp:1150, star:3,
    names:{ pilot:'Command course', cabin:'Cabin manager course', mech:'Chief engineer course' },
    blurb:'The long one. Only for seniors.' }
];
const CREW_COURSE_BY_ID = {}; CREW_COURSES.forEach(function (c) { CREW_COURSE_BY_ID[c.id] = c; });
/* Six people look for work at your airport in every window, and a new six
   arrive when it rolls over. 12 game-hours, so twelve real minutes. */
const CREW_WINDOW_H = 12, CREW_POOL = 6;
const CREW_FIRST = [
  'Lena','Tomas','Ines','Mikko','Sanne','Bram','Nadia','Otto','Clara','Yusuf','Hanne','Pieter',
  'Elif','Johan','Maja','Ravi','Sofie','Lars','Amara','Niels','Greta','Milan','Aisha','Stefan',
  'Rosa','Kasper','Noor','Viktor','Edda','Joaquin','Fenna','Dmitri','Keiko','Samir','Thandi','Mateo',
  'Anouk','Hiro','Priya','Luka','Zara','Emeka','Camila','Jonas','Mei','Andrés','Freya','Omar'
];
const CREW_LAST = [
  'Hartog','Vermeer','Lindqvist','Okonkwo','Bakker','Ferreira','Novak','Laurens','Haddad','Mertens',
  'Sorokin','Delacroix','Visser','Kowalski','Rinaldi','Nyman','Abebe','Castellano','Dahl','Petrov',
  'Moreau','Jansen','Varga','Oosten','Leclerc','Weiss','Serrano','Tamm','Boateng','Rijkaard',
  'Halvorsen','Marchetti','Nakamura','Costa','Mwangi','Adeyemi','Kaur','Tanaka','Silva','Okafor',
  'Berg','Duarte','Fontaine','Iversen','Mahmoud','Reyes','Svensson','Lindholm'
];
/* Where somebody comes from and what they did before. Both are read off
   their name, so they cost nothing to store and never need the server to
   agree about them. Flavour only; no rule anywhere reads these. */
const CREW_PAST = {
  pilot: ['Flew mail runs in the far north.', 'Came up through a flying club.', 'Spent six years on freighters.',
          'Trained on floatplanes.', 'Taught cadets before this.', 'Grew up at the end of a runway.',
          'Back in the air after a decade away.', 'Knows every short strip in the region.'],
  cabin: ['Speaks four languages.', 'Came over from the cruise ships.', 'Worked long-haul premium cabins.',
          'Trained as a nurse first.', 'Has flown with three carriers.', 'The calmest person in a diversion.',
          'Keeps the galley like a kitchen.', 'Learned the job on holiday charters.'],
  mech:  ['Turboprop specialist.', 'Years of it on avionics.', 'Rebuilds a warbird at weekends.',
          'Came from a heavy maintenance base.', 'Can hear a bad bearing.', 'Keeps a hand-written logbook.',
          'Trained in the air force.', 'Never signs anything off in a hurry.']
};
