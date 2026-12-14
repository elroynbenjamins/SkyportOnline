/* Asserts the browser and the database generate the SAME world.
   If this fails, a client would see a different slot board from the one
   the server validates against, and every accept would be rejected.
   Usage: node scripts/check-parity.mjs "psql -h ... -d aerovia_test" */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const PSQL = process.argv[2];
if (!PSQL) { console.error('usage: check-parity.mjs "<psql command>"'); process.exit(2); }

const sandbox = {};
new Function('g', readFileSync(join(here, '..', 'src', 'data.js'), 'utf8') +
  '\n g.AIRPORTS=AIRPORTS; g.AIRPORT_BY_CODE=AIRPORT_BY_CODE; g.AIRCRAFT=AIRCRAFT;' +
  'g.AC_BY_ID=AC_BY_ID; g.BUILDINGS=BUILDINGS; g.BLD_BY_ID=BLD_BY_ID;' +
  'g.CARRIER_A=CARRIER_A; g.CARRIER_B=CARRIER_B; g.CARRIER_C=CARRIER_C;')(sandbox);
Object.assign(globalThis, sandbox);
globalThis.localStorage = { getItem: () => null, setItem(){}, removeItem(){} };
new Function(readFileSync(join(here, '..', 'src', 'sim.js'), 'utf8') + '\nglobalThis.Sim = Sim;')();

const sql = (q) => execSync(`${PSQL} -tAc ${JSON.stringify(q)}`, { encoding: 'utf8' }).trim();
let fails = 0;
const check = (label, js, pg) => {
  const ok = String(js) === String(pg);
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}  js=${js}  pg=${pg}`);
};

// 1. the hash, which everything else is built on
for (const x of [0, 1, 2, 7, 123456, 999999999, 4294967295]) {
  check(`h32(${x})`, Sim.hash32(x), sql(`select aerovia.h32(${x})`));
}
// 2. great-circle distance
const A = AIRPORT_BY_CODE.AMS, B = AIRPORT_BY_CODE.FCO;
check('gc AMS-FCO (km, rounded)',
  Math.round(Sim.gcDistance(A, B)),
  sql(`select round(aerovia.gc_km(${A.lat},${A.lon},${B.lat},${B.lon}))`));
// 3. level curve
for (const xp of [0, 969, 970, 5534, 20653, 300000]) {
  check(`level_of(${xp})`, Sim.levelOf(xp), sql(`select aerovia.level_of(${xp})`));
}
// 4. market + clock constants. Two shipped bugs came from these drifting:
//    window_ms was in game-ms on one side and read as real time on the
//    other, and turnaround() added GAME minutes to a REAL timestamp.
check('time_scale', Sim.TIME_SCALE, sql('select aerovia.time_scale()'));
check('window_ms', Sim.WINDOW_MS, sql('select aerovia.window_ms()'));
check('offers_per_window', Sim.OFFERS_PER_WINDOW, sql('select aerovia.offers_per_window()'));
// turnaround is a GAME-minute ladder; the server must return it as REAL time
for (const [lvl, gameMin] of [[1, 45], [2, 35], [3, 28], [4, 22], [5, 18]]) {
  check(`turnaround(${lvl}) real seconds`,
    (gameMin * 60) / Sim.TIME_SCALE,
    sql(`select extract(epoch from aerovia.turnaround(${lvl}))::numeric(12,4)::float8`));
}
console.log(fails ? `\n${fails} parity failure(s)` : '\nall parity checks passed');
process.exit(fails ? 1 : 0);
