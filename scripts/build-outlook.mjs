const HH = 18e5, HOUR = 36e5, DAY = 864e5;
const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

// Adjust only metered wind. Keep the original feed intact for comparison.
// The two residuals must be consecutive, recent and from the same run.
export function estimateWind(cut, actual, forecast, future) {
  const last = actual.has(cut - HH) ? cut - HH : cut - HOUR;
  const errors = [last, last - HH].map(t => {
    const measured = number(actual.get(t)?.generation);
    const model = number(forecast.get(Math.floor(t / HOUR) * HOUR)?.mw);
    return measured == null || model == null ? null : measured - model;
  });
  if (errors.includes(null)) return [];
  const correction = Math.max(-5000, Math.min(5000, (errors[0] + errors[1]) / 2));
  return future.flatMap(([t, mw]) => {
    const weight = 1 - (t - cut) / (6 * HOUR);
    if (weight <= 0 || weight > 1 || number(mw) == null) return [];
    return [[t, Math.max(0, Math.round(mw + correction * weight))]];
  });
}

// Flags: 1 = large-farm wind forecast; 2 = embedded wind/solar forecast.
// Keep explicit missing half-hours so the chart cannot compress time or invent zero output.
export function assembleOutlook({ now, windActual = [], demandUpdate = [], embeddedForecast = [], windForecast = [], previous = null, cap = null, embeddedPublished = null }) {
  const cut = Math.floor(now / HH) * HH, from = cut - 2 * DAY;
  const actual = new Map(), embedded = new Map(), old = new Map();
  for (const row of previous?.past || []) if (row[0] >= from && !(row[4] & 1)) old.set(row[0], row);
  for (const row of windActual) {
    const t = Date.parse(row.startTime);
    if (t % HH || !Number.isFinite(Date.parse(row.publishTime)) || Date.parse(row.publishTime) > now || row.fuelType !== "WIND" || !Number.isFinite(t) || t < from || t + HH > now || number(row.generation) == null) continue;
    const prior = actual.get(t);
    if (!prior || row.publishTime > prior.publishTime) actual.set(t, row);
  }
  for (const row of demandUpdate) {
    const prior = embedded.get(row.t);
    if (Number.isFinite(row.t) && (!prior || row.act || prior.forecast)) embedded.set(row.t, { ...row, forecast: !row.act });
  }
  for (const row of embeddedForecast) {
    const prior = embedded.get(row.t);
    if (Number.isFinite(row.t) && (!prior || prior.forecast)) embedded.set(row.t, { ...row, forecast: true });
  }
  const windPublished = windForecast.reduce((latest, row) => {
    const issue = Date.parse(row.pub);
    return issue <= now && issue > (latest ? Date.parse(latest) : 0) ? row.pub : latest;
  }, "");
  if (!windPublished || Date.parse(windPublished) < Date.parse(previous?.windPublished) ||
      Date.parse(embeddedPublished) < Date.parse(previous?.embeddedPublished))
    throw new Error("Older or absent forecast issue; previous outlook retained");
  const forecast = new Map(windForecast.filter(row => row.pub === windPublished && Number.isFinite(row.t) && row.t % HOUR === 0 && number(row.mw) != null).map(row => [row.t, row]));
  const forecastHours = [...forecast.keys()].sort((a, b) => a - b);
  const embeddedTimes = [...embedded.keys()].filter(t => embedded.get(t).forecast);
  const to = Math.min(cut + 3 * DAY, Math.max(...forecastHours, cut - HOUR) + HOUR, Math.max(...embeddedTimes, cut - HH) + HH);
  const past = [], fut = [];
  for (let t = from; t < Math.max(cut, to); t += HH) {
    const prior = old.get(t);
    let e = embedded.get(t);
    // A delayed feed must never turn a known outturn back into a forecast.
    if (e?.forecast && prior?.[4] === 0 && prior.slice(2,4).every(Number.isFinite)) e = null;
    let w = null, flags = e ? (e.forecast ? 2 : 0) : (prior?.[4] & 2 || 0);
    if (t < cut) w = number(actual.get(t)?.generation) ?? number(prior?.[1]);
    else {
      // WINDFOR is hourly. A value covers its hour, never an hour beyond the last forecast.
      const hour = forecastHours.findLast(hour => hour <= t);
      if (hour != null && t < hour + HOUR) w = number(forecast.get(hour).mw);
      flags |= 1;
    }
    const ew = e ? number(e.wind) : number(prior?.[2]);
    const solar = e ? number(e.solar) : number(prior?.[3]);
    (t < cut ? past : fut).push([t, w, ew, solar, flags]);
  }
  if (!fut.some(row => row.slice(1, 4).every(value => value != null))) throw new Error("No complete wind and solar forecast; previous outlook retained");
  const windEstimate = now - Date.parse(windPublished) <= 6 * HOUR ? estimateWind(cut, actual, forecast, fut) : [];
  return { v: 2, windEstimate, built: new Date(now).toISOString(), windPublished: windPublished || null, embeddedPublished, past, fut, cap };
}
