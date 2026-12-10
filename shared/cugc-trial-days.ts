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

export const CUGC_TRIAL_DAYS: CugcTrialDay[] = [
  {
    slug: "trial-day-2026-12-12",
    title: "Beginners Level 1 — Free Trial Day",
    date: "2026-12-12",
    label: "Saturday 12 December · 10:30–11:00am",
    capacity: 20,
    ages: "5–8 years",
  },
];

export function cugcTrialDay(slug: string): CugcTrialDay | undefined {
  return CUGC_TRIAL_DAYS.find((t) => t.slug === slug);
}
