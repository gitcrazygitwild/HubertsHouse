import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM, VirtualConsole } from 'jsdom';
import { exportedNames } from './exported-names.js';
import { strictFirebase } from './strict-firebase.js';
process.env.TZ = 'America/New_York';
const read = path => readFile(new URL(`../${path}`,import.meta.url),'utf8');
// Sets a log window time row the way a phone's time wheel does: "HH:MM", then an input event.
const pickClock = (doc, w, id, date) => { const input = doc.getElementById(id), d = new Date(date); input.value = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; input.dispatchEvent(new w.Event('input', { bubbles:true })); };
const clean = source => source.replace(/^export \{[^}]*\} from [^;]+;$/gm,'').replace(/^import\b[\s\S]*?;\s*$/gm,'').replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|class|let))/g,'');
const settle = () => new Promise(r => setTimeout(r,30));
async function fixture(options = {}) {
  const errors=[]; const console=new VirtualConsole(); console.on('jsdomError',e => errors.push(e));
  const dom=new JSDOM(await read('index.html'),{url:options.live ? 'https://house.example/' : 'https://house.example/?demo=1',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:console});
  const w=dom.window;
  w.structuredClone=structuredClone; w.confirm=() => true; w.alert=message => {throw new Error(message);};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;}; w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  Object.assign(w,{config:{firebase:{},calendarServiceEnabled:false},initializeApp:() => ({}),getFirestore:() => ({}),collection:() => ({}),getAuth:() => ({}),onAuthStateChanged:(_auth,callback) => callback({uid:'nonmember',email:'outsider@example.com'}),getDoc:async () => ({exists:() => false}),setDoc:async () => {},doc:(...args) => args,signOut:async () => {},serverTimestamp:() => new Date(),getFunctions:() => ({}),httpsCallable:() => {throw new Error('Demo must not call the calendar service');}});
  // Signed in as a household member, against a Firebase stand-in as strict as the real SDK.
  const strict = options.member ? strictFirebase() : null; if (strict) Object.assign(w, strict.api);
  // A server function that answers (by name), in place of the stand-in's "offline".
  if (strict && options.callables) { const offline = w.httpsCallable; w.httpsCallable = (functions, name, ...rest) => options.callables[name] ? async input => ({ data:await options.callables[name](input) }) : offline(functions, name, ...rest); }
  // Real FullCalendar is exercised in a DOM. This is not a visual browser test.
  w.eval(await read('node_modules/fullcalendar/index.global.js'));
  // Every export becomes a global for the modules loaded after it (the list in each call is just documentation).
  async function module(file,names = [],extra='') { const source = await read(file), all = [...new Set([...names, ...exportedNames(source)])]; w.eval(`(() => { ${extra}\n${clean(source)}\nObject.assign(window,{${all.join(',')}}); })();`); }
  await module('household-model.js',['dateKey','dueLabel','completionPatch','validateItem','escapeHTML','OWNERS','CATEGORIES','filterTaskItems','guessAisle']);
  await module('calendar-model.js',['localDate','startOfDay','nextDay','eventEnd','eventsOnDay','checklistProgress']);
  await module('dom.js',['renderHTML']);
  await module('recent-events.js',[],'const esc=escapeHTML;');
  await module('jokes.js',['dadJokes','afterDarkJokes','dailyJokes']);
  await module('daily-content.js',['dailyContent']);
  await module('holidays.js',['usHolidays','holidaysInRange','holidaysEnabled','holidayEvents']);
  await module('event-data.js',[]);
  await module('cat-mode.js',[]);
  await module('stores.js',[]);
  await module('checklist-ui.js',[]);
  await module('panels.js',[]);
  await module('event-editor.js',['initEventDateEditor','eventLength']);
  await module('event-planning.js',['overlappingEvents','preferredCalendar']);
  await module('cat-crew.js',['initCatCrew','cats','portrait']);
  await module('dashboard.js',['initDashboard']);
  await module('event-templates.js',['eventTemplate']);
  await module('demo.js',['demoStore','demoEvents','demoMealStore','demoBogos']);
  if (options.failItemUpdate) {
    const originalStore = w.demoStore;
    w.demoStore = () => ({ ...originalStore(), update: async () => { throw new Error('The connection interrupted this save.'); } });
  }
  if(options.failItemAddMany){const original=w.demoStore;w.demoStore=()=>({...original(),addMany:async()=>{throw new Error('Could not save this list. Try again.');}});}
  await module('checklists.js',['checklistKey','eventChecklistKey','eventChecklistGroups']);
  await module('monitor-mode.js',['initMonitor']);
  await module('settings-search.js',[]);
  await module('household.js',['initHousehold','updateHouseholdEvents','showNotice','showView','householdItems','addHouseholdItems'],'const esc=escapeHTML;');
  await module('cloud-calendar.js',['initCloudCalendar','setCloudRange','refreshCloud','saveCloudEvent','saveCloudAssignment','deleteCloudEvent'],'const esc=escapeHTML;');
  await module('baby-history.js',['toOunces','localDay','dayStart','dayKeys','sleepKind','dayStory','dayStoryText','nightLine','clockAt','DEFAULT_NIGHT_LINE','dailySleep','dailyBottles', 'dailyPumps','timelineRows','babySummary']);
  await module('day-strip.js',['stripRange','dayStripSVG','STRIP_LANES','CATS'],'const esc=escapeHTML;');
  await module('baby-model.js',['purrfectWindow','huckleberryPrediction','miaForecast','indexedWakeWindows','bottleForecast','correlation','ageInDays','ageLabel','halfLifeFor','typicalWindow','bottleSleepLinks','catsConsensus','averageCalls','sleepAwareBottle']);
  await module('mia-v1.js',['miaForecastV1']);
  await module('cat-challenges.js',['CHALLENGES','MACK_EXCUSE','nightsFrom','currentBedtime','morningPicks','bottlePicks','scoreMornings','scoreBottles', 'scorePumps', 'pumpPicks','napNightPicks','nextSleepKind','scoreNapNight']);
  await module('prediction-log.js',['MODELS','predictionId','isDaytimeWake','sweetspotEntry','sweetspotPatch','previousSweetspot','actualSleepStart','replayGuesses','scorePredictions','MIA_V2_SINCE','miaVersionAt','recoveredEntry','guessRounds']);
  await module('baby-sample.js',['sampleHistory','samplePredictions']);
  await module('awards.js',['frankieAwards']);
  await module('bottle-pace.js',['bottlePace']);
  await module('mack-hat.js',['seeded','HAT_LINES','hatGuess','hatSeed','scoreHat']);
  await module('day-ring.js',['dayRing','dayRingHTML']);
  await module('week-story.js',['weekStory','weekStoryText']);
  await module('story-view.js',['slideHTML','openStory'],'const esc=escapeHTML;');
  await module('night-insights.js',['lastNight','weekdayLinks','weekdayPattern','WEEKDAYS']);
  await module('night-insights-view.js',['lastNightTile','weekdayHTML'],'const esc=escapeHTML;');
  await module('frankie-charts.js',['hm','oz','clock','dayLabel','sleepChart','bottleChart','pumpChart','timeline','legend','table'],'const esc=escapeHTML;');
  await module('frankie.js',['renderFrankie','initFrankie','frankieDayText','bottleLinksHTML', 'pumpsHTML', 'paceHTML','challengeHTML','napNightHTML','hatHTML','callsSlides'],'const esc=escapeHTML;');
  await module('baby-logs.js',['LOG_FILTERS','describeLog','logKey','logsHTML'],'const esc=escapeHTML;');
  await module('night-mode.js',['initNightMode'],'const esc=escapeHTML;');
  await module('recent-logs.js',['initRecentLogs']);
  await module('nap-bar.js',['initNapBar','napWindow','clampRange']);
  await module('log-sheet.js',['initLogSheet']);
  await module('nap-recovery.js',['initNapRecovery'],'const esc=escapeHTML;');
  await module('baby.js',['initHuckleberry','logBabyFromText'],'const esc=escapeHTML;');
  await module('calendar-view.js',['initCalendarExperience','calendarEventContent'],'const esc=escapeHTML;');
  await module('weather-shared.js',['richmondDay','forecastCondition','weatherIcon']);
  await module('birthdays-model.js',['birthdayList','setBirthdayList','birthdaysShown','birthdayTitle','birthdaysInRange','birthdayEvents','upcomingBirthdays']);
  await module('place-weather.js',['looksLocal','distanceKm','placeQueries','describeCode','createPlaceWeather','placeWeatherText','usePlaceWeather','eventWeatherLine','sampleWeatherFetch','placeSuggestions','searchPlaces','whereBoxText','shortPlace']);
  await module('place-suggest.js',['pastMatches','townQuery','initPlaceSuggest'],'const esc=escapeHTML;');
  await module('home-calendar.js',['initHomeCalendar','homeCalendarWeek','dayWeather','WEATHER_URL'],'const esc=escapeHTML;');
  await module('weather.js',['initWeather'],'const esc=escapeHTML;');
  await module('week-brief.js',['renderWeekBrief'],'const esc=escapeHTML;');
  await module('quick-add.js',['parseQuickAdd','describeDraft','parseBabyLog','describeBabyLog']);
  await module('smart-home.js',['isOutdoor','weatherFlags','nextUp','untilText']);
  await module('free-nights.js',['freeEvenings','dateNightDraft']);
  await module('sky.js',['skyState','skyArt']);
  await module('flight-model.js',[]);
  await module('flight-spot.js',[]);
  await module('address-search.js',[],'const esc=escapeHTML;');
  await module('thermostat-schedule.js',[]);
  await module('thermostat-view.js',['degrees','clock12','stepFor','MODE_LABEL','doingText','holdText','thermostatSentence','thermostatAlert','thermostatHTML','thermostatSettingsHTML','sampleThermostats'],'const esc=escapeHTML;');
  await module('ask.js',['answerQuestion','isQuestion','daysAsked','SAMPLE_QUESTIONS']);
  await module('upgrades.js',['initUpgrades'],'const esc=escapeHTML;');
  await module('newsletter-settings.js',['initNewsletterSettings','lastTestNote'],'const esc=escapeHTML;');
  await module('siri-settings.js',['initSiriSettings','shortcutSteps'],'const esc=escapeHTML;');
  await module('briefing-format.js',['marketValue','marketChange','marketDate','marketLine']);
  await module('world-view.js',['RANGES','briefingHTML','rangePoints','rangeChange','shortValue','fullValue','dateLabel','chartSVG','chartPanelHTML','sampleMarketHistory','sampleBriefing'],'const esc=escapeHTML;');
  await module('world-briefing.js',['initWorldBriefing']);
  await module('install-app.js',['detectDevice','STEPS','weblocFile','installHTML','initInstall'],'const esc=escapeHTML;');
  await module('devices-view.js',['DEVICE_APPS','appStoreSearch','safeDeviceLink','readDeviceLinks','deviceTiles','launcherHTML','hueHTML','sonosHTML','DEVICE_SETUP','deviceSettingsHTML','readConnectResult','stripConnectParams','sampleHue','sampleSonos','sampleDeviceStatus'],'const esc=escapeHTML;');
  await module('devices.js',['initDevices']);
  await module('litter-view.js',['litterHeadline','litterHTML','litterSettingsHTML','sampleLitter'],'const esc=escapeHTML;');
  await module('litter.js',['initLitter']);
  await module('feeders-view.js',['feederAlerts','feedersHTML','FEEDER_STEPS','feederSettingsHTML','sampleFeeders'],'const esc=escapeHTML;');
  await module('feeders.js',['initFeeders']);
  await module('thermostat.js',['initThermostat']);
  await module('meal-recipes.js',['RECIPES']);
  await module('meal-ideas.js',['IDEAS','STAPLES','norm','dealFor','onList','annotate','suggestMeals','weekPlan','groceryItemsFor','parseIngredients','validateMeal','dinnerBogos','recipeFor','parseSteps']);
  await module('meals-view.js',['planHTML','ideasHTML','bogosHTML','storesHTML','favoritesHTML','recipeHTML'],'const esc=escapeHTML;');
  await module('meals.js',['initMeals']);
  await module('pull-refresh.js',['PULL_READY','PULL_MAX','pullDistance','isStandalone','initPullRefresh']);
  await module('bath-days.js',['DEFAULT_BATH_DAYS','WEEKDAYS','BATH_TITLE','cleanBathDays','bathDays','setBathDays','isBathDay','describeBathDays','bathDaysInRange','bathEvents','nextBathDay']);
  await module('hypotheses.js',['FACTORS','OUTCOMES','fits','describeHypothesis','parseHypothesis','hypothesisData','formatOutcome','testHypothesis','claudeDigest']);
  await module('hypotheses-view.js',['memoryHypotheses','initHypotheses'],'const esc=escapeHTML;');
  await module('service-health-model.js',[]);
  await module('health-view.js',[],'const esc=escapeHTML;');
  await module('trash-days.js',['DEFAULT_TRASH','PICKUP_LOOK','keyOf','bigHolidays','holidayOn','cleanTrash','trashSettings','setTrash','pickupsInRange','pickupTitle','trashEvents','pickupOn','nextPickup','describeTrash']);
  await module('trash-settings.js',['trashPanelHTML','memoryTrashStore','initTrashDays'],'const esc=escapeHTML;');
  await module('bath-settings.js',['bathPanelHTML','memoryBathStore','initBathDays'],'const esc=escapeHTML;');
  await module('birthdays.js',['sampleBirthdays','birthdayPanelHTML','initBirthdays'],'const esc=escapeHTML;');
  await module('reminders-settings.js',['initReminders','remindersHTML','pushSupport','keyBytes']);
  await module('sleep-sound-settings.js',['initSleepSound','sleepSoundHTML','nowPlayingText','streamBase']);
  await module('flights.js',['initFlights','flightCardHTML','flightsPanelHTML','flightSettingsHTML','sampleFlights','upcomingFlights'],'const esc=escapeHTML;');
  await module('doctor-summary.js');
  await module('doctor-view.js',[],'const esc=escapeHTML;');
  await module('trip-pack.js');
  await module('radio-script.js');
  await module('radio-view.js');
  await module('radio.js');
  await module('features.js',['startParts','featureParts','startFeatures','showStartupProblems','startupProblemText']);
  if (options.breakPart) { const real = w[options.breakPart]; w[options.breakPart] = () => { const e = new Error('broken on purpose'); e.code = 'invalid-argument'; throw e; }; w.__realPart = real; }
  await module('event-window.js',['connectEventWindow','initDateEditor','wireEventWindow','openEventModal','openTaskModal','persistMovedEvent','updateEventOverlap','defaultCalendar','drawDetailsWhere']);
  await module('calendar-page.js',['connectCalendarPage','wireCalendarPage','getCalendar','getVisibleEvents','initCalendarUI','openFromPanel','renderCalendarFromCache','renderPanels','setSearchUIState']);
  w.eval(clean(await read('app.js')) + ';window.__testApp={getDocs:()=>rawDocs,setCloudDocs:(records)=>{cloudDocs=records;rebuildEvents();},persistMovedEvent,redraw:()=>updateHouseholdEvents(expandedEvents)};'); await settle();
  return {dom,w,doc:w.document,errors,strict};
}
test('home views, theme and monitor navigation work together without hiding the daily extras', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.getElementById('themeToggle').click(); assert.equal(doc.documentElement.dataset.theme,'dark'); assert.equal(w.localStorage.getItem('hh_theme'),'dark');
  doc.querySelector('[data-home-view="month"]').click(); assert.equal(doc.querySelectorAll('.home-week-day').length,42);
  assert.equal(new Set([...doc.querySelectorAll('.home-week-day')].map(el => el.dataset.homeDate)).size,42);
  doc.querySelector('[data-home-view="day"]').click(); assert.equal(doc.querySelectorAll('.home-week-day').length,1);
  doc.querySelector('[data-home-view="week"]').click(); assert.equal(doc.querySelectorAll('.home-week-day').length,7);
  doc.querySelector('[data-life-tab="todos"]').click(); doc.getElementById('displayBtn').click(); await settle();
  assert.equal(doc.body.classList.contains('monitor-mode'),true); assert.equal(doc.getElementById('view-life').classList.contains('hidden'),false); assert.equal(doc.getElementById('life-todos').hidden,false);
  doc.dispatchEvent(new w.Event('visibilitychange')); await settle(); assert.equal(doc.getElementById('view-life').classList.contains('hidden'),false); assert.equal(doc.getElementById('life-todos').hidden,false);
  doc.querySelector('[data-view="today"]').click();
  for (const id of ['dailyQuote','dailyFact','dailyWord','dailyJoke','catCrew','babyStats']) assert.ok(doc.getElementById(id));
  assert.match(doc.getElementById('dailyWordSay').textContent, /^\/[a-z-]*[A-Z]{2,}[a-zA-Z-]*\/$/, 'the word of the day shows how to say it');
  assert.deepEqual(errors,[]);
});
test('Frankie stays paired with an adult and is preserved when opening an event again', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.getElementById('quickEvent').click(); doc.getElementById('evtTitle').value='Frankie comes along';
  doc.getElementById('evtOwner').value='hanry'; doc.getElementById('evtOwner').dispatchEvent(new w.Event('change')); doc.getElementById('evtWithFrankie').checked=true;
  doc.getElementById('saveBtnTop').click(); await settle();
  const record = w.__testApp.getDocs().find(d => d.title === 'Frankie comes along'); assert.equal(record.withFrankie,true); assert.equal(record.owner,'hanry');
  const card=doc.querySelector(`#homeWeek [data-home-event="${record.id}"]`); assert.ok(card.classList.contains('with-frankie')); card.click();
  assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),false);
  assert.equal(doc.getElementById('evtOwner').value,'hanry'); assert.equal(doc.getElementById('evtWithFrankie').checked,true);
  doc.getElementById('evtOwner').value='custom'; doc.getElementById('evtOwner').dispatchEvent(new w.Event('change'));
  assert.equal(doc.getElementById('evtWithFrankie').disabled,true); assert.equal(doc.getElementById('evtWithFrankie').checked,false);
  assert.deepEqual(errors,[]);
});
test('sample baby logs support bottles, diapers and sleep without calling a connected service', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-baby-log="bottle"]').click(); assert.equal(doc.getElementById('babyLogDialog').open,true);
  doc.getElementById('babyLogAmount').value='5'; doc.getElementById('babyLogForm').dispatchEvent(new w.Event('submit',{cancelable:true})); await settle();
  assert.equal(doc.getElementById('babyLogDialog').open,false); assert.match(doc.getElementById('babyStats').textContent,/5 oz/);
  doc.querySelector('[data-baby-log="diaper"]').click(); doc.getElementById('babyLogDiaper').value='poo'; doc.getElementById('babyLogForm').dispatchEvent(new w.Event('submit',{cancelable:true})); await settle();
  assert.match(doc.getElementById('babyStats').textContent,/Dirty/);
  doc.getElementById('babySleep').click(); await settle(); assert.match(doc.getElementById('babySleep').textContent,/Finish sleep/); assert.match(doc.getElementById('babyPredictions').textContent,/🎩 \d{1,2}:\d\d [AP]M.*Out of the hat.*not in the competition/s, 'SweetSpot is quiet while she sleeps, so Mack pulls one from the hat');
  // Finishing opens the window: when the timer began, woke now; both can be changed before saving.
  doc.getElementById('babySleep').click(); await settle();
  const dialog=doc.getElementById('babyLogDialog'), save=doc.getElementById('babyLogSave');
  assert.equal(dialog.open,true); assert.equal(doc.getElementById('babyLogTitle').textContent,'Finish sleep'); assert.equal(doc.getElementById('babyLogNotesWrap').hidden,true);
  assert.equal(doc.querySelector('[data-log-fields="sleep-log"]').hidden,false,'the nap timeline is shown');
  const end = () => new Date(doc.getElementById('babyLogEnd').value);
  assert.equal(doc.getElementById('babyLogEndClock').value, doc.getElementById('babyLogEnd').value.slice(11,16), 'the Woke up row shows the time');
  pickClock(doc, w, 'babyNapStartClock', +end() - 45 * 60000); assert.equal(save.textContent,'Finish 45m sleep');
  pickClock(doc, w, 'babyLogEndClock', +end() - 10 * 60000); assert.equal(save.textContent,'Finish 35m sleep','an earlier wake-up keeps when she fell asleep');
  doc.getElementById('babyLogForm').dispatchEvent(new w.Event('submit',{cancelable:true})); await settle();
  assert.equal(dialog.open,false); assert.match(doc.getElementById('babySleep').textContent,/Start sleep/);
  // The time was picked a few seconds ago, so a minute may have turned over since: either minute is right.
  const woke=[10,11].map(m => new Date(Date.now()-m*60000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}).replace(/\s/g,'\\s'));
  assert.match(doc.getElementById('babyStats').textContent,new RegExp(`Awake since (${woke.join('|')})`));
  assert.deepEqual(errors,[]);
});
test('clicking a read-only iCloud event opens editable household assignments while protecting Apple fields', async t => {
  const {dom,w,doc,errors}=await fixture();t.after(()=>dom.window.close());
  const start=new Date();start.setHours(9,0,0,0);const end=new Date(+start+3600000),saved=[];
  w.__testApp.setCloudDocs([{id:'cloud-event',uid:'apple-uid',token:'resource',calendarId:'shared',calendarName:'Shared calendar',title:'Shared appointment',start:start.toISOString(),end:end.toISOString(),cloudEnd:end.toISOString(),allDay:false,owner:'both',ownerCustom:'',withFrankie:false,assignmentVersion:2,icloud:true,readOnlyReason:'This Apple calendar is read-only.'}]);
  w.saveCloudAssignment=async(assignment,original)=>{saved.push({assignment,original});return {saved:true};};
  w.saveCloudEvent=async()=>{throw new Error('Owner changes must not write to Apple.');};
  doc.querySelector('#homeWeek [data-home-event="cloud-event"]').click();
  assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),false);assert.equal(doc.getElementById('evtCalendar').value,'shared');
  assert.equal(doc.getElementById('evtTitle').disabled,true);assert.equal(doc.getElementById('evtStartDate').disabled,true);assert.equal(doc.getElementById('evtOwner').disabled,false);
  doc.getElementById('evtOwner').value='karena';doc.getElementById('evtWithFrankie').checked=true;doc.getElementById('saveBtnTop').click();await settle();
  assert.equal(saved.length,1);assert.equal(saved[0].assignment.owner,'karena');assert.equal(saved[0].assignment.withFrankie,true);assert.equal(saved[0].original.assignmentVersion,2);
  assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),true);assert.deepEqual(errors,[]);
});
test('sample preview keeps data isolated and supports navigation, grocery editing and recurring chore undo', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  assert.ok(doc.getElementById('gate').classList.contains('hidden'));
  assert.ok(!doc.getElementById('demoBanner').classList.contains('hidden'));
  assert.equal(doc.getElementById('statGroceries').textContent,'5');
  doc.querySelector('[data-life-tab="groceries"]').click();
  assert.ok(!doc.getElementById('view-life').classList.contains('hidden')); assert.ok(!doc.getElementById('life-groceries').hidden && doc.getElementById('life-todos').hidden); assert.equal(w.location.hash,'#groceries');
  const input=doc.getElementById('quickGrocery'); input.value='<img src=x onerror=alert(1)>';
  doc.getElementById('quickGroceryForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.equal(doc.querySelectorAll('#groceryGroups .item-row').length,6); assert.equal(doc.querySelector('#groceryGroups img'),null);
  const item=[...doc.querySelectorAll('#groceryGroups .item-row')].find(r => r.textContent.includes('<img'));
  item.querySelector('[data-edit-item]').click(); assert.equal(doc.getElementById('itemDialog').open,true);
  doc.getElementById('itemTitle').value='Apples'; doc.getElementById('itemCategory').value='Produce'; doc.getElementById('itemQuantity').value='6';
  doc.getElementById('itemForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.equal(doc.getElementById('itemDialog').open,false); assert.ok(doc.getElementById('groceryGroups').textContent.includes('Apples'));
  const apple=[...doc.querySelectorAll('#groceryGroups .item-row')].find(r => r.textContent.includes('Apples')); apple.querySelector('input').click(); await settle();
  assert.match(doc.getElementById('groceryCount').textContent,/1 in the basket/);
  doc.getElementById('clearBought').click(); await settle(); assert.equal(doc.querySelectorAll('#groceryGroups .item-row').length,5);
  doc.querySelector('[data-life-tab="todos"]').click();
  const chore=doc.querySelector('#taskGroups [data-complete="d1"]'); chore.click(); await settle();
  assert.equal(doc.querySelector('#taskGroups [data-complete="d1"]').checked,false);
  assert.match(doc.getElementById('notice').textContent,/Next up/); doc.querySelector('#notice button').click(); await settle();
  assert.equal(doc.querySelector('#taskGroups [data-complete="d1"]').closest('.item-row').querySelector('.item-meta span').textContent,'Today');
  doc.querySelector('[data-kind="task"]').click();
  doc.querySelector('#life-todos [data-add-kind]').click();
  doc.getElementById('itemTitle').value='Book a cabin'; doc.getElementById('itemList').value='Weekend away';
  doc.getElementById('itemForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.match(doc.getElementById('taskGroups').textContent,/Weekend away/);
  assert.deepEqual(errors,[]);
});
test('the top event save creates only one event, and household all-day drag boundaries stay inclusive', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.getElementById('quickEvent').click();
  assert.ok(!doc.getElementById('modalBackdrop').classList.contains('hidden'));
  doc.getElementById('evtTitle').value='One event, one click';
  doc.getElementById('saveBtnTop').click(); await settle();
  assert.ok(doc.getElementById('modalBackdrop').classList.contains('hidden'));
  assert.equal(w.__testApp.getDocs().filter(d => d.title === 'One event, one click').length,1);
  const id=w.__testApp.getDocs().find(d => d.title === 'One event, one click').id;
  await w.__testApp.persistMovedEvent({id,extendedProps:{},allDay:true,start:new w.Date('2026-11-15T00:00:00'),end:new w.Date('2026-11-18T00:00:00')});
  assert.equal(new Date(w.__testApp.getDocs().find(d => d.id === id).end).getDate(),17);
  assert.deepEqual(errors,[]);
});
test('a household member signs in and the real startup path finishes (strict Firebase stand-in)', async t => {
  const {dom,doc,errors,w,strict}=await fixture({live:true,member:true}); t.after(() => dom.window.close());
  await settle(); await settle();
  assert.ok(doc.getElementById('gate').classList.contains('hidden'), doc.getElementById('gateError').textContent || 'the sign-in screen should be gone');
  assert.match(doc.getElementById('accountLabel').textContent,/Signed in as member@example.com/);
  assert.equal(doc.getElementById('startupProblems'),null, doc.getElementById('startupProblems')?.textContent);
  const watched = strict.listeners.map(ref => (ref.ref || ref).path.join('/'));
  for (const path of ['events','householdItems','householdMeals']) assert.ok(watched.includes(path), `listens to ${path}`);
  assert.deepEqual(errors,[]);
});
test('signed in: a flight tracked from quick add shows on Today right away', async t => {
  const added=[]; const flights={ status:{ configured:true, settings:{ homeAirport:'RIC', driveMinutes:25, airportMinutes:90, cap:400, places:[] }, usage:{ calls:0, cap:400 } } };
  const callables={ flights:async input => {
    if (input.action==='status') return flights.status;
    if (input.action==='add') { added.push(input); return { flight:{ id:`${input.ident}-${input.date}`.toLowerCase(), ident:input.ident, date:input.date, departs:input.departs, label:input.label || '', status:null, calls:[], done:false, problem:null, leaveFrom:null } }; }
    throw new Error(`unexpected ${input.action}`);
  } };
  const {dom,doc,errors,w}=await fixture({live:true,member:true,callables}); t.after(() => dom.window.close());
  await settle(); await settle();
  const card=doc.getElementById('flightsCard'), panel=doc.getElementById('flightsPanel'), input=doc.getElementById('quickAddInput');
  assert.equal(card.hidden,true,'nothing to show yet');
  input.value='track AA 1234 Fri'; input.dispatchEvent(new w.Event('input',{bubbles:true}));
  doc.getElementById('quickAddForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); await settle(); await settle();
  assert.equal(added.length,1,'asked the server to track it');
  assert.equal(card.hidden,false,'the Flights card appears'); assert.match(panel.textContent,/AA 1234/);
  assert.match(doc.getElementById('notice').textContent,/Tracking ✈️ AA 1234/);
  assert.ok(panel.querySelector('.flight.is-new[data-flight^="aa1234-"]'),'it takes you to the flight, which glows for a moment');
  assert.equal(w.location.hash,'#today');
  assert.deepEqual(errors,[]);
});
test('one part failing at startup leaves the rest working and says which part', async t => {
  const {dom,doc,errors}=await fixture({live:true,member:true,breakPart:'initMeals'}); t.after(() => dom.window.close());
  await settle(); await settle();
  assert.ok(doc.getElementById('gate').classList.contains('hidden'));
  assert.match(doc.getElementById('startupProblems').textContent,/One part of Hubert’s House didn’t start: Meals \(invalid-argument\)\. Everything else is working\./);
  assert.ok(doc.getElementById('trashPanel').children.length, 'the parts after Meals (trash days) still started');
  assert.deepEqual(errors,[]);
});
test('a signed-in Firebase account without household membership cannot open the dashboard', async t => {
  const {dom,doc,errors,w}=await fixture({live:true}); t.after(() => dom.window.close());
  assert.ok(!doc.getElementById('gate').classList.contains('hidden'));
  assert.match(doc.getElementById('gateError').textContent,/not been added to the household/);
  assert.equal(w.__testApp.getDocs().length,0);
  const ids=[...doc.querySelectorAll('[id]')].map(x => x.id);
  assert.equal(ids.length,new Set(ids).size,'HTML element IDs must be unique');
  assert.deepEqual(errors,[]);
});

test('calendar person filters include shared plans, day selection opens the agenda, and adding uses the selected date', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="calendar"]').click();
  assert.deepEqual([...doc.querySelectorAll('.fc-col-header-cell-cushion')].map(el=>el.textContent), ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], 'Month headers must match the weekday columns in New York time');
  doc.querySelector('[data-owner="karena"]').click(); await settle();
  assert.equal(doc.querySelector('[data-owner="karena"]').getAttribute('aria-pressed'),'true');
  assert.ok(doc.querySelector('.fc-event.owner-karena'));
  assert.ok(doc.querySelector('.fc-event.owner-both'));
  assert.equal(doc.querySelector('.fc-event.owner-hanry'),null);
  doc.querySelector('[data-owner="all"]').click();
  const chosen = doc.querySelector('#homeWeek [data-home-date]');
  const selectedDate = chosen.dataset.homeDate;
  const dayButton = doc.querySelector(`.fc-daygrid-day[data-date="${selectedDate}"] .fc-daygrid-day-number`);
  dayButton.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await settle();
  assert.equal(dayButton.getAttribute('aria-pressed'),'true');
  assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),false); doc.getElementById('modalClose').click();
  assert.ok(doc.querySelector('#selectedDayEvents [data-calendar-event]'));
  doc.querySelector('#selectedDayEvents [data-calendar-event]').click();
  assert.ok(!doc.getElementById('modalBackdrop').classList.contains('hidden'));
  doc.getElementById('modalClose').click();
  doc.getElementById('addToDay').click();
  assert.equal(doc.getElementById('evtStart').value.slice(0,10),selectedDate);
  doc.getElementById('evtTitle').value='Plan from the day agenda';
  doc.getElementById('saveBtnTop').click(); await settle();
  assert.ok(doc.getElementById('selectedDayEvents').textContent.includes('Plan from the day agenda'));
  doc.querySelector('[data-calendar-view="timeGridWeek"]').click(); await settle();
  assert.equal(w.localStorage.getItem('hh_calendar_view'),'timeGridWeek');
  assert.equal(doc.querySelector('[data-calendar-view="timeGridWeek"]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(errors,[]);
});

