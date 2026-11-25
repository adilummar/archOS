import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    // Perf audit C1: Prisma's defaults (maxWait 2s / timeout 5s) are too tight for large writes such as
    // project-from-template instantiation or when the pool is briefly busy. Behaviour is otherwise unchanged.
    transactionOptions: { maxWait: 5000, timeout: 15000 },
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
