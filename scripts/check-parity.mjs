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
  '\n g.AIRPORTS=AIRPORTS; g.AIRPORT_BY_CODE=AIRPORT_BY_CODE; g.AIRCRAFT=AIRCRAFT; g.START_CASH=START_CASH;' +
  'g.AC_BY_ID=AC_BY_ID; g.BUILDINGS=BUILDINGS; g.BLD_BY_ID=BLD_BY_ID; g.LAND_PRICES=LAND_PRICES; g.LOT_BUILDINGS=LOT_BUILDINGS; g.LOT_BY_ID=LOT_BY_ID; g.HOTEL_HOURS=HOTEL_HOURS; g.CONTRACT_TIERS=CONTRACT_TIERS; g.CLIENTS=CLIENTS; g.NPCS=NPCS; g.NPC_MIN=NPC_MIN; g.CONTRACT_GATE=CONTRACT_GATE; g.CONTRACT_MAX=CONTRACT_MAX;' +
  'g.CARRIER_A=CARRIER_A; g.CARRIER_B=CARRIER_B; g.CARRIER_C=CARRIER_C;')(sandbox);
Object.assign(globalThis, sandbox);
globalThis.localStorage = { getItem: () => null, setItem(){}, removeItem(){} };
new Function(readFileSync(join(here, '..', 'src', 'events.js'), 'utf8') + '\nglobalThis.Events = Events;')();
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
check('offers_per_airport', Sim.OFFERS_PER_AIRPORT, sql('select aerovia.offers_per_airport()'));
check('max_ferry_km', Sim.MAX_FERRY, sql('select aerovia.max_ferry_km()'));
check('min_hop_km', Sim.MIN_HOP, sql('select aerovia.min_hop_km()'));
check('first_range_km', AIRCRAFT[0].range, sql('select aerovia.first_range_km()'));
// money: what the page shows is what the server takes
check('start_cash', START_CASH * 100, sql('select aerovia.start_cash()'));
for (const t of AIRCRAFT) check(`aircraft ${t.id}`, [t.price * 100, t.ratePerKm, t.burnPerKm, t.fee, t.range, t.speed, t.seats, t.cargoT, t.minLevel].join(' '),
  sql(`select concat_ws(' ', price, rate_per_km::float8, burn_per_km::float8, fee, range_km, speed_kmh, seats, cargo_t::float8, min_level) from aerovia.aircraft_types where id = '${t.id}'`));
for (const b of BUILDINGS) check(`building ${b.id}`, b.levels.map((l) => `${l.cost * 100}@${l.gate}`).join(' '),
  sql(`select string_agg(aerovia.building_cost('${b.id}', i) || '@' || aerovia.building_gate('${b.id}', i), ' ' order by i) from generate_series(1, 7) i`));
check('land', LAND_PRICES.map((l) => `${l.cost * 100}@${l.gate}`).join(' '),
  sql(`select string_agg(aerovia.land_cost(i) || '@' || aerovia.land_gate(i), ' ' order by i) from generate_series(1, 7) i`));
for (const b of LOT_BUILDINGS) check(`lot building ${b.id}`, b.levels.map((l, i) => `${l.cost * 100}@${l.gate}=${b.fx[i]}`).join(' '),
  sql(`select string_agg(aerovia.lot_cost('${b.id}', i) || '@' || aerovia.lot_gate('${b.id}', i) || '=' || aerovia.lot_effect('${b.id}', i)::float8, ' ' order by i) from generate_series(1, 4) i`));