test('templates open editable drafts, create once on save, and show checklist progress without affecting existing events', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const before=JSON.stringify(w.__testApp.getDocs());
  doc.querySelector('[data-event-template="appointment"]').click();
  assert.equal(doc.getElementById('evtTitle').value,'Appointment');
  assert.equal(doc.querySelectorAll('#checklist .checkitem').length,2);
  assert.equal(JSON.stringify(w.__testApp.getDocs()),before);
  doc.getElementById('evtTitle').value='Appointment from a template';
  doc.getElementById('saveBtnTop').click(); await settle();
  assert.equal(w.__testApp.getDocs().filter(x=>x.title==='Appointment from a template').length,1);
  assert.ok(doc.querySelector('.event-checklist-progress[aria-label="0 of 2 checklist items complete"]'));
  doc.querySelector('[data-event-template="day-off"]').click();
  doc.getElementById('saveBtnTop').click(); await settle();
  const saved = w.__testApp.getDocs().find(x=>x.title==='Day off');
  assert.equal(saved.allDay,true);
  assert.equal(saved.end,null,'A one-day template must not create an extra all-day date');
  assert.deepEqual(errors,[]);
});

test('task filters combine with search, unchanged snapshots retain focused controls, and shortcuts respect typing and settings', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-life-tab="todos"]').click();
  doc.querySelector('[data-task-focus="today"]').click();
  assert.equal(doc.querySelectorAll('#taskGroups .item-row').length,2);
  const input=doc.getElementById('taskSearch'); input.value='WATER';
  input.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(doc.querySelectorAll('#taskGroups .item-row').length,1);
  const control=doc.querySelector('#taskGroups [data-edit-item]'); control.focus();
  w.__testApp.redraw();
  assert.equal(doc.activeElement,control);
  assert.equal(doc.querySelector('#taskGroups [data-edit-item]'),control);
  input.dispatchEvent(new w.KeyboardEvent('keydown',{key:'n',bubbles:true,cancelable:true}));
  assert.ok(doc.getElementById('modalBackdrop').classList.contains('hidden'));
  doc.getElementById('resetTaskFilters').click();
  assert.equal(doc.querySelectorAll('#taskGroups .item-row').length,3);
  doc.body.dispatchEvent(new w.KeyboardEvent('keydown',{key:'/',bubbles:true,cancelable:true})); await settle();
  assert.equal(doc.activeElement.id,'searchInput');
  const toggle=doc.getElementById('keyboardShortcuts'); toggle.click();
  doc.body.dispatchEvent(new w.KeyboardEvent('keydown',{key:'n',bubbles:true,cancelable:true}));
  assert.ok(doc.getElementById('modalBackdrop').classList.contains('hidden'));
  toggle.click();
  doc.body.dispatchEvent(new w.KeyboardEvent('keydown',{key:'n',bubbles:true,cancelable:true}));
  assert.ok(!doc.getElementById('modalBackdrop').classList.contains('hidden'));
  assert.deepEqual(errors,[]);
});

test('a failed task update restores the checkbox and permits retry when cached markup is unchanged', async t => {
  const {dom,doc,errors}=await fixture({failItemUpdate:true}); t.after(() => dom.window.close());
  doc.querySelector('[data-life-tab="todos"]').click();
  const checkbox=doc.querySelector('#taskGroups [data-complete="d1"]'); checkbox.click(); await settle();
  assert.equal(doc.querySelector('#taskGroups [data-complete="d1"]'),checkbox);
  assert.equal(checkbox.checked,false);
  assert.equal(checkbox.disabled,false);
  assert.match(doc.getElementById('notice').textContent,/connection interrupted/);
  assert.deepEqual(errors,[]);
});

