/* Checks the event calendar without needing a database.
   Three things, in order of how much they would hurt:

     1. the calendar in src/events.js and the seed in
        0020_events.sql say the same thing — a drift here prices the same
        offer two ways and every accept is rejected
     2. every entry obeys the rules in docs/EVENTS_DESIGN.md: window
        length, crowding, caps, and scopes that name real places
     3. the resolution rule still takes the largest single modifier
        rather than multiplying overlapping events together

   Usage: node scripts/check-events.mjs */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(here, '..', ...p), 'utf8');

/* data.js the way the page loads it: every top-level const stays visible to
   the scripts after it, so one context, in the order of index.html. */
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
for (const f of ['data', 'land', 'events', 'sim']) vm.runInThisContext(read('src', f + '.js'), { filename: f + '.js' });
const Events = vm.runInThisContext('Events'), Sim = vm.runInThisContext('Sim');
const EVENTS = Events.all, AIRPORTS = vm.runInThisContext('AIRPORTS');

let fails = 0;
const fail = (msg) => { console.log(`FAIL  ${msg}`); fails++; };
const ok = (msg) => console.log(`ok    ${msg}`);
const check = (cond, msg) => cond ? ok(msg) : fail(msg);

const DAY = 86400000;
const COUNTRIES = new Set(AIRPORTS.map((a) => a.cc));

/* ---- 1. browser calendar vs SQL seed ---- */

const sqlText = read('supabase', 'migrations', '0020_events.sql');

const sqlVersion = /event_calendar_version\(\) returns int\s+language sql immutable parallel safe as \$\$ select (\d+) \$\$/.exec(sqlText);
check(sqlVersion && Number(sqlVersion[1]) === EVENT_CALENDAR_VERSION,
  `calendar version matches SQL (js=${EVENT_CALENDAR_VERSION} sql=${sqlVersion ? sqlVersion[1] : 'missing'})`);

for (const [name, js] of [['event_demand_min', Events.CAPS.demandMin],
                          ['event_demand_max', Events.CAPS.demandMax],
                          ['event_price_max', Events.CAPS.priceMax]]) {
  const m = new RegExp(`${name}\\(\\) returns numeric\\s+language sql immutable parallel safe as \\$\\$ select ([0-9.]+)`).exec(sqlText);
  check(m && Number(m[1]) === js, `cap ${name} matches SQL (js=${js} sql=${m ? m[1] : 'missing'})`);
}

/* Pull the seeded rows back out of the insert. Deliberately crude: it
   only has to notice that somebody changed one side and not the other. */
const seeded = new Map();
const rowRe = /\('([a-z0-9-]+)',\s*(\d+),\s*'[^']*',\s*'[^']*',\s*\n?\s*'(world|country|airport)',\s*'\{([^}]*)\}',\s*'(pax|cargo|both)',\s*'([^']+)',\s*'([^']+)',\s*([0-9.]+),\s*([0-9.]+),\s*'([^']*)',\s*(true|false)\)/g;
for (const m of sqlText.matchAll(rowRe)) {
  seeded.set(m[1], {
    v: Number(m[2]), scope: m[3], keys: m[4] ? m[4].split(',') : [], product: m[5],
    from: m[6], to: m[7], demand: Number(m[8]), price: Number(m[9]), reward: m[10], live: m[11] === 'true'
  });
}
check(seeded.size === EVENTS.length, `SQL seeds every calendar entry (js=${EVENTS.length} sql=${seeded.size})`);

for (const e of EVENTS) {
  const s = seeded.get(e.id);
  if (!s) { fail(`${e.id}: missing from the SQL seed`); continue; }
  const keys = e.scope.kind === 'world' ? [] : (e.scope.codes || e.scope.cc);
  const same =
    s.v === e.v && s.scope === e.scope.kind && s.keys.join(',') === keys.join(',') &&
    s.product === e.product && Date.parse(s.from) === Date.parse(e.from) &&
    Date.parse(s.to) === Date.parse(e.to) && s.demand === e.demand && s.price === e.price &&
    s.reward === (e.reward || '') && s.live === e.live;
  check(same, `${e.id}: browser entry matches SQL seed`);
}

/* ---- 2. the rules in the design document ---- */

