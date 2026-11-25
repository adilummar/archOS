/**
 * Team Lead project scope, in one place. A Team Lead's scope is the projects they LEAD plus the projects where they are an ACTIVE member.
 * ProjectStaff.status is "active" | "inactive" (removing a member sets "inactive"); an inactive row must never grant access, otherwise a
 * Team Lead who was taken off a project keeps reading and changing it.
 */

/** Prisma `Project` filter: projects led by `userId` or where `userId` is an active member. */
export const leadProjectScope = (userId: string) => ({
  OR: [{ teamLeadId: userId }, { staffMembers: { some: { userId, status: "active" } } }],
});

/** Prisma `ProjectStaff` filter: the active memberships of `userId`. */
export const activeMembership = (userId: string) => ({ userId, status: "active" });
