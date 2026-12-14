import "dotenv/config";
import { legacyNumericIdForEmail } from "../src/lib/colleague-identity";
import { getPrisma } from "../src/lib/prisma";

async function main() {
  const prisma = getPrisma();
  const users = await prisma.user.findMany({
    select: { id: true, email: true, legacyNumericId: true },
  });

  let updated = 0;
  for (const user of users) {
    if (user.legacyNumericId != null) {
      console.log(`ok   ${user.email} already ${user.legacyNumericId}`);
      continue;
    }
    const id = legacyNumericIdForEmail(user.email);
    if (id == null) {
      console.log(`skip ${user.email} (no canonical id)`);
      continue;
    }
    const taken = await prisma.user.findFirst({
      where: { legacyNumericId: id, NOT: { id: user.id } },
      select: { id: true, email: true },
    });
    if (taken) {
      console.log(`skip ${user.email} id ${id} taken by ${taken.email}`);
      continue;
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { legacyNumericId: id },
    });
    console.log(`set  ${user.email} -> ${id}`);
    updated += 1;
  }
  console.log(`done updated=${updated}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
