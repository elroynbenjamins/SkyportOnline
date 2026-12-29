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
  'g.AC_BY_ID=AC_BY_ID; g.BUILDINGS=BUILDINGS; g.BLD_BY_ID=BLD_BY_ID; g.LAND_PRICES=LAND_PRICES; g.LOT_BUILDINGS=LOT_BUILDINGS; g.LOT_BY_ID=LOT_BY_ID; g.SURFACE_CAP=SURFACE_CAP; g.SURFACE_LOTS=SURFACE_LOTS; g.HOTEL_HOURS=HOTEL_HOURS; g.CONTRACT_TIERS=CONTRACT_TIERS; g.CLIENTS=CLIENTS; g.NPCS=NPCS; g.NPC_MIN=NPC_MIN; g.CARE=CARE; g.BANDS=BANDS; g.USED_GATE=USED_GATE; g.CONTRACT_GATE=CONTRACT_GATE; g.CONTRACT_MAX=CONTRACT_MAX;' +
  'g.CARRIER_A=CARRIER_A; g.CARRIER_B=CARRIER_B; g.CARRIER_C=CARRIER_C;' +
  'g.CREW_GATE=CREW_GATE; g.CREW_POOL=CREW_POOL; g.CREW_WINDOW_H=CREW_WINDOW_H; g.CREW_STARS=CREW_STARS;' +
  'g.CREW_COURSES=CREW_COURSES; g.CREW_ROLES=CREW_ROLES; g.CREW_BY_ROLE=CREW_BY_ROLE; g.CREW_COURSE_BY_ID=CREW_COURSE_BY_ID;' +
  'g.CREW_FIRST=CREW_FIRST; g.CREW_LAST=CREW_LAST;' +
  'g.EVENTS=EVENTS; g.EVENT_BY_ID=EVENT_BY_ID; g.EVENT_LIVE=EVENT_LIVE; g.EVENT_STEP_H=EVENT_STEP_H;' +
  'g.FOCUSES=FOCUSES; g.FOCUS_BY_ID=FOCUS_BY_ID; g.FOCUS_GATE=FOCUS_GATE; g.FOCUS_FEE=FOCUS_FEE; g.SHORT_KM=SHORT_KM; g.LONG_KM=LONG_KM;')(sandbox);
Object.assign(globalThis, sandbox);
globalThis.localStorage = { getItem: () => null, setItem(){}, removeItem(){} };
new Function(readFileSync(join(here, '..', 'src', 'events.js'), 'utf8') + '\nglobalThis.Events = Events;')();
new Function(readFileSync(join(here, '..', 'src', 'sim.js'), 'utf8') + '\nglobalThis.Sim = Sim;')();

/* One line: the query goes through a shell, where a quoted newline arrives as
   a literal backslash-n and Postgres rejects it. */
const sql = (q) => execSync(`${PSQL} -tAc ${JSON.stringify(q.replace(/\s*\n\s*/g, ' '))}`, { encoding: 'utf8' }).trim();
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
check('min_share', Sim.MIN_SHARE, sql('select aerovia.min_share()::float8'));
check('starter_slots', Sim.STARTER_SLOTS, sql('select aerovia.starter_slots()'));
check('part_base', Sim.PART_BASE, sql('select aerovia.part_base()::float8'));
check('first_range_km', AIRCRAFT[0].range, sql('select aerovia.first_range_km()'));
// money: what the page shows is what the server takes
check('start_cash', START_CASH * 100, sql('select aerovia.start_cash()'));
for (const t of AIRCRAFT) check(`aircraft ${t.id}`, [t.price * 100, t.ratePerKm, t.burnPerKm, t.fee, t.range, t.speed, t.seats, t.cargoT, t.minLevel].join(' '),
  sql(`select concat_ws(' ', price, rate_per_km::float8, burn_per_km::float8, fee, range_km, speed_kmh, seats, cargo_t::float8, min_level) from aerovia.aircraft_types where id = '${t.id}'`));
