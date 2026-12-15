import { makeEventService } from "./event.service";

/** Site visits (their own record, separate from meetings and from site reports). See event.service.ts. */
export const {
  list: listSiteVisits,
  get: getSiteVisit,
  create: createSiteVisit,
  update: updateSiteVisit,
  reschedule: rescheduleSiteVisit,
  cancel: cancelSiteVisit,
  markHeld: markSiteVisitHeld,
  amendNotes: amendSiteVisitNotes,
  remove: deleteSiteVisit,
} = makeEventService("siteVisit");