for (let l = 1; l <= 6; l++) {
  const s = { buildings: { office: l, gates: l, hangar: 1, fuel: 1, cargo: 1 } };
  check(`office and gates level ${l}`, [Sim.effect(s, 'schedulers'), Sim.effect(s, 'commission'), Sim.effect(s, 'stands')].join(' '),
    sql(`select concat_ws(' ', aerovia.scheduler_seats(${l}), aerovia.commission(${l})::float8, aerovia.stands(${l}))`));
}
// 5. the jobs themselves, at every airport: same places, distance and size
const w0 = Sim.windowOf(Sim.now()), per = Sim.OFFERS_PER_AIRPORT;
const pg = sql(`select string_agg(concat_ws(' ', o.offer_id, o.from_code, o.to_code, o.dist_km, o.want_type, o.cargo, o.open_ms), ',' order by i) from generate_series(0, ${AIRPORTS.length * per - 1}) i, lateral aerovia.offer(${w0}, i) o`).split(',');
const js = [];
for (let i = 0; i < AIRPORTS.length * per; i++) {
  const o = Sim.buildOffer(w0, i, Sim.now());
  if (o) js.push([o.id, o.A.code, o.B.code, o.dist, o.want.id, o.cargo ? 't' : 'f', o.openAt].join(' '));
}
check('jobs posted', js.length, pg.length);
js.forEach((o, i) => { if (o !== pg[i]) check('job', o, pg[i]); });
// 6. contracts: the rules, then every airport's list
check('contract limits', [CONTRACT_GATE, CONTRACT_MAX, Sim.CONTRACT_WINDOW].join(' '), sql("select concat_ws(' ', aerovia.contract_gate(), aerovia.contract_max(), aerovia.contract_window_ms())"));
CONTRACT_TIERS.forEach((t, i) => { for (const k of ['need', 'legs', 'hours', 'extra', 'bonus', 'rep']) check(`contract ${t.name} ${k}`, t[k], sql(`select aerovia.contract_tier(${i}, '${k}')::float8`)); });
CLIENTS.forEach((c, i) => check('client', c.name, sql(`select aerovia.client_name(${i})`)));
const cw = Sim.contractWin(), slots = Sim.CONTRACT_SLOTS.length;
const pgc = sql(`select string_agg(concat_ws(' ', c.contract_id, c.from_code, c.to_code, c.dist_km, c.cargo, c.want_type, c.tier, c.client, c.bonus), ',' order by i) from generate_series(0, ${AIRPORTS.length * slots - 1}) i, lateral aerovia.contract(${cw}, i) c`).split(',');
check('contracts posted', AIRPORTS.length * slots, pgc.length);
pgc.forEach((p, i) => { const c = Sim.buildContract(cw, i), j = [c.id, c.from, c.to, c.dist, c.cargo ? 't' : 'f', c.want, c.tier, c.client, c.bonus * 100].join(' '); if (j !== p) check('contract', j, p); });
// 7. computer airlines: the list, and which jobs they take at a few sizes of it
check('computer airlines', NPCS.map((n) => n.join('@')).join('|'), sql("select string_agg(name || '@' || home, '|' order by idx) from aerovia.npcs"));
for (const n of [NPCS.length, 37, NPC_MIN]) {
  Sim.setNpcs(n);
  const p = sql(`select string_agg(concat_ws(' ', o.offer_id, coalesce(aerovia.rival_ms(${w0}, i, o.open_ms, ${n})::text, '-'), x.near[1 + floor(aerovia.rnd(aerovia.offer_seed(${w0}, i) # 26214) * 3)::int]), ',' order by i) from aerovia.airports a, lateral (select aerovia.npcs_near(a.code, ${n}) as near) x, lateral generate_series(a.idx * ${per}, a.idx * ${per} + ${per - 1}) i, lateral aerovia.offer(${w0}, i) o`).split(',');
  const j = [];
  for (let i = 0; i < AIRPORTS.length * per; i++) { const o = Sim.buildOffer(w0, i, Sim.now()); if (o) j.push([o.id, isFinite(o.rivalAt) ? o.rivalAt : '-', o.rival].join(' ')); }
  check(`jobs taken by ${n} computer airlines`, j.length, p.length);
  j.forEach((x, i) => { if (x !== p[i]) check('taken', x, p[i]); });
}
Sim.setNpcs(NPCS.length);
// 8. the event calendar. scripts/check-events.mjs already compares the
//    browser calendar with the SQL seed as text; this checks the database
//    actually holds it and resolves a window the same way.
check('event calendar version', Events.VERSION, sql('select aerovia.event_calendar_version()'));
check('event caps', [Events.CAPS.demandMin, Events.CAPS.demandMax, Events.CAPS.priceMax].join(' '),
  sql("select concat_ws(' ', aerovia.event_demand_min()::float8, aerovia.event_demand_max()::float8, aerovia.event_price_max()::float8)"));
