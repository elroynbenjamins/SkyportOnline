-- =====================================================================
-- 0008_whole_world.sql — every continent, and jobs that start where they
-- are posted.
--
-- Replaces the offer generator from 0002, accept_slot from 0003 and the
-- board from 0006. Run it on new and existing databases alike, BEFORE
-- publishing the matching client: the client before it keeps working
-- against this, but the new one needs it. Airlines, fleets and flights
-- are untouched. Safe to run twice.
-- =====================================================================

-- ---------- airports on every continent; appended, so idx is stable ----------
insert into aerovia.airports (code, city, cc, lat, lon, weight, idx) values
  ('LHR', 'London', 'UK', 51.47, -0.45, 10, 0),
  ('CDG', 'Paris', 'FR', 49.01, 2.55, 10, 1),
  ('AMS', 'Amsterdam', 'NL', 52.31, 4.76, 9, 2),
  ('FRA', 'Frankfurt', 'DE', 50.04, 8.56, 9, 3),
  ('MAD', 'Madrid', 'ES', 40.47, -3.56, 8, 4),
  ('BCN', 'Barcelona', 'ES', 41.3, 2.08, 8, 5),
  ('FCO', 'Rome', 'IT', 41.8, 12.25, 8, 6),
  ('MXP', 'Milan', 'IT', 45.63, 8.72, 8, 7),
  ('MUC', 'Munich', 'DE', 48.35, 11.79, 8, 8),
  ('BER', 'Berlin', 'DE', 52.36, 13.5, 8, 9),
  ('VIE', 'Vienna', 'AT', 48.11, 16.57, 7, 10),
  ('ZRH', 'Zurich', 'CH', 47.46, 8.55, 7, 11),
  ('CPH', 'Copenhagen', 'DK', 55.62, 12.65, 7, 12),
  ('ARN', 'Stockholm', 'SE', 59.65, 17.92, 7, 13),
  ('OSL', 'Oslo', 'NO', 60.19, 11.1, 6, 14),
  ('HEL', 'Helsinki', 'FI', 60.32, 24.96, 6, 15),
  ('DUB', 'Dublin', 'IE', 53.42, -6.27, 6, 16),
  ('LIS', 'Lisbon', 'PT', 38.77, -9.13, 6, 17),
  ('ATH', 'Athens', 'GR', 37.94, 23.95, 6, 18),
  ('IST', 'Istanbul', 'TR', 41.26, 28.74, 9, 19),
  ('WAW', 'Warsaw', 'PL', 52.17, 20.97, 7, 20),
  ('PRG', 'Prague', 'CZ', 50.1, 14.26, 6, 21),
  ('BUD', 'Budapest', 'HU', 47.44, 19.26, 6, 22),
  ('OTP', 'Bucharest', 'RO', 44.57, 26.08, 6, 23),
  ('KBP', 'Kyiv', 'UA', 50.34, 30.89, 6, 24),
  ('SVO', 'Moscow', 'RU', 55.97, 37.41, 9, 25),
  ('LED', 'St Petersburg', 'RU', 59.8, 30.26, 7, 26),
  ('RIX', 'Riga', 'LV', 56.92, 23.97, 5, 27),
  ('VNO', 'Vilnius', 'LT', 54.63, 25.29, 4, 28),
  ('TLL', 'Tallinn', 'EE', 59.41, 24.83, 4, 29),
  ('GOT', 'Gothenburg', 'SE', 57.66, 12.29, 4, 30),
  ('HAM', 'Hamburg', 'DE', 53.63, 9.99, 6, 31),
  ('DUS', 'Dusseldorf', 'DE', 51.28, 6.76, 6, 32),
  ('CGN', 'Cologne', 'DE', 50.87, 7.14, 5, 33),
  ('STR', 'Stuttgart', 'DE', 48.69, 9.22, 5, 34),
  ('BRU', 'Brussels', 'BE', 50.9, 4.48, 6, 35),
  ('LUX', 'Luxembourg', 'LU', 49.62, 6.21, 3, 36),
  ('GVA', 'Geneva', 'CH', 46.24, 6.11, 5, 37),
  ('LYS', 'Lyon', 'FR', 45.72, 5.08, 5, 38),
  ('MRS', 'Marseille', 'FR', 43.44, 5.21, 5, 39),
  ('TLS', 'Toulouse', 'FR', 43.63, 1.37, 4, 40),
  ('NTE', 'Nantes', 'FR', 47.15, -1.61, 4, 41),
  ('BOD', 'Bordeaux', 'FR', 44.83, -0.72, 4, 42),
  ('MAN', 'Manchester', 'UK', 53.36, -2.27, 6, 43),
  ('EDI', 'Edinburgh', 'UK', 55.95, -3.37, 5, 44),
  ('BHX', 'Birmingham', 'UK', 52.45, -1.75, 5, 45),
  ('GLA', 'Glasgow', 'UK', 55.87, -4.43, 4, 46),
  ('KEF', 'Reykjavik', 'IS', 63.98, -22.6, 3, 47),
  ('OPO', 'Porto', 'PT', 41.25, -8.68, 4, 48),
  ('AGP', 'Malaga', 'ES', 36.68, -4.5, 5, 49),
  ('VLC', 'Valencia', 'ES', 39.49, -0.48, 4, 50),
  ('PMI', 'Palma', 'ES', 39.55, 2.74, 5, 51),
  ('NAP', 'Naples', 'IT', 40.88, 14.29, 5, 52),
  ('VCE', 'Venice', 'IT', 45.5, 12.35, 5, 53),
  ('TRN', 'Turin', 'IT', 45.2, 7.65, 4, 54),
  ('BLQ', 'Bologna', 'IT', 44.53, 11.3, 4, 55),
  ('SOF', 'Sofia', 'BG', 42.69, 23.41, 4, 56),
  ('BEG', 'Belgrade', 'RS', 44.82, 20.31, 4, 57),
  ('ZAG', 'Zagreb', 'HR', 45.74, 16.07, 4, 58),
  ('LJU', 'Ljubljana', 'SI', 46.22, 14.46, 3, 59),
  ('SKG', 'Thessaloniki', 'GR', 40.52, 22.97, 4, 60),
  ('KRK', 'Krakow', 'PL', 50.08, 19.8, 5, 61),
  ('GDN', 'Gdansk', 'PL', 54.38, 18.47, 4, 62),
  ('WRO', 'Wroclaw', 'PL', 51.1, 16.89, 4, 63),
  ('MSQ', 'Minsk', 'BY', 53.88, 28.03, 5, 64),
  ('ODS', 'Odesa', 'UA', 46.43, 30.68, 4, 65),
  ('ESB', 'Ankara', 'TR', 40.13, 32.99, 6, 66),
  ('ADB', 'Izmir', 'TR', 38.29, 27.16, 5, 67),
  ('NCE', 'Nice', 'FR', 43.66, 7.22, 4, 68),
  ('ALC', 'Alicante', 'ES', 38.28, -0.56, 4, 69),
  ('SVQ', 'Seville', 'ES', 37.42, -5.89, 4, 70),
  ('BIO', 'Bilbao', 'ES', 43.3, -2.91, 3, 71),
  ('BRE', 'Bremen', 'DE', 53.05, 8.79, 3, 72),
  ('HAJ', 'Hannover', 'DE', 52.46, 9.69, 4, 73),
  ('LEJ', 'Leipzig', 'DE', 51.42, 12.24, 4, 74),
  ('NUE', 'Nuremberg', 'DE', 49.5, 11.08, 3, 75),
  ('SZG', 'Salzburg', 'AT', 47.79, 13, 3, 76),
  ('INN', 'Innsbruck', 'AT', 47.26, 11.34, 3, 77),
  ('BSL', 'Basel', 'CH', 47.59, 7.53, 4, 78),
  ('AAL', 'Aalborg', 'DK', 57.09, 9.85, 3, 79),
  ('AAR', 'Aarhus', 'DK', 56.31, 10.62, 3, 80),
  ('TRD', 'Trondheim', 'NO', 63.46, 10.92, 3, 81),
  ('BGO', 'Bergen', 'NO', 60.29, 5.22, 3, 82),
  ('SVG', 'Stavanger', 'NO', 58.88, 5.63, 3, 83),
  ('TMP', 'Tampere', 'FI', 61.41, 23.6, 3, 84),
  ('TKU', 'Turku', 'FI', 60.51, 22.27, 3, 85),
  ('CLJ', 'Cluj', 'RO', 46.78, 23.69, 3, 86),
  ('TSR', 'Timisoara', 'RO', 45.81, 21.34, 3, 87),
  ('IAS', 'Iasi', 'RO', 47.18, 27.62, 3, 88),
  ('VAR', 'Varna', 'BG', 43.23, 27.83, 3, 89),
  ('SPU', 'Split', 'HR', 43.54, 16.3, 3, 90),
  ('DBV', 'Dubrovnik', 'HR', 42.56, 18.27, 3, 91),
  ('TIA', 'Tirana', 'AL', 41.41, 19.72, 3, 92),
  ('SKP', 'Skopje', 'MK', 41.96, 21.62, 3, 93),
  ('SJJ', 'Sarajevo', 'BA', 43.82, 18.33, 3, 94),
  ('PRN', 'Pristina', 'XK', 42.57, 21.04, 3, 95),
  ('CTA', 'Catania', 'IT', 37.47, 15.07, 4, 96),
  ('PMO', 'Palermo', 'IT', 38.18, 13.09, 4, 97),
  ('CAG', 'Cagliari', 'IT', 39.25, 9.06, 3, 98),
  ('FAO', 'Faro', 'PT', 37.01, -7.97, 3, 99),
  ('MLA', 'Malta', 'MT', 35.86, 14.48, 3, 100),
  ('BTS', 'Bratislava', 'SK', 48.17, 17.21, 3, 101),
  ('KSC', 'Kosice', 'SK', 48.66, 21.24, 2, 102),
  ('LPL', 'Liverpool', 'UK', 53.33, -2.85, 3, 103),
  ('NCL', 'Newcastle', 'UK', 55.04, -1.69, 3, 104),
  ('BFS', 'Belfast', 'UK', 54.66, -6.22, 3, 105),
  ('ORK', 'Cork', 'IE', 51.84, -8.49, 3, 106),
  ('SNN', 'Shannon', 'IE', 52.7, -8.92, 2, 107),
  ('ATL', 'Atlanta', 'US', 33.64, -84.43, 9, 108),
  ('JFK', 'New York', 'US', 40.64, -73.78, 10, 109),
  ('LAX', 'Los Angeles', 'US', 33.94, -118.41, 10, 110),
  ('ORD', 'Chicago', 'US', 41.98, -87.9, 9, 111),
  ('DFW', 'Dallas', 'US', 32.9, -97.04, 8, 112),
  ('DEN', 'Denver', 'US', 39.86, -104.67, 7, 113),
  ('SFO', 'San Francisco', 'US', 37.62, -122.38, 8, 114),
  ('SEA', 'Seattle', 'US', 47.45, -122.31, 7, 115),
  ('MIA', 'Miami', 'US', 25.79, -80.29, 8, 116),
  ('BOS', 'Boston', 'US', 42.36, -71.01, 7, 117),
  ('IAD', 'Washington', 'US', 38.94, -77.46, 7, 118),
  ('PHL', 'Philadelphia', 'US', 39.87, -75.24, 5, 119),
  ('DTW', 'Detroit', 'US', 42.21, -83.35, 5, 120),
  ('MSP', 'Minneapolis', 'US', 44.88, -93.22, 5, 121),
  ('IAH', 'Houston', 'US', 29.98, -95.34, 7, 122),
  ('PHX', 'Phoenix', 'US', 33.43, -112.01, 6, 123),
  ('LAS', 'Las Vegas', 'US', 36.08, -115.15, 6, 124),
  ('MCO', 'Orlando', 'US', 28.43, -81.31, 6, 125),
  ('CLT', 'Charlotte', 'US', 35.21, -80.94, 5, 126),
  ('BNA', 'Nashville', 'US', 36.12, -86.68, 4, 127),
  ('MSY', 'New Orleans', 'US', 29.99, -90.26, 4, 128),
  ('PDX', 'Portland', 'US', 45.59, -122.6, 4, 129),
  ('SLC', 'Salt Lake City', 'US', 40.79, -111.98, 4, 130),
  ('MCI', 'Kansas City', 'US', 39.3, -94.71, 3, 131),
  ('ANC', 'Anchorage', 'US', 61.17, -149.99, 4, 132),
  ('HNL', 'Honolulu', 'US', 21.32, -157.92, 5, 133),
  ('YYZ', 'Toronto', 'CA', 43.68, -79.63, 8, 134),
  ('YUL', 'Montreal', 'CA', 45.47, -73.74, 6, 135),
  ('YVR', 'Vancouver', 'CA', 49.19, -123.18, 6, 136),
  ('YYC', 'Calgary', 'CA', 51.11, -114.02, 4, 137),
  ('YOW', 'Ottawa', 'CA', 45.32, -75.67, 3, 138),
  ('YWG', 'Winnipeg', 'CA', 49.91, -97.24, 3, 139),
  ('YHZ', 'Halifax', 'CA', 44.88, -63.51, 3, 140),
  ('MEX', 'Mexico City', 'MX', 19.44, -99.07, 9, 141),
  ('GDL', 'Guadalajara', 'MX', 20.52, -103.31, 5, 142),
  ('MTY', 'Monterrey', 'MX', 25.78, -100.11, 4, 143),
  ('CUN', 'Cancun', 'MX', 21.04, -86.87, 5, 144),
  ('GUA', 'Guatemala City', 'GT', 14.58, -90.53, 3, 145),
  ('SJO', 'San Jose', 'CR', 9.99, -84.21, 3, 146),
  ('PTY', 'Panama City', 'PA', 9.07, -79.38, 5, 147),
  ('HAV', 'Havana', 'CU', 22.99, -82.41, 4, 148),
  ('SDQ', 'Santo Domingo', 'DO', 18.43, -69.67, 4, 149),
  ('SJU', 'San Juan', 'PR', 18.44, -66, 4, 150),
  ('KIN', 'Kingston', 'JM', 17.94, -76.79, 3, 151),
  ('CUR', 'Willemstad', 'CW', 12.19, -68.96, 2, 152),
  ('PBM', 'Paramaribo', 'SR', 5.45, -55.19, 2, 153),
  ('BOG', 'Bogota', 'CO', 4.7, -74.15, 7, 154),
  ('MDE', 'Medellin', 'CO', 6.16, -75.42, 4, 155),
  ('CCS', 'Caracas', 'VE', 10.6, -66.99, 4, 156),
  ('UIO', 'Quito', 'EC', -0.13, -78.36, 4, 157),
  ('GYE', 'Guayaquil', 'EC', -2.16, -79.88, 3, 158),
  ('LIM', 'Lima', 'PE', -12.02, -77.11, 6, 159),
  ('CUZ', 'Cusco', 'PE', -13.54, -71.94, 3, 160),
  ('VVI', 'Santa Cruz', 'BO', -17.64, -63.14, 3, 161),
  ('SCL', 'Santiago', 'CL', -33.39, -70.79, 6, 162),
  ('EZE', 'Buenos Aires', 'AR', -34.82, -58.54, 7, 163),
  ('COR', 'Cordoba', 'AR', -31.32, -64.21, 3, 164),
  ('MVD', 'Montevideo', 'UY', -34.84, -56.03, 3, 165),
  ('ASU', 'Asuncion', 'PY', -25.24, -57.52, 3, 166),
  ('GRU', 'Sao Paulo', 'BR', -23.43, -46.47, 9, 167),
  ('GIG', 'Rio de Janeiro', 'BR', -22.81, -43.25, 7, 168),
  ('BSB', 'Brasilia', 'BR', -15.87, -47.92, 5, 169),
  ('SSA', 'Salvador', 'BR', -12.91, -38.32, 4, 170),
  ('REC', 'Recife', 'BR', -8.13, -34.92, 4, 171),
  ('MAO', 'Manaus', 'BR', -3.04, -60.05, 3, 172),
  ('POA', 'Porto Alegre', 'BR', -29.99, -51.17, 4, 173),
  ('CMN', 'Casablanca', 'MA', 33.37, -7.59, 5, 174),
  ('RAK', 'Marrakesh', 'MA', 31.61, -8.04, 4, 175),
  ('ALG', 'Algiers', 'DZ', 36.69, 3.22, 5, 176),
  ('TUN', 'Tunis', 'TN', 36.85, 10.23, 4, 177),
  ('CAI', 'Cairo', 'EG', 30.12, 31.41, 8, 178),
  ('LPA', 'Las Palmas', 'ES', 27.93, -15.39, 4, 179),
  ('DSS', 'Dakar', 'SN', 14.67, -17.07, 4, 180),
  ('ACC', 'Accra', 'GH', 5.61, -0.17, 4, 181),
  ('ABJ', 'Abidjan', 'CI', 5.26, -3.93, 4, 182),
  ('LOS', 'Lagos', 'NG', 6.58, 3.32, 7, 183),
  ('ABV', 'Abuja', 'NG', 9.01, 7.26, 4, 184),
  ('ADD', 'Addis Ababa', 'ET', 8.98, 38.8, 6, 185),
  ('NBO', 'Nairobi', 'KE', -1.32, 36.93, 6, 186),
  ('EBB', 'Entebbe', 'UG', 0.04, 32.44, 3, 187),
  ('KGL', 'Kigali', 'RW', -1.97, 30.14, 3, 188),
  ('DAR', 'Dar es Salaam', 'TZ', -6.88, 39.2, 4, 189),
  ('FIH', 'Kinshasa', 'CD', -4.39, 15.44, 5, 190),
  ('LAD', 'Luanda', 'AO', -8.86, 13.23, 4, 191),
  ('LUN', 'Lusaka', 'ZM', -15.33, 28.45, 3, 192),
  ('HRE', 'Harare', 'ZW', -17.93, 31.09, 3, 193),
  ('JNB', 'Johannesburg', 'ZA', -26.13, 28.24, 8, 194),
  ('CPT', 'Cape Town', 'ZA', -33.97, 18.6, 6, 195),
  ('DUR', 'Durban', 'ZA', -29.61, 31.12, 4, 196),
  ('WDH', 'Windhoek', 'NA', -22.48, 17.47, 2, 197),
  ('TNR', 'Antananarivo', 'MG', -18.8, 47.48, 3, 198),
  ('MRU', 'Mauritius', 'MU', -20.43, 57.68, 3, 199),
  ('TLV', 'Tel Aviv', 'IL', 32.01, 34.89, 6, 200),
  ('AMM', 'Amman', 'JO', 31.72, 35.99, 4, 201),
  ('BEY', 'Beirut', 'LB', 33.82, 35.49, 4, 202),
  ('LCA', 'Larnaca', 'CY', 34.88, 33.62, 3, 203),
  ('AYT', 'Antalya', 'TR', 36.9, 30.79, 5, 204),
  ('BGW', 'Baghdad', 'IQ', 33.26, 44.23, 4, 205),
  ('IKA', 'Tehran', 'IR', 35.42, 51.15, 7, 206),
  ('TBS', 'Tbilisi', 'GE', 41.67, 44.95, 4, 207),
  ('EVN', 'Yerevan', 'AM', 40.15, 44.4, 3, 208),
  ('GYD', 'Baku', 'AZ', 40.47, 50.05, 4, 209),
  ('DXB', 'Dubai', 'AE', 25.25, 55.36, 10, 210),
  ('AUH', 'Abu Dhabi', 'AE', 24.43, 54.65, 6, 211),
  ('DOH', 'Doha', 'QA', 25.27, 51.61, 7, 212),
  ('KWI', 'Kuwait City', 'KW', 29.23, 47.97, 4, 213),
  ('RUH', 'Riyadh', 'SA', 24.96, 46.7, 6, 214),
  ('JED', 'Jeddah', 'SA', 21.68, 39.16, 6, 215),
  ('MCT', 'Muscat', 'OM', 23.59, 58.28, 4, 216),
  ('ALA', 'Almaty', 'KZ', 43.35, 77.04, 4, 217),
  ('NQZ', 'Astana', 'KZ', 51.02, 71.47, 3, 218),
  ('TAS', 'Tashkent', 'UZ', 41.26, 69.28, 4, 219),
  ('SVX', 'Yekaterinburg', 'RU', 56.74, 60.8, 4, 220),
  ('OVB', 'Novosibirsk', 'RU', 55.01, 82.65, 4, 221),
  ('VVO', 'Vladivostok', 'RU', 43.4, 132.15, 3, 222),
  ('KHI', 'Karachi', 'PK', 24.91, 67.16, 7, 223),
  ('LHE', 'Lahore', 'PK', 31.52, 74.4, 5, 224),
  ('ISB', 'Islamabad', 'PK', 33.55, 72.83, 4, 225),
  ('DEL', 'Delhi', 'IN', 28.56, 77.1, 10, 226),
  ('BOM', 'Mumbai', 'IN', 19.09, 72.87, 9, 227),
  ('BLR', 'Bengaluru', 'IN', 13.2, 77.71, 7, 228),
  ('MAA', 'Chennai', 'IN', 12.99, 80.17, 6, 229),
  ('HYD', 'Hyderabad', 'IN', 17.24, 78.43, 6, 230),
  ('CCU', 'Kolkata', 'IN', 22.65, 88.45, 6, 231),
  ('CMB', 'Colombo', 'LK', 7.18, 79.88, 4, 232),
  ('KTM', 'Kathmandu', 'NP', 27.7, 85.36, 3, 233),
  ('DAC', 'Dhaka', 'BD', 23.84, 90.4, 6, 234),
  ('MLE', 'Male', 'MV', 4.19, 73.53, 2, 235),
  ('PEK', 'Beijing', 'CN', 40.08, 116.58, 10, 236),
  ('PVG', 'Shanghai', 'CN', 31.14, 121.81, 10, 237),
  ('CAN', 'Guangzhou', 'CN', 23.39, 113.3, 9, 238),
  ('CTU', 'Chengdu', 'CN', 30.58, 103.95, 7, 239),
  ('XIY', 'Xi''an', 'CN', 34.45, 108.75, 5, 240),
  ('WUH', 'Wuhan', 'CN', 30.78, 114.21, 5, 241),
  ('KMG', 'Kunming', 'CN', 25.1, 102.93, 5, 242),
  ('URC', 'Urumqi', 'CN', 43.91, 87.47, 3, 243),
  ('HKG', 'Hong Kong', 'HK', 22.31, 113.91, 9, 244),
  ('TPE', 'Taipei', 'TW', 25.08, 121.23, 7, 245),
  ('ICN', 'Seoul', 'KR', 37.46, 126.44, 9, 246),
  ('PUS', 'Busan', 'KR', 35.18, 128.94, 5, 247),
  ('HND', 'Tokyo', 'JP', 35.55, 139.78, 10, 248),
  ('KIX', 'Osaka', 'JP', 34.43, 135.24, 8, 249),
  ('FUK', 'Fukuoka', 'JP', 33.59, 130.45, 5, 250),
  ('CTS', 'Sapporo', 'JP', 42.78, 141.69, 5, 251),
  ('OKA', 'Okinawa', 'JP', 26.2, 127.65, 3, 252),
  ('NGO', 'Nagoya', 'JP', 34.86, 136.81, 5, 253),
  ('UBN', 'Ulaanbaatar', 'MN', 47.65, 106.82, 2, 254),
  ('BKK', 'Bangkok', 'TH', 13.69, 100.75, 9, 255),
  ('HKT', 'Phuket', 'TH', 8.11, 98.32, 4, 256),
  ('CNX', 'Chiang Mai', 'TH', 18.77, 98.96, 3, 257),
  ('SGN', 'Ho Chi Minh City', 'VN', 10.82, 106.65, 7, 258),
  ('HAN', 'Hanoi', 'VN', 21.22, 105.81, 6, 259),
  ('DAD', 'Da Nang', 'VN', 16.04, 108.2, 3, 260),
  ('PNH', 'Phnom Penh', 'KH', 11.55, 104.84, 3, 261),
  ('VTE', 'Vientiane', 'LA', 17.99, 102.56, 2, 262),
  ('RGN', 'Yangon', 'MM', 16.91, 96.13, 4, 263),
  ('KUL', 'Kuala Lumpur', 'MY', 2.75, 101.71, 7, 264),
  ('PEN', 'Penang', 'MY', 5.3, 100.28, 3, 265),
  ('BKI', 'Kota Kinabalu', 'MY', 5.94, 116.05, 3, 266),
  ('SIN', 'Singapore', 'SG', 1.36, 103.99, 9, 267),
  ('CGK', 'Jakarta', 'ID', -6.13, 106.66, 9, 268),
  ('DPS', 'Bali', 'ID', -8.75, 115.17, 5, 269),
  ('SUB', 'Surabaya', 'ID', -7.38, 112.79, 4, 270),
  ('UPG', 'Makassar', 'ID', -5.06, 119.55, 3, 271),
  ('MNL', 'Manila', 'PH', 14.51, 121.02, 8, 272),
  ('CEB', 'Cebu', 'PH', 10.31, 123.98, 4, 273),
  ('SYD', 'Sydney', 'AU', -33.95, 151.18, 8, 274),
  ('MEL', 'Melbourne', 'AU', -37.67, 144.84, 7, 275),
  ('BNE', 'Brisbane', 'AU', -27.38, 153.12, 5, 276),
  ('PER', 'Perth', 'AU', -31.94, 115.97, 5, 277),
  ('ADL', 'Adelaide', 'AU', -34.95, 138.53, 4, 278),
  ('CNS', 'Cairns', 'AU', -16.89, 145.76, 3, 279),
  ('DRW', 'Darwin', 'AU', -12.41, 130.88, 3, 280),
  ('CBR', 'Canberra', 'AU', -35.31, 149.19, 3, 281),
  ('HBA', 'Hobart', 'AU', -42.84, 147.51, 2, 282),
  ('AKL', 'Auckland', 'NZ', -37.01, 174.79, 5, 283),
  ('WLG', 'Wellington', 'NZ', -41.33, 174.81, 3, 284),
  ('CHC', 'Christchurch', 'NZ', -43.49, 172.53, 3, 285),
  ('NAN', 'Nadi', 'FJ', -17.76, 177.44, 2, 286),
  ('POM', 'Port Moresby', 'PG', -9.44, 147.22, 2, 287),
  ('PPT', 'Papeete', 'PF', -17.55, -149.61, 2, 288)
