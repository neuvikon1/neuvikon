/**
 * Seasonal dressing for the site, switched on for a window of dates.
 *
 * Everything a season adds lives in `components/seasonal/` and is mounted from
 * one line each; when the season is over the whole of it comes out again in
 * one revert (see README, "Mevsimsel tema"). The window below is the safety
 * net in between: the site is a static export built once, so the check runs
 * in the visitor's browser, and outside the window nothing is drawn even if
 * the removal has not shipped yet.
 */

/** Christmas: snow over the home page. Dates are local, both ends inclusive. */
export const CHRISTMAS = { from: "2026-12-15", until: "2027-01-07" } as const;

function localDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Whether the Christmas dressing is on right now. `?kar=1` / `?kar=0` in the
 * address forces it either way, to look at it outside its dates.
 */
export function isChristmas(now = new Date()): boolean {
  const force = new URLSearchParams(window.location.search).get("kar");
  if (force === "1") return true;
  if (force === "0") return false;
  const day = localDay(now);
  return day >= CHRISTMAS.from && day <= CHRISTMAS.until;
}