test('Today contains the live week calendar and adding there updates both calendar views', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  assert.ok(doc.querySelector('#view-today > :first-child').classList.contains('home-calendar'));
  assert.equal(doc.querySelectorAll('#homeWeek .home-week-day').length,7);
  assert.ok(doc.querySelector('#homeWeek [data-home-event="sample7"]'));
  doc.querySelector('#homeWeek [data-home-event="sample1"]').click();
  assert.ok(!doc.getElementById('modalBackdrop').classList.contains('hidden'));
  assert.equal(w.location.hash,'#today');
  doc.getElementById('modalClose').click();
  const chosen = [...doc.querySelectorAll('[data-home-add]')].at(-1);
  chosen.click();
  assert.equal(doc.getElementById('evtStart').value.slice(0,10),chosen.dataset.homeAdd);
  doc.getElementById('evtTitle').value='From the home calendar';
  doc.getElementById('saveBtnTop').click(); await settle();
  const created = w.__testApp.getDocs().find(event=>event.title==='From the home calendar');
  assert.ok(doc.querySelector(`#homeWeek [data-home-event="${created.id}"]`));
  assert.ok([...doc.querySelectorAll('#calendarGrid .smart-event-title')].some(el=>el.textContent==='From the home calendar'));
  doc.querySelector('[data-owner="karena"]').click();
  assert.ok(doc.querySelector('#homeWeek [data-home-event="sample7"]'), 'Home always shows everyone, independent of full-calendar filters');
  assert.equal(doc.getElementById('homeCalendarStatus').textContent,'Sample calendar');
  assert.deepEqual(errors,[]);
});

test('event checklist completion is shared with Chores & Lists, and stale editors cannot undo it',async t=>{
  const {dom,w,doc,errors}=await fixture();t.after(()=>dom.window.close());
  doc.getElementById('quickEvent').click();doc.getElementById('evtTitle').value='Weekend packing';
  doc.getElementById('addCheckItem').click();doc.querySelector('#checklist input[type="text"]').value='Pack Frankie’s snacks';
  doc.getElementById('saveBtnTop').click();await settle();
  const record=w.__testApp.getDocs().find(record=>record.title==='Weekend packing');assert.equal(record.checklist.length,1);
  doc.querySelector('[data-life-tab="todos"]').click();doc.querySelector('[data-kind="task"]').click();
  assert.match(doc.getElementById('eventChecklistGroups').textContent,/Weekend packing/);
  doc.querySelector('[data-event-check]').click();await settle();assert.equal(w.__testApp.getDocs().find(r=>r.id===record.id).checklist[0].done,true);
  doc.getElementById('showCompleted').click();doc.querySelector('[data-edit-event-checklist]').click();assert.equal(doc.querySelector('#taskChecklist input[type="checkbox"]').checked,true);
  doc.querySelector('#taskChecklist input[type="text"]').value='Pack snacks and bottles';doc.getElementById('taskDone').click();await settle();assert.match(doc.getElementById('eventChecklistGroups').textContent,/snacks and bottles/);
  doc.querySelector('[data-view="today"]').click();doc.querySelector(`[data-home-event="${record.id}"]`).click();
  // A second session completes/changes the stored checklist while this editor is open.
  w.__testApp.getDocs().find(r=>r.id===record.id).checklist[0].done=false;
  doc.getElementById('saveBtnTop').click();await settle();assert.match(doc.getElementById('evtError').textContent,/checklist changed/);assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),false);
  assert.deepEqual(errors,[]);
});
test('standalone checklists create multiple shared items without creating a calendar event',async t=>{
  const {dom,w,doc,errors}=await fixture();t.after(()=>dom.window.close());const before=w.__testApp.getDocs().length;
  doc.querySelector('[data-life-tab="todos"]').click();doc.querySelector('[data-kind="task"]').click();doc.getElementById('newChecklist').click();
  doc.getElementById('standaloneChecklistName').value='Clean shower';doc.getElementById('standaloneChecklistItems').value='Spray tiles\nScrub grout\nRinse and dry';
  doc.getElementById('standaloneChecklistForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await settle();
  assert.equal(doc.getElementById('standaloneChecklistDialog').open,false);assert.match(doc.getElementById('taskGroups').textContent,/Clean shower/);assert.match(doc.getElementById('taskGroups').textContent,/Rinse and dry/);assert.equal(w.__testApp.getDocs().length,before);assert.deepEqual(errors,[]);
});
test('read-only Apple checklist steps save through household metadata and never create local calendar duplicates',async t=>{
  const {dom,w,doc,errors}=await fixture();t.after(()=>dom.window.close());const date=new Date().toISOString();
  const record={id:'apple-checklist',icloud:true,uid:'stable',calendarId:'cal',token:'token',title:'Apple appointment',start:date,end:date,cloudEnd:date,owner:'both',ownerCustom:'',withFrankie:true,readOnlyReason:'Edit this invitation in Apple.',assignmentVersion:2,checklist:[{id:'id-card',text:'Bring ID',done:false}]};
  w.__testApp.setCloudDocs([record]);const calls=[];w.saveCloudAssignment=async(assignment,original)=>{calls.push({assignment,original});return {assignment:{...assignment,assignmentVersion:3}};};w.saveCloudEvent=async()=>{throw new Error('Checklist must not write to Apple');};
  doc.querySelector('[data-life-tab="todos"]').click();doc.querySelector('[data-kind="task"]').click();doc.querySelector('[data-event-check="apple-checklist"]').click();await settle();
  assert.equal(calls.length,1);assert.equal(calls[0].assignment.checklist[0].done,true);assert.equal(calls[0].original.assignmentVersion,2);assert.equal(w.__testApp.getDocs().filter(r=>r.title==='Apple appointment').length,1);assert.equal(w.__testApp.getDocs().find(r=>r.id==='apple-checklist').assignmentVersion,3);assert.deepEqual(errors,[]);
});

test('a partial Apple save retains the checklist draft and retries only household metadata',async t=>{
  const {dom,w,doc,errors}=await fixture();t.after(()=>dom.window.close());let appleWrites=0,metadataWrites=0;
  w.saveCloudEvent=async()=>{appleWrites++;return {saved:true,token:'saved-resource',uid:'saved-uid',assignmentSaved:false,warning:'Apple saved; keep your checklist here.'};};
  w.saveCloudAssignment=async(assignment,original)=>{metadataWrites++;assert.equal(original.uid,'saved-uid');assert.equal(original.token,'saved-resource');assert.equal(assignment.checklist[0].text,'Pack a bottle');return {saved:true};};
  doc.getElementById('quickEvent').click();const calendar=doc.getElementById('evtCalendar');calendar.add(new w.Option('Apple','cal'));calendar.value='cal';calendar.dispatchEvent(new w.Event('change'));
  doc.getElementById('evtTitle').value='New Apple appointment';doc.getElementById('addCheckItem').click();doc.querySelector('#checklist input[type="text"]').value='Pack a bottle';
  doc.getElementById('saveBtnTop').click();await settle();assert.equal(appleWrites,1);assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),false);assert.equal(doc.getElementById('evtTitle').disabled,true);assert.equal(doc.querySelector('#checklist input[type="text"]').value,'Pack a bottle');
  doc.getElementById('saveBtnTop').click();await settle();assert.equal(appleWrites,1);assert.equal(metadataWrites,1);assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),true);assert.deepEqual(errors,[]);
});
test('quick add, the command palette, Now & Next, the Frankie page and the after-dark joke work in the preview', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  // Natural-language quick add opens a prefilled draft; nothing saves until the editor does.
  const before = w.__testApp.getDocs().length;
  doc.getElementById('quickAddInput').value = 'Pediatrician Tue 3pm with Frankie';
  doc.getElementById('quickAddInput').dispatchEvent(new w.Event('input'));
  assert.match(doc.getElementById('quickAddPreview').textContent, /Pediatrician · Tue/);
  doc.getElementById('quickAddForm').dispatchEvent(new w.Event('submit', { cancelable:true }));
  assert.ok(!doc.getElementById('modalBackdrop').classList.contains('hidden'));
  assert.equal(doc.getElementById('evtTitle').value, 'Pediatrician'); assert.equal(doc.getElementById('evtWithFrankie').checked, true);
  assert.equal(w.__testApp.getDocs().length, before); doc.getElementById('modalClose').click();
  // ⌘K / Ctrl+K opens the palette; typing filters; Enter runs the choice.
  doc.dispatchEvent(new w.KeyboardEvent('keydown', { key:'k', ctrlKey:true, bubbles:true }));
  assert.equal(doc.getElementById('paletteDialog').open, true);
  const input = doc.getElementById('paletteInput'); input.value = 'groceries'; input.dispatchEvent(new w.Event('input'));
  assert.match(doc.querySelector('#paletteList [aria-selected="true"]').textContent, /Groceries/);
  input.dispatchEvent(new w.KeyboardEvent('keydown', { key:'Enter', bubbles:true })); await settle();
  assert.equal(doc.getElementById('paletteDialog').open, false); assert.equal(w.location.hash, '#groceries');
  // The cat tracker is gone; Now & Next lives under the page title.
  assert.equal(doc.getElementById('catCare'), null); assert.ok(doc.querySelector('.house-header + #nowNext'));
  assert.match(doc.getElementById('nowNext').textContent, /Next:/);
  // Three nap predictions on Home; the Frankie page renders charts and the scoreboard.
  assert.equal(doc.querySelectorAll('#babyPredictions .nap-card').length, 3);
  doc.querySelector('[data-view="frankie"]').click(); await settle();
  assert.ok(doc.querySelector('#frankieBottles svg .mark-bottle')); assert.ok(doc.querySelector('#frankieTimeline svg .mark-nap'));
  assert.equal(doc.querySelectorAll('#frankieScore .score-card').length, 3);
  assert.equal(doc.querySelectorAll('#frankieLinks .link-row:not(.wd-row)').length, 4); assert.equal(doc.querySelectorAll('#frankieLinks .wd-row').length, 5); assert.match(doc.getElementById('frankieStatus').textContent, /Last night/); assert.match(doc.getElementById('frankieLinks').textContent, /Frankie is 4 months old/);
  assert.match(doc.getElementById('frankieScore').textContent, /keep the forecasts her first version made/);
  // The after-dark joke is folded away and can be hidden per device.
  assert.equal(doc.getElementById('afterDarkJoke').open, false); assert.ok(doc.getElementById('afterDarkSetup').textContent.length > 8);
  doc.getElementById('afterDarkSetting').checked = false; doc.getElementById('afterDarkSetting').dispatchEvent(new w.Event('change'));
  assert.equal(doc.getElementById('afterDarkJoke').hidden, true); assert.equal(w.localStorage.getItem('hh_after_dark'), '0');
  assert.deepEqual(errors, []);
});

test('quick add logs for Frankie: bottle defaults to the last one, text fills the window, diapers and naps too', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const input = doc.getElementById('quickAddInput'), form = doc.getElementById('quickAddForm');
  const type = text => { input.value = text; input.dispatchEvent(new w.Event('input')); };
  // A plain bottle opens with the last bottle's amount and milk.
  doc.querySelector('#view-today [data-baby-log="bottle"]').click();
  const sameAs = doc.getElementById('babyLogSame');
  assert.equal(sameAs.hidden, false); assert.match(sameAs.textContent, /^Same as last · /);
  assert.equal(doc.getElementById('babyLogAmount').value, sameAs.dataset.amount);
  doc.getElementById('babyLogClose').click();
  // Typed amount and time win.
  type('frankie bottle 4.5oz breast milk 20 min ago');
  assert.match(doc.getElementById('quickAddPreview').textContent, /Bottle for Frankie · .* · 4\.5 oz Breast Milk/);
  form.dispatchEvent(new w.Event('submit', { cancelable:true }));
  assert.equal(doc.getElementById('babyLogDialog').open, true); assert.equal(doc.getElementById('babyLogTitle').textContent, 'Bottle');
  assert.equal(doc.getElementById('babyLogAmount').value, '4.5'); assert.equal(doc.getElementById('babyLogMilk').value, 'Breast Milk');
  assert.ok(Math.abs(new Date(doc.getElementById('babyLogStart').value) - (Date.now() - 20 * 60000)) < 2 * 60000);
  assert.equal(doc.querySelector('[data-pills="babyLogMilk"] [data-value="Breast Milk"]').getAttribute('aria-pressed'), 'true');
  // The stepper and the drag bar edit the real input.
  const amountBar = value => { const s = doc.getElementById('babyLogAmountSlider'); s.value = String(value); s.dispatchEvent(new w.Event('input', { bubbles:true })); };
  doc.querySelector('[data-step="1"]').click(); assert.equal(doc.getElementById('babyLogAmount').value, '5');
  amountBar(3); assert.equal(doc.getElementById('babyLogAmount').value, '3');
  doc.getElementById('babyLogForm').dispatchEvent(new w.Event('submit', { cancelable:true })); await settle();
  assert.equal(doc.getElementById('babyLogDialog').open, false); assert.equal(input.value, '');
  // A bottle logged now becomes the default for the next one (a backdated one doesn't).
  doc.querySelector('#view-today [data-baby-log="bottle"]').click();
  amountBar(3); doc.querySelector('[data-pills="babyLogMilk"] [data-value="Breast Milk"]').click();
  assert.equal(doc.getElementById('babyLogStartText').textContent, 'Now');
  doc.getElementById('babyLogForm').dispatchEvent(new w.Event('submit', { cancelable:true })); await settle();
  doc.querySelector('#view-today [data-baby-log="bottle"]').click();
  assert.equal(doc.getElementById('babyLogAmount').value, '3'); assert.equal(doc.getElementById('babyLogMilk').value, 'Breast Milk');
  doc.getElementById('babyLogClose').click();
  // Diaper via pills; a nap range opens a finished sleep.
  type('frankie diaper poop'); form.dispatchEvent(new w.Event('submit', { cancelable:true }));
  assert.equal(doc.getElementById('babyLogDiaper').value, 'poo'); assert.equal(doc.querySelector('[data-pills="babyLogDiaper"] [data-value="poo"]').getAttribute('aria-pressed'), 'true');
  doc.getElementById('babyLogClose').click();
  type('frankie nap 30 min'); form.dispatchEvent(new w.Event('submit', { cancelable:true }));
  assert.equal(doc.getElementById('babyLogTitle').textContent, 'Finished sleep'); assert.match(doc.getElementById('babyLogDuration').textContent, /30m of sleep/);
  doc.getElementById('babyLogClose').click();
  // Calendar plans that mention Frankie are still plans.
  type('Frankie swim class Tue 3pm'); assert.match(doc.getElementById('quickAddPreview').textContent, /Swim class · Tue.*\+ Frankie/);
  assert.deepEqual(errors, []);
});

