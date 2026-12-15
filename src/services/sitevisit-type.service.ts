/** The firm's list of site visit types. Rules: see event-type.service.ts (shared with meeting types). */
import { makeEventTypeService, type EventTypeRecord } from "./event-type.service";
import { DEFAULT_VISIT_TYPES } from "@/lib/site-visit-types";

export type VisitTypeRecord = EventTypeRecord;
export const { list: listVisitTypes, create: createVisitType, update: updateVisitType } =
  makeEventTypeService({ model: "siteVisitType", entity: "site_visit_type", label: "visit type", defaults: DEFAULT_VISIT_TYPES });