for (const t of AIRCRAFT) for (const cargo of [false, true]) {
  check(`hold ${t.id} ${cargo ? 'freight' : 'seats'}`, Sim.holdOf(t, cargo),
    sql(`select aerovia.hold_of('${t.id}', ${cargo})`));
  // 0.85 is what a contract flight carries
  for (const load of [0.58, 0.75, 0.85, 0.98]) check(`units ${t.id} ${cargo ? 'kg' : 'pax'} @${load}`,
    Sim.unitsFor(t, cargo, load), sql(`select aerovia.offer_units('${t.id}', ${cargo}, ${load})`));
}
for (const b of BUILDINGS) check(`building ${b.id}`, b.levels.map((l) => `${l.cost * 100}@${l.gate}`).join(' '),
  sql(`select string_agg(aerovia.building_cost('${b.id}', i) || '@' || aerovia.building_gate('${b.id}', i), ' ' order by i) from generate_series(1, 7) i`));
check('land', LAND_PRICES.map((l) => `${l.cost * 100}@${l.gate}`).join(' '),
  sql(`select string_agg(aerovia.land_cost(i) || '@' || aerovia.land_gate(i), ' ' order by i) from generate_series(1, 7) i`));
for (const b of LOT_BUILDINGS) check(`lot building ${b.id}`, b.levels.map((l, i) => `${l.cost * 100}@${l.gate}=${b.fx[i]}`).join(' '),
  sql(`select string_agg(aerovia.lot_cost('${b.id}', i) || '@' || aerovia.lot_gate('${b.id}', i) || '=' || aerovia.lot_effect('${b.id}', i)::float8, ' ' order by i) from generate_series(1, 4) i`));