test('Settings explains the "Frankie log" shortcut, and the preview creates no keys', async t => {
  const {dom,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const panel = doc.getElementById('siriPanel');
  assert.match(panel.textContent, /doesn’t create keys/);
  assert.match(panel.textContent, /Frankie log/); assert.match(panel.textContent, /Get Contents of URL/); assert.match(panel.textContent, /Bearer/);
  assert.equal(doc.getElementById('siriCreate'), null);
  assert.deepEqual(errors, []);
});

test('a failed newsletter test names the step it stopped at', async t => {
  const {dom,w}=await fixture(); t.after(() => dom.window.close());
  const at = '2026-11-17T15:00:00.000Z';
  assert.match(w.lastTestNote({ step:'reading Frankie’s Huckleberry data', updatedAt:at, ms:62000, finished:false }), /stopped while reading Frankie’s Huckleberry data \(after 62s\)/);
  assert.match(w.lastTestNote({ step:'handing the email to Gmail', updatedAt:at, ms:9000, finished:true, ok:false, error:'Gmail didn’t answer in time.' }), /Gmail didn’t answer in time\./);
  assert.match(w.lastTestNote({ step:'sent', updatedAt:at, ms:31000, finished:true, ok:true }), /Last test sent .*\(31s\)/);
  assert.match(w.lastTestNote(null), /hidden/);
  assert.doesNotMatch(w.lastTestNote({ step:'<img src=x onerror=alert(1)>', updatedAt:at, finished:false }), /<img/);
});
test('Devices page: app tiles, Hue rooms and Sonos speakers work in the preview', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="devices"]').click(); await settle();
  assert.equal(doc.getElementById('view-devices').classList.contains('hidden'),false);
  assert.equal(doc.getElementById('viewTitle').textContent,'Smart home');
  assert.equal(doc.querySelectorAll('#deviceLauncher [data-device-open]').length,w.DEVICE_APPS.length);
  assert.equal(doc.querySelectorAll('#huePanel .hue-room').length,4);
  const nursery=[...doc.querySelectorAll('.hue-room')].find(room => room.textContent.includes('Nursery'));
  const power=nursery.querySelector('[data-hue-power]'); power.checked=true; power.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.match(doc.getElementById('huePanel').textContent,/3 of 4 rooms on/);
  doc.querySelector('[data-hue-all="off"]').click();
  assert.match(doc.getElementById('huePanel').textContent,/0 of 4 rooms on/);
  const kitchen=doc.querySelector('[data-sonos="toggle"][data-group="gk"]'); assert.equal(kitchen.getAttribute('aria-label'),'Pause'); kitchen.click();
  assert.equal(doc.querySelector('[data-sonos="toggle"][data-group="gk"]').getAttribute('aria-label'),'Play');
  // Play music: favorites (Spotify) and Sonos playlists as tiles, played in the chosen room.
  const picks=[...doc.querySelectorAll('#sonosPanel [data-sonos-pick]')];
  assert.deepEqual(picks.map(b => b.querySelector('.sonos-pick-name').textContent),['Lullabies','Sunday Morning Jazz','Discover Weekly','NPR News','Dinner party']);
  assert.match(picks[0].textContent,/Spotify/); assert.match(picks.at(-1).textContent,/Sonos playlist · 42 songs/);
  assert.match(doc.getElementById('sonosPanel').textContent,/Add to Sonos Favorites/);
  const where=doc.querySelector('[data-sonos-room]'); assert.equal(where.value,'gk','the first room when nothing is playing and none was chosen');
  where.value='gn'; where.dispatchEvent(new w.Event('change',{bubbles:true})); assert.equal(w.localStorage.getItem('hh_sonos_room'),'gn');
  picks[0].click();
  assert.match(doc.getElementById('notice').textContent,/Playing Lullabies in Nursery/);
  assert.equal(doc.querySelector('[data-sonos-room]').value,'gn','the room is remembered');
  assert.equal(doc.querySelector('[data-sonos="toggle"][data-group="gn"]').getAttribute('aria-label'),'Pause','the nursery shows it playing');
  assert.equal(w.musicRoom([{ id:'a' },{ id:'b', playing:true }],'zzz'),'b','what’s playing when the saved room is gone');
  // A custom tile is saved on this device; unsafe links are refused.
  const answers=['Ring','javascript:alert(1)']; w.prompt=() => answers.shift();
  doc.querySelector('[data-device-add]').click(); assert.equal(doc.querySelectorAll('[data-device-open]').length,w.DEVICE_APPS.length);
  const ok=['Ring','ring://']; w.prompt=() => ok.shift();
  doc.querySelector('[data-device-add]').click(); assert.equal(doc.querySelectorAll('[data-device-open]').length,w.DEVICE_APPS.length+1);
  assert.match(w.localStorage.getItem('hh_device_links'),/ring:\/\//);
  assert.match(doc.getElementById('devicesSettingsPanel').textContent,/Connected/);
  assert.equal(doc.querySelectorAll('#litterPanel .lr-cat').length,3); assert.doesNotMatch(doc.getElementById('litterPanel').textContent,/top visitor|this week/);
  assert.match(doc.getElementById('litterSettingsPanel').textContent,/Connected/);
  assert.equal(doc.querySelectorAll('#feederPanel .feeder').length,2); assert.match(doc.getElementById('feederPanel').textContent,/Food is running low/);
  assert.match(doc.getElementById('nowNext').textContent,/Mia’s Dinerfood low/);
  assert.deepEqual(errors,[]);
});
test('Thermostat in the preview: the reading, −/＋ that waits for the taps to stop, mode, fan, hold, Settings and Ask the house', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="devices"]').click(); await settle();
  const panel=doc.getElementById('thermostatPanel'), card=id => panel.querySelector(`[data-tstat="${id}"]`);
  assert.equal(panel.querySelectorAll('.tstat').length,2);
  assert.equal(doc.querySelector('#view-devices .devices-card').nextElementSibling.classList.contains('thermostat-card'),true,'right after the app tiles');
  assert.match(card('1001').textContent,/Downstairs.*42% humidity.*Heating to 70°.*69°inside.*Heat to−70°＋.*Following the schedule/s);
  assert.match(card('1002').querySelector('.tstat-plan').textContent,/📅 On your schedule\. Next: 6[58]° (tomorrow )?at (7:00 AM|10:00 PM)\..*Edit schedule/s,'Upstairs is on our schedule');
  assert.equal(card('1002').querySelector('[data-tstat-hold]'),null,'so its own hold buttons step aside');
  assert.equal(card('1001').querySelector('[data-tstat-mode="heat"]').getAttribute('aria-pressed'),'true');
  assert.equal(card('1001').querySelector('[data-tstat-mode="emheat"]'),null,'emergency heat stays out of the way');
  // Three taps show at once; one change goes when they stop.
  for (let i=0;i<3;i++) card('1001').querySelector('[data-tstat-step="heat"][data-dir="1"]').click();
  assert.match(card('1001').querySelector('.tstat-heat strong').textContent,/73°/); assert.match(card('1001').querySelector('.tstat-doing').textContent,/Saving…/);
  await new Promise(r => setTimeout(r,1300)); await settle();
  assert.match(card('1001').textContent,/Holding until 5:00 PM/); assert.match(doc.getElementById('notice').textContent,/^Downstairs: heat set to 73° until 5:00 PM\. \(preview\)$/);
  card('1001').querySelector('[data-tstat-hold="schedule"]').click();
  assert.match(card('1001').textContent,/Following the schedule/);
  card('1002').querySelector('[data-tstat-mode="auto"]').click();
  assert.equal(card('1002').querySelectorAll('.tstat-set').length,2,'auto shows heat and cool');
  card('1002').querySelector('[data-tstat-mode="off"]').click();
  assert.match(card('1002').textContent,/System off.*The heating and cooling are off.*Your schedule waits while the system is off/s);
  card('1002').querySelector('[data-tstat-fan="on"]').click();
  assert.equal(card('1002').querySelector('[data-tstat-fan="on"]').getAttribute('aria-pressed'),'true');
  assert.match(doc.getElementById('thermostatSettingsPanel').textContent,/Connected.*Devices page/s);
  assert.ok(doc.querySelector('#settingsDevices #thermostatSettings'),'Settings → Pets & devices');
  // Ask the house reads what the card shows.
  const input=doc.getElementById('quickAddInput'), form=doc.getElementById('quickAddForm');
  input.value='How warm is it inside?'; input.dispatchEvent(new w.Event('input'));
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.match(doc.querySelector('#askAnswer .ask-a').textContent,/^Downstairs: 69° inside, 42% humidity\. Heating to 73°, following the schedule\. Upstairs: 68° inside/);
  assert.ok(doc.querySelector('#askAnswer [data-ask-view="devices"]'),'with a way to Devices');
  // The not-connected card opens Settings at the right card.
  assert.match(w.thermostatHTML({ connected:false }),/data-open-setting="thermostatSettings"/);
  assert.match(w.thermostatHTML({ connected:true, thermostats:[] }),/Honeywell Home app/);
  assert.match(w.thermostatSettingsHTML({ connected:true, needsReconnect:true }),/signed this house out.*thermostatForm/s);
  assert.deepEqual(errors,[]);
});
test('Thermostat schedule in the preview: the window, adding and removing times, its checks, saving sets the time in force, off goes back to its program', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="devices"]').click(); await settle();
  const panel=doc.getElementById('thermostatPanel'), card=id => panel.querySelector(`[data-tstat="${id}"]`), dialog=doc.getElementById('tstatPlanDialog');
  const rows=() => [...dialog.querySelectorAll('[data-plan-row]')], form=doc.getElementById('tstatPlanForm'), error=doc.getElementById('tstatPlanError');
  const submit=async () => { form.dispatchEvent(new w.Event('submit',{cancelable:true})); await settle(); };
  assert.match(card('1001').querySelector('.tstat-plan').textContent,/Warmer by day, cooler at night.*Set a schedule/s);
  card('1001').querySelector('[data-tstat-plan]').click();
  assert.ok(dialog.open); assert.equal(doc.getElementById('tstatPlanTitle').textContent,'Downstairs'); assert.equal(doc.getElementById('tstatPlanOn').checked,true);
  assert.deepEqual(rows().map(r => ['at','days','heat','cool'].map(n => r.querySelector(`[name=${n}]`).value)),[['07:00','all','70','76'],['22:00','all','66','72']],'starts from 7 AM and 10 PM');
  dialog.querySelector('[data-tstat-plan-add]').click();
  assert.equal(rows().length,3); assert.equal(rows()[2].querySelector('[name=heat]').value,'66','a new time starts from the last one');
  await submit(); assert.match(error.textContent,/Choose a time for each change/); assert.ok(dialog.open);
  rows()[2].querySelector('[name=at]').value='22:00';
  await submit(); assert.match(error.textContent,/two changes at 10:00 PM/);
  rows()[2].querySelector('[data-tstat-plan-remove]').click(); assert.equal(rows().length,2);
  rows()[1].querySelector('[name=heat]').value='64';
  await submit();
  assert.ok(!dialog.open);
  assert.match(doc.getElementById('notice').textContent,/^Downstairs: schedule saved\. Next: (64° at 10:00 PM|70° (tomorrow )?at 7:00 AM)\. \(preview\)$/);
  assert.match(card('1001').querySelector('.tstat-plan').textContent,/On your schedule\. Next:.*Edit schedule/s);
  assert.equal(card('1001').querySelector('[data-tstat-hold]'),null,'its own hold buttons step aside');
  assert.match(card('1001').querySelector('.tstat-heat strong').textContent,/^(70|64)°$/,'the time in force now');
  card('1001').querySelector('[data-tstat-plan]').click();
  assert.equal(rows()[1].querySelector('[name=heat]').value,'64','it opens with what was saved');
  doc.getElementById('tstatPlanOn').checked=false; await submit();
  assert.match(doc.getElementById('notice').textContent,/^Downstairs is back on its own program\. \(preview\)$/);
  assert.match(card('1001').textContent,/Following the schedule/); assert.match(card('1001').querySelector('.tstat-plan').textContent,/Set a schedule/);
  // A heat-only house: Settings → Honeywell thermostat → no air conditioning.
  card('1001').querySelector('[data-tstat-plan]').click();
  assert.equal(doc.getElementById('tstatPlanCoolHint').hidden,false,'the window points heat-only houses to the switch');
  assert.equal(rows()[0].querySelector('[name=cool]').type,'number');
  dialog.querySelector('[data-tstat-plan-close]').click();
  const cooling=doc.querySelector('#thermostatSettingsPanel [data-tstat-cooling="1001"]');
  assert.ok(cooling.checked); assert.match(doc.getElementById('thermostatSettingsPanel').textContent,/Downstairs has air conditioning.*Upstairs has air conditioning/s);
  cooling.checked=false; cooling.dispatchEvent(new w.Event('change',{bubbles:true})); await settle();
  assert.match(doc.getElementById('notice').textContent,/^Downstairs: heat only\. Cool and Auto are hidden\. \(preview\)$/);
  assert.deepEqual([...card('1001').querySelectorAll('[data-tstat-mode]')].map(b => b.dataset.tstatMode),['heat','off']);
  assert.equal(card('1002').querySelectorAll('[data-tstat-mode]').length,4,'only that thermostat');
  card('1001').querySelector('[data-tstat-plan]').click();
  assert.equal(rows()[0].querySelector('[name=cool]').type,'hidden','no Cool to');
  assert.equal(doc.getElementById('tstatPlanCoolHint').hidden,true);
  rows()[0].querySelector('[name=heat]').value='75'; await submit();
  assert.ok(!dialog.open,'a heating temperature above the hidden cooling one is fine'); assert.equal(error.textContent,'');
  assert.equal(doc.querySelector('#thermostatSettingsPanel [data-tstat-cooling="1001"]').checked,false);
  const back=doc.querySelector('#thermostatSettingsPanel [data-tstat-cooling="1001"]'); back.checked=true; back.dispatchEvent(new w.Event('change',{bubbles:true})); await settle();
  assert.equal(card('1001').querySelectorAll('[data-tstat-mode]').length,4,'cooling is back');
  const sample=w.sampleThermostats();
  assert.match(w.thermostatHTML(sample,{ schedule:{ 1001:{ on:true, periods:w.defaultPeriods(), problem:'Downstairs is offline. Check its Wi-Fi.' } } }),/has-problem.*⚠️ Downstairs is offline/s,'a change that didn’t go through shows on the card');
  const trying=w.thermostatHTML(sample,{ schedule:{ 1001:{ on:true, periods:w.defaultPeriods(), retrying:true, problem:'The 10:30 PM change hasn’t reached the thermostat yet: TCC took too long to answer. Trying again in a few minutes.' } } });
  assert.match(trying,/⏳ The 10:30 PM change hasn’t reached/,'one it is still trying is calm'); assert.doesNotMatch(trying,/has-problem|📅 ⏳|📅 ⚠️/);
  assert.deepEqual(errors,[]);
});
test('Recently added on Today: the newest plans first, under the calendar, and a tap opens one; the Calendar page lists them too', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  await settle();
  const card=doc.querySelector('#view-today .recent-card'), rows=[...card.querySelectorAll('.recent-row')];
  assert.match(card.querySelector('h2').textContent,/Recently added/);
  assert.deepEqual(rows.map(r => r.querySelector('.agenda-copy strong').textContent),['Dentist','Lunch with friends','A weekend away'],'newest first');
  assert.match(rows[0].textContent,/Added (2h ago|yesterday)/,'two hours ago is yesterday just after midnight'); assert.match(rows[1].textContent,/Added (yesterday|\w+day)/); assert.match(rows[2].textContent,/All day/);
  assert.ok(doc.querySelector('#view-today .home-calendar').compareDocumentPosition(card) & w.Node.DOCUMENT_POSITION_FOLLOWING,'the calendar stays first');
  rows[0].click(); await settle();
  assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden'),false); assert.equal(doc.getElementById('evtTitle').value,'Dentist');
  doc.getElementById('modalClose').click();
  assert.match(doc.getElementById('updatesList').textContent,/Dentist.*Added (2h ago|yesterday).*Lunch with friends.*A weekend away/s,'the Calendar page panel matches');
  assert.deepEqual(errors,[]);
});
test('birthdays from Contacts show on Today and in Settings, and the calendar switch hides them', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  await settle();
  const today=doc.querySelector('#homeWeek .home-week-day.is-today');
  assert.match(today.querySelector('.home-birthday').textContent,/🎂 Grandma June turns \d+/);
  assert.match(doc.getElementById('birthdayPanel').textContent,/4 birthdays found/);
  assert.match(doc.getElementById('nowNext').textContent,/🎂Grandma June turns \d+today/);
  const brief=doc.querySelector('#briefInsights .has-birthday'); assert.match(brief.textContent,/2 birthdays this week/); assert.match(brief.textContent,/Grandma June turns \d+ today · Sam Rivera’s birthday \w+day/);
  doc.querySelector('[data-view="calendar"]').click(); await settle();
  assert.match(doc.getElementById('selectedDayEvents').querySelector('.day-birthday:not(.day-bath):not(.day-trash)').textContent,/Grandma June/); // bath and bin days share the style
  assert.equal(doc.getElementById('birthdayToggle').checked,true);
  const toggle=doc.getElementById('calendarBirthdays'); assert.equal(toggle.checked,true);
  toggle.checked=false; toggle.dispatchEvent(new w.Event('change'));
  assert.equal(doc.querySelectorAll('#homeWeek .home-birthday').length,0); assert.equal(w.localStorage.getItem('hh_birthdays'),'0');
  assert.equal(doc.querySelector('#briefInsights .has-birthday'),null); assert.doesNotMatch(doc.getElementById('nowNext').textContent,/Grandma/);
  assert.deepEqual(errors,[]);
});
test('a missed nap can be recovered from the scoreboard in the preview', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="frankie"]').click(); await settle();
  const missed=[...doc.querySelectorAll('#frankieScore [data-rewind-wake]')];
  if (!missed.length) { t.skip('the sample week has no missed naps'); return; }
  const before=doc.querySelectorAll('#frankieScore [data-rewind-wake]').length;
  missed[0].click(); await settle();
  const panel=doc.getElementById('rewindPanel'); assert.equal(panel.hidden,false); assert.match(panel.textContent,/out of Huckleberry for the moment/);
  panel.querySelector('[data-recover="check"]').click(); await settle();
  assert.match(panel.textContent,/Huckleberry now says/);
  panel.querySelector('[data-recover="save"]').click(); await settle();
  assert.equal(panel.hidden,true); assert.match(doc.getElementById('notice').textContent,/Mack’s pick is saved/);
  assert.equal(doc.querySelectorAll('#frankieScore [data-rewind-wake]').length,before-1);
  assert.deepEqual(errors,[]);
});
test('a failing extra never blanks the prediction cards, and says what broke', async t => {
  const {dom,w,doc}=await fixture(); t.after(() => dom.window.close());
  w.dayStripSVG=() => { throw new Error('strip exploded'); };
  doc.getElementById('babyRefresh').click(); await settle();
  assert.equal(doc.querySelectorAll('#babyPredictions .nap-card').length,3);
  assert.match(doc.getElementById('babyPredictions').textContent,/Part of the forecast couldn’t be drawn \(Day strip: strip exploded\)/);
  assert.equal(doc.getElementById('babyStrip').hidden,true);
  assert.equal(doc.getElementById('frankieGuessCard').hidden,true,'the Frankie page copy hides too');
  w.purrfectWindow=() => { throw new Error('hubert tripped'); };
  doc.getElementById('babyRefresh').click(); await settle();
  assert.match(doc.getElementById('babyPredictions').textContent,/The predictions couldn’t be drawn: hubert tripped/);
});
test('Life: chores and groceries share one page, and Meals plans dinner around the BOGOs', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const nav=[...doc.querySelectorAll('.house-nav [data-view]')].map(b => b.dataset.view);
  assert.ok(nav.includes('life') && !nav.includes('tasks') && !nav.includes('groceries'));
  // Old links still land on the right tab.
  doc.querySelector('[data-go="tasks"]').click();
  assert.equal(doc.getElementById('viewTitle').textContent,'Life, handled.'); assert.equal(doc.getElementById('life-todos').hidden,false);
  assert.equal(doc.getElementById('lifeGroceryCount').textContent,'5');
  doc.querySelector('[data-life-tab="meals"]').click(); await settle();
  assert.equal(w.location.hash,'#meals'); assert.ok(doc.getElementById('life-todos').hidden && !doc.getElementById('life-meals').hidden);
  // Tonight's planned favorite, then ideas: favorites first, then ones using this week's BOGOs.
  assert.match(doc.querySelector('.meal-day').textContent,/Tonight.*Karena’s turkey chili/);
  const ideas=[...doc.querySelectorAll('.meal-idea')];
  assert.equal(ideas.length,6); assert.ok(ideas[0].classList.contains('favorite')); assert.match(ideas[0].textContent,/pancakes/, 'never made comes first');
  assert.ok(ideas.some(card => card.classList.contains('idea') && card.querySelectorAll('.bogo-chip').length>=3));
  assert.ok(doc.querySelectorAll('#bogoPanel .bogo-item').length>=10); assert.match(doc.getElementById('bogoPanel').textContent,/Carytown Exchange/);
  // One tap puts the missing ingredients on the grocery list.
  const idea=ideas.find(card => card.classList.contains('idea')), name=idea.querySelector('h3').textContent;
  idea.querySelector('[data-idea-shop]').click(); await settle();
  assert.match(doc.getElementById('notice').textContent,new RegExp(`for ${name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')} to Groceries`));
  assert.ok(Number(doc.getElementById('lifeGroceryCount').textContent)>5);
  // Plan an idea for an open day, save one as a favorite, add a BOGO to the list.
  const pick=doc.querySelector('[data-idea-plan]'), planned=pick.closest('.meal-idea').querySelector('h3').textContent; pick.value=pick.options[1].value; pick.dispatchEvent(new w.Event('change',{bubbles:true})); await settle();
  assert.ok([...doc.querySelectorAll('.meal-day.planned')].some(row => row.textContent.includes(planned)));
  doc.querySelector('[data-idea-save]').click(); await settle(); assert.match(doc.getElementById('notice').textContent,/saved to your favorites/);
  const before=doc.querySelectorAll('#mealFavorites li').length; assert.equal(before,5);
  doc.querySelector('[data-bogo-add]').click(); await settle(); assert.match(doc.getElementById('notice').textContent,/on the grocery list/);
  // Mark tonight made, and save a favorite by hand.
  doc.querySelector('[data-meal-made]').click(); await settle(); assert.match(doc.querySelector('.meal-day').textContent,/Made ✓/);
  doc.querySelector('[data-meal-new]').click(); doc.getElementById('mealName').value='Friday pizza'; doc.getElementById('mealIngredients').value='pizza dough, pasta sauce, shredded mozzarella';
  doc.getElementById('mealForm').requestSubmit(); await settle();
  assert.ok(!doc.getElementById('mealDialog').open); assert.ok(doc.getElementById('mealFavorites').textContent.includes('Friday pizza'));
  assert.deepEqual(errors,[]);
});
test('Meals: every dinner opens a recipe card with numbered steps', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-life-tab="meals"]').click(); await settle();
  // Tonight's favorite has the household's own steps.
  doc.querySelector('.meal-day [data-meal-recipe]').click(); await settle();
  const dialog=doc.getElementById('recipeDialog');
  assert.ok(dialog.open); assert.equal(doc.getElementById('recipeTitle').textContent,'Karena’s turkey chili');
  assert.match(doc.getElementById('recipeMeta').textContent,/FAVORITE · 45 MIN/);
  assert.equal(dialog.querySelectorAll('.recipe-steps li').length,4); assert.match(dialog.querySelector('.recipe-steps').textContent,/simmer 30 minutes/);
  // Edit opens the form with those steps filled in.
  dialog.querySelector('[data-recipe-edit]').click();
  assert.ok(!dialog.open && doc.getElementById('mealDialog').open); assert.match(doc.getElementById('mealSteps').value,/^Soften the onion/); assert.equal(doc.getElementById('mealMinutes').value,'45');
  doc.getElementById('mealSteps').value='1. Brown the turkey\n2. Simmer all afternoon'; doc.getElementById('mealForm').requestSubmit(); await settle();
  doc.querySelector('.meal-day [data-meal-recipe]').click(); await settle();
  assert.deepEqual([...dialog.querySelectorAll('.recipe-steps li')].map(li => li.textContent),['Brown the turkey','Simmer all afternoon']);
  dialog.querySelector('[data-recipe-close]').click(); assert.ok(!dialog.open);
  // A library idea: steps, BOGO tags, and one tap to shop or save.
  const card=doc.querySelector('.meal-idea.idea'), name=card.querySelector('h3').textContent;
  assert.match(card.querySelector('header small').textContent,/\d+ min/);
  card.querySelector('[data-idea-recipe]').click(); await settle();
  assert.equal(doc.getElementById('recipeTitle').textContent,name); assert.ok(dialog.querySelectorAll('.recipe-steps li').length>=3);
  assert.ok(dialog.querySelector('.recipe-ingredients small.deal'), 'BOGO ingredients are marked');
  dialog.querySelector('[data-recipe-shop]').click(); await settle();
  assert.match(doc.getElementById('notice').textContent,/to Groceries/); assert.ok(dialog.open, 'stays open while you shop');
  dialog.querySelector('[data-recipe-save]').click(); await settle();
  assert.ok(!dialog.open); assert.ok(doc.getElementById('mealFavorites').textContent.includes(name));
  // The saved copy keeps the steps.
  const saved=[...doc.querySelectorAll('#mealFavorites li')].find(li => li.textContent.includes(name)); saved.querySelector('[data-meal-recipe]').click(); await settle();
  assert.ok(dialog.querySelectorAll('.recipe-steps li').length>=3);
  assert.deepEqual(errors,[]);
});
test('groceries: one tap or a swipe removes an item, with Undo', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-life-tab="groceries"]').click(); await settle();
  const count=() => Number(doc.getElementById('lifeGroceryCount').textContent || 0), row=name => [...doc.querySelectorAll('#groceryGroups .item-row')].find(r => r.textContent.includes(name));
  assert.equal(count(),5);
  // One tap, no confirm box.
  w.confirm=() => { throw new Error('should not ask'); };
  row('Avocados').querySelector('[data-delete-item]').click(); await settle();
  assert.equal(row('Avocados'),undefined); assert.equal(count(),4); assert.match(doc.getElementById('notice').textContent,/Removed Avocados/);
  doc.querySelector('#notice button').click(); await settle();
  assert.ok(row('Avocados'),'Undo puts it back'); assert.equal(count(),5);
  assert.equal(row('Avocados').querySelector('.item-meta').textContent,'3 ripe ones','with its details');
  // Swipe left past the line removes; a short swipe springs back.
  const swipe=(target,dx,dy=0) => { const fire=(type,x,y) => { const e=new w.Event(type,{bubbles:true}); Object.defineProperty(e,'touches',{value:type==='touchend'?[]:[{clientX:x,clientY:y}]}); target.dispatchEvent(e); };
    fire('touchstart',300,100); for (let i=1;i<=6;i++) fire('touchmove',300+dx*i/6,100+dy*i/6); fire('touchend',0,0); };
  swipe(row('Sourdough').querySelector('.item-copy'),-50); await settle(250);
  assert.ok(row('Sourdough')); assert.equal(row('Sourdough').style.transform,'');
  swipe(row('Sourdough').querySelector('.item-copy'),-20,-140); await settle(250);
  assert.ok(row('Sourdough'),'scrolling up and down is not a swipe');
  swipe(row('Sourdough').querySelector('.item-copy'),-180); await new Promise(r => setTimeout(r,300));
  assert.equal(row('Sourdough'),undefined); assert.equal(count(),4);
  // Chores don't get the × (their delete stays in the edit dialog).
  doc.querySelector('[data-life-tab="todos"]').click(); assert.equal(doc.querySelectorAll('#taskGroups [data-delete-item]').length,0);
  assert.deepEqual(errors,[]);
});
test('quick add logs Karena’s pumps (both sides) straight to the Frankie page', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const input = doc.getElementById('quickAddInput'), form = doc.getElementById('quickAddForm');
  const type = text => { input.value = text; input.dispatchEvent(new w.Event('input')); };
  doc.querySelector('[data-view="frankie"]').click(); await settle();
  const today = () => doc.querySelector('#frankiePumps .frankie-tile strong').textContent;
  const before = parseFloat(today());
  // A total alone isn't saved: it asks for the sides.
  type('karena pumped 5 oz');
  assert.match(doc.getElementById('quickAddPreview').textContent, /Pump for Karena .* 5 oz total, add left and right/);
  form.dispatchEvent(new w.Event('submit', { cancelable:true })); await settle();
  // A total alone opens the Pump window, split evenly to start, so the sides can be set.
  assert.equal(doc.getElementById('babyLogDialog').open, true); assert.equal(doc.getElementById('babyLogTitle').textContent, 'Pump');
  assert.equal(doc.getElementById('babyLogFor').textContent, 'FOR KARENA');
  assert.deepEqual([doc.getElementById('babyLogLeft').value, doc.getElementById('babyLogRight').value], ['2.5', '2.5']);
  doc.getElementById('babyLogClose').click(); assert.equal(parseFloat(today()), before);
  type('karena pumped left 2 right 2.5');
  assert.match(doc.getElementById('quickAddPreview').textContent, /Pump for Karena · .* · L 2 oz · R 2\.5 oz/);
  form.dispatchEvent(new w.Event('submit', { cancelable:true })); await settle();
  assert.match(doc.getElementById('notice').textContent, /Logged a pump: left 2 oz, right 2\.5 oz/);
  assert.equal(input.value, ''); assert.ok(Math.abs(parseFloat(today()) - (before + 4.5)) < 0.15, `${before} → ${today()}`);
  assert.ok(doc.getElementById('babyLogDialog').open !== true, 'no dialog needed');
  assert.deepEqual(errors, []);
});
test('bath days: pick them in Settings and they show on the calendar and Today', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const pressed = () => [...doc.querySelectorAll('#bathPanel [data-bath-day]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent);
  assert.deepEqual(pressed(), ['Wed', 'Sun'], 'Wednesday and Sunday to start');
  assert.match(doc.getElementById('bathPanel').textContent, /Wednesdays and Sundays/);
  // The week strip on Today shows them on the right days.
  const stripDays = () => [...doc.querySelectorAll('#homeWeek .home-week-day')].filter(d => d.querySelector('.home-bath')).map(d => new Date(`${d.dataset.homeDate}T12:00:00`).getDay());
  assert.ok(stripDays().length >= 1 && stripDays().every(day => [0, 3].includes(day)), String(stripDays()));
  // Add Friday, drop Wednesday.
  doc.querySelector('#bathPanel [data-bath-day="5"]').click(); doc.querySelector('#bathPanel [data-bath-day="3"]').click(); await settle();
  assert.deepEqual(pressed(), ['Fri', 'Sun']); assert.match(doc.getElementById('bathPanel').textContent, /Fridays and Sundays/);
  assert.ok(stripDays().every(day => [0, 5].includes(day)) && stripDays().length >= 1, String(stripDays()));
  assert.deepEqual(errors, []);
});
test('Frankie page: the cats’ windows on a day strip, and a bottle pace tracker', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="frankie"]').click(); await settle();
  const card = doc.getElementById('frankieGuessCard');
  assert.equal(card.hidden, false);
  assert.ok(doc.querySelector('#frankieStrip svg.day-strip'), 'the same strip as Today');
  assert.deepEqual([...doc.querySelectorAll('#frankieGuessList li')].map(li => li.className.split(' ')[0]), ['guess-hubert', 'guess-mia', 'guess-mack'], 'Hubert, Mia, Mack');
  // Each cat with a call shows its window; the strip draws the same picks as Today's.
  // The Frankie strip always has all three lanes, names pinned on the left, and scrolls sideways.
  assert.deepEqual([...doc.querySelectorAll('#frankieStrip .strip-name')].map(n => n.textContent), ['Hubert', 'Mia', 'Mack']);
  const scroller = doc.querySelector('#frankieStrip .strip-scroll'), svg = scroller.querySelector('svg.is-scrolling');
  assert.ok(Number(svg.getAttribute('width')) >= 64 * 10, 'drawn at about an hour per 64px, wider than a phone');
  // Earlier sleeps today keep each cat's guess (faded), with the moment she fell asleep marked.
  const earlierRows = doc.querySelectorAll('#frankieGuessList .guess-table tbody tr');
  assert.equal(svg.querySelectorAll('.strip-actual').length, earlierRows.length);
  if (earlierRows.length) assert.ok(svg.querySelector('.strip-dot.past'), 'earlier guesses are drawn');
  // Every challenge has a slide in the cats' calls, Hubert, Mia, Mack on each.
  assert.deepEqual([...doc.querySelectorAll('[data-calls-tab]')].map(b => b.textContent), ['Next nap', 'Nap or night', 'Morning', 'Bottles', 'Pumps']);
  for (const id of ['callsNapNight', 'callsMorning', 'callsBottle']) assert.deepEqual([...doc.querySelectorAll(`#${id} li`)].map(li => li.className.split(' ')[0]), ['guess-hubert', 'guess-mia', 'guess-mack'], id);
  assert.match(doc.getElementById('callsBottle').textContent, /So far today: .*oz/);
  assert.match(doc.getElementById('callsPump').textContent, /Pumped so far today|Log Karena’s pumps/);
  doc.querySelector('[data-calls-tab="3"]').click();
  assert.equal(doc.querySelector('[data-calls-tab="3"]').getAttribute('aria-selected'), 'true'); assert.equal(doc.querySelector('[data-calls-tab="0"]').getAttribute('aria-selected'), 'false');
  // Nap or night: a card per cat and a recent-wake-ups table.
  const napNight = doc.getElementById('frankieNapNight');
  assert.deepEqual([...napNight.querySelectorAll('.score-card h3')].map(h => h.textContent), ['Evening Instinct', 'Nap Counter', 'The Nap Plan']);
  assert.match(napNight.textContent, /called right/); assert.match(napNight.textContent, /4-nap SweetSpot plan/);
  // Bottle pace.
  assert.equal(doc.getElementById('frankiePaceCard').hidden, false);
  const pace = doc.getElementById('frankiePace');
  assert.match(pace.textContent, /On track|Ahead of pace|Behind pace/);
  assert.match(pace.textContent, /usually .* oz by now/); assert.match(pace.textContent, /target .* oz/);
  assert.ok(pace.querySelector('.pace-bar .pace-mark'), 'a marker for where she usually is by now');
  assert.match(pace.textContent, /Next bottle/);
  assert.deepEqual(errors, []);
});
test('logging windows: big Save that says what it will do, exact time rows, milk choices, and a Pump window', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const save = () => doc.getElementById('babyLogSave').textContent, value = id => doc.getElementById(id).value;
  // Bottle: Save names the amount; the exact time is right there to tap, with no shortcut chips.
  doc.querySelector('#view-today [data-baby-log="bottle"]').click();
  assert.match(save(), /^Save \d+(\.\d+)? oz bottle$/);
  assert.equal(value('babyLogStartClock'), value('babyLogStart').slice(11,16)); assert.equal(doc.getElementById('babyLogStartText').textContent, 'Now');
  assert.equal(doc.querySelector('#babyLogDialog [data-ago], #babyLogDialog [data-length], #babyLogAmountChips, #babyLogDialog .log-custom-time'), null, 'no shortcut chips');
  pickClock(doc, w, 'babyLogStartClock', Date.now() - 25 * 60000);
  assert.ok(Math.abs(new Date(value('babyLogStart')) - (Date.now() - 25 * 60000)) < 2 * 60000); assert.match(doc.getElementById('babyLogStartText').textContent, /^2[456] min ago$/);
  doc.getElementById('babyLogAmount').value = '3'; doc.getElementById('babyLogAmount').dispatchEvent(new w.Event('input', { bubbles:true })); assert.equal(save(), 'Save 3 oz bottle');
  // Milk: Breast milk or Other; Other opens Formula, Cow, Soy and Something else, and remembers which.
  const milk = () => value('babyLogMilk'), other = doc.querySelector('[data-milk-other]'), tray = doc.getElementById('babyLogMilkOther');
  doc.querySelector('[data-pills="babyLogMilk"] [data-value="Breast Milk"]').click();
  assert.equal(milk(), 'Breast Milk'); assert.equal(tray.hidden, true); assert.equal(other.getAttribute('aria-pressed'), 'false');
  other.click(); assert.equal(tray.hidden, false); assert.equal(other.getAttribute('aria-expanded'), 'true'); assert.ok(['Formula','Cow Milk','Soy Milk','Other'].includes(milk()));
  tray.querySelector('[data-value="Soy Milk"]').click(); assert.equal(milk(), 'Soy Milk'); assert.equal(tray.querySelector('[data-value="Soy Milk"]').getAttribute('aria-pressed'), 'true');
  doc.querySelector('[data-pills="babyLogMilk"] [data-value="Breast Milk"]').click(); assert.equal(tray.hidden, true);
  other.click(); assert.equal(milk(), 'Soy Milk', 'Other comes back to the last kind chosen');
  assert.equal(doc.getElementById('babyLogZone').textContent, '', 'no time-zone note when the device matches the household');
  doc.getElementById('babyLogClose').click();
  // Diaper: Save names the kind.
  doc.querySelector('#view-today [data-baby-log="diaper"]').click();
  doc.querySelector('[data-pills="babyLogDiaper"] [data-value="poo"]').click(); assert.equal(save(), 'Save dirty diaper');
  doc.getElementById('babyLogClose').click();
  // Finished sleep: Fell asleep and Woke up rows, each the exact time.
  doc.querySelector('#view-today [data-baby-log="sleep-log"]').click();
  assert.deepEqual([...doc.querySelectorAll('.nap-block .log-time-name')].map(n => n.textContent), ['Fell asleep', 'Woke up']);
  pickClock(doc, w, 'babyNapStartClock', +new Date(value('babyLogEnd')) - 90 * 60000);
  assert.equal(new Date(value('babyLogEnd')) - new Date(value('babyLogStart')), 90 * 60000); assert.equal(save(), 'Save 1h 30m sleep');
  assert.equal(doc.getElementById('babyLogEndNote').textContent, 'Now');
  doc.getElementById('babyLogClose').click();
  // Pump: a button on Today, both sides with steppers, saved to the Frankie page.
  doc.querySelector('[data-view="frankie"]').click(); await settle();
  const before = parseFloat(doc.querySelector('#frankiePumps .frankie-tile strong').textContent);
  doc.querySelector('[data-baby-log="pump"]').click();
  assert.equal(doc.getElementById('babyLogTitle').textContent, 'Pump');
  doc.getElementById('babyLogLeft').value = '2'; doc.getElementById('babyLogRight').value = '2';
  doc.querySelector('[data-pump-step="babyLogRight:1"]').click();
  assert.equal(doc.getElementById('babyLogRight').value, '2.25'); assert.equal(save(), 'Save 4.25 oz pump'); assert.match(doc.getElementById('babyLogPumpTotal').textContent, /4.25 oz in all/);
  doc.getElementById('babyLogForm').dispatchEvent(new w.Event('submit', { cancelable:true })); await settle(); await settle();
  assert.equal(doc.getElementById('babyLogDialog').open, false);
  assert.ok(Math.abs(parseFloat(doc.querySelector('#frankiePumps .frankie-tile strong').textContent) - (before + 4.25)) < 0.15);
  assert.deepEqual(errors, []);
});
test('new event: title first, who’s coming as chips, and "Dinner Fri 7pm" sets the date and time', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.getElementById('quickEvent').click(); await settle();
  const form = doc.getElementById('eventForm'), fields = [...form.querySelectorAll('#evtTitle, #evtCalendar')];
  assert.equal(fields[0].id, 'evtTitle', 'the title comes before the calendar picker');
  assert.equal(doc.getElementById('saveBtn').textContent, 'Add event'); assert.equal(doc.getElementById('saveBtnTop').textContent, 'Add');
  assert.equal(doc.querySelector('[data-owner-chip="both"]').getAttribute('aria-pressed'), 'true');
  doc.querySelector('[data-owner-chip="karena"]').click();
  assert.equal(doc.getElementById('evtOwner').value, 'karena'); assert.equal(doc.querySelector('[data-owner-chip="karena"]').getAttribute('aria-pressed'), 'true');
  const title = doc.getElementById('evtTitle'), hint = doc.getElementById('evtTitleHint');
  title.value = 'Dinner with friends'; title.dispatchEvent(new w.Event('input')); assert.equal(hint.hidden, true, 'no date, no hint');
  title.value = 'Dinner with friends Fri 7pm'; title.dispatchEvent(new w.Event('input'));
  assert.equal(hint.hidden, false); assert.match(hint.textContent, /Fri.*7:00/);
  hint.click();
  assert.equal(title.value, 'Dinner with friends'); assert.equal(doc.getElementById('evtStartTime').value, '19:00');
  assert.equal(new Date(`${doc.getElementById('evtStartDate').value}T12:00`).getDay(), 5, 'a Friday');
  assert.equal(hint.hidden, true);
  assert.deepEqual(errors, []);
});
test('events away from Richmond show the weather where they are', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  // The sample "weekend away" is in Nags Head: its Today card gets that town's weather (preview numbers, no network).
  await new Promise(r => setTimeout(r, 120));
  doc.querySelector('[data-home-view="week"]').click(); await settle();
  const line = [...doc.querySelectorAll('.home-event-weather')].map(n => n.textContent);
  assert.ok(line.some(text => /°\/\d+° in Nags Head/.test(text)), JSON.stringify(line));
  assert.ok(![...doc.querySelectorAll('.home-week-event')].filter(card => !card.textContent.includes('weekend away')).some(card => card.querySelector('.home-event-weather')), 'only events with a faraway location');
  // A new event: the Where field saves, and a Richmond address shows no weather line.
  doc.getElementById('quickEvent').click(); await settle();
  assert.ok(doc.getElementById('evtLocation'));
  doc.getElementById('evtTitle').value = 'Dinner at Lemaire'; doc.getElementById('evtLocation').value = '101 W Franklin St, Richmond, VA 23220';
  doc.getElementById('eventForm').requestSubmit(); await settle();
  const saved = w.__testApp.getDocs().find(d => d.title === 'Dinner at Lemaire');
  assert.equal(saved.location, '101 W Franklin St, Richmond, VA 23220');
  assert.ok(![...doc.querySelectorAll('.home-week-event')].some(card => card.textContent.includes('Lemaire') && card.querySelector('.home-event-weather')));
  assert.deepEqual(errors, []);
});
test('event window: Starts and Ends rows, no shortcut buttons, the extras folded away', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.getElementById('quickEvent').click(); await settle();
  const $=id => doc.getElementById(id), change=id => $(id).dispatchEvent(new w.Event('change', {bubbles:true}));
  const ymd=d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  // Household asked (Dec 21): adding an event on a phone was too busy. No day strip, clock, AM/PM or length buttons;
  // the phone's own date and time pickers, always showing, like the Frankie log window.
  const when=doc.querySelector('#eventForm .event-schedule');
  assert.equal(when.querySelectorAll('button').length, 0, 'no shortcut buttons in When');
  assert.equal(doc.querySelectorAll('[data-event-date], [data-event-duration], #eventDial, #eventExact').length, 0);
  assert.deepEqual([...when.querySelectorAll('.event-when-label')].map(n => n.textContent), ['Starts','Ends']);
  for (const id of ['evtStartDate','evtStartTime','evtEndDate','evtEndTime']) assert.ok(!$(id).closest('details') && !$(id).closest('[hidden]'), `${id} shows without opening anything`);
  assert.equal($('evtStartDate').type, 'date'); assert.equal($('evtStartTime').type, 'time');
  // A new event starts at the next full hour (today, or tomorrow after 11 PM) and lasts an hour.
  const next=new Date(); next.setHours(next.getHours()+1, 0, 0, 0);
  assert.equal($('evtStartDate').value, ymd(next)); assert.equal($('evtStartTime').value, `${String(next.getHours()).padStart(2,'0')}:00`);
  assert.equal($('eventDateSummary').textContent, '1 hour');
  // Moving the start keeps the length; moving the end changes it.
  const day=new Date(); day.setDate(day.getDate()+2);
  $('evtStartDate').value=ymd(day); change('evtStartDate'); $('evtStartTime').value='18:30'; change('evtStartTime'); await settle();
  assert.equal($('evtEndDate').value, ymd(day)); assert.equal($('evtEndTime').value, '19:30');
  $('evtEndTime').value='21:00'; change('evtEndTime'); await settle();
  assert.equal($('eventDateSummary').textContent, '2 hours 30 min');
  // An end before the start says so and blocks saving, until it's fixed.
  $('evtEndTime').value='17:00'; change('evtEndTime'); await settle();
  assert.match($('eventDateSummary').textContent, /Ends needs to be after Starts/); assert.ok($('eventDateSummary').classList.contains('is-wrong'));
  assert.equal($('evtEndTime').validity.valid, false);
  $('evtEndTime').value='21:00'; change('evtEndTime'); await settle();
  assert.equal($('evtEndTime').validity.valid, true); assert.ok(!$('eventDateSummary').classList.contains('is-wrong'));
  // Extras are folded for a new event; Frankie is a chip next to the people; one Save, at the bottom.
  assert.equal($('eventMore').open, false);
  assert.ok(doc.querySelector('.owner-chips #evtWithFrankie'), '+ Frankie sits with the who chips');
  assert.ok($('saveBtnTop').classList.contains('event-save-top'), 'one Save, at the bottom (the top one is styled away)');
  assert.equal($('evtLocation').placeholder, 'Add a place or address'); assert.equal($('evtLocationWeather').textContent, '');
  $('evtTitle').value='Dinner out'; $('eventForm').requestSubmit(); await settle();
  const saved=w.__testApp.getDocs().find(d => d.title === 'Dinner out');
  assert.equal(new Date(saved.start).getHours(), 18); assert.equal(new Date(saved.start).getMinutes(), 30);
  assert.equal((new Date(saved.end) - new Date(saved.start)) / 60000, 150);
  // All day hides the times; the summary counts days, the end day included.
  doc.getElementById('quickEvent').click(); await settle();
  $('evtAllDay').checked=true; change('evtAllDay'); await settle();
  assert.ok($('evtStartTime').closest('label').hidden && $('evtEndTime').closest('label').hidden);
  assert.equal($('eventDateSummary').textContent, 'All day');
  const last=new Date(`${$('evtStartDate').value}T12:00`); last.setDate(last.getDate()+2);
  $('evtEndDate').value=ymd(last); change('evtEndDate'); await settle();
  assert.equal($('eventDateSummary').textContent, '3 days');
  assert.deepEqual(errors, []);
});
test('Settings shows whether Huckleberry, Publix and the email are working, and Today warns when one stops', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const rows=[...doc.querySelectorAll('#healthPanel .health-list li')];
  assert.deepEqual(rows.map(li => li.className), ['health-ok', 'health-ok', 'health-ok']);
  assert.match(doc.getElementById('healthPanel').textContent, /Huckleberry.*Working · last checked/s);
  assert.doesNotMatch(doc.getElementById('nowNext').textContent, /⚠/, 'nothing to warn about');
  w.dispatchEvent(new w.CustomEvent('hh:health', { detail:[{ service:'huckleberry', name:'Huckleberry', problem:'unreachable', since:new Date(Date.now() - 3600000).toISOString(), text:'Huckleberry hasn’t answered since 1:00 PM.' }] }));
  assert.match(doc.getElementById('nowNext').textContent, /⚠Huckleberrynot answering since/);
  assert.deepEqual(errors, []);
});
test('Got a hunch? Typed words are tested on the spot, and ones it can’t test are saved for Claude', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="frankie"]').click(); await settle();
  const text = doc.getElementById('hunchText'), list = doc.getElementById('hunchList');
  assert.match(list.textContent, /sleeps longer on bath nights/); assert.match(list.textContent, /Saved for Claude/, 'the preview has one of each');
  text.value = 'Afternoon naps are shorter'; text.dispatchEvent(new w.Event('input', { bubbles:true }));
  assert.equal(doc.getElementById('hunchFactor').value, 'afternoon'); assert.equal(doc.getElementById('hunchOutcome').value, 'napLength'); assert.equal(doc.getElementById('hunchDirection').value, 'less');
  assert.match(doc.getElementById('hunchRead').textContent, /Testing: When it’s an afternoon nap, the nap is shorter/);
  doc.getElementById('hunchForm').requestSubmit(); await settle();
  assert.match(doc.getElementById('hunchResult').textContent, /Looks true|Maybe|No real difference|opposite|Not enough/);
  assert.match(list.textContent, /Afternoon naps are shorter/); assert.equal(text.value, '');
  // Can't place it: saved for Claude, with the words and her logs ready to copy.
  text.value = 'She’s happier when the cats are napping too'; text.dispatchEvent(new w.Event('input', { bubbles:true }));
  assert.equal(doc.getElementById('hunchSubmit').textContent, 'Save it for Claude');
  doc.getElementById('hunchForm').requestSubmit(); await settle();
  assert.match(doc.getElementById('hunchResult').textContent, /Saved for Claude/);
  const copy = [...list.querySelectorAll('[data-hunch-copy]')].find(b => b.closest('li').textContent.includes('cats are napping'));
  copy.click(); await settle();
  const pasted = doc.querySelector('#hunchResult textarea')?.value || '';
  assert.match(pasted, /Hunch: "She’s happier when the cats are napping too"/); assert.match(pasted, /Nights \(/);
  // Delete.
  list.querySelector('li [data-hunch-delete]').click(); await settle();
  assert.doesNotMatch(list.textContent, /cats are napping/);
  assert.deepEqual(errors, []);
});
test('Where box: suggestions as you type (places used before, then towns) and the weather there', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.getElementById('quickEvent').click(); await settle();
  const box = doc.getElementById('evtLocation'), list = doc.getElementById('evtLocationList'), line = doc.getElementById('evtLocationWeather');
  box.focus(); box.value = 'Na'; box.dispatchEvent(new w.Event('input', { bubbles:true }));
  await new Promise(r => setTimeout(r, 400)); await settle();
  const options = [...list.querySelectorAll('.place-option')];
  assert.equal(list.hidden, false); assert.equal(box.getAttribute('aria-expanded'), 'true');
  assert.equal(options[0].textContent.includes('Used before'), true, 'the sample weekend away in Nags Head comes first');
  assert.ok(options.some(o => /Naples/.test(o.textContent) && /mi away/.test(o.textContent)), 'then matching towns');
  box.dispatchEvent(new w.KeyboardEvent('keydown', { key:'ArrowDown', bubbles:true })); box.dispatchEvent(new w.KeyboardEvent('keydown', { key:'Enter', bubbles:true, cancelable:true }));
  assert.equal(box.value, 'Nags Head, NC'); assert.equal(list.hidden, true);
  await new Promise(r => setTimeout(r, 120)); await settle();
  assert.match(line.textContent, /° in Nags Head/);
  box.value = 'Carytown'; box.dispatchEvent(new w.Event('input', { bubbles:true })); await new Promise(r => setTimeout(r, 700));
  assert.match(line.textContent, /Richmond area/);
  assert.deepEqual(errors, []);
});
test('logging windows: drag bars set the time, the amount, how long she slept and each pump side', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const drag = (id, value) => { const s = doc.getElementById(id); s.value = String(value); s.dispatchEvent(new w.Event('input', { bubbles:true })); };
  const minutesAgo = id => Math.round((Date.now() - new Date(doc.getElementById(id).value)) / 60000);
  // Bottle: drag the time back 45 minutes and the amount to 3.5 oz.
  doc.querySelector('#view-today [data-baby-log="bottle"]').click();
  drag('babyLogStartAgo', -45);
  const near = (got, want) => assert.ok(Math.abs(got - want) <= 1, `${got} vs ${want}`); // times are kept to the minute
  near(minutesAgo('babyLogStart'), 45); assert.equal(doc.getElementById('babyLogStartClock').value, doc.getElementById('babyLogStart').value.slice(11,16), 'the time row follows the bar');
  assert.match(doc.getElementById('babyLogStartText').textContent, /45m ago|45 min/);
  drag('babyLogAmountSlider', 3.5);
  assert.equal(doc.getElementById('babyLogAmount').value, '3.5'); assert.equal(doc.getElementById('babyLogSave').textContent, 'Save 3.5 oz bottle');
  // Steppers move the bars too; ml changes the bar's range.
  doc.querySelector('[data-step="1"]').click(); assert.equal(doc.getElementById('babyLogAmountSlider').value, '4');
  doc.getElementById('babyLogUnits').value = 'ml'; doc.getElementById('babyLogUnits').dispatchEvent(new w.Event('input', { bubbles:true }));
  assert.equal(doc.getElementById('babyLogAmountSlider').max, '300'); assert.equal(doc.getElementById('babyLogAmountSlider').step, '5');
  doc.getElementById('babyLogClose').click();
  // Finished sleep: one timeline and two time rows. An earlier wake-up keeps when she fell asleep; the start handle moves with the keys.
  doc.querySelector('#view-today [data-baby-log="sleep-log"]').click();
  assert.equal(doc.querySelector('#babyLogForm .log-when').hidden, true, 'no separate When block for a nap');
  assert.equal(doc.querySelectorAll('#napBar .nap-handle').length, 2);
  const length = () => Math.round((new Date(doc.getElementById('babyLogEnd').value) - new Date(doc.getElementById('babyLogStart').value)) / 60000);
  const wokeAt = () => +new Date(doc.getElementById('babyLogEnd').value);
  pickClock(doc, w, 'babyLogEndClock', wokeAt() - 10 * 60000);
  near(minutesAgo('babyLogEnd'), 10); assert.equal(length(), 50, 'woke 10 min earlier, fell asleep at the same time');
  doc.querySelector('#napBar .nap-handle.start').dispatchEvent(new w.KeyboardEvent('keydown', { key:'ArrowLeft', shiftKey:true, bubbles:true }));
  assert.ok(Math.abs(length() - 80) <= 5, `about 1h 20m now (${length()}m)`); // snapped to the clock's 5-minute marks
  for (const [clock, field] of [['babyNapStartClock', 'babyLogStart'], ['babyLogEndClock', 'babyLogEnd']]) assert.equal(doc.getElementById(clock).value, doc.getElementById(field).value.slice(11,16), 'the rows follow the timeline');
  pickClock(doc, w, 'babyNapStartClock', wokeAt() - 120 * 60000); assert.equal(length(), 120);
  assert.match(doc.getElementById('babyLogDuration').textContent, /2h 0m of sleep/); assert.equal(doc.getElementById('babyLogSave').textContent, 'Save 2h sleep');
  const fill = parseFloat(doc.querySelector('#napBar .nap-fill').style.width); assert.ok(fill > 20 && fill < 40, `the block covers 2 of about 6 hours (${fill}%)`);
  // Fell asleep after she woke: the window says so, instead of saving a day-long sleep.
  pickClock(doc, w, 'babyNapStartClock', wokeAt() + 10 * 60000); assert.equal(length(), -10);
  assert.match(doc.getElementById('babyLogDuration').textContent, /needs to be after/); assert.ok(doc.getElementById('babyLogDuration').classList.contains('is-off'));
  assert.equal(doc.getElementById('babyLogSave').textContent, 'Save sleep');
  doc.getElementById('babyLogClose').click();
  // Pump: one bar per side.
  doc.querySelector('[data-baby-log="pump"]').click();
  drag('babyLogLeftSlider', 1.75); drag('babyLogRightSlider', 3);
  assert.deepEqual([doc.getElementById('babyLogLeft').value, doc.getElementById('babyLogRight').value], ['1.75', '3']);
  assert.equal(doc.getElementById('babyLogSave').textContent, 'Save 4.75 oz pump');
  // An older time shows exactly in the row, past the drag bar's reach.
  doc.getElementById('babyLogStart').value = (() => { const d = new Date(Date.now() - 6 * 3600000 - 7 * 60000); return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); })();
  doc.getElementById('babyLogStart').dispatchEvent(new w.Event('input', { bubbles:true }));
  assert.equal(doc.getElementById('babyLogStartClock').value, doc.getElementById('babyLogStart').value.slice(11,16)); assert.match(doc.getElementById('babyLogStartText').textContent, /^6h [78]m ago$/);
  assert.equal(doc.getElementById('babyLogStartAgo').value, '-240', 'the bar stops at its end');
  assert.deepEqual(errors, []);
});