on conflict (code) do update set city = excluded.city, lat = excluded.lat,
  lon = excluded.lon, weight = excluded.weight, idx = excluded.idx;

-- the starting aircraft reaches further, so the far-flung cities work
update aerovia.aircraft_types set range_km = 1400 where id = 'do228';

-- ---------- constants, mirrored in src/sim.js ----------
create or replace function aerovia.offers_per_airport() returns int
  language sql immutable parallel safe as $$ select 10 $$;
create or replace function aerovia.min_hop_km() returns int
  language sql immutable parallel safe as $$ select 120 $$;
create or replace function aerovia.max_ferry_km() returns int
  language sql immutable parallel safe as $$ select 500 $$;
create or replace function aerovia.first_range_km() returns int
  language sql immutable parallel safe as $$ select 1400 $$;

-- ---------- the nearest 60 airports worth flying to, from each one ----------
-- Worked out once here. The board is asked for every few seconds and would
-- otherwise sort every airport by distance for every job on it.
create table if not exists aerovia.near (
  from_code text not null references aerovia.airports(code),
  rank      int  not null,
  to_code   text not null references aerovia.airports(code),
  km        double precision not null,
  primary key (from_code, rank)
);
alter table aerovia.near enable row level security;
delete from aerovia.near;
insert into aerovia.near (from_code, rank, to_code, km)
select from_code, rank, to_code, km from (
  select a.code as from_code, b.code as to_code, d.km,
         (row_number() over (partition by a.code order by d.km, b.idx) - 1)::int as rank
    from aerovia.airports a
    join aerovia.airports b on b.code <> a.code
    cross join lateral (select aerovia.gc_km(a.lat, a.lon, b.lat, b.lon) as km) d
   where d.km >= aerovia.min_hop_km()
) x where rank < 60;

