import { withAuthTx } from "@/lib/db-tx";
import { inputError, parseEmail, parsePhone } from "@/lib/platform-firm-input";
import { AuthContext } from "./auth.service";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { prisma } from "@/lib/db";
import { platformPrisma } from "@/lib/platform-db";
import { assertPassword } from "@/lib/password-policy";
import { invalidateUserCaches } from "@/lib/tenant-cache";
import { applyProfilePatchTx } from "./staff-profile.service";
import { assertNoStaleOrAmbiguousSessionsTx, closeSpecificWorkSessionTx } from "@/lib/work-session-coordinator";

const SAFE_USER_SELECT = {
  id: true,
  firmId: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  designation: true,
  avatarInitials: true,
  avatarColor: true,
  costRatePerHour: true,
  crmAccess: true,
  joinedAt: true,
  status: true,
  discontinuedAt: true,
};

/** An hourly cost rate is firm finance data: Admin sees anyone's, everybody else only their own. */
function withoutOthersCostRate<T extends { id: string; costRatePerHour?: number | null }>(ctx: AuthContext, row: T): T {
  if (ctx.role === "admin") return row;
  const copy = { ...row } as Record<string, unknown>;
  delete copy.costRatePerHour; // firm finance data: Admin only, not even the person's own rate (ROLE-04)
  if (row.id !== ctx.userId) delete copy.crmAccess; // who has Leads is the Admin's business (ROLE-05)
  return copy as T;
}

// ── GET all staff for a firm ──────────────────────────────────────────────────────────
export async function getStaff(ctx: AuthContext, firmId?: string) {
  return withAuthTx(ctx, async tx => {
    const rows = await tx.user.findMany({
      where: {
        firmId: ctx.firmId
      },
      select: SAFE_USER_SELECT,
      orderBy: {
        name: "asc"
      }
    });
    return rows.map((r) => withoutOthersCostRate(ctx, r));
  });
}

// ── GET a single user ──────────────────────────────────────────────────────────────────
export async function getUser(ctx: AuthContext, userId: string) {
  return withAuthTx(ctx, async tx => {
    const found = await tx.user.findUnique({
      where: {
        id: userId,
        firmId: ctx.firmId // Enforce tenant isolation
      },
      select: {
        ...SAFE_USER_SELECT,
        assignedTasks: {
          include: {
            project: { select: { name: true } }
          },
          orderBy: { dueDate: "asc" },
          take: 10
        },
        projectsAsLead: {
          select: { id: true, name: true, status: true }
        }
      }
    });
    return found ? withoutOthersCostRate(ctx, found) : found;
  });
}

// ── CREATE staff member ────────────────────────────────────────────────────────────────
export async function createUser(ctx: AuthContext, data: {
  firmId?: string;
  name: string;
  email: string;
  phone?: string;
  role: string;
  designation?: string;
  costRatePerHour?: number;
    password?: string;
  /** Optional personal / employment details collected at creation (same validation as the profile edit; Admin only, so all fields allowed). */
  joinedAt?: string;
  employeeId?: string;
  department?: string;
  employmentType?: string;
  dateOfBirth?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
}) {
  if (ctx.role !== "admin") {
    throw new Error("Forbidden: Only ADMIN can create users");
  }
  
  if (data.role !== "team_lead" && data.role !== "staff" && data.role !== "accounts") {
    throw new Error("Forbidden: Invalid role assignment");
  }

  // A real email address and a real phone number (422 = the form can show the message next to the field).
  const checked = (fn: () => string) => { try { return fn(); } catch (e) { throw inputError((e as Error).message, 422); } };
  data = { ...data, email: checked(() => parseEmail(data.email, "Email")), phone: data.phone ? checked(() => parsePhone(data.phone, "Phone")) : data.phone };

  return withAuthTx(ctx, async tx => {
    const initials = data.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2);
    const colors = ["#E85D04", "#3A86FF", "#8338EC", "#06D6A0", "#FFB703"];
    const avatarColor = colors[Math.floor(Math.random() * colors.length)];
    
    // Explicit duplicate email check across all firms
    const existing = await platformPrisma.user.findUnique({ where: { email: data.email.toLowerCase().trim() } });
    if (existing) {
      throw new Error("A user with this email already exists");
    }

    const tempPassword = data.password ? assertPassword(data.password) : crypto.randomBytes(6).toString("hex");
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    const user = await tx.user.create({
      data: {
        firmId: ctx.firmId, // STRICTLY OVERRIDDEN
        name: data.name,
        email: data.email.toLowerCase().trim(),
        phone: data.phone,
        role: data.role,
        designation: data.designation,
        costRatePerHour: data.costRatePerHour,
        avatarInitials: initials,
        avatarColor,
        passwordHash,
        mustChangePassword: true, // known to whoever created the account
        status: "active"
      },
      select: SAFE_USER_SELECT
    });

    // Personal / employment details given at creation: validated and saved in the SAME transaction (a bad value aborts the whole creation).
    const profileInput: Record<string, unknown> = {};
    for (const k of ["joinedAt", "employeeId", "department", "employmentType", "dateOfBirth", "emergencyContactName", "emergencyContactPhone"] as const) {
      const v = data[k];
      if (v !== undefined && v !== null && String(v).trim() !== "") profileInput[k] = v;
    }
    if (Object.keys(profileInput).length > 0) await applyProfilePatchTx(tx, ctx, user.id, profileInput, "admin");

    // Record activity log
    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "user",
        entityId: user.id,
        action: "created",
        description: `Created user ${user.email} with role ${user.role}`
      }
    });

    return { ...user, tempPassword }; // Only returned once on creation for UX
  });
}

