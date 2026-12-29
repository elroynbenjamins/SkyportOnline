import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let now = Date.UTC(2026, 11, 17, 22, 14);
class TestDate extends Date { static now() { return now; } }
const memory = new Map(), nodes = new Map();
const node = id => {
  if (!nodes.has(id)) nodes.set(id, { hidden: false, textContent: '', value: 0,
    classList: { add() {}, remove() {} }, closest() { return null; } });
  return nodes.get(id);
};
const ctx = vm.createContext({ Date: TestDate, localStorage: {
  getItem: k => memory.get(k) || null, setItem: (k,v) => memory.set(k,v), removeItem: k => memory.delete(k)
}, document: { getElementById: node, querySelector: () => null }, console });
for (const name of ['data', 'events', 'sim', 'net', 'guide']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'src', name+'.js'), 'utf8'), ctx);
}
const { Guide, Sim, Store } = ctx;
await Store.found('Test Air', 'AMS');
const state = await Store.init();
const key = Guide.key(state);
assert.equal(Guide.fresh(state), true);
let mode = 'map', guide;
const hooks = { state: () => state, mode: () => mode, navigate: m => {
  mode = m; guide.update('view:' + m);
}, layout() {} };
guide = Guide.create(state, hooks);
const current = () => JSON.parse(memory.get(key));
const step = n => assert.equal(current().step, n);
const action = () => node('guideAction').onclick();
assert.equal(guide.initialView(), 'map'); step(0);
guide.update('view:accounts'); step(0); // out-of-order navigation
action(); step(1); action(); step(2);
guide.update('view:fleet'); guide.update('dispatch'); step(2); // no accepted job
// Select a real compatible job and settle using the real local economy.
let available = [];
for (let i=0; i<10 && !available.length; i++) {
  available = Array.from(Store.board(Sim.MAX_FERRY)).filter(o =>
    o.state === 'open' && !Sim.unfit(state,o,state.fleet[0],Sim.MAX_FERRY) && Sim.quote(state,o,state.fleet[0]).net > 0);
  if (!available.length) now += 60_000;
}
assert.ok(available.length, 'starter job available');
const cash = state.cash;
await Store.accept(available[0].id,state.fleet[0].id);
assert.ok(state.flights.length);
guide.update('sync'); step(3);
node('guidePause').onclick(); assert.equal(current().status,'paused');
guide.update('view:fleet'); step(3);
guide = Guide.create(state,hooks); assert.equal(guide.active(),false);
guide.resume(); step(4); assert.equal(mode,'fleet');
action(); step(5); guide.update('view:contracts'); step(5);
guide.update('gates'); step(6); action(); step(7); action(); step(8);
guide.update('sync'); step(8); // flight has not landed; no artificial XP/cash
now += Math.ceil((state.flights[0].arriveAt - Sim.now()) / Sim.TIME_SCALE) + 10_000;
await Store.settle(); assert.ok(state.xp>0); assert.ok(state.cash>cash);
guide.update('sync'); step(9); action(); assert.equal(current().status,'done');
guide = Guide.create(state,hooks); assert.equal(guide.active(),false);
guide.resume(); step(0); assert.equal(current().status,'active');
const other = Sim.freshSave('Other airline','AMS'); other.airlineId = 'distinct-id';
const otherGuide = Guide.create(other,hooks); assert.equal(otherGuide.initialView(),'map');
assert.notEqual(Guide.key(other),key);
const existing = Sim.freshSave('Existing','AMS'); existing.airlineId = 'existing-id'; existing.xp = 100;
assert.equal(Guide.create(existing,hooks).active(),false);
/* Surface access: bus station and train station add up, but only to the cap,
   and the cap never costs a player who has just one of them. */
const ground = Sim.freshSave('Ground Air','AMS');
const put = (kind, lv) => { ground.lots = (ground.lots||[]).filter(l => !l || l.b !== kind); ground.lots.push({ b: kind, lv, at: Date.now() }); };
assert.equal(Sim.surfaceFx(ground), 0);
put('bus', 1); assert.equal(Math.round(Sim.surfaceFx(ground)*1000), 20);
put('rail', 2); assert.equal(Math.round(Sim.surfaceFx(ground)*1000), 90);      // 2% + 7% is under the cap
put('bus', 3); assert.equal(Math.round(Sim.surfaceFx(ground)*1000), 120);
put('rail', 3); assert.equal(Sim.surfaceFx(ground), Sim.SURFACE_CAP);          // 5% + 11% is over it
ground.lots = [{ b: 'rail', lv: 3, at: Date.now() }];
assert.equal(Math.round(Sim.surfaceFx(ground)*1000), 110);
assert.ok(Sim.SURFACE_CAP + 0.20 <= 0.35, 'surface access plus shops stays inside the permanent passenger ceiling');

/* The breakdown the accounts show: every bonus named once, with the capped
   group reporting both what it would pay and what it does. */
ground.lots = [{ b:'bus', lv:3, at:Date.now() }, { b:'rail', lv:3, at:Date.now() }, { b:'shops', lv:3, at:Date.now() }];
ground.buildings = { office:3, gates:1, hangar:4, fuel:4, cargo:4 };
const groups = Sim.bonuses(ground), byTitle = Object.fromEntries(groups.map(g => [g.title, g]));
const surface = byTitle['Getting here from the ground'];
assert.equal(surface.rows.length, 2);
assert.equal(surface.capped, true);
assert.equal(Math.round(surface.raw*1000), 160); assert.equal(surface.paid, Sim.SURFACE_CAP);
assert.equal(byTitle['What else a passenger flight pays'].rows.length, 1);         // shops only; mail not built
assert.ok(!groups.some(g => g.rows.some(r => !r.value)), 'nothing worth nothing is listed');
assert.ok(groups.every(g => g.rows.length), 'no empty groups');
assert.equal(Sim.bonuses(Sim.freshSave('Bare','AMS')).length, 1);                  // a new airline: only its turnaround

console.log('PASS: ordered guide, real dispatch and settlement, pause/reload, replay, airline isolation, the capped surface-access bonus and the effective-bonus breakdown.');