const ids = new Set();
for (const e of EVENTS) {
  if (ids.has(e.id)) fail(`${e.id}: duplicate id`);
  ids.add(e.id);

  const from = Date.parse(e.from), to = Date.parse(e.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) { fail(`${e.id}: unparseable window`); continue; }
  if (to <= from) { fail(`${e.id}: window ends before it starts`); continue; }

  const days = (to - from) / DAY;
  check(days >= Events.MIN_DAYS && days <= Events.MAX_DAYS,
    `${e.id}: window is ${days} days (${Events.MIN_DAYS}-${Events.MAX_DAYS} allowed)`);
  check(e.demand >= Events.CAPS.demandMin && e.demand <= Events.CAPS.demandMax,
    `${e.id}: demand ${e.demand} within caps`);
  check(e.price >= 0 && e.price <= Events.CAPS.priceMax,
    `${e.id}: price uplift ${e.price} within cap`);
  check(['pax', 'cargo', 'both'].includes(e.product), `${e.id}: product '${e.product}' is valid`);
  check(Number.isInteger(e.v) && e.v >= 1 && e.v <= EVENT_CALENDAR_VERSION,
    `${e.id}: entry version ${e.v} is known`);

  if (e.scope.kind === 'country') {
    const bad = e.scope.cc.filter((c) => !COUNTRIES.has(c));
    check(bad.length === 0, `${e.id}: country scope names real countries${bad.length ? ` (unknown: ${bad})` : ''}`);
  } else if (e.scope.kind === 'airport') {
    const bad = e.scope.codes.filter((c) => !AIRPORT_BY_CODE[c]);
    check(bad.length === 0, `${e.id}: airport scope names real airports${bad.length ? ` (unknown: ${bad})` : ''}`);
  } else {
    check(e.scope.kind === 'world', `${e.id}: scope kind '${e.scope.kind}' is valid`);
  }
}

/* Crowding. Drafts count: the whole point of a calendar is to see the
   collision before the window opens, not after. */
const overlaps = (a, b) => Date.parse(a.from) < Date.parse(b.to) && Date.parse(b.from) < Date.parse(a.to);
const scopeHits = (e) => e.scope.kind === 'world' ? null
  : new Set(e.scope.kind === 'airport' ? e.scope.codes
      : AIRPORTS.filter((a) => e.scope.cc.includes(a.cc)).map((a) => a.code));
const sharesGround = (a, b) => {
  const x = scopeHits(a), y = scopeHits(b);
  if (!x || !y) return true;                           // world touches everywhere
  for (const c of x) if (y.has(c)) return true;
  return false;
};

for (const e of EVENTS) {
  const concurrent = EVENTS.filter((o) => o !== e && overlaps(e, o));
  check(concurrent.length + 1 <= Events.MAX_OVERLAP,
    `${e.id}: at most ${Events.MAX_OVERLAP} events at once (${concurrent.length + 1} here)`);
  for (const o of concurrent) {
    if (o.id < e.id) continue;
    check(!sharesGround(e, o), `${e.id} and ${o.id}: overlapping windows do not share airports`);
  }
}

/* ---- 3. the resolver ---- */

const anyAirport = AIRPORTS[0].code;
const whileDrafted = Events.modifiers(anyAirport, 'both', Date.parse('2027-07-05T00:00:00Z'));
check(whileDrafted.demand === 1 && whileDrafted.price === 0 && whileDrafted.ids.length === 0,
  'a draft changes nothing, even inside its own window');
check(EVENTS.every((e) => !e.live), 'stage E0: no entry is live');

check(Events.clampDemand(99) === Events.CAPS.demandMax && Events.clampDemand(0) === Events.CAPS.demandMin,
  'demand is clamped to the caps, not trusted');
check(Events.clampPrice(9) === Events.CAPS.priceMax && Events.clampPrice(-1) === 0,
  'price uplift is clamped to the cap, not trusted');

/* The max-not-sum rule, on a throwaway pair so the shipped calendar does
   not have to contain a collision to prove it. */
const saved = Events.all.slice();
Events.all.length = 0;
Events.all.push(
  { id: 'tmp-a', v: 1, title: 'a', scope: { kind: 'world' }, product: 'both',
    from: '2030-01-01T00:00:00Z', to: '2030-01-08T00:00:00Z', demand: 1.35, price: 0.12, live: true },
  { id: 'tmp-b', v: 1, title: 'b', scope: { kind: 'world' }, product: 'both',
    from: '2030-01-02T00:00:00Z', to: '2030-01-09T00:00:00Z', demand: 1.25, price: 0.15, live: true });