test('deleting a to-do or a household event happens at once, with Undo instead of a confirm box', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  w.confirm=() => { throw new Error('should not ask'); };
  doc.querySelector('[data-life-tab="groceries"]').click();
  const before=doc.querySelectorAll('#groceryGroups .item-row').length, row=doc.querySelector('#groceryGroups .item-row'), name=row.querySelector('strong, .item-title')?.textContent || '';
  row.querySelector('[data-edit-item]').click(); doc.getElementById('deleteItem').click(); await settle();
  assert.equal(doc.querySelectorAll('#groceryGroups .item-row').length,before-1);
  assert.match(doc.getElementById('notice').textContent,/^Deleted “.+”\.Undo$/);
  doc.querySelector('#notice button').click(); await settle();
  assert.equal(doc.querySelectorAll('#groceryGroups .item-row').length,before);
  if (name) assert.ok(doc.getElementById('groceryGroups').textContent.includes(name));
  assert.match(doc.getElementById('notice').textContent,/is back/);
  // A household event, from the home calendar.
  const count=() => w.__testApp.getDocs().length, total=count(), ids=new Set(w.__testApp.getDocs().filter(d => !d.icloud).map(d => d.id));
  const event=[...doc.querySelectorAll('[data-home-event]')].find(el => ids.has(el.dataset.homeEvent)); event.click(); await settle();
  doc.getElementById('deleteBtn').click(); await settle();
  assert.equal(count(),total-1); assert.match(doc.getElementById('notice').textContent,/^Deleted “.+”\.Undo$/);
  doc.querySelector('#notice button').click(); await settle();
  assert.equal(count(),total); assert.match(doc.getElementById('notice').textContent,/is back\./);
  assert.deepEqual(errors,[]);
});

