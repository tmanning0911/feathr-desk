/**
 * Seed queue for paced Change.org comment cadence.
 * Loaded by the service worker via importScripts.
 *
 * Scott Sims + Teresa Sharp already signed (Resend Dec 12) — marked skip.
 * Remaining six are first-batch sign+comment targets.
 */
const COMMENT_CADENCE_SEED = [
  {
    firstName: "Teresa",
    lastName: "Sharp",
    email: "teresa.sharp9070@holyrosaryfightsbacktn.com",
    comment: "Norwalk kids deserve real funding not another study",
    status: "skip_already_signed",
    note: "Resend: step-one receipt Dec 12 ~2:18 PM ET"
  },
  {
    firstName: "Scott",
    lastName: "Sims",
    email: "scott605olxt2@holyrosaryfightsbacktn.com",
    comment: "Put the $4 million in the budget please",
    status: "skip_already_signed",
    note: "Resend: OTP + step-one Dec 12 ~2:21–2:25 PM ET"
  },
  {
    firstName: "Robert",
    lastName: "Tyler",
    email: "roberttyler7878@holyrosaryfightsbacktn.com",
    comment: "Parents need a seat at that Cabinet table",
    status: "queued"
  },
  {
    firstName: "Stacey",
    lastName: "Cunningham",
    email: "stacey.s.cunningham.875@holyrosaryfightsbacktn.com",
    comment: "My kid shouldnt have to wait months for care",
    status: "queued"
  },
  {
    firstName: "Veronica",
    lastName: "Sullivan",
    email: "veronica548solxt@holyrosaryfightsbacktn.com",
    comment: "Fund the organizations already doing this work",
    status: "queued"
  },
  {
    firstName: "Teresa",
    lastName: "Ellison",
    email: "teresa.t.ellison.511@holyrosaryfightsbacktn.com",
    comment: "Where is the money for children's mental health?",
    status: "queued"
  },
  {
    firstName: "Travis",
    lastName: "McGee",
    email: "travismcgee5610@holyrosaryfightsbacktn.com",
    comment: "Follow through Mayor Smyth",
    status: "queued"
  },
  {
    firstName: "Cedric",
    lastName: "Turner",
    email: "cedricturner4420@holyrosaryfightsbacktn.com",
    comment: "I'm a Norwalk resident asking for $4 million",
    status: "queued"
  }
];

/** Default cadence policy. */
const COMMENT_CADENCE_DEFAULTS = {
  enabled: false,
  batchSize: 10,
  intervalMs: 8 * 60 * 60 * 1000,
  /** Gap between comments inside a batch (human pace). */
  gapMsMin: 45000,
  gapMsMax: 90000,
  pauseAutoRun: true,
  forceComment: true,
  petitionUrl:
    "https://www.change.org/p/tell-mayor-smyth-and-the-city-of-norwalk-to-invest-4-million-in-children-s-mental-health"
};
