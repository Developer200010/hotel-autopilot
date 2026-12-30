# Hotel Autopilot

A small Node.js program that runs a 20-room hotel by itself through the hotel's API. It gives arriving guests rooms, schedules cleaners and the repair person, replies to guest messages, and reacts to mid-day incident notices.

## Business problem
Small hotels run on a few busy staff. Rooms get given out wrongly, dirty rooms sit uncleaned, and guest messages get answered late, which costs reviews and revenue. This autopilot handles the routine work around the clock and flags anything that needs a human (refunds and safety issues) to a manager.

## Tech stack
- **Node.js 18+, no dependencies.** It uses the built-in `fetch` and has nothing to install. The work is mostly waiting on API calls, which Node's async model handles well.
- **Rule-based language handling** (`src/rules.js`): keyword rules read booking comments, guest messages and the notice. They are fast, free, predictable and work offline. An LLM could replace this module without touching the rest.
- **Rate-limited API client** (`src/api.js`): one request at a time, at most about 4.3 per second (the limit is 5), with retries and back-off for the "old system".

## How it works
Every 0.8 s the bot:
1. Reads new **events** (bookings, arrivals, checkouts, messages, notices).
2. Syncs **rooms** (occupied, clean, cleaner inside).
3. **Allocates rooms.** It assigns arriving guests first, then holds rooms up to 60 hotel minutes before arrival. It never gives a smaller room than booked, puts step-free guests on floor 1, follows comments (floor requests, mobility needs, kids or partner implying size, specific room numbers, being near another guest) and prefers the smallest room that fits so bigger rooms stay free.
4. **Cleans**, never more than 2 rooms at once and never a room with a guest inside. Priority goes to rooms for waiting guests, then rooms needed for upcoming arrivals, then the oldest dirty rooms (4-hour rule).
5. **Repairs** with one person, one job at a time. Safety jobs go to the front of the queue.
6. **Replies** to each message once, with topics and `escalate` (true for refunds and safety). It never promises money back. It moves a guest only if they ask or the room is dangerous.
7. Handles the **notice**: it blocks the rooms or floors named, re-plans guests who haven't arrived yet, and moves current guests if the notice says to. It also prints a red banner so a human can follow up.

## Run
```bash
cp .env.example .env      # put your key in .env
# 1. Start a day on the website, then straight away:
npm start
```
Logs go to the console (colour-coded) and to `logs/run-*.log`.

## Manual control (second terminal)
```bash
node cli.js rooms                 # live room table
node cli.js assign B123 105       # assign or move a guest
node cli.js clean 204 | repair 204
node cli.js block 301 302         # bot stops using these rooms
node cli.js cleaners 1            # e.g. a cleaner went home
node cli.js pause | resume
```