// ── UPDATE staff member ────────────────────────────────────────────────────────────────
export async function updateUser(ctx: AuthContext, userId: string, data: any) {
  if (ctx.role !== "admin") {
    throw new Error("Forbidden: Only ADMIN can update users");
  }

  if (userId === ctx.userId && data.status === "discontinued") {
    throw new Error("Forbidden: Cannot deactivate self");
  }
  if (userId === ctx.userId && data.role && data.role !== "admin") {
    throw new Error("Forbidden: Cannot demote self");
  }

  if (data.role && data.role !== "team_lead" && data.role !== "staff" && data.role !== "accounts" && data.role !== "admin") {
    throw new Error("Forbidden: Invalid role assignment");
  }

  const result = await withAuthTx(ctx, async tx => {
    // Verify target user belongs to same firm
    const target = await tx.user.findUnique({ where: { id: userId, firmId: ctx.firmId } });
    if (!target) throw new Error("Not found");

    const updateData: any = {};
    if (data.name !== undefined && typeof data.name === "string" && data.name.trim()) {
      updateData.name = data.name.trim();
      const initials = updateData.name.split(" ").filter(Boolean).map((n: string) => n[0]).join("").toUpperCase().slice(0, 2);
      if (initials) updateData.avatarInitials = initials;
    }
    if (data.email !== undefined && typeof data.email === "string" && data.email.trim()) {
      const normalizedEmail = data.email.toLowerCase().trim();
      if (normalizedEmail !== target.email) {
        try { parseEmail(normalizedEmail, "Email"); } catch (e) { throw inputError((e as Error).message, 422); }
        const existing = await platformPrisma.user.findUnique({ where: { email: normalizedEmail } });
        if (existing && existing.id !== userId) {
          throw new Error("A user with this email already exists");
        }
        updateData.email = normalizedEmail;
      }
    }
    if (data.phone !== undefined) {
      // Checked only when it changes, so an older saved value does not block saving the rest of the form.
      try { updateData.phone = data.phone && data.phone !== target.phone ? parsePhone(data.phone, "Phone") : data.phone; } catch (e) { throw inputError((e as Error).message, 422); }
    }
    if (data.designation !== undefined) updateData.designation = data.designation;
    if (data.costRatePerHour !== undefined) updateData.costRatePerHour = Number(data.costRatePerHour);
    // ROLE-05: an Admin gives or takes away Leads. invalidateUserCaches below makes it work at the next request.
    if (typeof data.crmAccess === "boolean") updateData.crmAccess = data.crmAccess;
    
    // Status handling
    if (data.status !== undefined) {
      updateData.status = data.status;
      if (data.status === "discontinued") {
        // Guard against stale or ambiguous work sessions (Decision D3)
        const { activeSessions } = await assertNoStaleOrAmbiguousSessionsTx(tx, ctx, { userId });
        const now = new Date();
        for (const sess of activeSessions) {
          await closeSpecificWorkSessionTx(tx, ctx, sess.id, {
            endReason: "user_deactivated",
            now,
          });
        }
        updateData.discontinuedAt = now;
      } else if (data.status === "active") {
        updateData.discontinuedAt = null;
      }
    }
    
    // Role handling
    if (data.role !== undefined) {
      updateData.role = data.role;
    }

    // Password handling
    const newPassword = data.password ? assertPassword(data.password) : null;
    if (newPassword) {
      updateData.passwordHash = await bcrypt.hash(newPassword, 10);
      // Somebody else's new password is temporary: they must choose their own at the next request.
      updateData.mustChangePassword = userId !== ctx.userId;
      // SEC-02: a reset by an Admin signs that person out everywhere. Not for one's own row, which would end the caller's session.
      if (userId !== ctx.userId) updateData.sessionVersion = { increment: 1 };
    }

    const user = await tx.user.update({
      where: { id: userId },
      data: updateData,
      select: SAFE_USER_SELECT
    });

    let actionDetails = "updated";
    let actionDescription = "Updated user profile";
    if (data.status && data.status !== target.status) {
      actionDetails = data.status === "discontinued" ? "deactivated" : "activated";
      actionDescription = `${actionDetails === "deactivated" ? "Deactivated" : "Activated"} user`;
    } else if (newPassword) {
      actionDetails = "password_changed";
      actionDescription = "Changed user password";
    }

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "user",
        entityId: user.id,
        action: actionDetails,
        description: actionDescription
      }
    });

    return user;
  });
  // Perf audit C3: the cached auth context (status/role) must not outlive this committed change.
  invalidateUserCaches(userId);
  return result;
}

// ── GET staff assigned to a project ─────────────────────────────────────────────────────
export async function getProjectStaff(ctx: AuthContext, projectId: string, options?: { includeInactive?: boolean }) {
  return withAuthTx(ctx, async tx => {
    return tx.projectStaff.findMany({
      where: {
        projectId,
        project: { firmId: ctx.firmId }, // firm isolation
        ...(options?.includeInactive ? {} : { status: "active" })
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            role: true,
            designation: true,
            avatarInitials: true,
            avatarColor: true
          }
        }
      }
    });
  });
}