-- ---------- the empty leg to a pick-up ----------
alter table aerovia.flights add column if not exists ferry_from text references aerovia.airports(code);
alter table aerovia.flights add column if not exists ferry_km   int not null default 0;

-- ---------- the books ----------
-- Flights already keep what they earned and cost, so statistics are a sum
-- over rows that exist. Two things were not written down until now: whether
-- a flight carried freight, and when an aircraft joined the fleet.
alter table aerovia.flights add column if not exists cargo boolean not null default false;
create index if not exists flights_landed_idx on aerovia.flights (airline_id, arrive_at) where settled;
alter table aerovia.aircraft add column if not exists bought_at timestamptz;
alter table aerovia.aircraft alter column bought_at set default now();
update aerovia.aircraft ac
   set bought_at = coalesce(
         (select max(l.at) from aerovia.ledger l
           where l.airline_id = ac.airline_id and l.kind = 'purchase' and l.note like '% ' || ac.reg),
         (select created_at from aerovia.airlines al where al.id = ac.airline_id))
 where bought_at is null;

-- ---------- the market ----------
-- The weighted pick hashed its draw once more than the browser does, so
-- the two never agreed. This one does.
create or replace function aerovia.pick_airport(seed bigint, k bigint)
returns text language plpgsql stable parallel safe as $$
declare
  total  bigint;
  r      double precision;
  rec    record;
  acc    double precision := 0;
