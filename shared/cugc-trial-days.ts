/**
 * United Gymnastics one-off FREE TRIAL DAYS — a single class on a single date
 * with a fixed number of places, booked through the same free-session path
 * (cugc_free_sessions) so every booking lands in Gymnastics → Free Sessions.
 *
 * Daniel, 5 Dec 2026: "create a free trial day on the 12th december 10:30am,
 * for beginners level 1". Ages, finish time and places were not given; Daniel
 * said "just build it now" to the proposed defaults (ages 5–8, 10:30–11:30am — moved to 11am–12pm on 9 Dec, then to 10:30–11:00am (half an hour) on 11 Dec per Natalia,
 * 20 places). Change them HERE — the server reads date, time and capacity from
 * this list and never from the browser.
 *
 * A new trial day = one more entry + a ClubOS deploy.
 */
export type CugcTrialDay = {
  slug: string;          // stored as cugc_free_sessions.program_slug
  title: string;         // stored as program_name — what staff see in the tab
  date: string;          // yyyy-mm-dd, NZ
  label: string;         // stored as session_label, shown in the emails
  capacity: number;      // places; bookings that are not cancelled count
  ages: string;          // shown on the page only — never blocks a booking
};

// The Beginners Level 1 trial day (Sat 12 Dec 2026, 10:30–11:00am) has run and
// was removed 2026-12-14 (Daniel). Its bookings stay in Free Sessions under
// slug "trial-day-2026-12-12". Free trials now go to the Sunday open trainings
// (CUGC_OPEN_TRAINING in shared/cugc-classes.ts).
export const CUGC_TRIAL_DAYS: CugcTrialDay[] = [];

export function cugcTrialDay(slug: string): CugcTrialDay | undefined {
  return CUGC_TRIAL_DAYS.find((t) => t.slug === slug);
}