check('surface cap', SURFACE_CAP, sql('select aerovia.surface_cap()::float8'));
for (let l = 1; l <= 6; l++) {
  const s = { buildings: { office: l, gates: l, hangar: 1, fuel: 1, cargo: 1 } };
  check(`office and gates level ${l}`, [Sim.effect(s, 'schedulers'), Sim.effect(s, 'commission'), Sim.effect(s, 'stands')].join(' '),
    sql(`select concat_ws(' ', aerovia.scheduler_seats(${l}), aerovia.commission(${l})::float8, aerovia.stands(${l}))`));
}
// 5. the jobs themselves, at every airport: same places, distance and size
const w0 = Sim.windowOf(Sim.now()), per = Sim.OFFERS_PER_AIRPORT;
const pg = sql(`select string_agg(concat_ws(' ', o.offer_id, o.from_code, o.to_code, o.dist_km, o.want_type, o.cargo, o.open_ms, o.units), ',' order by i) from generate_series(0, ${AIRPORTS.length * per - 1}) i, lateral aerovia.offer(${w0}, i) o`).split(',');
const js = [];
for (let i = 0; i < AIRPORTS.length * per; i++) {
  const o = Sim.buildOffer(w0, i, Sim.now());
  if (o) js.push([o.id, o.A.code, o.B.code, o.dist, o.want.id, o.cargo ? 't' : 'f', o.openAt, o.units].join(' '));
}
check('jobs posted', js.length, pg.length);
js.forEach((o, i) => { if (o !== pg[i]) check('job', o, pg[i]); });
// 5b. pay: the page's own figure for every class of aircraft against every
//     kind of job, events and the payload included. The page counts in euros
//     and the server in cents, so they may differ by the euro's rounding.
//     The server has no congestion, so none is applied here.
{
  const jobs = [], seen = {};
  for (let i = 0; i < AIRPORTS.length * per && jobs.length < 24; i++) {
    const o = Sim.buildOffer(w0, i, Sim.now());
    if (!o) continue;
    const k = [o.want.id, o.cargo, o.urgent, !!o.event].join();
    if (!seen[k]) { seen[k] = true; jobs.push({ o, i }); }
  }
  const rows = sql(`select string_agg(concat_ws(' ', o.offer_id, ty.id,
      aerovia.offer_pay(o.dist_km, o.load, o.urgency, o.want_type, ty.id, o.cargo, 1,
                        aerovia.event_mult(o.from_code, o.to_code, o.cargo, o.open_ms), o.units),
      aerovia.lifts_enough(ty.id, o.cargo, o.units)), ',')
    from unnest(array[${jobs.map((j) => j.i).join()}]) i, lateral aerovia.offer(${w0}, i) o, aerovia.aircraft_types ty`).split(',').map((x) => x.split(' '));
  check('pay pairs compared', jobs.length * AIRCRAFT.length, rows.length);
  for (const [id, type, cents, takes] of rows) {
    const o = jobs.find((j) => j.o.id === id).o, ty = AC_BY_ID[type];
    const js = Sim.grossFor(Object.assign({}, o, { mult: 1 }), ty);
    if (Math.abs(js * 100 - +cents) > 50) check(`pay ${id} by ${type}`, js * 100, cents);
    const may = Sim.shareOf(o, ty) >= Sim.MIN_SHARE ? 't' : 'f';
    if (may !== takes[0]) check(`may ${type} take ${id}`, may, takes);
  }
}
// 6. contracts: the rules, then every airport's list
check('contract limits', [CONTRACT_GATE, CONTRACT_MAX, Sim.CONTRACT_WINDOW].join(' '), sql("select concat_ws(' ', aerovia.contract_gate(), aerovia.contract_max(), aerovia.contract_window_ms())"));
CONTRACT_TIERS.forEach((t, i) => { for (const k of ['need', 'legs', 'hours', 'extra', 'bonus', 'rep']) check(`contract ${t.name} ${k}`, t[k], sql(`select aerovia.contract_tier(${i}, '${k}')::float8`)); });
CLIENTS.forEach((c, i) => check('client', c.name, sql(`select aerovia.client_name(${i})`)));
const cw = Sim.contractWin(), slots = Sim.CONTRACT_SLOTS.length;
const pgc = sql(`select string_agg(concat_ws(' ', c.contract_id, c.from_code, c.to_code, c.dist_km, c.cargo, c.want_type, c.tier, c.client, c.bonus), ',' order by i) from generate_series(0, ${AIRPORTS.length * slots - 1}) i, lateral aerovia.contract(${cw}, i) c`).split(',');
check('contracts posted', AIRPORTS.length * slots, pgc.length);
pgc.forEach((p, i) => { const c = Sim.buildContract(cw, i), j = [c.id, c.from, c.to, c.dist, c.cargo ? 't' : 'f', c.want, c.tier, c.client, c.bonus * 100].join(' '); if (j !== p) check('contract', j, p); });
// 6b. personnel: the rules, then the six people looking for work in a window
check('crew limits', [CREW_GATE, CREW_POOL, CREW_WINDOW_H * 3600000].join(' '),
  sql("select concat_ws(' ', aerovia.crew_gate(), aerovia.crew_pool(), aerovia.crew_window_ms())"));
check('crew stars', CREW_STARS.join(' '),
  sql("select string_agg(aerovia.crew_star_xp(i)::text, ' ' order by i) from generate_series(1, 5) i"));
for (const k of CREW_COURSES) check(`course ${k.id}`, [k.hours, k.cost, k.xp, k.star].join(' '),
  sql(`select concat_ws(' ', aerovia.crew_course('${k.id}', 'hours')::float8, aerovia.crew_course('${k.id}', 'cost')::float8,`
    + ` aerovia.crew_course('${k.id}', 'xp')::float8, aerovia.crew_course('${k.id}', 'star')::float8)`));
for (const r of CREW_ROLES) check(`course names for ${r.id}`, CREW_COURSES.map((k) => k.names[r.id]).join('|'),
  sql(`select string_agg(aerovia.crew_course_name(id, '${r.id}'), '|') from unnest(array['refresh','rating','command']) id`));
check('crew name lists', [CREW_FIRST.length, CREW_LAST.length].join(' '),
  sql("select concat_ws(' ', aerovia.crew_names(), aerovia.crew_names())"));
