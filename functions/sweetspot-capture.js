// Saves Huckleberry's SweetSpot for the nap scoreboard from the server, so a nap still
// counts when nobody had Hubert's House open while Frankie was awake (for example when
// the sleep was logged in the Huckleberry app). It writes exactly what the app's
// predictionStore writes (babyPredictions/w<wake ms>), with the same rules about what
// to save: daytime wake-ups only, not while she sleeps, never the previous nap's
// unrecalculated SweetSpot, and the latest SweetSpot wins while she's awake.
import { sweetspotEntry, sweetspotPatch, previousSweetspot } from './shared/prediction-log.js';
import { huckleberryPrediction } from './shared/baby-model.js';

// db: Firestore (admin). snapshot: a Huckleberry snapshot (huckleberry-service.js).
// stamp(): the server timestamp sentinel. Returns the saved entry, or null.
export async function captureSweetspot({ db, snapshot, now = new Date(), stamp = () => new Date().toISOString() }) {
  if (!snapshot?.sleeps?.length || snapshot.historyComplete === false) return null;
  const lastWake = snapshot.sleeps.at(-1)?.end;
  if (!lastWake) return null;
  const col = db.collection('babyPredictions');
  const recent = (await col.orderBy('lastWake', 'desc').limit(20).get()).docs.map(doc => ({ id:doc.id, ...doc.data() }));
  const entry = sweetspotEntry({ lastWake, childId:snapshot.childId, sweetspot:huckleberryPrediction(snapshot, now), previousTarget:previousSweetspot(recent, lastWake),
    timer:snapshot.timer, timezone:snapshot.timezone || 'America/New_York', sleeps:snapshot.sleeps, now });
  if (!entry) return null;
  const { id, ...data } = entry, ref = col.doc(id);
  return db.runTransaction(async tx => {
    const current = await tx.get(ref), patch = sweetspotPatch(current.exists ? current.data() : null, data);
    if (!patch) return null;
    if (current.exists) tx.update(ref, { ...patch, updatedAt:stamp() }); else tx.set(ref, { ...patch, createdAt:stamp() });
    return entry;
  });
}