check('events seeded', Events.all.length, sql('select count(*) from aerovia.events'));
for (const e of Events.all) {
  const keys = e.scope.kind === 'world' ? '' : (e.scope.codes || e.scope.cc).join(',');
  check(`event ${e.id}`,
    [e.v, e.scope.kind, keys, e.product, Events.startMs(e), Events.endMs(e), e.demand, e.price, e.live].join(' '),
    sql(`select concat_ws(' ', v, scope, array_to_string(scope_keys, ','), product,
           (extract(epoch from starts_at) * 1000)::bigint, (extract(epoch from ends_at) * 1000)::bigint,
           demand::float8, price::float8, live) from aerovia.events where id = '${e.id}'`));
}
// the resolver, inside and outside a drafted window. Both sides must say
// "nothing applies": a draft that moved a price on one side only would be
// the exact failure the calendar exists to prevent.
for (const e of Events.all) {
  const code = e.scope.kind === 'airport' ? e.scope.codes[0]
    : e.scope.kind === 'country' ? AIRPORTS.find((a) => e.scope.cc.includes(a.cc)).code
    : AIRPORTS[0].code;
  const mid = new Date(Math.floor((Events.startMs(e) + Events.endMs(e)) / 2)).toISOString();
  const m = Events.modifiers(code, 'both', Date.parse(mid));
  check(`event resolve ${e.id} at ${code}`, [m.demand, m.price, m.ids[0] || '-'].join(' '),
    sql(`select concat_ws(' ', aerovia.event_demand_at('${code}', 'both', '${mid}')::float8,
           aerovia.event_price_at('${code}', 'both', '${mid}')::float8,
           coalesce(aerovia.event_at('${code}', 'both', '${mid}'), '-'))`));
}

// 9. pop-up events: the airline seed, then the jobs themselves. A pop-up
//    is regenerated by the server at accept time, so a drift here would
//    offer a job in the browser the server then refuses to recognise.
const POPUP_KEYS = ['9f2c4d1e-7a3b-4c55-9e10-2b7d6f8a1c03', 'd41b0a76-55e2-4f0c-8a9d-10c3e6b4f7a2'];
for (const key of POPUP_KEYS) {
  check(`airline_seed ${key.slice(0, 8)}`, Events.airlineSeed(key), sql(`select aerovia.airline_seed('${key}')`));
  check(`popup_seed ${key.slice(0, 8)}`, Sim.popupSeed(key, 1234), sql(`select aerovia.popup_seed('${key}', 1234)`));
}
check('popup window length', Events.POPUP.windowMs, sql('select aerovia.popup_window_ms()'));
check('popup life', Events.POPUP.lifeMs, sql('select aerovia.popup_life_ms()'));
for (const key of POPUP_KEYS) {
  for (const code of ['AMS', 'FCO', 'KEF', 'PPT']) {
    const rows = sql(`select string_agg(concat_ws(' ', p.popup_id, p.kind, p.from_code, p.to_code, p.dist_km,
        case when p.cargo then 't' else 'f' end, p.want_type, round(p.premium, 6)::float8, p.open_ms, p.expires_ms), ','
        order by w) from generate_series(1000, 1059) w, lateral aerovia.popup('${key}', w, '${code}', 'AMS') p`);
    const pgRows = rows ? rows.split(',') : [];
    const jsRows = [];
    for (let w = 1000; w < 1060; w++) {
      const o = Sim.buildPopup(key, w, code, 'AMS', 0);
      if (o) jsRows.push([o.id, o.kind, o.A.code, o.B.code, o.dist, o.cargo ? 't' : 'f', o.want.id,
        Number(o.premium.toFixed(6)), o.openAt, o.expiresAt].join(' '));
    }
    check(`popups at ${code} for ${key.slice(0, 8)}`, jsRows.length, pgRows.length);
    jsRows.forEach((r, i) => { if (r !== pgRows[i]) check('popup', r, pgRows[i]); });
  }
}

// turnaround is a GAME-minute ladder; the server must return it as REAL time
for (const [lvl, gameMin] of [[1, 45], [2, 35], [3, 28], [4, 22], [5, 18]]) {
  check(`turnaround(${lvl}) real seconds`,
    (gameMin * 60) / Sim.TIME_SCALE,
    sql(`select extract(epoch from aerovia.turnaround(${lvl}))::numeric(12,4)::float8`));
}
console.log(fails ? `\n${fails} parity failure(s)` : '\nall parity checks passed');
process.exit(fails ? 1 : 0);
