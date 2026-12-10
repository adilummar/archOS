/** The firm's own list of meeting types (separate from site visit types). Rules: see event-type.service.ts. */
import { makeEventTypeService, type EventTypeRecord } from "./event-type.service";

/** Must match the seven types migration 20261212_meeting_details gives every existing firm. */
export const DEFAULT_MEETING_TYPES = [
  "Client discussion", "Design review", "Client presentation", "Internal review", "Site briefing", "Consultant coordination", "Project kick-off",
] as const;

export type MeetingTypeRecord = EventTypeRecord;
export const { list: listMeetingTypes, create: createMeetingType, update: updateMeetingType } =
  makeEventTypeService({ model: "meetingType", entity: "meeting_type", label: "meeting type", defaults: DEFAULT_MEETING_TYPES });