for (const i of [0, 1, 17, 47]) check(`crew name ${i}`, [CREW_FIRST[i], CREW_LAST[i]].join(' '),
  sql(`select concat_ws(' ', aerovia.crew_first(${i}), aerovia.crew_last(${i}))`));
for (const win of [Sim.crewWin(), Sim.crewWin() + 1, 1, 90000]) {
  const pgk = sql(`select string_agg(concat_ws(' ', k.candidate_id, k.role, k.name, k.age, k.xp), ',' order by i)`
    + ` from generate_series(0, ${CREW_POOL - 1}) i, lateral aerovia.candidate(${win}, i) k`).split(',');
  check(`candidates in window ${win}`, CREW_POOL, pgk.length);
  pgk.forEach((row, i) => {
    const c = Sim.candidate(win, i), j = [c.id, c.role, c.name, c.age, c.xp].join(' ');
    if (j !== row) check('candidate', j, row);
  });
}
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
// 8. condition: the prices, what a service costs and takes, wear, and what is for sale
check('care prices', AIRCRAFT.map((t) => CARE[t.id]).join(' '), sql(`select concat_ws(' ', ${AIRCRAFT.map((t) => `aerovia.care_price('${t.id}')`).join()})`));
check('second-hand limits', [USED_GATE, Sim.USED_WINDOW].join(' '), sql("select concat_ws(' ', aerovia.used_gate(), aerovia.used_window_ms())"));
for (const c of [100, 70, 69.99, 40, 39.99, 15, 14.99, 0]) check(`extra fuel at ${c}%`, Sim.band({ cond: c }).fuel, sql(`select aerovia.worn_fuel(${c})::float8`));
for (const [type, cond, at, lvl] of [['do228', 61.37, 'AMS', 1], ['at72', 33.5, 'AMS', 3], ['a333', 12.08, 'AMS', 5], ['e190', 55.25, 'LHR', 2], ['do228', 48.9, 'INN', 4]]) {
  const q = Sim.careQuote({ home: 'AMS', buildings: { hangar: lvl } }, { type, cond }, at);
  check(`service ${type} ${cond}% at ${at}, hangar ${lvl}`, [q.cost * 100, Math.round(q.dur / Sim.TIME_SCALE)].join(' '),
    sql(`select concat_ws(' ', cost, round(extract(epoch from dur) * 1000)) from aerovia.care_quote('${type}', ${cond}, '${at}', 'AMS', ${lvl})`));
}
const uw = Sim.usedWin(), pgu = sql(`select string_agg(concat_ws(' ', u.used_id, u.type_id, u.hours, u.cond, u.price), ',' order by i) from generate_series(0, ${AIRPORTS.length * 3 - 1}) i, lateral aerovia.used(${uw}, i) u`).split(',');
check('second-hand aircraft', AIRPORTS.length * 3, pgu.length);
pgu.forEach((p, i) => { const u = Sim.buildUsed(uw, i), j = [u.id, u.type, u.hours, u.cond, u.price].join(' '); if (j !== p) check('second-hand', j, p); });
for (const [t, h, c] of [['do228', 0, 100], ['a20n', 1234.56, 47.31], ['b75f', 2600, 8.2]]) check(`value of ${t}`, Sim.valueOf(t, h, c), sql(`select aerovia.value_of('${t}', ${h}, ${c})`));
// 8b. the event calendar
check('event calendar version', Events.VERSION, sql('select aerovia.event_calendar_version()'));
check('event caps', [Events.CAPS.demandMin, Events.CAPS.demandMax, Events.CAPS.priceMax].join(' '),
  sql("select concat_ws(' ', aerovia.event_demand_min()::float8, aerovia.event_demand_max()::float8, aerovia.event_price_max()::float8)"));