const both = Events.modifiers(anyAirport, 'pax', Date.parse('2030-01-03T00:00:00Z'));
check(both.demand === 1.35, `overlapping demand takes the larger, not the product (got ${both.demand})`);
check(both.price === 0.15, `overlapping price takes the larger, not the sum (got ${both.price})`);
check(both.ids.join(',') === 'tmp-a,tmp-b', 'both contributing events are named');
const before = Events.modifiers(anyAirport, 'pax', Date.parse('2029-12-31T00:00:00Z'));
check(before.demand === 1 && before.price === 0, 'outside every window the result is neutral');
const atEnd = Events.modifiers(anyAirport, 'pax', Date.parse('2030-01-09T00:00:00Z'));
check(atEnd.ids.length === 0, 'the window is half-open: an event is over at its end instant');
Events.all.length = 0;
saved.forEach((e) => Events.all.push(e));

/* ---- 4. pop-up events (stage E1) ---- */

const P = Events.POPUP;
check(P.enabled === false && P.local === true,
  'stage E1: pop-ups are dark online and live in local play');

/* The flag has to actually gate it, not just be read somewhere. */
const onlineState = { airlineId: '9f2c4d1e-7a3b-4c55-9e10-2b7d6f8a1c03', carrier: 'Online Air', home: 'AMS',
  claims: {}, flights: [], fleet: [{ id: 'WE101', type: 'do228', freeAt: 0, at: 'AMS' }] };
check(Sim.popupFor(onlineState, Sim.now()) === null, 'an online airline is offered no pop-up');

/* The constants the SQL generator reads back. Same crude mirror test as
   the calendar: it only has to notice one side moving. */
