/** Plain words for the reasons an attendance session is flagged (audit ATT-02). Unknown codes fall back to "Needs a check-out". */
const FLAG_LABELS: Record<string, string> = {
  UNCLOSED_PAST_SESSION: "Never checked out",
  MISSED_CHECKOUT_SUBSEQUENT_DAY_CHECKIN: "Checked in next day without checking out",
  HISTORICAL_OPEN_SESSION: "Left open in older records",
  AMBIGUOUS_HISTORICAL_INTERVAL_MAPPING: "Older record, times unclear",
  UNMAPPED_HISTORICAL_RECORD: "Older record, times unclear",
  PRE_MIGRATION_DUPLICATE_OPEN_BREAK: "Older record, times unclear",
  PRE_MIGRATION_NULL_CHECKOUT_ON_CHECKED_OUT: "Older record, check-out missing",
  PRE_MIGRATION_TIMESTAMP_CORRUPTION: "Older record, times unclear",
};

export function attendanceFlagLabel(code: string | null | undefined): string {
  return (code && FLAG_LABELS[code]) || "Needs a check-out";
}