check('events seeded', Events.all.length, sql('select count(*) from aerovia.events'));
for (const e of Events.all) {
  const keys = e.scope.kind === 'world' ? '' : (e.scope.codes || e.scope.cc).join(',');
  check(`event ${e.id}`,
    [e.v, e.scope.kind, keys, e.product, Events.startMs(e), Events.endMs(e), e.demand, e.price, e.live ? 't' : 'f'].join(' '),
    sql(`select concat_ws(' ', v, scope, array_to_string(scope_keys, ','), product,
           (extract(epoch from starts_at) * 1000)::bigint, (extract(epoch from ends_at) * 1000)::bigint,
           demand::float8, price::float8, live) from aerovia.events where id = '${e.id}'`));
}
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
// 8c. pop-up events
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
// 8d. events: the kinds, then the ones running now, then what they do to a job
check('event constants', [EVENT_LIVE, EVENT_STEP_H * 3600000, Sim.EVENT_MS].join(' '),
  sql("select concat_ws(' ', aerovia.event_live(), aerovia.event_step_ms(), aerovia.event_ms())"));
check('event kinds', EVENTS.map((e) => [e.id, e.pax, e.cargo, e.km, e.w].join('@')).join('|'),
  sql("select string_agg(concat_ws('@', id, pax::float8, cargo::float8, km, weight), '|' order by ord) from aerovia.event_kinds"));
{
  const t = Sim.now(), first = Math.floor(t / Sim.EVENT_STEP) - Sim.EVENT_LIVE + 1;
  const pge = sql(`select string_agg(concat_ws(' ', e.n, e.kind, e.at_code, round(e.power::numeric, 9), e.from_ms, e.to_ms), ',' order by e.n) from generate_series(${first}, ${first + Sim.EVENT_LIVE - 1}) i, lateral aerovia.event(i) e`).split(',');
  const jse = [];
  for (let n = first; n < first + Sim.EVENT_LIVE; n++) {
    const e = Sim.buildEvent(n);
    jse.push([e.n, e.kind.id, e.at.code, e.power.toFixed(9), e.from, e.to].join(' '));
  }
  check('events running', jse.length, pge.length);
  jse.forEach((e, i) => { if (e !== pge[i]) check('event', e, pge[i]); });

  const ms = Sim.windowOf(t) * Sim.WINDOW_MS;
  const pairs = [];
  Sim.eventsAt(ms).forEach((e) => {
    const near = AIRPORTS.filter((a) => Sim.gcDistance(e.at, a) <= e.kind.km).slice(0, 3);
    near.forEach((a) => { pairs.push([a.code, Sim.nearby(a, 1)[0].code, false]); pairs.push([a.code, Sim.nearby(a, 1)[0].code, true]); });
  });
  pairs.slice(0, 40).forEach(([from, to, cargo]) => {
    const ev = Sim.eventFor(AIRPORT_BY_CODE[from], AIRPORT_BY_CODE[to], cargo, ms);
    check(`event_mult ${from}-${to}${cargo ? ' freight' : ''}`, (ev ? ev.mult : 1).toFixed(9),
      sql(`select round(aerovia.event_mult('${from}', '${to}', ${cargo}, ${ms})::numeric, 9)`));
  });
}
// 8e. what kind of airline: the list, its effects and what a change costs
check('focus rules', [FOCUS_GATE, SHORT_KM, LONG_KM].join(' '),
  sql("select concat_ws(' ', aerovia.focus_gate(), aerovia.short_km(), aerovia.long_km())"));
check('focuses', FOCUSES.map((f) => f.id + '@' + f.name).join('|'),
  sql("select string_agg(id || '@' || name, '|' order by ord) from aerovia.focuses"));
