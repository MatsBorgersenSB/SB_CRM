/**
 * Attach an orphaned (userId null) active M365 integration to a SmartCRM user
 * so SharePoint / Graph calls resolve that user's delegated token.
 *
 * Usage:
 *   npx tsx scripts/link-m365-integration-user.ts mats.borgersen@standard.bio
 */
import "dotenv/config";
import { getPrisma } from "../src/lib/prisma";

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    throw new Error("Usage: npx tsx scripts/link-m365-integration-user.ts <user-email>");
  }

  const prisma = getPrisma();
  const user = await prisma.user.findFirst({
    where: { email },
    select: { id: true, email: true, name: true },
  });
  if (!user) {
    throw new Error(`User not found: ${email}`);
  }

  const already = await prisma.externalIntegration.findFirst({
    where: { provider: "m365_graph", status: "active", userId: user.id },
    select: { id: true, updatedAt: true },
  });
  if (already) {
    console.log(`ok user already linked integration=${already.id}`);
    return;
  }

  const orphan = await prisma.externalIntegration.findFirst({
    where: { provider: "m365_graph", status: "active", userId: null },
    orderBy: { updatedAt: "desc" },
    select: { id: true, userObjectId: true, tokenExpiresAt: true, updatedAt: true },
  });
  if (!orphan) {
    throw new Error("No orphaned active m365_graph integration found — connect M365 in the app first.");
  }

  await prisma.externalIntegration.update({
    where: { id: orphan.id },
    data: { userId: user.id },
  });

  console.log(
    `set integration ${orphan.id} -> user ${user.email} (${user.id}) expires=${orphan.tokenExpiresAt?.toISOString() ?? "n/a"}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
