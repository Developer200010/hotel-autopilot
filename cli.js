// Manual control while the bot runs (useful for the mid-day notice).
import fs from 'node:fs';
import path from 'node:path';
import { get, post, arr, ROOT } from './src/api.js';

const [cmd, ...a] = process.argv.slice(2);
const ctrlPath = path.join(ROOT, 'control.json');
const readCtrl = () => { try { return JSON.parse(fs.readFileSync(ctrlPath, 'utf8')); } catch { return {}; } };
const saveCtrl = (c) => { fs.writeFileSync(ctrlPath, JSON.stringify(c, null, 2)); console.log('control.json:', c); };
const num = (x) => (isNaN(x) ? x : Number(x));
const out = (x) => console.log(JSON.stringify(x, null, 2));

const help = `Usage: node cli.js <command>
  status                       day status
  rooms                        room table
  bookings                     booking report
  events [after]               raw events
  assign <booking_id> <room>   give/move a guest to a room
  clean <room>                 send a cleaner
  repair <room>                send the repair person
  reply <message_id> "<text>" <topic,topic> <true|false>
  block <room...>              bot stops using these rooms
  unblock <room...|all>
  cleaners <n>                 tell the bot how many cleaners exist
  pause | resume               pause/resume the bot's actions
  get <path> | post <path> '<json>'`;

try {
  switch (cmd) {
    case 'status': out(await get('/status')); break;
    case 'rooms': {
      const res = await get('/rooms');
      console.log('hotel_time:', res.hotel_time);
      console.table(arr(res, 'rooms').map((r) => ({ room: r.room, type: r.type, guest: r.occupied_by ?? '', clean: r.clean, cleaner: r.cleaner_inside })));
      break;
    }
    case 'bookings': out(await get('/bookings')); break;
    case 'events': out(await get(`/events?after=${a[0] || 0}`)); break;
    case 'assign': out(await post('/assign', { booking_id: num(a[0]), room: num(a[1]) })); break;
    case 'clean': out(await post('/clean', { room: num(a[0]) })); break;
    case 'repair': out(await post('/repair', { room: num(a[0]) })); break;
    case 'reply':
      out(await post('/reply', { message_id: num(a[0]), text: a[1], topics: (a[2] || 'question').split(','), escalate: a[3] === 'true' }));
      break;
    case 'block': { const c = readCtrl(); c.blockedRooms = [...new Set([...(c.blockedRooms || []), ...a.map(String)])]; saveCtrl(c); break; }
    case 'unblock': { const c = readCtrl(); c.blockedRooms = a[0] === 'all' ? [] : (c.blockedRooms || []).filter((r) => !a.includes(r)); saveCtrl(c); break; }
    case 'cleaners': { const c = readCtrl(); c.cleaners = Number(a[0]); saveCtrl(c); break; }
    case 'pause': { const c = readCtrl(); c.pause = true; saveCtrl(c); break; }
    case 'resume': { const c = readCtrl(); c.pause = false; saveCtrl(c); break; }
    case 'get': out(await get(a[0])); break;
    case 'post': out(await post(a[0], JSON.parse(a[1] || '{}'))); break;
    default: console.log(help);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
