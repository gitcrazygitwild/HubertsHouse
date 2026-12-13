// Hubert’s House Radio: turns the day's facts (functions/radio-facts.js) into a short show
// read by the three cats. This is the free "quick version" (and the fallback when Claude's
// morning show is missing). Also holds the rules every show must follow, whoever wrote it.
// Shared with the server by scripts/share.mjs.

export const CAST = {
  hubert:{ name:'Hubert', part:'The host. Warm, calm and a little grand. Opens and closes the show; reads the calendar, the house notes and the news.' },
  mia:{ name:'Mia', part:'Sharp and precise. Does the weather (her Miateorology) and Frankie’s night and naps; proud of her Catnap Forecast.' },
  mack:{ name:'Mack', part:'The goofy little brother. Jokes, word of the day, the Bottle Bet and his hat guesses about naps.' }
};
export const RULES = { speakers:Object.keys(CAST), minLines:4, maxLines:60, maxLineChars:400, maxChars:4800 };
export const BUDGET = 4200; // the quick version's own target, under RULES.maxChars

// A plain, speakable line: no emoji, markup, links or control characters.
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;
export const speakable = text => String(text ?? '').replace(EMOJI, '').replace(/https?:\/\/\S+/g, '').replace(/[<>{}[\]\\`*_#|~^]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const fail = message => Object.assign(new Error(message), { code:'invalid-argument' });
// Checks a show from any writer and returns it cleaned. Throws with a reason a writer can fix.
export function checkShow(lines) {
  if (!Array.isArray(lines)) throw fail('Send "lines" as a list of { who, text }.');
  const out = lines.map((line, i) => {
    const who = String(line?.who ?? '').toLowerCase().trim(), text = speakable(line?.text);
    if (!CAST[who]) throw fail(`Line ${i + 1}: "who" must be one of ${RULES.speakers.join(', ')}.`);
    if (!text) throw fail(`Line ${i + 1} has no words.`);
    if (text.length > RULES.maxLineChars) throw fail(`Line ${i + 1} is ${text.length} characters; keep each line under ${RULES.maxLineChars}.`);
    return { who, text };
  });
  if (out.length < RULES.minLines || out.length > RULES.maxLines) throw fail(`A show has ${RULES.minLines} to ${RULES.maxLines} lines; this one has ${out.length}.`);
  const chars = showChars(out);
  if (chars > RULES.maxChars) throw fail(`The show is ${chars} characters; keep it under ${RULES.maxChars}.`);
  return out;
}
export const showChars = lines => lines.reduce((sum, line) => sum + line.text.length, 0);
// About 15 characters a second, read aloud.
export const showMinutes = lines => Math.max(1, Math.round(showChars(lines) / 15 / 60));

// ---------- The line library ----------
// Seeded, so the same day and version always read the same way.
function random(seed) {
  let h = 2166136261; for (const ch of String(seed)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? '');
const list = items => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
const sentence = text => { const t = String(text).trim(); return /[.!?…]$/.test(t) ? t : `${t}.`; };
const plural = (n, word, words = `${word}s`) => `${n} ${n === 1 ? word : words}`;

const LINES = {
  open:[
    'Good {part}, and welcome to Hubert’s House Radio. It’s {date}. I’m Hubert, here with Mia and Mack.',
    'This is Hubert’s House Radio, coming to you from the good chair by the window. It’s {date}, and I’m Hubert.',
    'Good {part}! You’re listening to Hubert’s House Radio for {date}. I’m Hubert. Mia and Mack are here too, mostly awake.',
    'Hello and good {part} from Hubert’s House. It’s {date}. I’m Hubert, and the whole crew is on the couch.'
  ],
  mia:['Morning. I’ve already looked at the numbers.', 'Hello. I’m ready, and the forecast is ready.', 'Hi. Let’s keep this tidy.', 'Present, alert, and judging the weather.'],
  mack:['Hi! I’m here for the jokes.', 'Mack here. Is there a snack segment?', 'Hello! I wore my lucky hat.', 'Hi hi! Did somebody say breakfast?'],
  weather:[
    'Here’s the weather from Miateorology. Today: {sky}, a high of {high} and a low of {low}{rain}.',
    'Miateorology says today will be {sky}, up to {high} degrees, down to {low} tonight{rain}.',
    'The weather, which I predicted, naturally: {sky} today, a high of {high}, a low of {low}{rain}.'
  ],
  tomorrow:['Tomorrow: {sky}, around {high}.', 'And tomorrow: {sky}, near {high}.'],
  rainOnPlans:['Heads up: rain may get in the way of {what}.', 'Keep an umbrella handy for {what}.'],
  empty:['Nothing is on the calendar today. A wide-open day.', 'The calendar is clear today. Nap opportunities everywhere.', 'Nothing planned today. I recommend a sunbeam.'],
  todayIntro:['Here’s the day.', 'On the calendar today:', 'Let’s look at the day.'],
  tomorrowIntro:['Tomorrow:', 'Looking at tomorrow:'],
  tomorrowEmpty:['Tomorrow is clear so far.', 'Nothing on tomorrow yet.'],
  added:['New on the calendar since yesterday:', 'Fresh on the calendar:', 'Somebody’s been busy. Just added:'],
  later:['Later this week:', 'Coming up later in the week:', 'And further out this week:'],
  frankieIntro:['Now, Frankie.', 'And now, the most important member of the household. No offense, Hubert.', 'On to Frankie.'],
  forecastMia:['My Catnap Forecast says {what}.', 'According to my Catnap Forecast, {what}.'],
  forecastHubert:['My Purrfect Window says {what}.', 'Purrfect Window, for the record: {what}.'],
  forecastMack:['And my hat says {what}.', 'My hat thinks {what}.'],
  hot:{ self:['Not to brag, but {line}.', 'I’ll just say it: {line}.'], other:['Cats’ corner: {line}.', 'In the nap challenge, {line}.'] },
  cold:['And {line}. No comment.', 'Meanwhile, {line}. Rough week.'],
  bet:['Today’s Bottle Bet: Hubert says {hubert} ounces, Mia says {mia}, and I’m going with {mack}.', 'Bottle Bet time! Hubert {hubert}, Mia {mia}, and me, Mack, {mack} ounces. Lock it in.'],
  newsIntro:['A little news from outside the house.', 'Now, the world, briefly.', 'In the news this {part}.'],
  goodNews:['And some good news: {title}.', 'Here’s something nice: {title}.'],
  markets:['Markets at the last close: {what}.', 'On the money front: {what}.'],
  word:['Word of the day: {word}. It’s a {part}, meaning {meaning}.', 'Today’s word is {word}, a {part}: {meaning}.'],
  jokeIntro:['Joke time!', 'Okay, okay, I have one.', 'Mack’s joke of the day!'],
  jokeAsk:[['hubert', 'I don’t know, Mack. What?'], ['mia', 'Please don’t.'], ['hubert', 'Go on.'], ['mia', 'I’ll bite. What?']],
  jokeAfter:[['mia', 'I’m leaving.'], ['hubert', 'That’s going in the litter box.'], ['mia', 'Every day. Every single day.'], ['hubert', 'Thank you, Mack. Truly.']],
  fact:['A fun fact before we go: {fact}', 'Quick fact: {fact}'],
  close:['That’s the show. Have a good {day}, and give Frankie a squeeze from all of us.', 'That’s it from Hubert’s House Radio. Go have a great {day}.', 'And that’s the show. Be kind, drink water, and pet a cat. See you tomorrow.'],
  closeMack:['And somebody refill the food bowl!', 'Bye! Don’t forget my treats!', 'Mack out!']
};

const plan = item => {
  const title = String(item.title || '').replace(/[.!?…]+$/, ''), what = item.time === 'all day' ? `${title}, all day` : `${title} at ${item.time}`;
  return item.who === 'hanry' || item.who === 'Karena' ? `${item.who} has ${what}` : item.frankie ? `${what}, with Frankie` : what;
};
const PLAN_STEPS = ['First', 'Then', 'After that', 'Then', 'Then'];
// "Mia is on fire…" in Mia's own voice: "I’m on fire…"
const firstPerson = (line, name) => line.replace(new RegExp(`^${name} is\\b`), 'I’m').replace(new RegExp(`^${name} has\\b`), 'I’ve').replace(new RegExp(`^${name} was\\b`), 'I was').replace(new RegExp(`^${name} leads\\b`), 'I lead');

// facts → [{ who, text }]
export function radioScript(facts = {}, { version = 0 } = {}) {
  const rand = random(`${facts.date || ''}:${version}`), pick = choices => choices[Math.floor(rand() * choices.length)];
  const part = facts.hour == null || facts.hour < 12 ? 'morning' : facts.hour < 17 ? 'afternoon' : 'evening';
  const vars = { date:facts.dateText || 'today', day:facts.day || 'day', part };
  const segments = []; // [priority, lines]; lower numbers are kept first when the show runs long
  const add = (priority, ...lines) => { const real = lines.filter(line => line && line[1]); if (real.length) segments.push({ priority, lines:real }); };
  const L = (who, template, extra = {}) => [who, sentence(fill(template, { ...vars, ...extra }))];

  add(0, L('hubert', pick(LINES.open)), L('mia', pick(LINES.mia)), L('mack', pick(LINES.mack)));
  const house = facts.house || {};
  if (house.birthdaysToday?.length) add(1, ['hubert', `Before anything else: happy birthday to ${list(house.birthdaysToday)}!`]);
  (facts.alerts || []).slice(0, 1).forEach(text => add(3, ['hubert', `One housekeeping note: ${sentence(text)}`]));

  const w = facts.weather;
  if (w?.today) {
    const rain = w.today.rain == null ? '' : w.today.rain >= 30 ? `, with a ${w.today.rain} percent chance of rain` : ', and rain is unlikely';
    add(1, L('mia', pick(LINES.weather), { sky:w.today.sky || 'a mixed sky', high:w.today.high, low:w.today.low, rain }),
      w.tomorrow ? L('mia', pick(LINES.tomorrow), { sky:w.tomorrow.sky || 'mixed', high:w.tomorrow.high }) : null,
      w.rainOnPlans ? L('mia', pick(LINES.rainOnPlans), { what:w.rainOnPlans }) : null);
  }

  const today = facts.today || [];
  if (!today.length) add(1, L('hubert', pick(LINES.empty)));
  else {
    const shown = today.slice(0, 5), more = today.length - shown.length;
    const steps = shown.length === 1 && !more ? [sentence(`Just one thing today: ${plan(shown[0])}`)] : shown.map((item, i) => sentence(`${i === shown.length - 1 && i > 0 && !more ? 'And finally' : PLAN_STEPS[i]}, ${plan(item)}`));
    add(1, ['hubert', [shown.length === 1 && !more ? '' : pick(LINES.todayIntro), ...steps, more ? `Plus ${plural(more, 'more thing')} on the calendar.` : ''].filter(Boolean).join(' ')]);
  }
  const bins = house.bins || {};
  if (bins.today?.length || bins.tonight?.length || house.bath) add(2, ['hubert', [bins.today?.length ? sentence(`It’s bin day: ${list(bins.today)}`) : '', bins.tonight?.length ? sentence(`Bins go out tonight: ${list(bins.tonight)} tomorrow`) : '', house.bath ? sentence(house.bath) : ''].filter(Boolean).join(' ')]);

  if (facts.justAdded?.length) add(2, ['mia', `${pick(LINES.added)} ${facts.justAdded.slice(0, 3).map(item => sentence(`${item.title}, ${item.when}`)).join(' ')}`]);
  const tomorrow = facts.tomorrow || [];
  add(3, ['hubert', tomorrow.length ? `${pick(LINES.tomorrowIntro)} ${list(tomorrow.slice(0, 3).map(plan))}${tomorrow.length > 3 ? `, and ${plural(tomorrow.length - 3, 'more thing')}` : ''}.` : pick(LINES.tomorrowEmpty)]);
  if (facts.later?.length) add(5, ['hubert', `${pick(LINES.later)} ${facts.later.slice(0, 4).map(item => sentence(`${item.day}, ${plan(item)}`)).join(' ')}`]);

  const f = facts.frankie;
  if (f) {
    const n = f.lastNight, night = [];
    if (n) {
      night.push(n.morning ? `Frankie slept ${n.slept} last night, from ${n.bedtime} to ${n.morning}.` : `Frankie has been asleep since ${n.bedtime}, ${n.slept} so far.`);
      night.push(sentence(`${plural(n.wakeups, 'wake-up')}${n.feeds ? ` and ${plural(n.feeds, 'feed')}` : ', no feeds'}; her longest stretch was ${n.longest}`));
      if (n.vsUsual) night.push(n.vsUsual === 'about her usual' ? 'That’s about her usual.' : sentence(`That’s ${n.vsUsual}`));
    }
    if (f.status) night.push(f.status);
    add(1, L('hubert', pick(LINES.frankieIntro)), ['mia', night.join(' ')]);
    if (f.yesterday?.story) add(4, ['mia', f.yesterday.story]);
    else if (f.yesterday?.sleep) add(4, ['mia', sentence(`Yesterday she slept ${f.yesterday.sleep}${f.yesterday.ounces ? ` and drank ${f.yesterday.ounces} ounces` : ''}`)]);
    const next = f.next || {};
    add(2, next.mia ? L('mia', pick(LINES.forecastMia), { what:next.mia }) : null, next.hubert ? L('hubert', pick(LINES.forecastHubert), { what:next.hubert }) : null, next.mack ? L('mack', pick(LINES.forecastMack), { what:next.mack }) : null);
    if (f.pattern) add(6, ['mia', sentence(`Something I’ve noticed: ${f.pattern}`)]);
  }

  const c = facts.cats;
  if (c) {
    const who = line => Object.keys(CAST).find(key => new RegExp(`^${CAST[key].name}\\b`).test(line || ''));
    if (c.hot) { const self = who(c.hot); add(3, self ? L(self, pick(LINES.hot.self), { line:firstPerson(c.hot, CAST[self].name) }) : L('mack', pick(LINES.hot.other), { line:c.hot })); }
    else if (c.napLeader) add(5, ['hubert', sentence(c.napLeader)]);
    if (c.cold) { const cat = who(c.cold); add(5, L(cat === 'mack' ? 'mia' : 'mack', pick(LINES.cold), { line:c.cold })); }
    if (c.yesterday) add(6, ['hubert', sentence(c.yesterday)]);
    if (c.bottleBet) add(4, L('mack', pick(LINES.bet), c.bottleBet));
    if (c.awards?.length) add(5, ['hubert', `Last week’s awards: ${list(c.awards.slice(0, 5))}.`]);
  }

  const news = facts.news;
  if (news?.headlines?.length) {
    const heads = news.headlines.slice(0, 3);
    add(3, ['hubert', `${fill(pick(LINES.newsIntro), vars)} ${heads.map((h, i) => sentence(`${i && i === heads.length - 1 ? 'And from' : 'From'} ${h.source}: ${h.title}`)).join(' ')}`]);
    if (news.goodNews) add(4, L('mia', pick(LINES.goodNews), { title:news.goodNews.title }));
    if (news.markets?.length) add(6, L('hubert', pick(LINES.markets), { what:list(news.markets.slice(0, 3)) }));
  }

  const h = [];
  if (house.chores?.length) h.push(`On the to-do list: ${list(house.chores.slice(0, 4))}${house.overdue ? `, and ${plural(house.overdue, 'thing is', 'things are')} overdue` : ''}.`);
  if (house.groceries) h.push(`${plural(house.groceries, 'thing')} on the grocery list.`);
  if (house.birthdaysSoon?.length) h.push(`Birthdays coming up: ${list(house.birthdaysSoon.map(b => `${b.name} on ${b.day}`))}.`);
  if (house.freeNights?.length) h.push(`Free nights for a date: ${list(house.freeNights)}.`);
  if (h.length) add(5, ['hubert', h.join(' ')]);

  const fun = facts.fun || {};
  if (fun.word?.word) add(4, L('mack', pick(LINES.word), { word:fun.word.word, part:fun.word.part || 'word', meaning:sentence(fun.word.meaning).slice(0, -1) }));
  if (fun.joke?.setup) {
    const [askWho, ask] = pick(LINES.jokeAsk), [afterWho, after] = pick(LINES.jokeAfter), question = /\?\s*$/.test(fun.joke.setup);
    add(2, ['mack', `${pick(LINES.jokeIntro)} ${sentence(fun.joke.setup)}`], question ? [askWho, ask] : null, ['mack', sentence(fun.joke.punchline)], [afterWho, after]);
  }
  if (fun.fact) add(7, L('mia', pick(LINES.fact), { fact:sentence(fun.fact) }));
  add(0, L('hubert', pick(LINES.close)), L('mack', pick(LINES.closeMack)));

  // Too long? Drop the least important segments first; the order on air stays the same.
  let kept = segments;
  while (showChars(kept.flatMap(s => s.lines.map(([, text]) => ({ text })))) > BUDGET) {
    const worst = kept.reduce((low, s) => s.priority >= low.priority ? s : low);
    if (worst.priority === 0) break;
    kept = kept.filter(s => s !== worst);
  }
  return kept.flatMap(s => s.lines.map(([who, text]) => ({ who, text:speakable(text) })));
}