for (const f of FOCUSES) {
  check(`focus ${f.id}`, Object.keys(f.fx).sort().map((k) => k + '=' + f.fx[k]).join(' '),
    sql(`select string_agg(key || '=' || v::float8, ' ' order by key) from aerovia.focus_effects where focus = '${f.id}'`));
}
for (const lvl of [1, 5, 12, 40]) {
  check(`focus fee at level ${lvl}`, FOCUS_FEE * lvl * lvl * 100, sql(`select aerovia.focus_fee(${lvl})`));
}
// turnaround is a GAME-minute ladder; the server must return it as REAL time
for (const [lvl, gameMin] of [[1, 45], [2, 35], [3, 28], [4, 22], [5, 18]]) {
  check(`turnaround(${lvl}) real seconds`,
    (gameMin * 60) / Sim.TIME_SCALE,
    sql(`select extract(epoch from aerovia.turnaround(${lvl}))::numeric(12,4)::float8`));
}
// 9. who may call what: a visitor who is not signed in gets these and no more
//    (0015_signed_in_only.sql). A new function that forgets to close itself fails here.
const OURS = "(n.nspname = 'aerovia' or (n.nspname = 'public' and left(p.proname, 8) = 'aerovia_'))";
check('functions open to visitors', 'aerovia.level_of,aerovia.my_airline,public.aerovia_npc_count',
  sql(`select string_agg(f, ',' order by f) from (select distinct n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${OURS} and has_function_privilege('anon', p.oid, 'execute')) x`));
check('functions closed to players', '',
  sql(`select coalesce(string_agg(p.proname, ','), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and left(p.proname, 8) = 'aerovia_' and not has_function_privilege('authenticated', p.oid, 'execute')`));
// 10. what a scheduler would choose (0016_schedulers.sql, schedPick): the same jobs to choose
//     from, and the same one first. The page counts in euros and the server in cents, so a job
//     that earns next to nothing, or two that earn almost the same, may fall either way:
//     those are left out of the comparison rather than called equal.
{
  const npcs = +sql('select aerovia.npc_count()'); Sim.setNpcs(npcs);
  const S = { home: 'AKL', buildings: { office: 1, gates: 1, hangar: 1, fuel: 1, cargo: 2 }, lots: [], flights: [], claims: {}, fleet: [] };
  let n = 0, firsts = 0;
  for (const code of ['AMS', 'LIS', 'JFK', 'SIN', 'INN', 'GRU']) for (const [type, cond] of [['do228', 100], ['at72', 55], ['dh8f', 100], ['a20n', 30], ['e190', 9]])
    for (const back of [0.1, 0.9, 3.4]) {
      const at = Math.floor((w0 - back) * Sim.WINDOW_MS), ac = { id: 'WE101', type, cond, hours: 0, at: code, freeAt: at };
      const js = Sim.schedPick(S, ac, at, true), sure = js.filter((x) => x.pay - x.cost > 3);
      const pg = sql(`select coalesce(string_agg(offer_id || ' ' || (pay - cost), ',' order by ord), '') from aerovia.sched_pick(null, '${type}', ${cond}, '${code}', ${at}, 1, 2) with ordinality as t(offer_id, to_code, dist_km, cargo, pay, cost, worn, dur_s, ord)`)
        .split(',').filter(Boolean).map((x) => x.split(' '));
      const pgSure = pg.filter((x) => +x[1] > 300).map((x) => x[0]);
      const same = sure.map((x) => x.o.id).sort().join() === pgSure.slice().sort().join() &&
        sure.every((x) => { const p = pg.find((y) => y[0] === x.o.id); return p && Math.abs(+p[1] / 100 - (x.pay - x.cost)) <= 2; });
      if (!same) check(`scheduler's choice at ${code} with ${type} at ${cond}%`, sure.map((x) => x.o.id + ' ' + (x.pay - x.cost)).join(), pg.map((x) => x[0] + ' ' + x[1] / 100).join());
      const clear = sure.length < 2 || sure[0].worth > sure[1].worth * 1.005;
      if (same && sure.length && clear) { firsts++; if (sure[0].o.id !== pgSure[0]) check(`scheduler's first choice at ${code} with ${type}`, sure[0].o.id, pgSure[0]); }
      n += sure.length;
    }
  check('scheduler choices compared, some to choose from', true, n > 100 && firsts > 30);
  console.log(`      ${n} jobs in 90 situations, ${firsts} first choices`);
  Sim.setNpcs(NPCS.length);
}
console.log(fails ? `\n${fails} parity failure(s)` : '\nall parity checks passed');
process.exit(fails ? 1 : 0);
