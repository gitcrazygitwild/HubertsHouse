// Hubert’s House Radio: the morning email's digest (buildDigest in newsletter.js) boiled down
// to short plain facts a show can be written from, by Claude through `radioWriter` or by the
// line library in radio-script.js. Text only: no links, no emoji, no ids, no email addresses.
import { HOUSE_TZ, storyText, eventsInRange } from './newsletter.js';
import { BATH_TITLE } from './shared/bath-days.js';

const DAY = 86400000;
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;
export const clean = (value, max = 160) => String(value ?? '').replace(EMOJI, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
// The app's shorthand, said out loud: "±7 min" → "about 7 minutes off", "3h 22m" → "3 hours 22 minutes", "oz" → "ounces".
export const spoken = (value, max) => clean(String(value ?? '')
  .replace(/±\s?(\d+) min\b/g, 'about $1 minutes off').replace(/(\d+)h (\d+)m\b/g, '$1 hours $2 minutes').replace(/(\d+)h\b/g, '$1 hours').replace(/(\d+)m\b/g, '$1 minutes')
  .replace(/\bmin\b/g, 'minutes').replace(/\boz\b/g, 'ounces').replace(/(\d+)-yr\b/g, '$1-year').replace(/\b1 (hour|minute|ounce)s\b/g, '1 $1'), max);
const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
// "Friday the 20th"
const dayThe = (date, tz) => `${weekday(date, tz)} the ${ordinal(Number(new Date(date).toLocaleDateString('en-US', { day:'numeric', timeZone:tz })))}`;
const WHO = { hanry:'hanry', karena:'Karena', both:'together' };
// "9 AM", "6:30 PM"
export const spokenTime = (date, tz = HOUSE_TZ) => new Date(date).toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit', timeZone:tz }).replace(':00 ', ' ');
const weekday = (date, tz) => new Date(date).toLocaleDateString('en-US', { weekday:'long', timeZone:tz });
const monthDay = (date, tz) => new Date(date).toLocaleDateString('en-US', { month:'long', day:'numeric', timeZone:tz });
const hours = value => { if (value == null || !Number.isFinite(value)) return null; const m = Math.round(value * 60); return `${Math.floor(m / 60)} hours ${m % 60} minutes`; };
const mins = m => m >= 60 ? `${Math.floor(m / 60)} hour${m >= 120 ? 's' : ''}${m % 60 ? ` ${m % 60} minutes` : ''}` : `${m} minutes`;
const plural = (n, word, words = `${word}s`) => `${n} ${n === 1 ? word : words}`;
function addedAt(doc) {
  const value = doc?.createdAt ?? doc?.created;
  const date = value?.toDate ? value.toDate() : value instanceof Date ? value : value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
}
const event = tz => e => ({ time:e.allDay ? 'all day' : spokenTime(e.start, tz), title:clean(e.title, 80), ...(WHO[e.owner] ? { who:WHO[e.owner] } : {}), ...(e.withFrankie ? { frankie:true } : {}) });
// Plans added in the last day and a half that haven't happened yet, newest first.
export function justAdded(household = [], icloud = [], now = new Date(), tz = HOUSE_TZ) {
  const cutoff = +now - 36 * 3600000, seen = new Set();
  return [...household, ...icloud].map(doc => ({ doc, added:addedAt(doc) }))
    .filter(({ doc, added }) => added && +added >= cutoff && +added <= +now + 300000 && doc.title && doc.start && Date.parse(doc.end || doc.start) >= +now - DAY)
    .sort((a, b) => b.added - a.added)
    .filter(({ doc }) => { const key = `${doc.title}|${doc.icloud ? doc.uid : doc.start}`; if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, 4)
    .map(({ doc }) => { const start = new Date(doc.start); return { title:clean(doc.title, 80), when:`${weekday(start, tz)}, ${monthDay(start, tz)}${doc.allDay ? '' : ` at ${spokenTime(start, tz)}`}` }; });
}
const market = m => {
  const name = spoken(m.name, 40);
  if (m.kind === 'index') { const move = m.changePct; return move == null ? null : `${name} ${Math.abs(move) < 0.005 ? 'flat' : `${move > 0 ? 'up' : 'down'} ${Math.abs(move).toFixed(1)} percent`}`; }
  return Number.isFinite(m.value) ? `${name} at ${m.value.toFixed(2)} percent` : null;
};
const binTitle = title => clean(String(title).replace(/\s*\(bins out tonight\)/, '').replace(/\s*·\s*/g, ', '), 60);
const sky = w => w ? { high:Math.round(w.high), low:Math.round(w.low), sky:clean(w.label, 40).toLowerCase() || null, rain:w.rain == null ? null : Math.round(w.rain) } : null;

export function radioFacts(d, { household = [], icloud = [] } = {}) {
  const tz = HOUSE_TZ, now = d.now, today = new Date(now); today.setHours(0, 0, 0, 0);
  const plans = list => list.filter(e => !e.marker && e.title !== BATH_TITLE).map(event(tz));
  const facts = {
    date:new Date(now).toLocaleDateString('en-CA', { timeZone:tz }), day:weekday(now, tz), dateText:`${weekday(now, tz)}, ${monthDay(now, tz)}`,
    hour:Number(new Date(now).toLocaleString('en-US', { hour:'numeric', hourCycle:'h23', timeZone:tz })),
    weather:d.weather ? { today:sky(d.weather), tomorrow:sky(d.weather.tomorrow) } : null,
    today:plans(d.today), tomorrow:plans(d.tomorrow)
  };
  if (d.rain?.length) facts.weather = { ...(facts.weather || {}), rainOnPlans:clean(`${d.rain[0].title}${d.rain[0].rain != null ? `, ${d.rain[0].rain} percent chance` : ''}`) };
  // The rest of the week: day 2 to day 6, a few at most.
  const later = eventsInRange(household, icloud, new Date(+today + 2 * DAY), new Date(+today + 7 * DAY));
  facts.later = later.slice(0, 8).map(e => ({ day:weekday(e.start, tz), ...event(tz)(e) }));
  facts.justAdded = justAdded(household, icloud, now, tz);
  const bins = { today:d.today.filter(e => e.marker).map(e => binTitle(e.title)), tonight:d.tomorrow.filter(e => e.marker).map(e => binTitle(e.title)) };
  const house = {
    bins:bins.today.length || bins.tonight.length ? bins : null,
    bath:d.today.some(e => e.title === BATH_TITLE) ? 'Bath night for Frankie tonight' : null,
    chores:d.chores.slice(0, 5).map(c => clean(c.title, 60)), overdue:d.chores.filter(c => c.overdue).length,
    groceries:d.groceries || 0, plansThisWeek:d.week.plans, busiest:d.week.busiest ? weekday(d.week.busiest.day, tz) : null,
    freeNights:(d.freeNights || []).slice(0, 3).map(n => dayThe(n, tz)),
    birthdaysToday:(d.birthdays?.today || []).map(b => clean(b.name, 40)),
    birthdaysSoon:(d.birthdays?.soon || []).slice(0, 4).map(b => ({ name:clean(b.name, 40), day:weekday(new Date(`${b.date}T12:00:00`), tz), ...(b.age ? { turning:b.age } : {}) }))
  };
  facts.house = house;
  if (d.baby) {
    const b = d.baby, p = b.predictions, y = b.yesterday, n = b.lastNight;
    // Clock times, not "for 25 minutes": the show is made early and heard later.
    const guess = x => { if (!x?.available) return null; const span = `between ${spokenTime(x.start, b.tz)} and ${spokenTime(x.end, b.tz)}`;
      return x.kind === 'bedtime' ? `bedtime comes ${span}` : x.kind === 'wake' ? `she wakes up ${span}` : `her next nap starts ${span}`; };
    const asOf = spokenTime(now, b.tz);
    facts.frankie = {
      status:b.timer?.active ? `As of ${asOf}, she was asleep; she went down at ${spokenTime(b.timer.start, b.tz)}.` : b.lastWake ? `As of ${asOf}, she had been up since ${spokenTime(b.lastWake, b.tz)}.` : null,
      lastNight:n?.available ? { slept:mins(n.slept), bedtime:spokenTime(n.bedtime, b.tz), morning:n.morning ? spokenTime(n.morning, b.tz) : null, wakeups:n.wakeups, feeds:n.feeds, longest:mins(n.longest),
        vsUsual:n.vsAverage == null || n.inProgress ? null : Math.abs(n.vsAverage) < 15 ? 'about her usual' : `${mins(Math.abs(n.vsAverage))} ${n.vsAverage > 0 ? 'more' : 'less'} than usual` } : null,
      yesterday:{ story:b.yesterday.story ? spoken(storyText(b), 400) : null, sleep:hours(y.sleep?.total), naps:y.sleep?.naps ?? null, ounces:y.bottles?.count ? y.bottles.ounces : null, bottles:y.bottles?.count || null },
      lastBottle:b.lastBottle ? spoken(`${spokenTime(b.lastBottle.start, b.tz)}, ${b.lastBottle.amount} ${b.lastBottle.units}`) : null,
      // The cats' guesses for what's next: Hubert's Purrfect Window, Mia's Catnap Forecast, Mack's SweetSpot pick.
      next:{ hubert:guess(p.purr), mia:guess(p.mia), mack:p.huck?.available && !p.huck.expired ? `her next nap starts around ${spokenTime(p.huck.time, b.tz)}` : null }
    };
    const c = b.cats;
    facts.cats = {
      napLeader:b.leader ? `${b.leader.owner} leads the nap challenge, about ${b.leader.mae} minutes off on average over ${b.leader.n} naps` : null,
      hot:c?.hot ? spoken(c.hot) : null, cold:c?.chill ? spoken(c.chill) : null, agree:c?.agree ? spoken(c.agree) : null, yesterday:c?.yesterday ? spoken(c.yesterday) : null,
      morningLeader:b.challenges?.morning || null, bottleLeader:b.challenges?.bottle || null,
      bottleBet:b.challenges?.bet?.hubert != null ? { hubert:b.challenges.bet.hubert, mia:b.challenges.bet.mia, mack:b.challenges.bet.mack } : null,
      awards:(b.awards || []).map(a => spoken(`${a.title}: ${a.value}`, 80))
    };
    if (b.patterns?.length) facts.frankie.pattern = clean(`${b.patterns[0].label} runs differently on ${b.patterns[0].high}s and ${b.patterns[0].low}s`);
  }
  const c = d.content;
  facts.fun = { joke:{ setup:clean(c.joke.setup, 200), punchline:clean(c.joke.punchline, 200) }, word:{ word:clean(c.word.word, 40), part:clean(c.word.part, 20), meaning:clean(c.word.definition, 200), example:clean(c.word.example, 200) }, fact:clean(c.fact, 240), quote:clean(c.quote, 240) };
  if (d.world) facts.news = { headlines:d.world.headlines.slice(0, 3).map(h => ({ title:clean(h.title, 160), source:clean(h.source, 30) })), goodNews:d.world.goodNews ? { title:clean(d.world.goodNews.title, 160), source:clean(d.world.goodNews.source, 30) } : null, markets:d.world.markets.map(market).filter(Boolean).slice(0, 4) };
  if (d.alerts?.length) facts.alerts = d.alerts.map(a => clean(a.text)).slice(0, 2);
  return facts;
}
