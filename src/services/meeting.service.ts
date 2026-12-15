import { makeEventService } from "./event.service";

/** Meetings (separate from site visits). See event.service.ts for the lifecycle, role matrix and delete rules. */
export const {
  list: listMeetings,
  get: getMeeting,
  create: createMeeting,
  update: updateMeeting,
  reschedule: rescheduleMeeting,
  cancel: cancelMeeting,
  markHeld: markMeetingHeld,
  amendNotes: amendMeetingNotes,
  remove: deleteMeeting,
} = makeEventService("meeting");