test('asking the house a question in the quick-add box answers it instead of adding a plan', async t => {
  const {dom,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const input=doc.getElementById('quickAddInput'), form=doc.getElementById('quickAddForm');
  input.value='What’s on tomorrow?'; input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(form.querySelector('[type="submit"]').textContent,'Ask');
  form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})); await settle();
  const box=doc.getElementById('askAnswer');
  assert.equal(box.hidden,false); assert.match(box.textContent,/What’s on tomorrow\?/); assert.match(box.querySelector('.ask-a').textContent,/^Tomorrow: /);
  assert.equal(doc.getElementById('modalBackdrop').classList.contains('hidden') || !doc.getElementById('modalBackdrop').classList.contains('open'),true,'no event window opened');
  assert.equal(input.value,''); assert.equal(form.querySelector('[type="submit"]').textContent,'Add');
  box.querySelector('[data-ask-close]').click(); assert.equal(box.hidden,true);
  // A question about Frankie is never mistaken for a log.
  input.value='How long has Frankie been awake?'; input.dispatchEvent(new dom.window.Event('input'));
  assert.equal(doc.getElementById('quickAddPreview').textContent,'↵ Ask Hubert’s House');
  form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.match(box.querySelector('.ask-a').textContent,/^Frankie has been awake for /);
  assert.deepEqual(errors,[]);
});

