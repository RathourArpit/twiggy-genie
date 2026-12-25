export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371.0;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(R * c * 100) / 100;
}

/**
 * Computes hyperlocal travel time from restaurant coordinates to user coordinates.
 * Calibrated against the 6-city dataset centroids (~1.6–12.2 km -> 4–20 mins travel, avg ~11.5 mins).
 */
export function computeTravelMinutes(distanceKm: number): number {
  return Math.max(3, Math.round(distanceKm * 1.5) + 2);
}

export function computeDeliveryEta(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): { distance_km: number; travel_minutes: number; eta_minutes: number } {
  const distance_km = haversineDistanceKm(userLat, userLng, restLat, restLng);
  const travel_minutes = computeTravelMinutes(distance_km);
  return {
    distance_km,
    travel_minutes,
    eta_minutes: prepMinutes + travel_minutes,
  };
}

/**
 * Checks whether the current time in Asia/Kolkata falls inside an "HH:MM-HH:MM" window.
 * Informational metadata only; authoritative open/closed enforcement uses `is_open`.
 */
export function isWithinOpenHoursIST(openHours: string, now = new Date()): boolean {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours.trim());
  if (!match) return true;
  const startMin = Number(match[1]) * 60 + Number(match[2]);
  const endMin = Number(match[3]) * 60 + Number(match[4]);

  const istParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const hour = Number(istParts.find((p) => p.type === "hour")?.value ?? 12);
  const minute = Number(istParts.find((p) => p.type === "minute")?.value ?? 0);
  const curMin = hour * 60 + minute;

  if (endMin < startMin) {
    // Overnight window e.g. 18:00-02:00
    return curMin >= startMin || curMin <= endMin;
  }
  return curMin >= startMin && curMin <= endMin;
}
