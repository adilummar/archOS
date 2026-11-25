/**
 * Task Metadata Embedding & Extraction
 * Embeds structured metadata (such as cancellation reason and timestamp)
 * in task descriptions using HTML comment blocks, preserving backward compatibility
 * without requiring high-risk database schema migrations.
 */

export interface TaskMeta {
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledById?: string;
}

export function extractTaskMeta(desc: string | null | undefined): TaskMeta & { cleanDescription: string } {
  if (!desc) {
    return { cleanDescription: "" };
  }

  const match = desc.match(/<!--\s*meta:\s*(\{[\s\S]*?\})\s*-->/);
  if (!match) {
    return { cleanDescription: desc.trim() };
  }

  try {
    const meta = JSON.parse(match[1]);
    const cleanDescription = desc.replace(match[0], "").trim();
    return {
      cancellationReason: meta.cancellationReason || undefined,
      cancelledAt: meta.cancelledAt || undefined,
      cancelledById: meta.cancelledById || undefined,
      cleanDescription,
    };
  } catch {
    return { cleanDescription: desc.trim() };
  }
}

export function embedTaskMeta(
  desc: string | null | undefined,
  metaUpdates: {
    cancellationReason?: string | null;
    cancelledAt?: string | null;
    cancelledById?: string | null;
  }
): string | null {
  const currentClean = (desc || "").replace(/<!--\s*meta:\s*\{[\s\S]*?\}\s*-->\s*/, "").trim();
  const existingMeta = extractTaskMeta(desc);

  const merged = {
    cancellationReason:
      metaUpdates.cancellationReason !== undefined
        ? metaUpdates.cancellationReason?.trim() || undefined
        : existingMeta.cancellationReason,
    cancelledAt:
      metaUpdates.cancelledAt !== undefined
        ? metaUpdates.cancelledAt?.trim() || undefined
        : existingMeta.cancelledAt,
    cancelledById:
      metaUpdates.cancelledById !== undefined
        ? metaUpdates.cancelledById?.trim() || undefined
        : existingMeta.cancelledById,
  };

  const hasMeta = Object.values(merged).some((v) => v !== undefined && v !== "");
  if (!hasMeta) {
    return currentClean || null;
  }

  const cleanObj: Record<string, string> = {};
  if (merged.cancellationReason) cleanObj.cancellationReason = merged.cancellationReason;
  if (merged.cancelledAt) cleanObj.cancelledAt = merged.cancelledAt;
  if (merged.cancelledById) cleanObj.cancelledById = merged.cancelledById;

  const commentBlock = `<!-- meta:${JSON.stringify(cleanObj)} -->`;
  return currentClean ? `${currentClean}\n\n${commentBlock}` : commentBlock;
}