test('For the doctor: Frankie’s last two weeks from her page, ⌘K and a checkup in the calendar', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close()); await settle();
  const button=doc.querySelector('[data-doctor-open]'), dialog=doc.getElementById('doctorDialog');
  assert.equal(button.disabled,false,'ready once the sample logs are in');
  button.click();
  assert.equal(dialog.open,true); assert.match(doc.getElementById('doctorTitle').textContent,/Frankie’s last two weeks/);
  assert.match(doc.getElementById('doctorHeading').textContent,/^Frankie, .+ · \w{3} \d+ – \w{3} \d+/);
  const labels=[...doc.querySelectorAll('#doctorRows dt')].map(dt=>dt.textContent);
  for (const label of ['Sleep a day','Naps','Bedtime','Longest stretch at night','Milk a day']) assert.ok(labels.includes(label),`${label} in ${labels}`);
  let copied='';
  Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text;}}});
  doc.getElementById('doctorCopy').click(); await settle();
  assert.match(copied,/averages from her Huckleberry logs\nSleep a day: \d+h \d+m/); assert.match(doc.getElementById('doctorNote').textContent,/^Copied/);
  Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied');}}});
  doc.getElementById('doctorCopy').click(); await settle();
  assert.ok(doc.getElementById('doctorNote').classList.contains('is-fallback')); assert.match(doc.getElementById('doctorNote').textContent,/Milk a day:/);
  doc.getElementById('doctorClose').click(); assert.equal(dialog.open,false);
  // A checkup for Frankie in an event's details offers it; the dentist doesn't.
  const box=doc.getElementById('detailsDoctor'), checkup=w.__testApp.getDocs().find(d=>d.title==='Frankie’s checkup');
  assert.ok(checkup,'the preview has a checkup');
  w.dispatchEvent(new w.CustomEvent('hh:details',{detail:{id:checkup.id,title:checkup.title,type:checkup.type,withFrankie:true,extendedProps:{sourceId:checkup.id,notes:'',location:''}}}));
  assert.equal(box.hidden,false); assert.match(box.textContent,/For the doctor/);
  box.querySelector('[data-doctor-open]').click(); assert.equal(dialog.open,true); dialog.close();
  w.dispatchEvent(new w.CustomEvent('hh:details',{detail:{id:'d',title:'Dentist',type:'appointment',withFrankie:false,extendedProps:{sourceId:'d',notes:'',location:''}}}));
  assert.equal(box.hidden,true);
  // ⌘K finds it.
  doc.dispatchEvent(new w.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));
  const input=doc.getElementById('paletteInput'); input.value='doctor'; input.dispatchEvent(new w.Event('input'));
  assert.match(doc.querySelector('#paletteList [aria-selected="true"]').textContent,/For the doctor/);
  assert.deepEqual(errors,[]);
});

test('Trips offer a packing list that knows Frankie, the cats and the house; other plans don’t', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close()); await settle();
  const trip=w.__testApp.getDocs().find(d=>d.title==='A weekend away'), pack=doc.getElementById('eventPack'), button=doc.getElementById('eventPackBtn');
  w.openFromPanel(trip.id);
  assert.equal(pack.hidden,false); assert.match(button.textContent,/^🧳 Add a packing list \(\d+\)$/);
  button.click();
  const items=[...doc.querySelectorAll('#checklist .checkitem input[type="text"]')].map(input=>input.value);
  assert.ok(items.some(text=>/^🍼 Formula for \d+ oz$/.test(text)),items.join('\n'));
  assert.ok(items.some(text=>/^🧷 \d+ diapers, wipes, cream$/.test(text)));
  assert.ok(items.includes('🐈 Cat sitter, 1 night'),items.join('\n'));
  assert.ok(items.includes('🔇 Turn off Hush auto-start'),'the preview’s Hush plays when Frankie falls asleep');
  assert.equal(doc.getElementById('eventMore').open,true);
  assert.equal(button.disabled,true); assert.equal(button.textContent,'🧳 Packing list added');
  assert.match(doc.getElementById('eventPackNote').textContent,/^Added \d+ things to the checklist below\. .*turn off “Play when Frankie falls asleep”/);
  doc.getElementById('saveBtnTop').click(); await settle();
  const saved=w.__testApp.getDocs().find(d=>d.id===trip.id);
  assert.ok(saved.checklist.some(item=>item.text.startsWith('🐈 Cat sitter')),'saved with the event');
  // A plain plan has no offer until it reads like a trip.
  doc.getElementById('quickEvent').click();
  assert.equal(pack.hidden,true);
  const title=doc.getElementById('evtTitle'); title.value='Beach day with Frankie'; title.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(pack.hidden,false); assert.equal(button.disabled,false); assert.equal(doc.getElementById('eventPackNote').textContent,'');
  title.value='Dentist'; title.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(pack.hidden,true);
  assert.deepEqual(errors,[]);
});

test('Flights in preview: the Today card, Now & Next, quick add, an event’s details and Settings', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const card=doc.getElementById('flightsCard'), panel=doc.getElementById('flightsPanel');
  assert.equal(card.hidden,false,'sample flights show on Today');
  assert.match(panel.textContent,/AA 1234/); assert.match(panel.textContent,/Our call: Some delay risk/); assert.match(panel.textContent,/Your plane \(AA 552 from CLT\) gets in/);
  assert.match(panel.textContent,/Leave by/); assert.match(panel.textContent,/Tracking starts/); assert.match(panel.textContent,/within 15 minutes on 1 of 1 flight/);
  const tile=doc.querySelector('[data-nn-flight]'); assert.ok(tile,'a Now & Next tile for the flight'); assert.match(tile.closest('.nn-flight, .nn-flight-warn').textContent,/AA 1234 to Boston/);
  const input=doc.getElementById('quickAddInput'); input.value='track UA 567 Fri'; input.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.match(doc.getElementById('quickAddPreview').textContent,/Track ✈️ UA 567 \(United\) on Fri/);
  doc.getElementById('quickAddForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.equal(input.value,''); assert.match(panel.textContent,/UA 567/);
  const later=new Date(Date.now()+5*86400000); later.setHours(9,0,0,0);
  w.dispatchEvent(new w.CustomEvent('hh:details',{detail:{id:'x',title:'Fly home DL 88',start:later.toISOString(),allDay:false,extendedProps:{sourceId:'x',notes:'',location:''}}}));
  const details=doc.getElementById('detailsFlight'); assert.equal(details.hidden,false); assert.match(details.textContent,/DL 88/);
  details.querySelector('[data-flight-track-detail]').click(); await settle();
  assert.match(details.textContent,/Show on Today/); assert.match(panel.textContent,/DL 88/);
  const showBtn=doc.querySelector('#notice button'); assert.equal(showBtn?.textContent,'Show','the notice offers to show it');
  showBtn.click(); await new Promise(r => w.requestAnimationFrame(r)); assert.ok(panel.querySelector('.flight.is-new[data-flight^="dl88-"]'));
  w.dispatchEvent(new w.CustomEvent('hh:details',{detail:null})); assert.equal(details.hidden,true);
  const settings=doc.getElementById('flightSettingsPanel');
  assert.match(settings.textContent,/FlightAware key goes here/); assert.equal(settings.querySelector('[data-flight-setting="homeAirport"]').value,'RIC');
  assert.deepEqual(errors,[]);
});

// The preview's flights are a few days from today, so from Dec 19 to Jan 3 (and the other busy
// weeks) the drive line adds “(cautious for the holidays)”: the patterns below allow it.
test('Flights: leaving from somewhere other than home, for one flight or a saved airport', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const panel=doc.getElementById('flightsPanel'), card=() => panel.querySelector('[data-flight^="aa1234-"]'), form=() => card().querySelector('[data-flight-from-form]');
  assert.match(card().querySelector('.flight-leave').textContent,/\d+ min drive with today’s traffic(?: \(cautious for [^)]+\))? \+ 90 min at the airport/,'the preview’s home has an address: the drive uses traffic');
  assert.equal(form().hidden,true,'the form waits until asked');
  card().querySelector('[data-flight-from-edit]').click();
  const query=() => form().querySelector('[data-address-query]');
  assert.equal(form().hidden,false); assert.equal(doc.activeElement,query()); assert.equal(query().value,'Monument Avenue, Richmond, VA, USA');
  assert.equal(form().querySelector('[data-from-remember]'),null,'nothing to remember for the home airport');
  // Typed, not picked: just a name and minutes.
  query().value='work'; query().dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(form().querySelector('[data-address-id]').value,'','typing lets go of the address');
  form().querySelector('[data-from-drive]').value=''; form().dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  assert.match(doc.getElementById('notice').textContent,/Pick the address from the list, or type how long the drive is/);
  form().querySelector('[data-from-drive]').value='10'; form().querySelector('[data-from-airport]').value='60';
  form().dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  assert.match(card().querySelector('.flight-leave').textContent,/10 min drive from work \+ 60 min at the airport/);
  assert.equal(form().hidden,true,'closes after saving');
  assert.match(doc.querySelector('.nn-flight, .nn-flight-warn').textContent,/leave by/,'Now & Next uses it too');
  card().querySelector('[data-flight-from-edit]').click();
  const back=card().querySelector('[data-flight-from-reset]'); assert.equal(back.textContent,'Back to home'); back.click();
  assert.match(card().querySelector('.flight-leave').textContent,/min drive with today’s traffic(?: \(cautious for [^)]+\))? \+ 90 min at the airport/);
  // Not listed by FlightAware yet: you can still say where you're starting from.
  assert.match(panel.textContent,/Leaving from the hotel/);
  // Settings → Flights → Other airports you fly from.
  const settings=doc.getElementById('flightSettingsPanel'), add=() => settings.querySelector('[data-flight-place-form]');
  assert.match(settings.querySelector('.flight-place-list').textContent,/DCA from Mom & Dad’s North Kenmore Street, Arlington, VA, USA · drive with traffic \(else 35 min\) \+ 120 min at the airport/);
  const fill=(airport,drive) => { add().querySelector('[data-place="airport"]').value=airport; add().querySelector('[data-place="driveMinutes"]').value=drive; add().dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})); };
  fill('ric','5'); assert.match(doc.getElementById('notice').textContent,/RIC is your home airport/);
  fill('jax',''); assert.match(doc.getElementById('notice').textContent,/Pick the address from the list, or type how long the drive is/);
  fill('jax','30'); assert.deepEqual([...settings.querySelectorAll('[data-flight-place-remove]')].map(b => b.dataset.flightPlaceRemove),['DCA','JAX']);
  assert.match(settings.textContent,/JAX 30 min drive \+ 90 min at the airport/);
  settings.querySelector('[data-flight-place-remove="DCA"]').click();
  assert.deepEqual([...settings.querySelectorAll('[data-flight-place-remove]')].map(b => b.dataset.flightPlaceRemove),['JAX']);
  assert.deepEqual(errors,[]);
});

test('Flights: search an address, pick it, and the drive is worked out with traffic (preview)', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const wait=ms => new Promise(r => setTimeout(r, ms)), type=(input,text) => { input.focus(); input.value=text; input.dispatchEvent(new w.Event('input',{bubbles:true})); };
  const panel=doc.getElementById('flightsPanel'), card=() => panel.querySelector('[data-flight^="aa1234-"]'), form=() => card().querySelector('[data-flight-from-form]');
  card().querySelector('[data-flight-from-edit]').click();
  const query=form().querySelector('[data-address-query]'), list=form().querySelector('[data-address-list]');
  assert.equal(query.getAttribute('role'),'combobox');
  type(query,'hyatt'); await wait(400);
  assert.equal(list.hidden,false); assert.equal(query.getAttribute('aria-expanded'),'true');
  assert.match(list.textContent,/Hyatt Regency Jacksonville Riverfront/); assert.match(list.textContent,/Results from Google Maps/);
  query.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
  assert.equal(query.getAttribute('aria-activedescendant'),`${list.id}-0`);
  query.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  assert.equal(list.hidden,true); assert.equal(form().querySelector('[data-address-id]').value,'demo-hyatt-jax');
  assert.equal(form().querySelector('[data-from-name]').value,'Hyatt Regency Jacksonville Riverfront','Call it is filled in');
  assert.equal(form().querySelector('[data-from-drive]').placeholder,'Auto'); assert.equal(form().querySelector('[data-from-drive]').value,'','home’s minutes were for somewhere else');
  form().dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  assert.match(card().querySelector('.flight-leave').textContent,/Leave by .*\d+ min drive from Hyatt Regency Jacksonville Riverfront with today’s traffic(?: \(cautious for [^)]+\))? \+ 90 min at the airport/);
  assert.match(doc.getElementById('notice').textContent,/Saved \(preview\)\. \d+ min drive with today’s traffic(?: \(cautious for [^)]+\))?\./);
  assert.match(card().querySelector('.flight-more').textContent,/From Google Maps, checked/);
  // Saved places come first: an empty box lists them.
  card().querySelector('[data-flight-from-edit]').click();
  const again=form().querySelector('[data-address-query]'); type(again,''); await wait(400);
  const offered=[...form().querySelectorAll('[data-address-option] strong')].map(o => o.textContent);
  assert.deepEqual(offered.slice(0,3),['Home','Mom & Dad’s','Hyatt Regency Jacksonville Riverfront']);
  form().querySelector('[data-flight-from-cancel]').click();
  // Settings → Flights: home's address is saved as soon as it's picked; Clear takes it off.
  const settings=doc.getElementById('flightSettingsPanel'), home=() => settings.querySelector('.flight-home-address [data-address-query]');
  assert.equal(home().value,'Monument Avenue, Richmond, VA, USA');
  assert.match(settings.querySelector('.flight-maps').textContent,/Google Maps: 23 of 500 lookups this month/);
  settings.querySelector('[data-flight-home-clear]').click();
  assert.match(doc.getElementById('notice').textContent,/Home address cleared/); assert.equal(home().value,'');
  type(home(),'carytown'); await wait(400);
  settings.querySelector('.flight-home-address [data-address-option]').click();
  assert.match(doc.getElementById('notice').textContent,/Home address saved: drives from home now use traffic/);
  assert.equal(home().value,'Carytown, West Cary Street, Richmond, VA, USA');
  assert.deepEqual(errors,[]);
});

test('the menu opens every page at its top, and tapping the page you are on goes back up', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const main=doc.querySelector('.house-main'), page=doc.scrollingElement || doc.documentElement;
  const down=() => { main.scrollTop=1500; page.scrollTop=1500; };
  for (const view of ['settings','frankie','life','devices','calendar','today']) {
    down(); doc.querySelector(`.house-nav [data-view="${view}"]`).click();
    assert.deepEqual([main.scrollTop, page.scrollTop], [0, 0], `${view} opens at the top`);
  }
  down(); doc.querySelector('.house-nav [data-view="today"]').click();
  assert.equal(main.scrollTop, 0, 'tapping Today on Today goes back to the top');
  // Switching tabs inside Life keeps your place (it's the same page).
  doc.querySelector('.house-nav [data-view="life"]').click(); main.scrollTop=300;
  doc.querySelector('[data-life-tab="groceries"]').click(); assert.equal(main.scrollTop, 300);
  assert.deepEqual(errors,[]);
});

