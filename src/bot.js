// Hotel Autopilot: runs the hotel day by itself through the hotel API.
import fs from 'node:fs';
import path from 'node:path';
import { get, post, arr, ROOT, getHotelTime } from './api.js';
import { classifyMessage, buildReply, parseComment, parseNotice, toMin, fmt } from './rules.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RANK = { single: 1, double: 2, family: 3 };
const typeOf = (no) => { const d = String(no).slice(-1); return d <= '2' ? 'single' : d <= '4' ? 'double' : 'family'; };
const floorOf = (no) => Number(String(no).slice(0, -2));
const truthy = (v) => v === true || v === 1 || /^(true|yes|1)$/i.test(String(v ?? ''));
const PREASSIGN_MIN = 60;   // hold a room this many hotel minutes before arrival
const GIVE_UP_MIN = 35;     // a guest leaves after 30 minutes without a room

// ---------- Logging ----------
const LOG_DIR = path.join(ROOT, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const logFile = path.join(LOG_DIR, `run-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
const COLORS = { assign: 32, move: 92, clean: 36, repair: 35, reply: 34, notice: 41, warn: 33, error: 31, info: 90, event: 37, done: 42 };
function log(kind, msg) {
  const line = `[${fmt(now())}] ${kind.toUpperCase().padEnd(6)} ${msg}`;
  console.log(`\x1b[${COLORS[kind] || 0}m${line}\x1b[0m`);
  fs.appendFileSync(logFile, line + '\n');
}

// ---------- State ----------
const S = {
  rooms: new Map(),        // room -> { room, raw, type, occupied_by, clean, cleaner_inside }
  bookings: new Map(),     // id -> booking
  arrived: new Map(),      // id -> hotel minute they arrived
  gone: new Set(),         // cancelled / checked out / gave up
  assigned: new Map(),     // id -> room
  dirtySince: new Map(),
  cleaning: new Map(),     // room -> hotel minute started
  urgentClean: new Set(),
  cooldown: new Map(),     // room -> ms timestamp before retrying a failed clean
  repairQueue: [],
  repairing: null,
  broken: new Set(),
  autoBlocked: new Map(),
  mustClean: new Set(),    // rooms a notice says must be clean
  recheck: new Set(),
  givenUp: new Set(),
  confirmed: new Set(),    // bookings the API has shown inside a room
  handledMsgs: new Set(),  // message ids processed in this run
  repairBusyUntil: null,   // hotel minute the repair person is free (from API answers)

  warned: new Set(),
  prefsCache: new Map(),
  next: 0,
  cleanersOverride: null,
  preassignOff: false,
  firstSync: true,
  stats: { assigned: 0, moved: 0, cleans: 0, repairs: 0, replies: 0, escalated: 0, errors: 0 },
};
let control = {};
let needRooms = true;
let needBookings = false;
let lastBookingsAt = 0;

const now = () => toMin(getHotelTime()) ?? 0;
const sid = (x) => (x == null ? null : String(x));
const rawBooking = (id) => S.bookings.get(id)?.booking_id ?? id;
const rawRoom = (no) => S.rooms.get(no)?.raw ?? (isNaN(no) ? no : Number(no));
const rankOf = (no) => RANK[S.rooms.get(no)?.type] || RANK[typeOf(no)];
const cleaners = () => control.cleaners ?? S.cleanersOverride ?? 2;
// autoBlocked: room -> hotel minute the block ends (Infinity = until the day ends).
const isBlocked = (no) => (S.autoBlocked.has(no) && now() < S.autoBlocked.get(no)) || (control.blockedRooms || []).map(String).includes(no);

function readControl() {
  try { control = JSON.parse(fs.readFileSync(path.join(ROOT, 'control.json'), 'utf8')); } catch { control = {}; }
}

function occupantId(occ) {
  if (occ == null || occ === '') return null;
  const s = String(occ);
  if (S.bookings.has(s)) return s;
  for (const [id, b] of S.bookings) if (b.guest && String(b.guest).toLowerCase() === s.toLowerCase()) return id;
  return s; // unknown occupant still means the room is taken
}
function holderOf(no) {
  const r = S.rooms.get(no);
  if (r?.occupied_by) return occupantId(r.occupied_by);
  for (const [id, rm] of S.assigned) if (rm === no && !S.gone.has(id)) return id;
  return null;
}
const isStaying = (id) => S.arrived.has(id) && !S.gone.has(id);
function guestInside(no) {
  const r = S.rooms.get(no);
  if (r?.occupied_by) return true;
  const h = holderOf(no);
  return !!(h && S.arrived.has(h));
}

// ---------- Room choice ----------
function prefsFor(b) {
  const key = b.comment || '';
  if (!S.prefsCache.has(key)) S.prefsCache.set(key, parseComment(key));
  return S.prefsCache.get(key);
}

function needsFor(b) {
  const p = prefsFor(b);
  const kids = Number(b.children) || 0;
  const known = RANK[String(b.room_type || '').toLowerCase()];
  // Unknown booked type: aim big (an upgrade is always allowed), relax only as a last resort.
  const base = Math.max(known || 3, p.minRank || 0);
  let withKids = base;
  if (kids >= 2) withKids = 3; else if (kids === 1) withKids = Math.max(base, 2);
  return {
    base,
    unknownType: !known,
    minRank: withKids,
    hardFloors: truthy(b.step_free) ? [1] : p.hardFloors,
    commentFloors: p.commentFloors,
    notFloors: p.notFloors,
    preferFloors: p.preferFloors,
    room: p.room,
    notRooms: p.notRooms,
  };
}

function suits(no, need, useComment = true) {
  const f = floorOf(no);
  if (rankOf(no) < need.minRank) return false;
  if (need.hardFloors && !need.hardFloors.includes(f)) return false;
  if (useComment) {
    if (need.commentFloors && !need.commentFloors.includes(f)) return false;
    if (need.notFloors.includes(f) || need.notRooms.includes(no)) return false;
  }
  return true;
}

function nearRoomFor(b) {
  const c = prefsFor(b).raw;
  if (!c) return null;
  for (const [id, o] of S.bookings) {
    if (id === sid(b.booking_id)) continue;
    const name = String(o.guest || '').toLowerCase();
    if ((name.length > 3 && c.includes(name)) || c.includes(id.toLowerCase())) {
      const rm = S.assigned.get(id);
      if (rm) return rm;
    }
  }
  return null;
}

function cost(no, need, b, opt) {
  const f = floorOf(no);
  let c = (rankOf(no) - need.minRank) * 10;
  if (S.broken.has(no)) c += 40;
  if (need.preferFloors.length && !need.preferFloors.includes(f)) c += 5;
  if (!need.hardFloors && f === 1) c += 1.5; // keep floor 1 free for step-free guests
  if (opt.avoidFloor && f === opt.avoidFloor) c += 8;
  if (need.room === no) c -= 100;
  const near = nearRoomFor(b);
  if (near) c += Math.abs(floorOf(near) - f) * 3 + Math.abs((Number(near) % 100) - (Number(no) % 100)) * 0.5;
  return c;
}

function chooseRoom(b, opt = {}) {
  const need = needsFor(b);
  const self = sid(b.booking_id);
  const tries = [{ need, comment: true }];
  if (need.minRank > need.base) tries.push({ need: { ...need, minRank: need.base }, comment: true });
  if (opt.lastResort) tries.push({ need: { ...need, minRank: need.base }, comment: false });
  if (opt.lastResort && need.unknownType) tries.push({ need: { ...need, minRank: 2 }, comment: true }, { need: { ...need, minRank: 1 }, comment: true });
  for (const tr of tries) {
    const cands = [];
    for (const r of S.rooms.values()) {
      const no = r.room;
      if (no === opt.exclude || isBlocked(no)) continue;
      if (!r.clean || r.cleaner_inside || S.cleaning.has(no)) continue;
      const h = holderOf(no);
      if (h && h !== self) continue;
      if (!suits(no, tr.need, tr.comment)) continue;
      cands.push(no);
    }
    if (cands.length) {
      cands.sort((x, y) => cost(x, tr.need, b, opt) - cost(y, tr.need, b, opt) || x.localeCompare(y));
      return { room: cands[0], relaxed: tr !== tries[0] };
    }
  }
  return null;
}

// Dirty rooms that would suit this guest once cleaned.
function dirtyOptions(b) {
  const need = needsFor(b);
  return [...S.rooms.values()]
    .filter((r) => !r.clean && !r.cleaner_inside && !S.cleaning.has(r.room) && !guestInside(r.room) && !isBlocked(r.room))
    .filter((r) => suits(r.room, { ...need, minRank: need.base }, true) || suits(r.room, { ...need, minRank: need.base }, false))
    .map((r) => r.room)
    .sort((x, y) => rankOf(x) - rankOf(y) || x.localeCompare(y));
}

// ---------- Actions ----------
async function assign(id, no, reason) {
  const prev = S.assigned.get(id);
  try {
    await post('/assign', { booking_id: rawBooking(id), room: rawRoom(no) });
  } catch (e) {
    S.stats.errors++;
    log('error', `assign ${id} -> ${no} failed: ${e.message}`);
    return e;
  }
  S.assigned.set(id, no);
  const b = S.bookings.get(id) || {};
  if (prev && prev !== no && isStaying(id)) {
    S.stats.moved++;
    log('move', `${b.guest || id} moved ${prev} -> ${no} (${reason})`);
  } else {
    if (!prev) S.stats.assigned++;
    log('assign', `${b.guest || id} [${b.room_type || '?'}${truthy(b.step_free) ? ', step-free' : ''}${b.children ? `, ${b.children} kids` : ''}] -> room ${no} (${reason})`);
  }
  return true;
}

async function startClean(no, why) {
  try {
    await post('/clean', { room: rawRoom(no) });
  } catch (e) {
    if (e.status === 409 && /cleaner is already/i.test(e.message)) {
      S.cleaning.set(no, now()); // already being cleaned: fine
      S.urgentClean.delete(no);
      log('clean', `${no} already has a cleaner inside`);
      return;
    }
    S.stats.errors++;
    S.cooldown.set(no, Date.now() + 15000);
    log('error', `clean ${no} failed: ${e.message}`);
    return;
  }
  S.cleaning.set(no, now());
  S.urgentClean.delete(no);
  S.stats.cleans++;
  log('clean', `cleaner sent to ${no} (${why})`);
}

function queueRepair(no, urgent) {
  S.broken.add(no);
  if (S.repairing?.room === no || S.repairQueue.includes(no)) return;
  if (urgent) S.repairQueue.unshift(no); else S.repairQueue.push(no);
  log('repair', `room ${no} added to repair queue${urgent ? ' (urgent)' : ''}`);
}

// ---------- Planning passes ----------
async function allocate() {
  const t = now();
  const todo = [];
  for (const [id, b] of S.bookings) {
    if (S.gone.has(id) || S.givenUp.has(id)) continue;
    const cur = S.assigned.get(id);
    const arrivedAt = S.arrived.get(id);
    const need = needsFor(b);

    if (arrivedAt != null) {
      if (cur) {
        const r = S.rooms.get(cur);
        const otherInside = r?.occupied_by && occupantId(r.occupied_by) !== id;
        const confirmed = r?.occupied_by && !otherInside;
        if (!confirmed && S.confirmed.has(id)) {
          // They were in the room and now it is empty: they are checking out.
          S.gone.add(id);
          S.assigned.delete(id);
          continue;
        }
        if (!confirmed && (!r || otherInside || !r.clean || r.cleaner_inside)) {
          S.assigned.delete(id); // room from the report is not usable: find another
        } else {
          // Requirements changed while staying: a real reason to move.
          if (S.recheck.has(id) && !suits(cur, { ...need, minRank: need.base }, false)) {
            const pick = chooseRoom(b, { exclude: cur });
            if (pick) await assign(id, pick.room, 'booking changed, room no longer suitable');
          }
          continue;
        }
      }
      if (t - arrivedAt > GIVE_UP_MIN) {
        S.givenUp.add(id);
        log('warn', `${b.guest || id} waited too long and has likely left`);
        continue;
      }
      todo.push({ id, b, pri: 0, at: arrivedAt });
      continue;
    }

    if (S.preassignOff) continue;
    if (!b.room_type) { needBookings = true; continue; } // never hold a room without knowing its size
    const arrival = toMin(b.arrival_time);
    if (arrival == null) continue;
    if (cur) {
      const r = S.rooms.get(cur);
      const ok = r && r.clean && !isBlocked(cur) && !(r.occupied_by && occupantId(r.occupied_by) !== id) &&
        suits(cur, { ...need, minRank: need.base }, true);
      if (ok) continue;
      S.assigned.delete(id); // re-plan this guest (not a move: they have not arrived)
    }
    if (arrival - t <= PREASSIGN_MIN && t - arrival < 120) todo.push({ id, b, pri: 1, at: arrival });
  }
  S.recheck.clear();

  todo.sort((x, y) => x.pri - y.pri || x.at - y.at);
  for (const { id, b, pri } of todo) {
    const pick = chooseRoom(b, { lastResort: pri === 0 });
    if (pick) {
      const res = await assign(id, pick.room, pri === 0 ? 'guest arrived' : 'held before arrival' + (pick.relaxed ? ', best available' : ''));
      if (res !== true && pri === 1 && res?.status >= 400 && res.status < 500) {
        S.preassignOff = true;
        log('warn', 'API refused assigning before arrival; switching to assign-on-arrival only');
      }
      continue;
    }
    if (pri === 0) {
      const opts = dirtyOptions(b);
      if (opts.length) {
        if (!S.urgentClean.has(opts[0])) log('warn', `no clean room for ${b.guest || id}; rushing clean of ${opts[0]}`);
        S.urgentClean.add(opts[0]);
      } else if (!S.warned.has(id)) {
        S.warned.add(id);
        log('warn', `no suitable room at all for ${b.guest || id} right now; will keep trying`);
      }
    }
  }
}

async function cleaningPass() {
  const t = now();
  for (const [no, at] of S.cleaning) if (t - at > 60) S.cleaning.delete(no); // safety net
  const busy = new Set(S.cleaning.keys());
  for (const r of S.rooms.values()) if (r.cleaner_inside) busy.add(r.room);
  let free = cleaners() - busy.size;
  if (free <= 0) return;

  const dirty = [...S.rooms.values()].filter(
    (r) => !r.clean && !r.cleaner_inside && !S.cleaning.has(r.room) && !guestInside(r.room) && (S.cooldown.get(r.room) || 0) < Date.now(),
  );
  if (!dirty.length) return;

  // Rooms that upcoming guests will need get priority.
  const helpful = new Set();
  for (const [id, b] of S.bookings) {
    if (S.gone.has(id) || S.assigned.has(id)) continue;
    const arrival = S.arrived.get(id) ?? toMin(b.arrival_time);
    if (arrival == null || arrival - t > 180) continue;
    if (!chooseRoom(b, { lastResort: true })) dirtyOptions(b).slice(0, 1).forEach((no) => helpful.add(no));
  }
  const key = (r) => [S.urgentClean.has(r.room) ? 0 : 1, helpful.has(r.room) ? 0 : 1, S.dirtySince.get(r.room) ?? t];
  dirty.sort((a, b) => { const ka = key(a), kb = key(b); return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2]; });

  for (const r of dirty) {
    if (free <= 0) break;
    const why = S.urgentClean.has(r.room) ? 'guest waiting' : helpful.has(r.room) ? 'needed for arrival' : `dirty since ${fmt(S.dirtySince.get(r.room))}`;
    await startClean(r.room, why);
    free--;
  }
}

async function repairPass() {
  if (S.repairing) {
    if (now() - S.repairing.at > 90) S.repairing = null; else return;
  }
  if ((control.repairers ?? 1) < 1 || !S.repairQueue.length) return;
  if (S.repairBusyUntil != null && now() < S.repairBusyUntil) return;
  const no = S.repairQueue[0];
  let res;
  try {
    res = await post('/repair', { room: rawRoom(no) });
  } catch (e) {
    const busy = e.message.match(/busy until (\d{1,2}:\d{2})/i);
    if (busy) { // someone else (e.g. a manual job) has the repair person: wait, don't spam
      S.repairBusyUntil = toMin(busy[1]);
      log('repair', `repair person busy until ${busy[1]}; ${no} is next`);
      return;
    }
    S.stats.errors++;
    log('error', `repair ${no} failed: ${e.message}`);
    if (e.status >= 400 && e.status < 500) S.repairQueue.shift();
    return;
  }
  S.repairQueue.shift();
  S.repairBusyUntil = toMin(res?.ready_at);
  S.repairing = { room: no, at: now() };
  S.stats.repairs++;
  log('repair', `repair person sent to ${no}`);
}

// ---------- Event handling ----------
function upsertBooking(b, fromReport) {
  const id = sid(b.booking_id ?? b.id);
  if (!id) return;
  const prev = S.bookings.get(id);
  // The report can be an hour old: fields we learned from events win over it.
  const merged = { ...prev, ...b, booking_id: b.booking_id ?? b.id };
  if (fromReport && prev?._ev) for (const k of prev._ev) merged[k] = prev[k];
  S.bookings.set(id, merged);
  const st = String(b.status || '').toLowerCase();
  if (/cancel|checked_out|no_show|departed|left/.test(st)) S.gone.add(id);
  if (S.firstSync && /checked_in|in_house|arrived|staying|occupied/.test(st) && !S.arrived.has(id)) S.arrived.set(id, now());
  if (b.room != null && b.room !== '' && !S.assigned.has(id) && !S.gone.has(id)) S.assigned.set(id, String(b.room));
}

async function handleMessage(d) {
  if (S.handledMsgs.has(d.message_id)) return; // the hotel sometimes sends the same message twice
  const id = sid(d.booking_id);
  const b = S.bookings.get(id) || { booking_id: d.booking_id };
  const text = String(d.text || '');
  const c = classifyMessage(text);
  let room = S.assigned.get(id) || null;
  const mentioned = text.match(/\broom\s*([1-4]0[1-5])\b/i)?.[1];
  if (!room && mentioned && S.rooms.has(mentioned)) room = mentioned;

  // Decide a move only for a good reason: guest asked, or a serious hazard in the room.
  let moveTo = null;
  const staying = isStaying(id) && room;
  if (staying && ((c.wantsMove && (c.topics.includes('noise') || c.topics.includes('room_problem') || c.topics.includes('safety'))) || c.severe)) {
    moveTo = chooseRoom(b, { exclude: room, avoidFloor: c.topics.includes('noise') ? floorOf(room) : null })?.room || null;
  }
  const repair = c.needsRepair && !!room;
  const replyText = buildReply(c, { name: b.guest, repair, movedTo: moveTo });

  let skip = false;
  try {
    await post('/reply', { message_id: d.message_id, text: replyText, topics: c.topics, escalate: c.escalate });
    S.stats.replies++;
    if (c.escalate) S.stats.escalated++;
    log('reply', `${b.guest || id}: "${text.slice(0, 80)}" -> [${c.topics.join(', ')}] escalate=${c.escalate}`);
  } catch (e) {
    if (e.status === 409 && /already has a reply/i.test(e.message) && S.catchingUp) {
      // Restarted mid-day: this message was handled by the previous run. Do not repeat its actions.
      S.handledMsgs.add(d.message_id);
      return;
    }
    if (e.status === 409 && /already has a reply/i.test(e.message) && !S.handledMsgs.has(d.message_id)) {
      // Our first attempt got through but the answer was lost; the retry hit 409. Still act on it.
      log('reply', `${b.guest || id}: "${text.slice(0, 80)}" -> [${c.topics.join(', ')}] escalate=${c.escalate} (sent on retry)`);
    } else {
      S.stats.errors++;
      log('error', `reply ${d.message_id} failed: ${e.message} | text: "${text.slice(0, 80)}"`);
      if (S.handledMsgs.has(d.message_id)) skip = true;
    }
  }
  S.handledMsgs.add(d.message_id);
  if (skip) return;
  if (repair) queueRepair(room, c.topics.includes('safety'));
  if (moveTo) await assign(id, moveTo, c.severe ? 'safety hazard in room' : 'guest asked to move');
}

async function handleNotice(text) {
  fs.appendFileSync(path.join(LOG_DIR, 'notices.log'), `[${fmt(now())}] ${text}\n`);
  console.log('\n\x1b[41m\x1b[97m' + '='.repeat(70) + '\n NOTICE: ' + text + '\n' + '='.repeat(70) + '\x1b[0m\n');
  const n = parseNotice(text);
  log('notice', `parsed: rooms=[${n.rooms}] floors=[${n.floors}] closure=${n.closure} move=${n.move} cleaners=${n.cleaners ?? '-'} deadline=${n.deadline ?? '-'}`);

  if (n.cleaners != null) { S.cleanersOverride = n.cleaners; log('notice', `cleaners reduced to ${n.cleaners}`); }
  if (n.closure) {
    const affected = new Set(n.rooms);
    for (const r of S.rooms.values()) if (n.floors.includes(floorOf(r.room))) affected.add(r.room);
    for (const no of affected) {
      S.autoBlocked.set(no, n.until ?? Infinity);
      if (n.mustBeClean) S.mustClean.add(no);
    }
    if (affected.size) log('notice', `blocked rooms ${[...affected].sort().join(', ')} until ${n.until != null ? fmt(n.until) : 'end of day'}`);
    for (const [id, rm] of [...S.assigned]) {
      if (!affected.has(rm) || S.gone.has(id)) continue;
      const b = S.bookings.get(id) || { booking_id: id };
      if (!isStaying(id)) { S.assigned.delete(id); continue; } // re-plan future guests
      if (n.move) {
        const pick = chooseRoom(b, { exclude: rm, lastResort: true });
        if (pick && (await assign(id, pick.room, 'notice: room must be empty')) === true) {
          const r = S.rooms.get(rm);
          if (r) { r.occupied_by = null; r.clean = false; } // the old room now needs cleaning
          S.urgentClean.add(rm);
        } else if (!pick) log('warn', `no room to move ${b.guest || id} out of ${rm}; handle manually`);
      }
    }
    for (const no of affected) if (S.mustClean.has(no) && S.rooms.get(no) && !S.rooms.get(no).clean) S.urgentClean.add(no);
    needRooms = true;
  }
  log('notice', 'CHECK THIS NOTICE YOURSELF - use cli.js for anything the bot could not do automatically.');
}

async function onEvent(ev) {
  const d = ev.data || {};
  const id = sid(d.booking_id);
  switch (ev.type) {
    case 'booking.created': {
      const b = d.booking || d;
      upsertBooking(b, false);
      log('event', `new booking ${sid(b.booking_id)} ${b.guest || ''} ${b.room_type || ''}${b.comment ? ` - "${b.comment}"` : ''}`);
      break;
    }
    case 'booking.changed': {
      let ch = d.changes ?? d.changed ?? d.what_changed;
      if (Array.isArray(ch)) ch = Object.fromEntries(ch.map((x) => [x.field ?? x.name, x.to ?? x.new ?? x.value]));
      if (!ch || typeof ch !== 'object') { const { booking_id, ...rest } = d; ch = rest; }
      const prev = S.bookings.get(id) || { booking_id: d.booking_id };
      S.bookings.set(id, { ...prev, ...ch, _ev: [...new Set([...(prev._ev || []), ...Object.keys(ch)])] });
      if (/cancel/.test(String(ch.status || ''))) S.gone.add(id);
      S.recheck.add(id);
      log('event', `booking ${id} changed: ${JSON.stringify(ch)}`);
      break;
    }
    case 'booking.cancelled':
      S.gone.add(id);
      S.assigned.delete(id);
      log('event', `booking ${id} cancelled`);
      break;
    case 'guest.arrived': {
      S.arrived.set(id, toMin(ev.occurred_at) ?? now());
      // Not every booking is in the report: keep a record anyway so the guest still gets a room.
      const prev = S.bookings.get(id);
      S.bookings.set(id, { ...d, ...prev, booking_id: prev?.booking_id ?? d.booking_id });
      if (!prev?.room_type) needBookings = true;
      needRooms = true;
      log('event', `${S.bookings.get(id)?.guest || id} arrived${S.assigned.get(id) ? ` (room ${S.assigned.get(id)} ready)` : ''}`);
      break;
    }
    case 'guest.checked_out': {
      const no = sid(d.room) || S.assigned.get(id);
      S.gone.add(id);
      S.assigned.delete(id);
      if (no) {
        const r = S.rooms.get(no);
        if (r) { r.occupied_by = null; r.clean = false; }
        S.dirtySince.set(no, toMin(ev.occurred_at) ?? now());
      }
      needRooms = true;
      log('event', `${S.bookings.get(id)?.guest || id} checked out of ${no}`);
      break;
    }
    case 'message.received':
      await handleMessage(d);
      break;
    case 'cleaning.finished': {
      const no = sid(d.room);
      S.cleaning.delete(no);
      S.dirtySince.delete(no);
      const r = S.rooms.get(no);
      if (r) { r.clean = true; r.cleaner_inside = false; }
      log('event', `room ${no} is clean`);
      break;
    }
    case 'repair.finished': {
      const no = sid(d.room);
      if (S.repairing?.room === no) S.repairing = null;
      S.broken.delete(no);
      log('event', `repair finished in ${no}`);
      break;
    }
    case 'notice':
      await handleNotice(String(d.text || JSON.stringify(d)));
      break;
    default:
      log('event', `${ev.type} ${JSON.stringify(d)}`);
  }
}

// ---------- Sync ----------
async function pollEvents() {
  for (let i = 0; i < 10; i++) {
    const res = await get(`/events?after=${S.next}`);
    const evs = arr(res, 'events');
    if (S.next === 0) dump('events-first', res);
    for (const ev of evs) if (['booking.changed', 'guest.arrived', 'booking.created'].includes(ev.type)) dump(`event-${ev.type}`, ev);
    for (const ev of evs) {
      try { await onEvent(ev); } catch (e) { log('error', `event ${ev.type} failed: ${e.message}`); }
    }
    S.next = res.next ?? res.next_after ?? (evs.length ? evs[evs.length - 1].event_id : S.next);
    if (evs.length < 50) break;
  }
}

async function syncRooms() {
  const res = await get('/rooms');
  dump('rooms', res);
  for (const r of arr(res, 'rooms')) {
    const no = String(r.room);
    const occ = r.occupied_by && typeof r.occupied_by === 'object' ? r.occupied_by.booking_id ?? r.occupied_by.guest : r.occupied_by;
    const rec = {
      room: no, raw: r.room,
      type: String(r.type || typeOf(no)).toLowerCase(),
      occupied_by: occ ?? null,
      clean: r.clean !== false,
      cleaner_inside: !!r.cleaner_inside,
    };
    S.rooms.set(no, rec);
    if (!rec.clean && !S.dirtySince.has(no)) S.dirtySince.set(no, now());
    if (rec.clean) S.dirtySince.delete(no);
    if (S.cleaning.has(no) && rec.clean && !rec.cleaner_inside) S.cleaning.delete(no);
    if (occ != null) {
      const id = occupantId(occ);
      if (S.bookings.has(id) && !S.gone.has(id)) {
        S.assigned.set(id, no);
        S.confirmed.add(id);
        if (S.firstSync && !S.arrived.has(id)) S.arrived.set(id, now());
      }
    }
  }
}

const dumped = new Set();
function dump(name, data) {
  // Save one raw sample of each API response for debugging (overwritten each run).
  if (dumped.has(name)) return;
  dumped.add(name);
  fs.writeFileSync(path.join(LOG_DIR, `raw-${name}.json`), JSON.stringify(data, null, 2));
}

async function syncBookings() {
  let res = await get('/bookings');
  fs.writeFileSync(path.join(LOG_DIR, 'raw-bookings-latest.json'), JSON.stringify(res, null, 2));
  let list = arr(res, 'bookings');
  // Follow pagination if the report has more pages.
  for (let i = 0; i < 10 && res && (res.next_page || res.next_cursor || (res.page && res.pages && res.page < res.pages)); i++) {
    const q = res.next_cursor ? `cursor=${res.next_cursor}` : `page=${res.next_page || res.page + 1}`;
    res = await get(`/bookings?${q}`);
    list = list.concat(arr(res, 'bookings'));
  }
  for (const b of list) upsertBooking(b, true);
}

function isFinished(s) {
  return s && (s.finished === true || s.day_finished === true || s.done === true || s.over === true ||
    /finish|over|ended|complete|closed/i.test(String(s.status ?? s.state ?? '')));
}

function summary(status) {
  const st = S.stats;
  log('done', 'Day finished.');
  console.log(`\nAssigned ${st.assigned} | moved ${st.moved} | cleans ${st.cleans} | repairs ${st.repairs} | replies ${st.replies} (escalated ${st.escalated}) | errors ${st.errors}`);
  console.log('Final status:', JSON.stringify(status, null, 2));
  console.log(`Full log: ${logFile}`);
}

// ---------- Main loop ----------
async function main() {
  log('info', 'Hotel Autopilot starting');
  for (;;) {
    const s = await get('/status').catch((e) => ({ error: e.message }));
    log('info', `status: ${JSON.stringify(s).slice(0, 200)}`);
    if (!isFinished(s) && !s.error) break;
    log('info', 'No day running yet. Start a day on the website; checking again in 3s...');
    await sleep(3000);
  }
  await syncBookings();
  await syncRooms();
  S.firstSync = false;
  // Replay today's events once to rebuild state (safe after a restart), then act normally.
  S.catchingUp = true;
  await pollEvents();
  S.catchingUp = false;
  await syncRooms();
  log('info', `loaded ${S.bookings.size} bookings, ${S.rooms.size} rooms`);

  for (let tick = 0; ; tick++) {
    const started = Date.now();
    try {
      readControl();
      if (!control.pause) {
        await pollEvents();
        if (needRooms || tick % 3 === 0) { await syncRooms(); needRooms = false; }
        if ((needBookings && Date.now() - lastBookingsAt > 10000) || (tick > 0 && tick % 45 === 0)) {
          await syncBookings(); needBookings = false; lastBookingsAt = Date.now();
        }
        await allocate();
        await cleaningPass();
        await repairPass();
      }
      if (tick % 15 === 14) {
        const s = await get('/status');
        if (isFinished(s)) { summary(s); break; }
      }
    } catch (e) {
      if (e.status === 410) { summary(e.data); break; } // "The hotel day is over."
      S.stats.errors++;
      log('error', e.message);
      await sleep(1500);
    }
    await sleep(Math.max(150, 800 - (Date.now() - started)));
  }
}

main().catch((e) => { log('error', `fatal: ${e.stack || e.message}`); process.exit(1); });
