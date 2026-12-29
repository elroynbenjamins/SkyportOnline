/* ========================================================================
   net.js — the data layer.

   Two backends behind one interface:

     LocalStore     everything in localStorage, single player. This is what
                    runs when no Supabase config is present, so the game is
                    always playable by opening index.html.

     SupabaseStore  airline, fleet, money and the slot board live on the
                    server. Other players appear on your map.

   What does NOT change between them: background traffic. Those ~2,000
   aircraft are derived from the clock by sim.js on every client, so they
   cost the database nothing in either mode.
   ===================================================================== */

var Store = (function () {
  var cfg = (typeof window !== 'undefined' && window.AEROVIA_CONFIG) || {};
  var useRemote = !!(cfg.url && cfg.anonKey && window.supabase);
  var sb = null;
  var S = null;              // the live client-side state object
  var boardCache = { at: 0, rows: null, radius: -1 };
  var trafficCache = { at: 0, rows: [] };

  function money(n) { return Math.round(n); }

  /* Real airlines and computer ones in one list, most experience first. */
  function byXp(real) {
    return real.concat(Sim.npcList()).sort(function (a, b) { return b.xp - a.xp; }).slice(0, 100);
  }

  /* ---------------- shared shape ----------------
     Both backends produce the same object so ui.js never branches:
     { carrier, home, cash, xp, buildings{}, fleet[], flights[], log[] }
     cash is in whole euros on the client; the server stores cents.      */

  function told(err) { return err ? Promise.reject(new Error(err)) : Promise.resolve(); }

  /* =================== LOCAL =================== */
  var Local = {
    mode: 'local',
    init: function () { S = Sim.load(); return Promise.resolve(S); },
    found: function (name, home, color) { Sim.save(Sim.freshSave(name, home, color)); return Promise.resolve(); },
    settle: function () {
      var ev = Sim.resolve(S); Sim.save(S); return Promise.resolve(ev);
    },
    board: function (radius) { return Sim.board(Sim.now(), S, radius); },
    boardReady: function () { return true; },
    accept: function (offerId, acId) {
      var o = Sim.board(Sim.now(), S, Sim.MAX_FERRY).filter(function (x) { return x.id === offerId; })[0];
      var r = o ? Sim.accept(S, o, acId) : 'That job has gone.';
      return typeof r === 'string' ? Promise.reject(new Error(r)) : Promise.resolve(r);
    },
    /* Pop-up events. Local play only for now: see src/events.js. */
    popup: function () { return Sim.popupFor(S, Sim.now()); },
    acceptPopup: function (o, acId) {
      var r = Sim.accept(S, o, acId);
      return typeof r === 'string' ? Promise.reject(new Error(r)) : Promise.resolve(r);
    },
    declinePopup: function (o) { Sim.declinePopup(S, o); return Promise.resolve(); },
    cancelNext: function (acId) {
      var err = Sim.cancelNext(S, acId);
      return err ? Promise.reject(new Error(err)) : Promise.resolve();
    },
    buy: function (typeId) {
      var err = Sim.buy(S, typeId);
      return err ? Promise.reject(new Error(err)) : Promise.resolve();
    },
    upgrade: function (bid) {
      var err = Sim.upgrade(S, bid);
      return err ? Promise.reject(new Error(err)) : Promise.resolve();
    },
    service: function (acId) { return told(Sim.service(S, acId)); },
    flyHome: function (acId) { return told(Sim.flyHome(S, acId)); },
    sell: function (acId) { return told(Sim.sell(S, acId)); },
    buyUsed: function (id) { return told(Sim.buyUsed(S, id)); },
    lot: function (n, act, kind) {
      var err = Sim.lotAct(S, n, act, kind);
      return err ? Promise.reject(new Error(err)) : Promise.resolve();
    },
    sign: function (id) { var err = Sim.signContract(S, id); return err ? Promise.reject(new Error(err)) : Promise.resolve(); },
    drop: function (id) { var err = Sim.dropContract(S, id); return err ? Promise.reject(new Error(err)) : Promise.resolve(); },
    fly: function (id, acId) { var r = Sim.flyContract(S, id, acId); return typeof r === 'string' ? Promise.reject(new Error(r)) : Promise.resolve(r); },
    crewHire:   function (id) { return told(Sim.hire(S, id)); },
    crewAssign: function (crewId, acId) { return told(Sim.assign(S, crewId, acId)); },
    crewTrain:  function (crewId, course) { return told(Sim.train(S, crewId, course)); },
    crewLet:    function (crewId) { return told(Sim.dismiss(S, crewId)); },
    focus: function (id) { return told(Sim.setFocus(S, id)); },
    accounts: function () {
      var first = S.bookSince, ages = {};
      S.fleet.forEach(function (a) { ages[a.id] = a.since || first; });
      return Promise.resolve({ rows: S.book, log: S.log, since: first, ages: ages });
    },
    rename: function (name) { S.carrier = name; Sim.save(S); return Promise.resolve(); },
    paint: function (color) { S.color = paintOf(color).id; Sim.save(S); return Promise.resolve(); },
    places: function () { return Promise.resolve(S.seen); },
    ranking: function () {
      return Promise.resolve(byXp([{ id: 'me', name: S.carrier, home: S.home, color: S.color, xp: S.xp, level: Sim.levelOf(S.xp), fleet_size: S.fleet.length, flights_flown: Sim.flown(S) }]));
    },
    traffic: function () { return []; },        // no other players offline
    state: function () { return S; }
  };

  /* =================== SUPABASE =================== */
  /* When this browser last heard from the server about an airline. The
     welcome-back card needs to know how long you were gone. */
  function seenKey(id) { return 'aerovia.seen.' + id; }
  function lastSeen(id) { try { return +localStorage.getItem(seenKey(id)) || 0; } catch (e) { return 0; } }
  function markSeen(id) { try { localStorage.setItem(seenKey(id), Date.now()); } catch (e) { /* private window */ } }

  function rpc(fn, args) {
    return sb.rpc(fn, args || {}).then(function (r) {
      if (r.error) throw new Error(cleanError(r.error.message));
      return r.data;
    });
  }
  /* Postgres raises exceptions with a readable message; strip the noise. */
  function cleanError(m) {
    return String(m || 'Something went wrong.')
      .replace(/^.*?(?:ERROR:|error:)\s*/i, '')
      .replace(/\s*CONTEXT:[\s\S]*$/i, '')
      .trim();
  }

  /* The server works in real time; sim.js works in game time. Map one
     into the other here, once, so every renderer downstream stays
     scale-agnostic and needs no special case for remote data. */
  function shapeFromServer(j) {
    var a = j.airline;
    var realNow = Date.parse(j.server_now), scale = Sim.TIME_SCALE;
    var gameNow = Sim.now();
    var toGame = function (ts) { return gameNow + (Date.parse(ts) - realNow) * scale; };
    return {
      remote: true,
      airlineId: a.id,
      carrier: a.name,
      home: a.home,
      color: a.color === undefined ? '' : paintOf(a.color).id,       // '' on a server without 0013
      cash: a.cash / 100,                       // cents -> euros
      xp: a.xp,
      focus: a.focus || null,
      focusAt: a.focus_at ? Date.parse(a.focus_at) : 0,
      buildings: j.buildings,
      lots: (j.lots || []).reduce(function (out, l) {
        while (out.length < l.lot) out.push(null);
        out[l.lot - 1] = l.building ? { b: l.building, lv: l.level, at: Date.now() - (realNow - Date.parse(l.emptied_at)) } : {};
        return out;
      }, []),
      contracts: (j.contracts || []).map(function (c) {
        return { id: c.contract_id, from: c.from_code, to: c.to_code, dist: c.dist_km, cargo: c.cargo, tier: c.tier, client: c.client, want: c.want_type,
                 done: c.done, until: Date.now() - (realNow - Date.parse(c.until)), bonus: c.bonus / 100 };
      }),
      reps: j.reps || {}, signed: j.signed || [], kept: j.kept || 0, broken: j.broken || 0,
      fleet: (j.fleet || []).map(function (f) {
        var a = { id: f.reg, uuid: f.id, type: f.type_id,
                  at: f.at_code, freeAt: toGame(f.free_at) };
        if (f.cond != null) { a.cond = +f.cond; a.hours = +f.hours; if (f.care_at) a.careAt = toGame(f.care_at); }   // not on a server without 0014
        return a;
      }),
      used: j.used || [],
      flights: (j.flights || []).map(function (f) {
        return { id: f.id, acId: regOf(j, f.aircraft_id), acUuid: f.aircraft_id,
                 from: f.from_code, to: f.to_code, dist: f.dist_km,
                 ferry: f.ferry_km || 0, ferryFrom: f.ferry_from,
                 departAt: toGame(f.depart_at), arriveAt: toGame(f.arrive_at),
                 pay: f.pay / 100, cost: f.cost / 100, by: f.flown_by, contract: f.contract_id };
      }),
      log: (j.recent || []).map(function (l) {
        return { at: Date.parse(l.at), kind: l.kind,
                 amount: l.amount / 100, text: l.note, by: 'you' };
      }),
      crew: (j.crew || []).map(function (c) {
        return { id: c.id, role: c.role, name: c.name, age: c.age, xp: c.xp, legs: c.legs,
                 ac: c.aircraft_id ? regOf(j, c.aircraft_id) : null, done: c.courses_done || [],
                 hired: c.hired_at ? Date.now() - (realNow - Date.parse(c.hired_at)) : Date.now(),
                 until: c.training_until ? toGame(c.training_until) : 0, course: c.course };
      }),
      hired: j.hired || [], nextCrew: 1,
      claims: {},
      serverSkew: Date.parse(j.server_now) - Date.now()
    };
  }
  function regOf(j, uuid) {
    var m = (j.fleet || []).filter(function (f) { return f.id === uuid; })[0];
    return m ? m.reg : '??';
  }

  /* Where Supabase should send a player back to after an OAuth round
     trip. The page's own URL without query or hash, so it works the same
     on GitHub Pages, a custom domain and localhost. This exact value must
     be in the project's Auth -> URL Configuration -> Redirect URLs. */
  function returnTo() {
    return window.location.origin + window.location.pathname;
  }

  function unwrap(r) {
    if (r && r.error) throw r.error;
    return r && r.data;
  }

  var Remote = {
    mode: 'supabase',

    /* Everything about identity lives here so auth.js never has to know
       Supabase exists. No call in this object founds an airline or reads
       game state as a side effect -- the caller decides what happens
       next, because the gate, the naming step and the claim panel each
       need something different. */
    auth: {
      session: function () {
        if (!sb) sb = window.supabase.createClient(cfg.url, cfg.anonKey);
        return sb.auth.getSession().then(function (r) {
          return unwrap(r) && r.data.session;
        });
      },
      user: function () {
        if (!sb) return Promise.resolve(null);
        return sb.auth.getUser()
          .then(function (r) { return (r && r.data && r.data.user) || null; })
          .catch(function () { return null; });
      },
      signIn: function (email, pass) {
        return sb.auth.signInWithPassword({ email: email, password: pass }).then(unwrap);
      },
      signUp: function (email, pass) {
        return sb.auth.signUp({
          email: email, password: pass,
          options: { emailRedirectTo: returnTo() }
        }).then(unwrap);
      },
      oauth: function (provider) {
        return sb.auth.signInWithOAuth({
          provider: provider, options: { redirectTo: returnTo() }
        }).then(unwrap);
      },
      guest: function () {
        return sb.auth.signInAnonymously().then(unwrap);
      },
      signOut: function () {
        return sb.auth.signOut().then(function () { S = null; });
      },

      /* Claiming a guest airline. updateUser adds the email and password
         to the SAME user row, so auth.uid() does not change and the
         airline, fleet and ledger carry over untouched. */
      claimEmail: function (email, pass) {
        return sb.auth.updateUser({ email: email, password: pass })
          .then(unwrap)
          .then(function (d) {
            /* With confirmations on, the email is pending until clicked. */
            var u = d && d.user;
            return { needsConfirm: !!(u && u.new_email) };
          });
      },
      claimProvider: function (provider) {
        return sb.auth.linkIdentity({
          provider: provider, options: { redirectTo: returnTo() }
        }).then(unwrap);
      },

      /* What this project actually has switched on. Public, needs only
         the publishable key, and it is how the gate decides which ways
         in to offer -- rather than showing a Google button that walks
         the player into a raw JSON error page. Enable a provider in the
         dashboard and the button appears; no code change. */
      settings: function () {
        return fetch(cfg.url + '/auth/v1/settings', { headers: { apikey: cfg.anonKey } })
          .then(function (r) { return r.ok ? r.json() : {}; })
          .catch(function () { return {}; });
      },

      /* The airports this server knows. It may be older than this page, and
         a home it has never heard of would be refused. */
      airports: function () {
        return sb.from('aerovia_airports').select('code').then(function (r) {
          if (r.error || !r.data || !r.data.length) return null;
          var m = {}; r.data.forEach(function (a) { m[a.code] = true; }); return m;
        });
      },
      state: function () { return rpc('aerovia_state'); },
      found: function (name, home, color) {
        return rpc('aerovia_found_airline', { p_name: name, p_home: home || cfg.home || 'AMS' }).then(function (r) {
          return rpc('aerovia_paint', { p_color: paintOf(color).id }).catch(function () {}).then(function () { return r; });
        });
      }
    },

    /* Loads game state for whoever is signed in. Returns null when there
       is no session or no airline yet; the caller shows the auth gate. */
    init: function () {
      if (!sb) sb = window.supabase.createClient(cfg.url, cfg.anonKey);
      return sb.auth.getSession()
        .then(function (r) {
          if (!(r.data && r.data.session)) return null;
          return rpc('aerovia_state').then(function (j) {
            if (!j || !j.airline) return null;
            S = shapeFromServer(j);
            var was = lastSeen(S.airlineId);              // in game time, as a local save has it
            if (was) S.seenAt = Sim.now() - (Date.now() - was) * Sim.TIME_SCALE;
            return S;
          });
        });
    },
    settle: function () {
      return rpc('aerovia_settle').then(function (res) {
        return rpc('aerovia_state').then(function (j) {
          var kept = S && S.kept, broken = S && S.broken;
          var stars = Sim.crewWas(S || {});        // to see who the server has promoted
          S = Object.assign(S || {}, shapeFromServer(j));
          /* one line for the flights you planned and one for those your schedulers
             planned; the server tells the money for both together */
          var n = (res && res.landed) || 0, auto = Math.min(n, (res && res.by_scheduler) || 0), ev = [];
          var said = function (k, by, amount) {
            if (k) ev.push({ kind: 'landed', n: k, text: k + ' flight' + (k > 1 ? 's' : '') + ' landed', amount: amount, by: by, at: Date.now() });
          };
          said(n - auto, 'you', (res.earned || 0) / 100);
          said(auto, 'scheduler', n - auto ? 0 : (res.earned || 0) / 100);
          if (res && res.cared) ev.push({ kind: 'service', n: res.cared, text: res.cared + ' aircraft serviced', amount: -(res.care_cost || 0) / 100, by: 'scheduler', at: Date.now() });
          S.log.filter(function (l) { return l.kind === 'contract'; }).slice(0, Math.max(0, S.kept - kept) || 0).forEach(function (l) {
            ev.push({ kind: 'contract', text: l.text, amount: l.amount, by: 'you', at: Date.now() });
          });
          if (S.broken > broken) ev.push({ kind: 'missed', text: 'You missed the deadline of a contract', amount: 0, by: 'you', at: Date.now() });
          ev = ev.concat(Sim.crewRisen(S, stars, Date.now()));
          markSeen(S.airlineId);
          return ev;
        });
      });
    },
    board: function (radius) {
      /* served from a short cache; asked for again when the radius changes */
      if (radius !== boardCache.radius) boardCache = { at: 0, rows: null, radius: radius };
      if (Date.now() - boardCache.at > 4000) {
        var mine = boardCache; mine.at = Date.now();
        rpc('aerovia_board', { p_radius: radius }).then(function (rows) {
          mine.failed = false;
          mine.rows = (rows || []).map(function (r) {
            var A = AIRPORT_BY_CODE[r.from_code], B = AIRPORT_BY_CODE[r.to_code];
            return {
              id: r.offer_id,
              A: A, B: B,
              dist: r.dist_km, cargo: r.cargo, want: AC_BY_ID[r.want_type],
              /* The server does not send what is going on around the job:
                 events are a pure function of the clock and the two
                 airports, so this side works out the same answer. */
              event: A && B ? Sim.offerEvent(r.offer_id, A, B, r.cargo) : null,
              state: r.mine ? 'mine' : (r.taken_by ? 'gone' : 'open'),
              rival: r.taken_by || '', rivalAt: r.rival_ms, load: r.load, urgency: r.urgency, urgent: r.urgency > 1,
              mult: 1                         // the server has no congestion model
            };
          }).filter(function (r) { return r.A && r.B && r.want; });
        }).catch(function () { mine.failed = true; });
      }
      return boardCache.rows || [];
    },
    boardReady: function () { return !!boardCache.rows; },
    boardFailed: function () { return !!boardCache.failed; },
    accept: function (offerId, acId) {
      var a = Sim.findAc(S, acId);
      if (!a) return Promise.reject(new Error('No such aircraft.'));
      return rpc('aerovia_accept_slot', { p_offer_id: offerId, p_aircraft: a.uuid })
        .then(function () {
          (boardCache.rows || []).forEach(function (o) { if (o.id === offerId) o.state = 'mine'; });
          boardCache.at = 0; return Remote.refresh();
        });
    },
    /* Dark online: the server has the generator but not the accept path,
       so offering one here would be an offer nobody could take. */
    popup: function () { return null; },
    cancelNext: function (acId) {
      return rpc('aerovia_cancel_next', { p_aircraft: Sim.findAc(S, acId).uuid })
        .then(function () { boardCache.at = 0; return Remote.refresh(); });
    },
    buy: function (typeId) {
      return rpc('aerovia_buy_aircraft', { p_type: typeId }).then(Remote.refresh);
    },
    upgrade: function (bid) {
      return rpc('aerovia_upgrade_building', { p_building: bid }).then(Remote.refresh);
    },
    service: function (acId) { return rpc('aerovia_service', { p_aircraft: Sim.findAc(S, acId).uuid }).then(Remote.refresh); },
    flyHome: function (acId) { return rpc('aerovia_fly_home', { p_aircraft: Sim.findAc(S, acId).uuid }).then(Remote.refresh); },
    sell: function (acId) { return rpc('aerovia_sell', { p_aircraft: Sim.findAc(S, acId).uuid }).then(function () { boardCache.at = 0; return Remote.refresh(); }); },
    buyUsed: function (id) { return rpc('aerovia_buy_used', { p_id: id }).then(Remote.refresh); },
    lot: function (n, act, kind) {
      return rpc('aerovia_lot', { p_lot: n + 1, p_act: act, p_building: kind || null }).then(Remote.refresh);
    },
    crewHire: function (id) { return rpc('aerovia_hire', { p_id: id }).then(Remote.refresh); },
    crewAssign: function (crewId, acId) {
      var a = acId && Sim.findAc(S, acId);
      return rpc('aerovia_crew_assign', { p_crew: crewId, p_aircraft: a ? a.uuid : null }).then(Remote.refresh);
    },
    crewTrain: function (crewId, course) { return rpc('aerovia_crew_train', { p_crew: crewId, p_course: course }).then(Remote.refresh); },
    crewLet: function (crewId) { return rpc('aerovia_crew_release', { p_crew: crewId }).then(Remote.refresh); },
    focus: function (id) { return rpc('aerovia_set_focus', { p_focus: id }).then(Remote.refresh); },
    sign: function (id) { return rpc('aerovia_sign', { p_id: id }).then(Remote.refresh); },
    drop: function (id) { return rpc('aerovia_drop', { p_id: id }).then(Remote.refresh); },
    fly: function (id, acId) { return rpc('aerovia_fly', { p_id: id, p_aircraft: Sim.findAc(S, acId).uuid }).then(Remote.refresh); },
    ranking: function () {
      return Promise.all([sb.from('aerovia_leaderboard').select('*').then(unwrap), Remote.npcs()]).then(function (r) { return byXp(r[0] || []); });
    },
    /* How many computer airlines there still are. A server without 0012 has
       no say in it, and then all of them fly. */
    npcs: function () {
      return rpc('aerovia_npc_count').then(Sim.setNpcs).catch(function () {});
    },
    /* the books, already added up per step of the chart that asked */
    accounts: function (from, step) {
      return rpc('aerovia_accounts', { p_since: new Date(from).toISOString(), p_step: step / 1000,
                                       p_offset: -new Date().getTimezoneOffset() * 60 }).then(function (j) {
        var euros = function (r) {
          var e = Object.assign({}, r, { at: Date.parse(r.at) });
          ['pay', 'cost', 'amount'].forEach(function (k) { if (e[k] != null) e[k] /= 100; });
          if (e.kind === 'flight') { e.fee = (e.fee || 0) / 100; e.dur = e.dur * 1000; }
          return e;
        };
        var ages = {}; Object.keys(j.ages).forEach(function (k) { ages[k] = Date.parse(j.ages[k]); });
        return { rows: j.rows.map(euros), log: j.log.map(euros), since: Date.parse(j.since), ages: ages };
      });
    },
    rename: function (name) { return rpc('aerovia_rename', { p_name: name }).then(Remote.refresh); },
    paint: function (color) { return rpc('aerovia_paint', { p_color: paintOf(color).id }).then(Remote.refresh); },
    /* Every airport landed at. A server without 0013 can only tell from the
       last page of the logbook. */
    places: function () {
      var out = {}, add = function (code, n, at) { var x = out[code]; out[code] = x ? { n: x.n + n, at: Math.min(x.at, at) } : { n: n, at: at }; };
      return rpc('aerovia_places').then(function (rows) {
        rows.forEach(function (r) { add(r.code, r.n, Date.parse(r.first)); }); return out;
      }).catch(function () {
        return Remote.accounts(Date.now() - 3600000, 300000).then(function (d) {
          d.log.forEach(function (e) { if (e.kind === 'flight' && AIRPORT_BY_CODE[e.to]) add(e.to, 1, e.at); }); return out;
        });
      });
    },
    refresh: function () {
      return rpc('aerovia_state').then(function (j) {
        Object.assign(S, shapeFromServer(j)); return S;
      });
    },
    /* Real carriers in the air. Same two timestamps as everything else,
       so the renderer interpolates them with no special case. */
    traffic: function () {
      if (Date.now() - trafficCache.at > 5000) {
        trafficCache.at = Date.now();
        sb.from('aerovia_live_traffic').select('*').limit(400).then(function (r) {
          if (!r.error) {
            trafficCache.rows = (r.data || []).filter(function (f) { return !f.is_mine; })
              .map(function (f) {
                var rn = Date.now(), gn = Sim.now(), sc = Sim.TIME_SCALE;
                return { carrier: f.carrier, color: f.color, from: f.from_code, to: f.to_code, dist: f.dist_km,
                         ferry: f.ferry_km || 0, ferryFrom: f.ferry_from, type: AC_BY_ID[f.type_id],
                         departAt: gn + (Date.parse(f.depart_at) - rn) * sc,
                         arriveAt: gn + (Date.parse(f.arrive_at) - rn) * sc };
              }).filter(function (f) { return AIRPORT_BY_CODE[f.from] && AIRPORT_BY_CODE[f.to]; });
          }
        });
      }
      return trafficCache.rows;
    },
    state: function () { return S; }
  };

  var active = useRemote ? Remote : Local;
  /* Every other airline, for the map: the last ranking, asked for once a minute. */
  var others = { at: 0, rows: [] };
  active.airlines = function () {
    if (Date.now() - others.at > 60000) {
      others.at = Date.now();
      active.ranking().then(function (r) { others.rows = r.filter(function (x) { return x.id !== (S.airlineId || 'me'); }); }).catch(function () {});
    }
    return others.rows;
  };
  active.isRemote = useRemote;
  return active;
})();