const popSql = read('supabase', 'migrations', '0021_popups.sql');
for (const [name, js] of [['popup_window_ms', P.windowMs], ['popup_life_ms', P.lifeMs]]) {
  const m = new RegExp(`${name}\\(\\) returns bigint\\s+language sql immutable parallel safe as \\$\\$ select \\(([^)]+)\\)::bigint`).exec(popSql);
  check(m && eval(m[1]) === js, `${name} matches SQL (js=${js} sql=${m ? m[1] : 'missing'})`);
}
for (const [name, js] of [['popup_chance', P.chance], ['popup_premium_max', P.premium], ['popup_premium_min', P.premiumMin]]) {
  const m = new RegExp(`${name}\\(\\) returns numeric\\s+language sql immutable parallel safe as \\$\\$ select ([0-9.]+)`).exec(popSql);
  check(m && Number(m[1]) === js, `${name} matches SQL (js=${js} sql=${m ? m[1] : 'missing'})`);
}
const sqlKinds = /popup_kind\(i int\)[\s\S]*?array\[([^\]]+)\]/.exec(popSql);
check(sqlKinds && sqlKinds[1].replace(/'/g, '').split(',').join(',') === P.kinds.map((k) => k.id).join(','),
  'pop-up kinds are in the same order in SQL');
for (const k of P.kinds) {
  const pool = k.pool === 'home' ? -1 : k.pool;
  check(new RegExp(`when '${k.id}' then ${pool}\\b`).test(popSql.replace(/\s+/g, ' ')),
    `kind ${k.id}: pool ${pool} matches SQL`);
  check(new RegExp(`when '${k.id}' then ${k.lift.toFixed(2)}`).test(popSql.replace(/\s+/g, ' ')),
    `kind ${k.id}: lift ${k.lift} matches SQL`);
}

/* Behaviour. Sample across airlines, windows and origins: anything that
   only shows up for one seed is the bug worth catching. */
const keys = ['9f2c4d1e-7a3b-4c55-9e10-2b7d6f8a1c03', 'local:Westermaat', 'local:Kestrel Air'];
const codes = ['AMS', 'KEF', 'FCO', 'PPT', 'LHR'];
let made = 0, tried = 0, worstPremium = 0, shortest = Infinity;
const byKey = {};
for (const key of keys) {
  byKey[key] = new Set();
  for (let win = 1000; win < 1240; win++) {
    for (const code of codes) {
      tried++;
      const o = Sim.buildPopup(key, win, code, 'AMS', 0);
      if (!o) continue;
      made++;
      byKey[key].add(`${win}:${o.kind}:${o.B.code}`);
      worstPremium = Math.max(worstPremium, o.premium);
      shortest = Math.min(shortest, o.dist);
      if (o.id !== 'p' + win) fail(`${key} ${win} ${code}: id is ${o.id}`);
      if (o.A.code !== code) fail(`${key} ${win} ${code}: left from ${o.A.code}`);
      if (o.B.code === code) fail(`${key} ${win} ${code}: flies to itself`);
      if (o.expiresAt !== o.openAt + P.lifeMs) fail(`${key} ${win} ${code}: wrong expiry`);
      if (o.openAt < win * P.windowMs || o.openAt >= (win + 1) * P.windowMs) fail(`${key} ${win} ${code}: opens outside its window`);
      if (o.urgency !== 1 + o.premium) fail(`${key} ${win} ${code}: premium not applied as urgency`);
    }
  }
}
check(made > 0, `generator produced ${made} pop-ups from ${tried} attempts`);
check(worstPremium <= P.premium, `premium never exceeds the ${P.premium} ceiling (worst ${worstPremium.toFixed(3)})`);
check(shortest >= Sim.MIN_HOP, `no pop-up shorter than the minimum hop (shortest ${shortest} km)`);

const rate = made / tried;
check(Math.abs(rate - P.chance) < 0.08,
  `roughly ${Math.round(P.chance * 100)}% of windows hold one (measured ${Math.round(rate * 100)}%)`);

const a = Sim.buildPopup(keys[0], 1234, 'AMS', 'AMS', 0);
const b = Sim.buildPopup(keys[0], 1234, 'AMS', 'AMS', 0);
check(JSON.stringify(a) === JSON.stringify(b), 'same airline, window and airport give the identical job');
const jobsOf = (k) => [...byKey[k]].sort().join('|');
const shared = [...byKey[keys[0]]].filter((j) => byKey[keys[1]].has(j)).length;
check(jobsOf(keys[0]) !== jobsOf(keys[1]) && shared < byKey[keys[0]].size / 2,
  `two airlines on the same apron are offered different jobs (${shared} of ${byKey[keys[0]].size} coincide)`);

/* Positioning deals fly toward base — the one kind whose destination is
   not seeded, and the one that would quietly break if home went missing. */
let positioning = 0;
for (let win = 1000; win < 1400; win++) {
  const o = Sim.buildPopup(keys[0], win, 'FCO', 'AMS', 0);
  if (o && o.kind === 'positioning') { positioning++; if (o.B.code !== 'AMS') fail(`positioning deal at FCO goes to ${o.B.code}, not home`); }
}
check(positioning > 0, `positioning deals point at base (${positioning} sampled)`);
let away = 0;
for (let win = 1000; win < 1400; win++) {
  const o = Sim.buildPopup(keys[0], win, 'AMS', 'AMS', 0);
  if (o && o.kind === 'positioning') away++;
}
check(away === 0, `no positioning deal for an aircraft already at base (${away} found)`);

/* Only what the standing aircraft can fly. A Do228 without a cargo shed:
   1400 km with passengers, no freight at all. */
let wrong = 0, offered = 0;
for (let win = 1000; win < 1400; win++) {
  const o = Sim.buildPopup(keys[0], win, 'AMS', 'AMS', 0, { pax: 1400, cargo: 0 });
  if (!o) continue;
  offered++;
  if (o.cargo || o.dist > 1400) wrong++;
}
check(offered > 0 && wrong === 0, `every pop-up offered to a first aircraft can be flown (${offered} sampled, ${wrong} not)`);

/* ---- 5. taking, losing and refusing a pop-up, in local play ---- */

/* The clock is the player's, so the tests hold it still and move it. */
const realNow = Date.now;
let clockAt = realNow();
Date.now = () => clockAt;
const toGame = (g) => { clockAt += (g - Sim.now()) / Sim.TIME_SCALE; };

function player(planes = 2) {
  const s = Sim.freshSave('Kestrel Air', 'AMS');
  s.flown = 1;                                             // the first session is over
  for (let i = 1; i < planes; i++) {
    s.fleet.push({ id: 'WE' + (101 + i), type: 'do228', freeAt: s.fleet[0].freeAt, at: 'AMS', cond: 100, hours: 0 });
  }
  return s;
}
/* Move on to the next window that offers this airline something. */
function nextPopup(s, from) {
  for (let win = from; win < from + 200; win++) {
    for (let step = 0; step < 24; step++) {
      toGame(win * P.windowMs + step * P.windowMs / 24 + 1000);
      s.fleet.forEach((a) => { a.freeAt = Math.min(a.freeAt, Sim.now()); });
      const o = Sim.popupFor(s, Sim.now());
      if (o) return o;
    }
  }
  throw new Error('no pop-up in 200 windows');
}
const start = Sim.popupWindowOf(Sim.now()) + 1;

/* accept and claim */
let s = player();
let o = nextPopup(s, start);
const f = Sim.accept(s, o, 'WE101');
check(typeof f === 'object' && f.id === o.id && s.flights.length === 1 && s.claims[o.id] === true,
  'taking a pop-up books the flight and claims it');
check(f.departAt <= o.expiresAt && f.pay - f.cost === Sim.quote(player(), o, s.fleet[0]).net,
  'it leaves before it expires and pays what was quoted');
check(Sim.accept(s, o, 'WE102') === 'That job has gone.' && s.flights.length === 1,
  'the same card cannot be taken a second time');
check(Sim.popupFor(s, Sim.now()) === null, 'a taken pop-up is not offered again');

/* expiry and late */
s = player();
o = nextPopup(s, start);
toGame(o.expiresAt);
check(Sim.accept(s, o, 'WE101') === 'That job has gone.' && s.flights.length === 0 && !s.claims[o.id],
  'an expired pop-up cannot be taken');
check(Sim.popupFor(s, Sim.now()) === null, 'and it is off the screen');
s = player();
o = nextPopup(s, start);
s.flights.push({ id: 'x', acId: 'WE101', from: 'AMS', to: o.A.code, departAt: Sim.now() - 1000, arriveAt: o.expiresAt + 3600000 });
check(Sim.unfit(s, o, s.fleet[0], Sim.MAX_FERRY) === 'late' && typeof Sim.accept(s, o, 'WE101') === 'string',
  'nothing is queued on an aircraft that lands after the offer has gone');

/* decline */
s = player();
o = nextPopup(s, start);
const cash = s.cash;
Sim.declinePopup(s, o);
check(Sim.popupFor(s, Sim.now()) === null && s.cash === cash, 'declining is free and it stays declined');
check(Sim.accept(s, o, 'WE101') === 'That job has gone.', 'a declined card cannot be taken after all');

/* pruning */
const old = o.id;
s.claims['p1'] = true;
s.claims[o.id] = true;
toGame((o.win + 1) * P.windowMs + 1000);
Sim.resolve(s);
check(!s.claims.p1 && !s.claims[old] && !s.popupsDeclined[old] && !s.popupShown,
  'claims and declines of past windows are dropped');

/* one window, one job */
s = player();
s.fleet[1].at = 'LHR';
o = nextPopup(s, start);
const same = (x) => x && x.id === o.id && x.A.code === o.A.code && x.B.code === o.B.code;
const there = s.fleet.find((a) => a.at === o.A.code);
s.flights.push({ id: 'x', acId: there.id, from: o.A.code, to: 'CDG', departAt: Sim.now() - 1000, arriveAt: Sim.now() + 3600000 });
check(same(Sim.popupFor(s, Sim.now())), 'the offer stays the same job when its aircraft takes off');
s.flights.length = 0;
there.type = 'a333';
check(same(Sim.popupFor(s, Sim.now())), 'and when a different aircraft stands there');

/* The ceiling is on profit, against the same leg as an ordinary job. */
let over = 0, quoted = 0, best = 0;
for (const focus of [null, 'charter']) {
  s = player(1);
  s.focus = focus;
  for (let win = start; win < start + 400; win++) {
    for (const code of ['AMS', 'LHR', 'FCO']) {
      const p = Sim.buildPopup('local:Kestrel Air', win, code, 'AMS', Sim.now(), { pax: 1400, cargo: 0 });
      if (!p) continue;
      s.fleet[0].at = code;
      const q = Sim.quote(s, p, s.fleet[0]);
      const usual = Sim.quote(s, { ...p, popup: false, urgency: 1 }, s.fleet[0]).net;
      quoted++;
      if (usual > 0) { best = Math.max(best, q.net / usual - 1); if (q.net > usual * (1 + P.premium)) over++; }
      else if (q.net > usual) over++;
    }
  }
}
check(quoted > 0 && over === 0,
  `no pop-up nets more than ${P.premium * 100}% over the usual (${quoted} quoted, best +${Math.round(best * 100)}%)`);
Date.now = realNow;

console.log(fails ? `\n${fails} event calendar failure(s)` : '\nall event calendar checks passed');
process.exit(fails ? 1 : 0);
