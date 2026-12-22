import { dateKey } from './household-model.js';
import { localDate } from './calendar-model.js';

const clock = date => `${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`;
const dayNumber = value => Date.parse(`${value}T00:00:00Z`)/86400000;
// The line under Starts and Ends: how long it lasts, or what's wrong with it.
export function eventLength(start,end,allDay) {
  const from = localDate(start), to = localDate(end || start);
  if (isNaN(from) || isNaN(to)) return 'Choose when it starts and ends.';
  if (to < from || (!allDay && +to === +from)) return 'Ends needs to be after Starts. For an overnight plan, choose the next day.';
  if (allDay) { const days = dayNumber(dateKey(to))-dayNumber(dateKey(from))+1; return days === 1 ? 'All day' : `${days} days`; }
  const total = Math.round((to-from)/60000), days = Math.floor(total/1440), hours = Math.floor(total%1440/60), minutes = total%60;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return [days && plural(days,'day'), hours && plural(hours,'hour'), minutes && `${minutes} min`].filter(Boolean).join(' ');
}
export function initEventDateEditor({onChange=()=>{}}={}) {
  const $ = id => document.getElementById(id), start=$('evtStart'),end=$('evtEnd'),allDay=$('evtAllDay');
  const fields = ['evtStartDate','evtStartTime','evtEndDate','evtEndTime'].map($);
  let previousTimes=['09:00','10:00'];
  const value = (date,isAllDay) => `${dateKey(date)}${isAllDay ? '' : `T${clock(date)}`}`;
  function render() {
    const isAllDay=allDay.checked, from=start.value ? localDate(start.value) : null, to=end.value ? localDate(end.value) : from;
    fields[0].value = from && !isNaN(from) ? dateKey(from) : ''; fields[2].value = to && !isNaN(to) ? dateKey(to) : '';
    fields[1].value = isAllDay ? previousTimes[0] : from && !isNaN(from) ? clock(from) : '09:00'; fields[3].value = isAllDay ? previousTimes[1] : to && !isNaN(to) ? clock(to) : '10:00';
    fields[1].closest('label').hidden=isAllDay; fields[3].closest('label').hidden=isAllDay;
    fields[1].required=!isAllDay; fields[3].required=!isAllDay;
    fields[2].min=fields[0].value;
    const invalid=from && to && (to<from || (!isAllDay && +to===+from));
    fields[3].setCustomValidity(!isAllDay && invalid ? 'Ends needs to be after Starts. For an overnight plan, choose the next day.' : '');
    fields[2].setCustomValidity(isAllDay && invalid ? 'The last day can’t be before the first.' : '');
    $('eventDateSummary').textContent=eventLength(start.value,end.value,isAllDay);
    $('eventDateSummary').classList.toggle('is-wrong',!!invalid);
  }
  function set(isAllDay,from,to) {
    allDay.checked=isAllDay; start.type=isAllDay?'date':'datetime-local'; end.type=start.type;
    const first=from && !isNaN(new Date(from)) ? new Date(from) : new Date(), last=to && !isNaN(new Date(to)) ? new Date(to) : new Date(+first+(isAllDay?0:3600000));
    start.value=value(first,isAllDay); end.value=value(last,isAllDay);
    previousTimes=isAllDay?['09:00','10:00']:[clock(first),clock(last)]; render();
  }
  function changed() { render(); onChange(); }
  function moveStart(newValue) {
    const oldStart=localDate(start.value),oldEnd=localDate(end.value),next=localDate(newValue);
    if (isNaN(next)) return;
    let last;
    if (allDay.checked) { last=new Date(next); last.setDate(last.getDate()+Math.max(0,dayNumber(dateKey(oldEnd))-dayNumber(dateKey(oldStart)))); }
    else last=new Date(+next+Math.max(60000,+oldEnd-+oldStart || 3600000));
    start.value=value(next,allDay.checked); end.value=value(last,allDay.checked); changed();
  }
  for (const field of fields) field.addEventListener('change',()=>{
    const startValue=fields[0].value+(allDay.checked?'':`T${fields[1].value}`),endValue=fields[2].value+(allDay.checked?'':`T${fields[3].value}`);
    if (field===fields[0] || field===fields[1]) moveStart(startValue); else {end.value=endValue;changed();}
  });
  allDay.addEventListener('change',()=>{
    const from=fields[0].value;
    let to=fields[2].value;
    if (allDay.checked) previousTimes=[fields[1].value,fields[3].value];
    // Ending at midnight means it's over by the next day (11 PM to 12 AM is one day, not two).
    if (allDay.checked && fields[3].value==='00:00' && to>from) { const last=localDate(`${to}T12:00`); last.setDate(last.getDate()-1); to=dateKey(last); }
    start.type=allDay.checked?'date':'datetime-local'; end.type=start.type;
    start.value=from+(allDay.checked?'':`T${previousTimes[0] || '09:00'}`); end.value=to+(allDay.checked?'':`T${previousTimes[1] || '10:00'}`);
    if (!allDay.checked && localDate(end.value)<=localDate(start.value)) end.value=value(new Date(+localDate(start.value)+3600000),false);
    changed();
  });
  for (const field of [start,end]) field.addEventListener('change',changed);
  return {set,render};
}
