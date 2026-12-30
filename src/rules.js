// Text understanding: guest messages, booking comments and the mid-day notice.
// Pure keyword rules, so it runs with no AI key and is fully predictable.

export function toMin(t) {
  if (t == null) return null;
  if (typeof t === 'number') return t;
  const m = String(t).match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export const fmt = (m) =>
  m == null ? '--:--' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;

// ---------- Guest messages ----------
const RE = {
  safety: /\b(smoke|fire|flames?|burning|gas|sparks?|sparking|shock(ed)?|electrocut\w*|exposed wir\w*|live wir\w*|bare wir\w*|injur\w*|hurt|bleed\w*|blood|fell (over|down|in|on|off)|fallen|slipped|slippery|tripped|broken glass|shattered|carbon monoxide|unconscious|fainted|can'?t breathe|chest pain|allergic reaction|emergency|danger\w*|unsafe|hazard\w*|ambulance|scald\w*|collaps\w*|flood\w*|choking)\b/i,
  problemStrong: /\b(broken|not working|doesn'?t work|does not work|isn'?t working|won'?t (turn|work|open|close|lock|flush|drain|heat|switch)|stopped working|leak\w*|drip\w*|no hot water|no water|cold water|blocked|clogged|flicker\w*|faulty|fault|out of order|jammed|stuck|cracked|keeps beeping|beeping|dirty|filthy|stain\w*|smells?|smelly|mou?ld|cockroach\w*|bugs?|insects?|ants|mice|mouse|pests?|freezing|too hot|too cold|damp|missing towels?|no towels?|not what (we|i) paid for|not as (described|advertised)|disgusting|unacceptable|like an oven|like a sauna|boiling|sweltering|roasting|baking|blows? (warm|hot|cold) air|blowing (warm|hot|cold) air|(warm|hot) air|won'?t cool|not cooling|doesn'?t cool|no cold air|whatever i (press|do|set|try)|nothing happens|does nothing|keeps (switching|turning) off|dead|no signal|no picture|no power|tripped|trickl\w*|barely any|very little water|low pressure|no pressure)\b/i,
  problemNoun: /\b(unit|aircon|cooler|fan|boiler|hairdryer|hair dryer|iron|bathroom|toilet|shower|bath|sink|tap|air ?con\w*|a\/c|heater|heating|radiator|thermostat|tv|television|remote|lights?|bulb|lamp|socket|plug|power|electricity|wi-?fi|internet|fridge|minibar|kettle|window|door|lock|key ?card|safe|curtains?|blinds?|mattress|pillows?|alarm|detector|ceiling)\b/i,
  repair: /\b(like an oven|like a sauna|boiling|sweltering|blows? (warm|hot|cold) air|blowing (warm|hot|cold) air|(warm|hot) air|won'?t cool|not cooling|doesn'?t cool|no cold air|whatever i (press|do|set|try)|nothing happens|does nothing|keeps (switching|turning) off|no signal|no picture|no power|tripped|trickl\w*|barely any|very little water|low pressure|no pressure|broken|not working|doesn'?t work|does not work|isn'?t working|won'?t (turn|work|open|close|lock|flush|drain|heat|switch)|stopped working|leak\w*|drip\w*|no hot water|no water|blocked|clogged|flicker\w*|faulty|fault|out of order|jammed|stuck|cracked|keeps beeping|beeping|sparks?|sparking|exposed wir\w*|live wir\w*|bare wir\w*|shock(ed)?|flood\w*|broken glass|shattered|gas|carbon monoxide|ceiling)\b/i,
  noise: /\b(nois\w*|loud|music|party|partying|shout\w*|scream\w*|yell\w*|bang\w*|thump\w*|drill\w*|construction|snor\w*|bark\w*|slamm\w*|can'?t sleep|cannot sleep|kept (me|us) awake|neighbou?rs?)\b/i,
  late: /\b(late arrival|arriv\w* late|be late|running late|running behind|delayed|delay|after (8|9|10|11)\s?pm|after midnight|late (at night|tonight|flight|train)|missed (my|our|the) (train|flight|connection|bus)|stuck in traffic|won'?t (make it|arrive|get there) (by|until|before)|arriv\w* (at|around|about|after) (8|9|10|11)\s?pm|arriv\w* (at|around|about|after) (2[0-3]):\d\d)\b/i,
  early: /\b(early check-?in|check(-| )?in early|arriv\w* early|early arrival|arriv\w* (at|around|about|before) ([6-9]|10|11)\s?am|arriv\w* (at|around|about|before) (0?[6-9]|1[01]):\d\d|before (noon|midday)|room (ready )?early|get (in|into) (the|my|our) room early|earlier check-?in|before (the )?check-?in( time)?|hours? (early|earlier|before)|get in early|come in early)\b/i,
  refund: /\b(refund\w*|money back|reimburs\w*|compensat\w*|charge ?back|overcharg\w*|double[- ]charged|charged twice|wrongly charged|discount|pay (me|us) back|get (my|our) money|want (my|our) money)\b/i,
  lost: /\b(lost|left (my|our|behind)|left (a|an) \w+ (in|behind|at)|forg[eo]t(ten)? (my|our)|can'?t find|cannot find|misplaced|missing (my|our))\b/i,
  questionWords: /\b(what|when|where|how|which|is there|are there|do you|does the|can i|could i|may i|can we|could we|is it possible|what time|any chance|has anyone|have you|did anyone|is anyone|would it be possible)\b/i,
  move: /\b(move (me|us|rooms?)|change (my |our |the )?rooms?|(different|another|new|other) room|switch rooms?|relocat\w*)\b/i,
  severe: /\b(gas|carbon monoxide|fire|flames|smoke|flood\w*|ceiling)\b/i,
};

// Common phrases in Spanish, French, German, Italian and Portuguese, rewritten to English
// keywords so the English rules above can classify them.
const TRANSLATE = [
  // Hindi written in Latin letters (Hinglish)
  [/(theek se )?(lock |kaam |chal |band )?nahi (ho raha|ho rahi|kar raha|kar rahi|chal raha|chal rahi|aa raha|aa rahi)( hai)?|kharab|toot (gaya|gayi)|tuta hua|kaam nahi/g, ' not working '],
  [/darwaza|darwaaza|kamre ka/g, ' door room '],
  [/paani|pani/g, ' water '],
  [/shor|awaaz/g, ' noise '],
  [/paise wapas|paisa wapas/g, ' refund '],
  [/bijli/g, ' power '],
  [/aag|dhuan/g, ' fire smoke '],
  [/chot|ghayal/g, ' hurt '],
  [/kho (gaya|gayi)|bhool (gaya|gayi)/g, ' lost '],
  [/no funciona|ne (marche|fonctionne) pas|funktioniert nicht|geht nicht|non funziona|não funciona|nao funciona|kaputt|roto|rota|cassée?|rotto|quebrad[oa]|averiad[oa]|en panne|defekt|guasto/g, ' not working '],
  [/ducha|douche|dusche|doccia|chuveiro/g, ' shower '],
  [/aire acondicionado|climatisation|klimaanlage|aria condizionata|ar condicionado|clima\b/g, ' air con '],
  [/calefacci[oó]n|chauffage|heizung|riscaldamento|aquecimento/g, ' heating '],
  [/inodoro|váter|toilette|wc\b|gabinetto|sanita|banheiro/g, ' toilet '],
  [/fuga|fuite|undicht|perdita|vazamento|gotea|tropft/g, ' leak '],
  [/ruido|bruit|l[äa]rm|laut\b|rumore|barulho|ruidos[oa]|bruyant/g, ' noise '],
  [/fiesta|f[eê]te|party|festa/g, ' party '],
  [/reembolso|remboursement|rembourser|r[üu]ckerstattung|geld zur[üu]ck|rimborso|devoluci[oó]n|mi dinero|mon argent|meu dinheiro/g, ' refund '],
  [/perd[ií]|olvid[eé]|perdu|oubli[eé]|verloren|vergessen|\bperso\b|dimenticat[oa]|esqueci|perdi\b/g, ' lost '],
  [/llegar[eé]? tarde|llegaremos tarde|en retard|versp[äa]t|sp[äa]ter ankommen|in ritardo|atrasad[oa]|chegar tarde/g, ' late arrival '],
  [/temprano|t[ôo]t\b|fr[üu]her|fr[üu]h\b|presto|mais cedo|cedo\b/g, ' early check-in '],
  [/incendio|fuego|feu\b|feuer|fuoco|fogo|humo|fum[ée]e|rauch|fumo|fuma[çc]a/g, ' fire smoke '],
  [/herid[oa]|bless[ée]|verletzt|ferit[oa]|machucad[oa]|sangre|sang\b|blut|sangue|me ca[ií]|je suis tomb|gest[üu]rzt|sono caduto|ca[ií] /g, ' hurt '],
  [/peligro|danger\b|gefahr|pericolo|perigo|peligros[oa]|dangereu/g, ' danger '],
  [/gas\b|gaz\b/g, ' gas '],
  [/cambiar de habitaci[oó]n|otra habitaci[oó]n|changer de chambre|autre chambre|anderes zimmer|zimmer wechseln|cambiare camera|altra camera|outro quarto|mudar de quarto/g, ' another room '],
];

export function classifyMessage(raw) {
  let text = String(raw || '');
  const low = text.toLowerCase();
  if (/[¿¡àâçéèêëîïôûùüÿñæœäöß]|\b(el|los|las|les|der|und|ist|nicht|il|non|não|por favor|bitte|merci|gracias|grazie|obrigad\w*|habitaci\w*|chambre|zimmer|camera|quarto|nahi|hai|kripya|bhejiye|kamre|kamra|raha|rahi)\b/.test(low)) {
    let tr = low;
    for (const [re, en] of TRANSLATE) tr = tr.replace(re, en);
    text = `${text} ${tr}`;
  }
  // Remove phrases that would trigger false positives.
  const t = text
    .replace(/\bfamily emergency\b/gi, 'family matter')
    .replace(/\b(smoke|fire|co|carbon monoxide) (alarm|detector)s?\b/gi, 'alarm')
    .replace(/\blate check-?out\b/gi, 'checkout time')
    .replace(/\bfell asleep\b/gi, 'slept')
    // Negations / mentions that are NOT requests (trick messages).
    .replace(/\b(no ?one|nobody|nothing) (was |is |got |has been )?(hurt|injured|broken|damaged)\b/gi, 'all fine')
    .replace(/\b(not|wasn'?t|isn'?t|never) (hurt|injured|dangerous|unsafe|an emergency|urgent)\b/gi, 'fine')
    .replace(/\bno (danger|emergency|injur\w*)\b/gi, 'fine')
    .replace(/\b(not|wasn'?t|isn'?t) (noisy|loud)\b|\bno noise\b/gi, 'quiet')
    .replace(/\b(nothing is|nothing'?s) (wrong|broken)\b|\beverything (works|is working|is fine)\b/gi, 'all fine');
  // A refund mentioned but not wanted ("the refund from my last hotel came through", "I don't want a refund").
  const refundNotWanted =
    /\b(don'?t|do not|no need|not) (want|need|asking for|looking for|after)( a| any)? (refund|money back|compensation)\b/i.test(t) ||
    /\brefund\b[^.]{0,40}\b(came through|arrived|went through|was processed|already (got|received))\b/i.test(t) ||
    /\b(last|previous|other|another) hotel\b[^.]{0,30}\brefund\b|\brefund\b[^.]{0,30}\b(last|previous|other|another) hotel\b/i.test(t) ||
    /\bnot a complaint\b/i.test(t) && !/\b(want|would like|please|can i get|could i get|request)\b[^.]{0,20}\b(refund|money back)\b/i.test(t);

  const topics = new Set();
  // Water near electrics, or electrics misbehaving dangerously, is a safety issue too.
  const waterElectric = /\b(water|leak\w*|drip\w*|wet|flood\w*)\b/i.test(t) && /\b(light|lamp|socket|plug|outlet|switch|electric\w*|wir\w*|fuse|power)\b/i.test(t);
  const hotElectric = /\b(socket|plug|outlet|wir\w*|switch|electric\w*)\b/i.test(t) && /\b(hot|melt\w*|smell\w*|buzz\w*|crackl\w*|scorch\w*)\b/i.test(t);
  const safety = RE.safety.test(t) || waterElectric || hotElectric || /\b(ceiling|balcony|railing|stairs?)\b[^.]{0,30}\b(collaps\w*|falling|fell|loose|crack\w*|broken|sagg\w*)\b/i.test(t);
  const noise = RE.noise.test(t);
  if (safety) topics.add('safety');
  if (noise) topics.add('noise');
  if (RE.problemStrong.test(t) || (RE.problemNoun.test(t) && !noise) || (safety && RE.problemNoun.test(t))) topics.add('room_problem');
  if (RE.late.test(t)) topics.add('late_arrival');
  if (RE.early.test(t)) topics.add('early_checkin');
  if (RE.refund.test(t) && !refundNotWanted) topics.add('refund');
  if (RE.lost.test(t)) topics.add('lost_property');
  if ((t.includes('?') && RE.questionWords.test(t)) || topics.size === 0) topics.add('question');

  // Anything broken, or any hazard involving a fixture (socket, wiring, heater...), gets the repair person.
  const needsRepair = topics.has('room_problem') && (RE.repair.test(t) || (safety && RE.problemNoun.test(t)) || /\bburn\w*/i.test(t));
  return {
    topics: [...topics],
    escalate: topics.has('refund') || topics.has('safety'),
    needsRepair,
    wantsMove: RE.move.test(t),
    severe: safety && RE.severe.test(t),
  };
}

export function buildReply(c, ctx = {}) {
  const first = String(ctx.name || '').trim().split(/\s+/)[0];
  const parts = [first ? `Hi ${first},` : 'Hello,'];
  const has = (x) => c.topics.includes(x);
  if (has('safety')) {
    parts.push('thank you for telling us. Your safety comes first: our duty manager has been alerted right away.');
    parts.push('If anyone is hurt or in immediate danger, please call emergency services and leave the area.');
  }
  if (ctx.movedTo) parts.push(`We have moved you to room ${ctx.movedTo}; reception will have your new key ready.`);
  if (has('room_problem')) {
    parts.push(ctx.repair
      ? 'I am sorry about the problem in your room. Our repair technician has been booked and will be with you shortly.'
      : 'I am sorry about the problem in your room. I have asked our team to look into it straight away.');
  }
  if (has('noise')) parts.push('Sorry about the noise. Our team will deal with the disturbance now.');
  if (has('late_arrival')) parts.push('Thanks for letting us know you will be late. Reception is open, and we will make sure your check-in goes smoothly when you arrive.');
  if (has('early_checkin')) parts.push('We will do our best to have your room ready early. If it is not ready yet, you are welcome to leave your bags at reception.');
  if (has('lost_property')) parts.push('I have logged this with housekeeping and lost property. We will search and contact you as soon as we know more.');
  if (has('refund')) parts.push('I am not able to approve refunds myself, so I have passed your request to our manager, who will review it and contact you.');
  if (has('question') && c.topics.length === 1) parts.push('Thanks for your question. Our front desk team will get back to you with the details shortly.');
  parts.push('Kind regards, Front Desk');
  return parts.join(' ');
}

// ---------- Booking comments ----------
const ORD = { ground: 1, first: 1, second: 2, third: 3, fourth: 4, top: 4 };

export function parseComment(comment) {
  const p = { hardFloors: null, commentFloors: null, notFloors: [], preferFloors: [], minRank: 0, room: null, notRooms: [], raw: '' };
  if (!comment) return p;
  const t = String(comment).toLowerCase();
  p.raw = t;

  const notGround = /\b(not|avoid|no)\b[^.]{0,20}\b(ground|first) floor\b|\bnot (on )?floor 1\b/.test(t);
  if (notGround) p.notFloors.push(1);

  // Mobility needs: must be floor 1 (never relaxed).
  if (/\b(wheelchair|step[- ]?free|no stairs|without stairs|(can'?t|cannot|unable to|struggles? (with|to)|difficult(y)? (with|climbing)) (do |manage |climb |use |walk up )?(the )?stairs|mobility|crutches|walking (frame|stick|aid)|zimmer|walker|(knee|hip) (replacement|surgery|operation)|disabled|disability|accessible room|broken (leg|ankle|foot))\b/.test(t)) {
    p.hardFloors = [1];
  }

  // Explicit floor requests.
  const floors = new Set();
  for (const m of t.matchAll(/\b(?:floor|level)\s*([1-4])\b/g)) floors.add(+m[1]);
  for (const m of t.matchAll(/\b([1-4])(?:st|nd|rd|th)\s+floor\b/g)) floors.add(+m[1]);
  if (!notGround) for (const m of t.matchAll(/\b(ground|first|second|third|fourth|top)\s+floor\b/g)) floors.add(ORD[m[1]]);
  // "floor 3 or higher" / "floor 2 or lower" / "above floor 2"
  const up = t.match(/\bfloor\s*([1-4])\s*(or|and)\s*(higher|above|up|more)\b|\b([1-4])(?:st|nd|rd|th)\s+floor\s*(or|and)\s*(higher|above|up)\b|\babove\s+(?:the\s+)?(?:floor\s*([1-4])|([1-4])(?:st|nd|rd|th)\s+floor)/);
  if (up) {
    const f = Number(up[1] || up[4] || up[7] || up[8]);
    const from = up[7] || up[8] ? f + 1 : f;
    floors.clear();
    for (let x = from; x <= 4; x++) floors.add(x);
  }
  const down = t.match(/\bfloor\s*([1-4])\s*(or|and)\s*(lower|below|down|less)\b|\b([1-4])(?:st|nd|rd|th)\s+floor\s*(or|and)\s*(lower|below|down)\b/);
  if (down) {
    const f = Number(down[1] || down[4]);
    floors.clear();
    for (let x = 1; x <= f; x++) floors.add(x);
  }
  if (/\b(high|higher|upper)\s+floor\b|\bview\b/.test(t) && !floors.size) [3, 4].forEach((f) => floors.add(f));
  if (/\b(low|lower)\s+floor\b|afraid of heights|fear of heights|vertigo|acrophobia/.test(t) && !floors.size) [1, 2].forEach((f) => floors.add(f));
  if (floors.size && !p.hardFloors) p.commentFloors = [...floors];

  // Soft preferences.
  if (/\b(quiet|light sleeper|away from (the )?(lift|elevator|street|road|noise|bar|restaurant|ice machine|reception))\b/.test(t)) p.preferFloors.push(3, 4);
  if (/\b(near|close to) (the )?(lift|elevator|reception|lobby|exit|entrance|breakfast)\b|\b(pram|stroller|buggy|elderly|heavy luggage)\b/.test(t)) p.preferFloors.push(1);

  // Room size implied by who is staying.
  const kidCount = t.match(/\b(2|3|4|5|two|three|four|five) (kids|children|child|little ones)\b/);
  if (/\bfamily room\b|\bfamily of (3|4|5|6|three|four|five|six)\b|\bextra beds?\b|\bsofa ?bed\b/.test(t) || kidCount || /\b(kids|children)\b/.test(t)) p.minRank = 3;
  else if (/\b(double room|double bed|twin|two beds|king|queen|partner|wife|husband|girlfriend|boyfriend|fianc\w*|spouse|colleague|two of us|both of us|couple|honeymoon|cot|crib|baby|infant|toddler|my (son|daughter|child|mum|mom|dad|mother|father|sister|brother|friend))\b/.test(t)) p.minRank = 2;

  // Specific room requests.
  for (const m of t.matchAll(/\b(not|avoid|never|no)\b[^.]{0,15}\b([1-4]0[1-5])\b/g)) p.notRooms.push(m[2]);
  const r = t.match(/\b([1-4]0[1-5])\b/);
  if (r && !p.notRooms.includes(r[1])) p.room = r[1];
  return p;
}

// ---------- Mid-day notice ----------
export function parseNotice(text) {
  const t = String(text || '').toLowerCase();
  const rooms = new Set(t.match(/\b[1-4]0[1-5]\b/g) || []);
  const floors = new Set();
  for (const m of t.matchAll(/\b(?:floor|level)\s*([1-4])\b/g)) floors.add(+m[1]);
  for (const m of t.matchAll(/\b([1-4])(?:st|nd|rd|th)\s+floor\b/g)) floors.add(+m[1]);
  for (const m of t.matchAll(/\b(ground|first|second|third|fourth|top)\s+floor\b/g)) floors.add(ORD[m[1]]);
  const closure = /(clos|out of (service|order|use)|unavailable|unusable|not (be )?(used|available|usable)|shut|no (power|water|electricity|heating|hot water)|leak|flood|burst|evacuat|maintenance|inspect|renovat|fumigat|pest|outage|cannot be used|off limits|block|do not (use|assign|put)|must be (empty|vacant|free|clean)|kept? (empty|free|vacant)|stay empty|vacat|be moved|photo ?shoot|film|vip|reserved)/.test(t);
  const move = /(move|relocat|evacuat|rehouse|transfer|re-?room|must be empty|vacat)/.test(t);
  const mustBeClean = /\bclean\b/.test(t);
  // Time window, e.g. "at 17:00 and stay that way for one hour".
  const start = toMin((t.match(/\b(?:at|from)\s+(\d{1,2}:\d{2})/) || [])[1]);
  const W = { one: 1, an: 1, a: 1, two: 2, three: 3, four: 4, half: 0.5 };
  const dm = t.match(/\bfor\s+(\d+(?:\.\d+)?|one|an|a|two|three|four|half an?)\s+hours?/);
  const hours = dm ? (W[dm[1].split(' ')[0]] ?? Number(dm[1])) : null;
  const until = start != null && hours ? start + hours * 60 : null;
  let cleaners = null;
  if (/(cleaner|housekeep)/.test(t) && (/(only one|just one|one cleaner|1 cleaner|single cleaner)/.test(t) || /(cleaner|housekeeper)s? (is |are |has |have )?(off|sick|ill|absent|unavailable|gone|left|not coming|called in sick)/.test(t))) cleaners = 1;
  const deadline = (t.match(/\b(?:by|before|until|no later than)\s+(\d{1,2}:\d{2})/) || [])[1] || null;
  return { rooms: [...rooms], floors: [...floors], closure, move, cleaners, deadline: deadline || (start != null ? fmt(start) : null), start, until, mustBeClean };
}