test('a section chip lands on its section, follows it if cards above grow, and lets go once you scroll', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-view="settings"]').click();
  const group=doc.getElementById('settingsDevices'), chip=doc.querySelector('[data-settings-jump="settingsDevices"]'), page=doc.scrollingElement || doc.documentElement;
  let top=900, aims=0; const wait=ms => new Promise(resolve => setTimeout(resolve, ms));
  group.getBoundingClientRect=() => ({ top, bottom:top + 400, height:400, left:0, right:300, width:300 });
  group.scrollIntoView=() => { aims++; };
  chip.click(); assert.equal(aims, 1, 'the tap glides to it');
  top=1400; await wait(760); assert.equal(aims, 2, 'cards above grew and pushed it down: it aims again');
  // You scroll on your own (a touch): it lets go, even if the section moves again.
  doc.dispatchEvent(new w.Event('touchstart', { bubbles:true })); top=1900; await wait(700);
  assert.equal(aims, 2, 'your scroll is left alone');
  // Scrolling without a touch event (the page moves, the section doesn't): no snapping back either.
  chip.click(); assert.equal(aims, 3); page.scrollTop+=150; top-=150; await wait(1400);
  assert.equal(aims, 3, 'the section stayed put, so it doesn’t pull you back');
  assert.deepEqual(errors,[]);
});

test('Settings search narrows the cards, and ⌘K or a link opens Settings at one card', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const view=doc.getElementById('view-settings'), input=doc.getElementById('settingsSearch'), count=doc.getElementById('settingsSearchCount'), empty=doc.getElementById('settingsEmpty');
  const shown=() => [...view.querySelectorAll('.settings-card')].filter(c => !c.classList.contains('is-filtered-out')).map(c => c.id);
  const type=text => { input.value=text; input.dispatchEvent(new w.Event('input',{bubbles:true})); };
  doc.querySelector('[data-view="settings"]').click();
  // The section bar marks where you are: the first section to start, and a tapped chip at once.
  const current=() => [...view.querySelectorAll('.settings-jump [aria-current="true"]')].map(a => a.dataset.settingsJump);
  assert.deepEqual(current(),['settingsFrankie']);
  view.querySelector('[data-settings-jump="settingsDevices"]').click();
  assert.deepEqual(current(),['settingsDevices']); assert.ok(view.querySelector('[data-settings-jump="settingsDevices"]').classList.contains('is-current'));
  type('dark mode'); assert.deepEqual(shown(),['appearanceSettings']); assert.equal(count.textContent,'1 match');
  assert.ok(doc.getElementById('settingsFrankie').classList.contains('is-filtered-out'),'groups with no matches hide');
  assert.ok(view.querySelector('[data-settings-jump="settingsFrankie"]').classList.contains('is-filtered-out'),'and so do their chips');
  assert.equal(doc.getElementById('settingsApp').classList.contains('is-filtered-out'),false);
  type('flights'); assert.deepEqual(shown(),['flightSettings','remindersSettings']); assert.equal(count.textContent,'2 matches');
  type('kayak'); assert.deepEqual(shown(),[]); assert.equal(empty.hidden,false); assert.match(empty.textContent,/No settings match “kayak”/);
  input.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(input.value,''); assert.equal(shown().length,20); assert.equal(empty.hidden,true); assert.equal(count.textContent,'');
  // ⌘K finds a setting from any page and opens Settings at that card.
  doc.querySelector('[data-view="today"]').click(); type('white');
  doc.dispatchEvent(new w.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));
  const palette=doc.getElementById('paletteInput'); palette.value='white noise'; palette.dispatchEvent(new w.Event('input'));
  const pick=[...doc.querySelectorAll('#paletteList [data-index]')].find(li => /Sleep sound on the Sonos/.test(li.textContent)); assert.ok(pick,'the Hush card is offered');
  pick.click(); await settle(); await new Promise(r => w.requestAnimationFrame(r));
  assert.equal(w.location.hash,'#settings'); assert.equal(input.value,'','opening a card clears the search'); assert.equal(shown().length,20);
  assert.ok(doc.getElementById('sleepSoundSettings').classList.contains('is-found'));
  // Any data-open-setting link does the same.
  doc.querySelector('[data-view="today"]').click();
  const link=doc.createElement('button'); link.dataset.openSetting='flightSettings'; doc.body.append(link); link.click(); await new Promise(r => w.requestAnimationFrame(r));
  assert.equal(w.location.hash,'#settings'); assert.ok(doc.getElementById('flightSettings').classList.contains('is-found'));
  // “/” jumps to the search box while Settings is open.
  doc.activeElement?.blur();
  doc.body.dispatchEvent(new w.KeyboardEvent('keydown',{key:'/',bubbles:true})); assert.equal(doc.activeElement,input);
  assert.deepEqual(errors,[]);
});

test('Settings → Reminders on this phone: the preview explains it; each state says what to do', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const panel=doc.getElementById('remindersPanel');
  assert.match(panel.textContent,/This preview doesn’t turn any on/); assert.equal(panel.querySelectorAll('[data-push-pref]').length,5);
  assert.equal(panel.querySelector('[data-push-pref="nap"]').checked,false,'nap reminders start off');
  assert.equal(panel.querySelector('[data-push-pref="flight"]').checked,true,'flight alerts start on');
  assert.ok([...panel.querySelectorAll('[data-push-pref]')].every(box => box.disabled));
  assert.match(w.remindersHTML({ supported:false, reason:'ios-tab' }),/Add to Home Screen/);
  assert.match(w.remindersHTML({ supported:true, permission:'denied' }),/Settings → Notifications → Hubert’s House/);
  assert.match(w.remindersHTML({ supported:true, permission:'default', subscribed:false }),/Turn on reminders/);
  const on=w.remindersHTML({ supported:true, permission:'granted', subscribed:true, prefs:{ bins:true, bath:false, bottle:true } });
  assert.match(on,/Send a test/); assert.match(on,/Turn off on this phone/); assert.match(on,/data-push-pref="bath"(?! checked)/);
  assert.deepEqual([...w.keyBytes('AQID_-8')],[1,2,3,255,239]);
  assert.equal(w.pushSupport({ navigator:{ userAgent:'iPhone', standalone:false }, matchMedia:() => ({ matches:false }) }).reason,'ios-tab');
  assert.deepEqual(errors,[]);
});

test('Life tools add reviewed groceries, reuse a checklist, and postpone with Undo',async t=>{
 const {dom,w,doc,errors}=await fixture();t.after(()=>dom.window.close());
 doc.getElementById('bulkGroceries').click();doc.getElementById('bulkGroceryText').value='Oat milk\nApples\nApples';doc.getElementById('bulkGroceryText').dispatchEvent(new w.Event('input'));
 assert.match(doc.getElementById('bulkGroceryPreview').textContent,/1 to add · 2 already listed/);
 doc.getElementById('bulkGroceryForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await settle();
 assert.equal(w.householdItems().filter(item=>item.kind==='grocery'&&item.title==='Apples').length,1);
 doc.getElementById('shoppingMode').click();assert.equal(doc.getElementById('shoppingMode').getAttribute('aria-pressed'),'true');
 doc.getElementById('reuseChecklist').click();doc.getElementById('checklistSource').value='0';doc.getElementById('checklistSource').dispatchEvent(new w.Event('change'));
 assert.equal(doc.getElementById('standaloneChecklistName').value,'Little plans copy');
 doc.getElementById('standaloneChecklistForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await settle();
 const copy=w.householdItems().find(item=>item.list==='Little plans copy');assert.ok(copy);assert.equal(copy.completed,false);
 const before=w.householdItems().find(item=>item.id==='d1');doc.querySelector('[data-postpone-item="d1"]').click();await settle();
 assert.notEqual(w.householdItems().find(item=>item.id==='d1').due,before.due);doc.querySelector('#notice button').click();await settle();
 assert.equal(w.householdItems().find(item=>item.id==='d1').due,before.due);assert.equal(errors.length,0);
});

test('bulk grocery errors remain visible and keep the draft available for retry',async t=>{
 const {dom,w,doc}=await fixture({failItemAddMany:true});t.after(()=>dom.window.close());
 doc.getElementById('bulkGroceries').click();doc.getElementById('bulkGroceryText').value='Bananas';doc.getElementById('bulkGroceryText').dispatchEvent(new w.Event('input'));
 doc.getElementById('bulkGroceryForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await settle();
 assert.equal(doc.getElementById('bulkGroceryDialog').open,true);assert.match(doc.getElementById('bulkGroceryError').textContent,/Could not save/);
 assert.equal(doc.getElementById('bulkGroceryText').value,'Bananas');assert.equal(doc.getElementById('saveBulkGroceries').disabled,false);
});

test('a bottle of 4.25 oz (or any amount) is accepted, and the stepper keeps quarters', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  doc.querySelector('[data-baby-log="bottle"]').click();
  const amount=doc.getElementById('babyLogAmount');
  amount.value='4.25'; assert.equal(amount.checkValidity(), true, 'the phone’s own number check allows 4.25');
  amount.value='4.33'; assert.equal(amount.checkValidity(), true);
  amount.value='4.25'; doc.querySelector('[data-step="1"]').click(); assert.equal(amount.value, '4.75', '4.25 + ½');
  doc.querySelector('[data-step="-1"]').click(); assert.equal(amount.value, '4.25');
  for (const id of ['babyLogLeft','babyLogRight']) { const side=doc.getElementById(id); side.disabled=false; side.value='2.1'; assert.equal(side.checkValidity(), true, id); side.disabled=true; }
  doc.getElementById('babyLogForm').dispatchEvent(new w.Event('submit',{cancelable:true})); await settle();
  assert.equal(doc.getElementById('babyLogDialog').open,false); assert.match(doc.getElementById('babyStats').textContent,/4\.25 oz/);
  assert.deepEqual(errors,[]);
});
test('the sleep sound: a Hush button on Today and a settings card with every speaker, in the preview', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close());
  const button = doc.getElementById('babyHush');
  assert.equal(button.hidden, false); assert.equal(button.getAttribute('aria-pressed'), 'false');
  button.click(); await settle();
  assert.equal(button.getAttribute('aria-pressed'), 'true'); assert.match(button.textContent, /Hush on/);
  const mini = doc.getElementById('babyHushPanel');
  assert.equal(mini.hidden, false, 'starting opens the little Hush panel'); assert.match(mini.textContent, /volume 20/);
  mini.querySelector('[data-hush-mini="up"]').click(); mini.querySelector('[data-hush-mini="up"]').click();
  assert.match(mini.textContent, /volume 24/, 'two taps louder (2 each, like the Sonos app), shown at once');
  mini.querySelector('[data-hush-mini="down"]').click(); assert.match(mini.textContent, /volume 22/, '22 is one tap from 20');
  button.click(); assert.equal(mini.hidden, true, 'tapping Hush again closes it'); button.click(); assert.equal(mini.hidden, false);
  mini.querySelector('[data-hush-mini="stop"]').click(); await settle();
  assert.equal(button.getAttribute('aria-pressed'), 'false'); assert.equal(mini.hidden, true);
  const panel = doc.getElementById('sleepSoundPanel');
  assert.deepEqual([...panel.querySelectorAll('.hush-speaker')].map(l => l.textContent.trim()), ['Kitchen', 'Living Room', 'Nursery']);
  assert.ok(panel.querySelector('[data-hush-all]').checked, 'every speaker by default');
  assert.ok(panel.querySelector('[data-hush-set="auto"]').checked, 'plays when she falls asleep by default');
  assert.equal(panel.querySelector('[data-hush-set="volume"]').value, '20');
  assert.match(panel.textContent, /preview doesn’t play anything/);
  assert.match(w.nowPlayingText({ playing:true, speakers:3, startedAt:'2026-12-02T19:42:00', by:'auto' }), /^Playing on 3 speakers since .* \(she fell asleep\)\.$/);
  const now = Date.parse('2026-12-03T14:00:00');
  assert.equal(w.nowPlayingText({ playing:false, replaced:true }, { at:now - 60000, active:true, why:'once' }, now), 'Off: music took over the Sonos, so it stays off for the rest of this sleep. Play now brings Hush back.');
  assert.equal(w.nowPlayingText({ playing:false, replaced:true }, { at:now - 60000, active:false, why:'awake' }, now), 'Off: music took over the Sonos. Play now brings Hush back.');
  assert.equal(w.nowPlayingText({ playing:false, stoppedBy:'paused' }, { at:now - 60000, active:false, why:'awake' }, now), 'Off: Hush was paused on the Sonos (in the Sonos app or on a speaker). Play now starts it again.');
  assert.match(w.nowPlayingText({ playing:false, stoppedBy:'idle', stoppedAt:now - 120000 }, { at:now - 60000, active:true, why:'once' }, now), /^Off: the Sonos stopped playing Hush by .*, so it stays off for the rest of this sleep\. Play now starts it again\.$/);
  assert.equal(w.nowPlayingText({ playing:false }, { at:now - 60000, why:'skipped' }, now), 'Off right now. It was stopped by hand during this sleep, so it stays off until her next one.');
  assert.match(w.nowPlayingText({ playing:false }, { at:now - 3600000, why:'awake' }, now), /^Off right now\. Huckleberry shows no sleep timer running\. Last heard from Huckleberry at /);
  assert.equal(w.nowPlayingText({ playing:false, lastError:'Sonos didn’t answer (503). Are the speakers online?' }, { at:now - 60000, active:true, why:'failed' }, now), 'Last try didn’t work: Sonos didn’t answer (503). Are the speakers online? It tries again every couple of minutes while she sleeps.');
  assert.match(w.sleepSoundHTML({ speakers:null, problem:'Connect Sonos in Settings first.' }), /Connect Sonos first/);
  // A speaker left out says so while Hush plays; a failed start lists what Sonos said.
  assert.match(w.nowPlayingText({ playing:true, speakers:2, startedAt:'2026-12-02T19:42:00', note:'Living Room was left out: it was playing something (the TV?).' }), /^Playing on 2 speakers since .*\. Living Room was left out: it was playing something \(the TV\?\)\.$/);
  const card = state => { const box = doc.createElement('div'); box.innerHTML = w.sleepSoundHTML({ settings:{ auto:true, volume:20, players:null }, state, speakers:[{ id:'k', name:'Kitchen' }] }); return box; };
  const failed = card({ playing:false, lastError:'Sonos kept changing the speaker group (ERROR_RESOURCE_GONE), so Hush didn’t start.', trace:[{ step:'Add speakers to the group', on:'Kitchen’s group', said:'OK', ok:true }, { step:'Start a session', on:'Kitchen’s group', said:'410 ERROR_RESOURCE_GONE', ok:false, times:3 }] });
  assert.equal(failed.querySelector('.hush-trace summary').textContent, 'What Sonos said last time');
  assert.deepEqual([...failed.querySelectorAll('.hush-trace li')].map(li => li.textContent.trim()), ['Add speakers to the group · Kitchen’s group OK', 'Start a session · Kitchen’s group ×3 410 ERROR_RESOURCE_GONE']);
  assert.equal(failed.querySelector('.hush-trace').open, false, 'folded away until tapped');
  assert.equal(card({ playing:true, startedAt:'2026-12-02T19:42:00', trace:[{ step:'Start a session', said:'410', ok:false }] }).querySelector('.hush-trace'), null, 'not while Hush plays');
  assert.equal(card({ playing:false, trace:[{ step:'Load Hush', said:'OK', ok:true }] }).querySelector('.hush-trace'), null, 'nothing to show when every step worked');
  assert.deepEqual(errors,[]);
});

test('Hubert’s House Radio: Today’s player right after the calendar, read aloud in the preview, its Settings card and ⌘K', async t => {
  const {dom,w,doc,errors}=await fixture(); t.after(() => dom.window.close()); await settle();
  const card=doc.getElementById('radioCard'), calendar=doc.querySelector('#view-today .home-calendar');
  assert.ok(calendar.compareDocumentPosition(card) & w.Node.DOCUMENT_POSITION_FOLLOWING,'the calendar stays first');
  assert.match(doc.getElementById('radioMeta').textContent,/isn’t made yet/);
  assert.equal(doc.getElementById('radioPanel').hidden,true);
  // The phone's voice reads the sample show, each cat at its own pitch.
  const spoken=[];
  w.SpeechSynthesisUtterance=function(text){ this.text=text; };
  w.speechSynthesis={ speak:u=>spoken.push(u), cancel(){ spoken.length=0; }, pause(){}, resume(){}, paused:false };
  doc.getElementById('radioPlay').click(); await settle();
  assert.match(doc.getElementById('radioMeta').textContent,/A sample show \(preview\)/);
  assert.equal(doc.getElementById('radioPanel').hidden,false);
  assert.match(spoken[0].text,/Hubert’s House/); assert.equal(spoken[0].pitch,0.8);
  assert.ok(spoken.some(u=>u.pitch===1.45),'Mack has his own voice');
  const lines=[...doc.querySelectorAll('#radioPanel [data-radio-line]')];
  assert.equal(lines.length,spoken.length); assert.match(doc.getElementById('radioPanel').textContent,/Keep the screen on/);
  spoken[3].onstart(); assert.ok(doc.querySelector('[data-radio-line="3"]').classList.contains('is-now'),'follows along');
  doc.querySelector('[data-radio-toggle]').click(); assert.match(doc.querySelector('[data-radio-toggle]').textContent,/Play/);
  // Settings: preview can't make a key.
  assert.match(doc.getElementById('radioSettingsPanel').textContent,/No writer key yet/);
  assert.equal(doc.querySelector('[data-radio-make-key]').disabled,true);
  assert.match(doc.getElementById('radioSettingsPanel').textContent,/41,200 of 900,000 free characters/);
  // ⌘K finds it.
  doc.dispatchEvent(new w.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));
  const input=doc.getElementById('paletteInput'); input.value='radio'; input.dispatchEvent(new w.Event('input'));
  assert.match(doc.querySelector('#paletteList [aria-selected="true"]').textContent,/Radio: play today’s show/);
  assert.deepEqual(errors,[]);
});