begin
  select sum(weight) into total from aerovia.airports;
  r := aerovia.h2( mod(seed::numeric * 2654435761, 4294967296)::bigint # 24378, k ) / 4294967296.0::double precision * total;
  for rec in select code, weight from aerovia.airports order by idx loop
    acc := acc + rec.weight;
    if r <= acc then return rec.code; end if;
  end loop;
  return (select code from aerovia.airports order by idx limit 1);
end $$;

-- p_idx is the airport's idx times offers_per_airport(), plus which of its
-- jobs. No row comes back for a job that airport does not post.
create or replace function aerovia.offer(p_window bigint, p_idx int)
returns table (
  offer_id  text,
  from_code text,
  to_code   text,
  dist_km   int,
  cargo     boolean,
  want_type text,
  load      double precision,
  urgency   double precision,
  open_ms   bigint
) language plpgsql stable parallel safe as $$
declare
  seed   bigint;
  a_code text; b_code text;
  a_lat double precision; a_lon double precision;
  b_lat double precision; b_lon double precision;
  d      double precision;
  is_cargo boolean;
  want   text;
  n      int; a_w int; pool int;
  hop    boolean;
  r0     double precision;
begin
  seed := mod(p_window::numeric * 2246822519, 4294967296)::bigint
          # mod(p_idx::numeric * 3266489917, 4294967296)::bigint;

  n := p_idx % aerovia.offers_per_airport();
  select code, weight into a_code, a_w from aerovia.airports
   where idx = p_idx / aerovia.offers_per_airport();
  if p_idx < 0 or a_code is null or n >= 4 + a_w / 2 then return; end if;

  -- The first four are hops a starting aircraft can fly, three of them
  -- always with passengers, or an aircraft could land somewhere and never find work again. The rest mix
  -- neighbours, the wider region and anywhere. Mirrors buildOffer().
  hop := n < 4;
  r0  := aerovia.rnd(seed # 30583);
  if hop then
    select count(*) into pool from aerovia.near nr where nr.from_code = a_code and nr.km <= aerovia.first_range_km();
    pool := greatest(1, least(3, pool));
  else
    pool := case when r0 < 0.45 then 8 when r0 < 0.80 then 60 else 0 end;
  end if;
  if pool > 0 then
    select nr.to_code into b_code from aerovia.near nr
     where nr.from_code = a_code and nr.rank = floor(aerovia.rnd(seed # 34952) * pool)::int;
  else
    b_code := aerovia.pick_airport(seed, 2);
  end if;
  if b_code is null or (
    select aerovia.gc_km(x.lat, x.lon, y.lat, y.lon) < aerovia.min_hop_km()
      from aerovia.airports x, aerovia.airports y where x.code = a_code and y.code = b_code
  ) then
    select nr.to_code into b_code from aerovia.near nr where nr.from_code = a_code and nr.rank = 0;
  end if;

  select lat, lon into a_lat, a_lon from aerovia.airports where code = a_code;
  select lat, lon into b_lat, b_lon from aerovia.airports where code = b_code;
  d := aerovia.gc_km(a_lat, a_lon, b_lat, b_lon);

  is_cargo := n > 2 and aerovia.rnd(seed # 4369) < 0.45;
  want := case
    when d < 700  then case when is_cargo then 'dh8f' else 'at72' end
    when d < 1800 then case when is_cargo then 'dh8f' else 'e190' end
    else               case when is_cargo then 'b75f' else 'a20n' end
  end;

  return query select
    p_window || ':' || p_idx,
    a_code, b_code, round(d)::int, is_cargo, want,
    0.58 + aerovia.rnd(seed # 8738) * 0.40,
    (case when aerovia.rnd(seed # 13107) < 0.12 then 1.45 else 1.0 end)::double precision,
    (p_window * aerovia.window_ms() + floor(aerovia.rnd(seed # 17476) * aerovia.window_ms() * 0.8))::bigint;
end $$;

-- ---------- accepting ----------
create or replace function aerovia.accept_slot(p_offer_id text, p_aircraft uuid)
returns aerovia.flights language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id      uuid := aerovia.my_airline();
  win       bigint;
  idx       int;
  cur_win   bigint;
  o         record;
  ac        record;
  ty        record;
  b_fuel    int; b_cargo int; b_hangar int;
  dur       interval;
  v_pay     bigint; v_cost bigint;
  f         aerovia.flights;
  v_ferry   int; v_at text;
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;

  win := split_part(p_offer_id, ':', 1)::bigint;
  idx := split_part(p_offer_id, ':', 2)::int;

  -- Only the current window and the one before it are live. This is what
  -- stops a client replaying an old, cheap-to-fly offer id.
  cur_win := floor(aerovia.game_ms() / aerovia.window_ms());
  if win > cur_win or win < cur_win - 1 then
    raise exception 'That slot is no longer on the board.' using errcode = '22023';
  end if;

  select * into o from aerovia.offer(win, idx);
  if o.offer_id is null or o.offer_id <> p_offer_id then
    raise exception 'Unknown job.' using errcode = '22023';
  end if;
  if o.open_ms > aerovia.game_ms() then
    raise exception 'That slot has not been posted yet.' using errcode = '22023';
  end if;

  select * into ac from aerovia.aircraft where id = p_aircraft and airline_id = a_id for update;
  if ac is null then raise exception 'No such aircraft.' using errcode = '42501'; end if;
  if ac.free_at > now() then raise exception 'That aircraft is busy.' using errcode = 'P0001'; end if;
  if exists (select 1 from aerovia.flights
              where aircraft_id = ac.id and not settled) then
    raise exception 'That aircraft is already flying.' using errcode = 'P0001';
  end if;

  select * into ty from aerovia.aircraft_types where id = ac.type_id;
  if ty.range_km < o.dist_km then
    raise exception '% cannot reach %.', ty.name, o.to_code using errcode = '22023';
  end if;

  -- A job starts where it is posted. An aircraft elsewhere flies there
  -- empty first, at its own cost, and only from nearby.
  v_at := ac.at_code;
  select round(aerovia.gc_km(h.lat, h.lon, p.lat, p.lon))::int into v_ferry
    from aerovia.airports h, aerovia.airports p where h.code = v_at and p.code = o.from_code;
  if v_ferry > aerovia.max_ferry_km() then
    raise exception '% is too far from %.', ac.reg, o.from_code using errcode = 'P0001';
  end if;
  if o.cargo and ty.cargo_t < 2 then
    raise exception '% cannot carry freight.', ac.reg using errcode = 'P0001';
  end if;
  if not o.cargo and ty.seats < 1 then
    raise exception '% has no seats.', ac.reg using errcode = 'P0001';
  end if;

  select level into b_fuel   from aerovia.buildings where airline_id = a_id and building = 'fuel';
  select level into b_cargo  from aerovia.buildings where airline_id = a_id and building = 'cargo';
  select level into b_hangar from aerovia.buildings where airline_id = a_id and building = 'hangar';
  if o.cargo and coalesce(b_cargo,1) < 2 then
    raise exception 'Freight needs a cargo shed.' using errcode = 'P0001';
  end if;

  v_pay  := aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type,
                              ty.id, o.cargo, coalesce(b_cargo,1));
  v_cost := aerovia.flight_cost(o.dist_km + v_ferry, ty.id, coalesce(b_fuel,1));

  -- the atomic bit
  begin
    insert into aerovia.slot_claims (offer_id, airline_id) values (p_offer_id, a_id);
  exception when unique_violation then
    raise exception 'Another carrier took that slot.' using errcode = '23505';
  end;

  dur := (((o.dist_km + v_ferry)::numeric / ty.speed_kmh) * 3600 + 1320
          + case when v_ferry > 0 then 900 else 0 end) * interval '1 second'
         / aerovia.time_scale();

  insert into aerovia.flights (airline_id, aircraft_id, offer_id, from_code, to_code,
                               dist_km, depart_at, arrive_at, pay, cost, flown_by,
                               ferry_from, ferry_km, cargo)
       values (a_id, ac.id, p_offer_id, o.from_code, o.to_code,
               o.dist_km, now(), now() + dur, v_pay, v_cost, 'player',
               case when v_ferry > 0 then v_at end, v_ferry, o.cargo)
    returning * into f;

  return f;
end $$;

-- ---------- the board: what is posted near your aircraft ----------
drop function if exists public.aerovia_board();
create or replace function public.aerovia_board(p_radius int default 300)
returns table (
  offer_id text, from_code text, to_code text, dist_km int,
  cargo boolean, want_type text, pay bigint, taken_by text, mine boolean,
  load double precision, urgency double precision, open_ms bigint
) language plpgsql security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  cur  bigint := floor(aerovia.game_ms() / aerovia.window_ms());
  r    int := greatest(0, least(aerovia.max_ferry_km(), coalesce(p_radius, 300)));
  b_cargo int;
begin
  select level into b_cargo from aerovia.buildings where airline_id = a_id and building = 'cargo';
  return query
  with spots as (          -- where each aircraft is, or will be once it lands
    select distinct p.code, p.lat, p.lon
      from aerovia.aircraft ac
      left join aerovia.flights f on f.aircraft_id = ac.id and not f.settled
      join aerovia.airports p on p.code = coalesce(f.to_code, ac.at_code)
     where ac.airline_id = a_id
  ),
  pickups as (
    select distinct ap.idx from aerovia.airports ap join spots s
        on ap.code = s.code or aerovia.gc_km(s.lat, s.lon, ap.lat, ap.lon) <= r
  )
  select o.offer_id, o.from_code, o.to_code, o.dist_km, o.cargo, o.want_type,
         aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type, o.want_type,
                           o.cargo, coalesce(b_cargo, 1)),
         al.name, (sc.airline_id = a_id), o.load, o.urgency, o.open_ms
    from pickups p
   cross join generate_series(cur - 1, cur) w
   cross join generate_series(0, aerovia.offers_per_airport() - 1) i
   cross join lateral aerovia.offer(w, p.idx * aerovia.offers_per_airport() + i) o
    left join aerovia.slot_claims sc on sc.offer_id = o.offer_id
    left join aerovia.airlines  al on al.id = sc.airline_id
   where o.open_ms <= aerovia.game_ms()
   order by o.open_ms desc
   limit 800;
end $$;
grant execute on function public.aerovia_board(int) to anon, authenticated;

drop function if exists aerovia.offers_per_window();

-- ---------- founding: not where a first aircraft would be stranded ----------
create or replace function public.aerovia_found_airline(p_name text, p_home text default 'AMS')
returns uuid language plpgsql security definer set search_path = aerovia, public as $$
begin
  if (select count(*) from aerovia.near where from_code = p_home and km <= aerovia.first_range_km()) < 2
     and exists (select 1 from aerovia.airports where code = p_home) then
    raise exception 'That city is too remote for a first aircraft.' using errcode = 'P0001';
  end if;
  return aerovia.found_airline(p_name, p_home);
end $$;

-- ---------- what the client reads ----------
create or replace function public.aerovia_state()
returns jsonb language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline();
begin
  if a_id is null then return jsonb_build_object('airline', null); end if;
  return jsonb_build_object(
    'server_now', now(),
    'game_now',   aerovia.game_now(),
    'time_scale', aerovia.time_scale(),
    'airline', (select to_jsonb(x) from (
        select id, name, home, cash, xp, aerovia.level_of(xp) as level, next_reg
          from aerovia.airlines where id = a_id) x),
    'buildings', (select coalesce(jsonb_object_agg(building, level), '{}'::jsonb)
          from aerovia.buildings where airline_id = a_id),
    'fleet', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select ac.id, ac.reg, ac.type_id, ac.at_code, ac.free_at
          from aerovia.aircraft ac where ac.airline_id = a_id order by ac.reg) x),
    'flights', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select f.id, f.aircraft_id, f.from_code, f.to_code, f.dist_km,
               f.depart_at, f.arrive_at, f.pay, f.cost, f.flown_by,
               f.ferry_from, f.ferry_km
          from aerovia.flights f
         where f.airline_id = a_id and not f.settled order by f.arrive_at) x),
    'recent', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select l.at, l.kind, l.amount, l.note
          from aerovia.ledger l where l.airline_id = a_id
         order by l.id desc limit 25) x)
  );
end $$;

create or replace view aerovia.live_traffic
with (security_invoker = off) as
  select f.id,
         al.name   as carrier,
         f.from_code,
         f.to_code,
         f.dist_km,
         f.depart_at,
         f.arrive_at,
         ac.type_id,
         (f.airline_id = aerovia.my_airline()) as is_mine,
         f.ferry_from,
         f.ferry_km
    from aerovia.flights f
    join aerovia.airlines al on al.id = f.airline_id
    join aerovia.aircraft ac on ac.id = f.aircraft_id
   where not f.settled
     and f.arrive_at > now()
     and f.depart_at <= now();

create or replace view public.aerovia_live_traffic as
  select * from aerovia.live_traffic;

-- ---------- statistics ----------
-- Landings and spending since p_since, added up per p_step seconds of the
-- player's own clock (p_offset seconds ahead of UTC). At most 31 days.
create or replace function public.aerovia_accounts(
  p_since timestamptz, p_step int default 3600, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = aerovia, public as $$
declare
  a_id uuid := aerovia.my_airline();
  t0   timestamptz := greatest(coalesce(p_since, now() - interval '1 day'), now() - interval '31 days');
  st   int := greatest(300, coalesce(p_step, 3600));
  o    int := greatest(-86400, least(86400, coalesce(p_offset, 0)));
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  return jsonb_build_object(
    'since', (select created_at from aerovia.airlines where id = a_id),
    'ages',  (select coalesce(jsonb_object_agg(reg, bought_at), '{}'::jsonb)
                from aerovia.aircraft where airline_id = a_id),
    'rows', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select max(f.arrive_at) as at, 'flight' as kind, ac.reg as ac, f.cargo, count(*) as n,
               sum(f.pay) as pay, sum(f.cost) as cost, 0::bigint as amount,
               sum(f.dist_km) as dist, sum(f.ferry_km) as ferry,
               sum(extract(epoch from f.arrive_at - f.depart_at)) as dur
          from aerovia.flights f join aerovia.aircraft ac on ac.id = f.aircraft_id
         where f.airline_id = a_id and f.settled and f.arrive_at >= t0
         group by ac.reg, f.cargo, floor((extract(epoch from f.arrive_at) + o) / st)
        union all
        select max(l.at), l.kind, null, null, count(*), 0, 0, sum(l.amount)::bigint, 0, 0, 0
          from aerovia.ledger l
         where l.airline_id = a_id and l.kind <> 'flight' and l.at >= t0
         group by l.kind, floor((extract(epoch from l.at) + o) / st)) x),
    'log', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select * from (
          (select f.arrive_at as at, 'flight' as kind, ac.reg as ac, f.from_code as "from", f.to_code as "to",
                  f.cargo, f.pay, f.cost, 0::bigint as amount, f.dist_km as dist, f.ferry_km as ferry,
                  f.flown_by as by, null::text as what
             from aerovia.flights f join aerovia.aircraft ac on ac.id = f.aircraft_id
            where f.airline_id = a_id and f.settled order by f.arrive_at desc limit 60)
          union all
          (select l.at, l.kind, null, null, null, null, 0, 0, l.amount, 0, 0, null, l.note
             from aerovia.ledger l
            where l.airline_id = a_id and l.kind <> 'flight' order by l.at desc limit 60)
        ) u order by at desc limit 60) x)
  );
end $$;

-- ---------- renaming ----------
create or replace function public.aerovia_rename(p_name text)
returns void language plpgsql security definer set search_path = aerovia, public as $$
declare a_id uuid := aerovia.my_airline(); v_name text := btrim(p_name);
begin
  if a_id is null then raise exception 'No airline for this account.' using errcode = '28000'; end if;
  if v_name is null or length(v_name) < 2 or length(v_name) > 32 then
    raise exception 'Airline names are 2 to 32 characters.' using errcode = 'P0001';
  end if;
  update aerovia.airlines set name = v_name where id = a_id;
exception when unique_violation then
  raise exception 'That airline name is taken. Try another.' using errcode = 'P0001';
end $$;
grant execute on function public.aerovia_accounts(timestamptz, int, int), public.aerovia_rename(text)
  to anon, authenticated;
