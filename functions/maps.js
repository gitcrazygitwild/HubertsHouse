// Google Maps for flights' "Leaving from": the address search (Places API (New) Autocomplete)
// and the drive to the airport with traffic for a given day and time (Routes API
// computeRoutes with a departure time: Google's traffic model for that weekday and hour,
// plus live traffic close to it). Called as the functions' own service account, so there's
// no API key to keep. Both APIs are switched on once for the project:
//   gcloud services enable places.googleapis.com routes.googleapis.com --project huberts-house
// flights.js counts every request toward the month's MAPS_CAP. Never logs what was searched.
import { GoogleAuth } from 'google-auth-library';

export class MapsError extends Error { constructor(code, message) { super(message); this.code = code; } }
export const ENABLE_MAPS = 'Google Maps isn’t switched on for this project yet. In Google Cloud Shell, run: gcloud services enable places.googleapis.com routes.googleapis.com --project huberts-house';
const AUTOCOMPLETE = 'https://places.googleapis.com/v1/places:autocomplete';
const ROUTES = 'https://routes.googleapis.com/directions/v2:computeRoutes';
let auth = null;
const googleToken = async () => { auth ||= new GoogleAuth({ scopes:['https://www.googleapis.com/auth/cloud-platform'] }); return auth.getAccessToken(); };
const seconds = value => { const m = /^(\d+(?:\.\d+)?)s$/.exec(String(value || '')); return m ? Number(m[1]) : null; };
const text = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';

export function createMaps({ fetch = globalThis.fetch, token = googleToken, project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || '' } = {}) {
  async function post(url, body, fieldMask = null) {
    const access = await token();
    const send = extra => fetch(url, { method:'POST', signal:AbortSignal.timeout(12000), body:JSON.stringify(body),
      headers:{ authorization:`Bearer ${access}`, 'content-type':'application/json', ...(fieldMask ? { 'x-goog-fieldmask':fieldMask } : {}), ...extra } });
    let response, answer;
    try {
      response = await send({}); answer = await response.json().catch(() => ({}));
      // Some projects want themselves named as the one paying; ask once more if so.
      if (response.status === 403 && project && /quota project|USER_PROJECT|x-goog-user-project/i.test(JSON.stringify(answer))) { response = await send({ 'x-goog-user-project':project }); answer = await response.json().catch(() => ({})); }
    } catch { throw new MapsError('unavailable', 'Google Maps didn’t answer. Try again shortly.'); }
    if (response.ok) return answer;
    const reason = `${answer?.error?.status || ''} ${answer?.error?.message || ''}`;
    if (response.status === 403 && /SERVICE_DISABLED|has not been used|is disabled|not enabled|API_KEY_SERVICE_BLOCKED/i.test(reason)) throw new MapsError('failed-precondition', ENABLE_MAPS);
    if (response.status === 403 || response.status === 401) throw new MapsError('permission-denied', 'Google Maps turned the request down. Check that billing is on for the project and the two Maps APIs are switched on.');
    if (response.status === 429) throw new MapsError('unavailable', 'Google Maps asked us to slow down. Try again in a minute.');
    if (response.status === 400 || response.status === 404) throw new MapsError('not-found', 'Google Maps couldn’t find a drive from there to the airport.');
    throw new MapsError('unavailable', `Google Maps had a problem (${response.status}). Try again shortly.`);
  }
  // Places matching what's typed so far: [{ placeId, name, detail, address }].
  async function suggest(input, sessionToken) {
    const answer = await post(AUTOCOMPLETE, { input, sessionToken, languageCode:'en', regionCode:'us' });
    return (answer.suggestions || []).map(s => s.placePrediction).filter(p => p?.placeId).slice(0, 6).map(p => ({
      placeId:text(p.placeId, 300), name:text(p.structuredFormat?.mainText?.text || p.text?.text, 80),
      detail:text(p.structuredFormat?.secondaryText?.text, 120), address:text(p.text?.text, 160)
    }));
  }
  // The drive from a place to an airport, leaving at departAt: { minutes, typical, miles }.
  // typical is the same drive with no traffic. model: BEST_GUESS, or PESSIMISTIC in the busiest weeks.
  async function drive({ placeId, airport, departAt, model = 'BEST_GUESS' }) {
    const answer = await post(ROUTES, {
      origin:{ placeId }, destination:{ address:`${airport.code} Airport${airport.city ? `, ${airport.city}` : ''}` },
      travelMode:'DRIVE', routingPreference:'TRAFFIC_AWARE_OPTIMAL', trafficModel:model, departureTime:new Date(departAt).toISOString(), languageCode:'en-US', units:'IMPERIAL'
    }, 'routes.duration,routes.staticDuration,routes.distanceMeters');
    const route = answer.routes?.[0], secs = seconds(route?.duration), still = seconds(route?.staticDuration);
    if (!route || secs == null) throw new MapsError('not-found', 'Google Maps couldn’t find a drive from there to the airport.');
    return { minutes:Math.max(1, Math.ceil(secs / 60)), typical:still == null ? null : Math.max(1, Math.ceil(still / 60)), miles:Number.isFinite(route.distanceMeters) ? Math.round(route.distanceMeters / 160.934) / 10 : null };
  }
  return { suggest, drive };
}
