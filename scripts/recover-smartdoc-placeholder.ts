/**
 * Recover a metadata-only SmartDoc that was created before DocumentRecord
 * persistence (so Document 360 404'd). Idempotent by SmartDoc id prefix.
 *
 * Usage:
 *   npx tsx scripts/recover-smartdoc-placeholder.ts CO-1007-E-WE-0001
 */
import "dotenv/config";
import { getPrisma } from "../src/lib/prisma";

async function main() {
  const smartDocId = process.argv[2]?.trim();
  if (!smartDocId) {
    throw new Error("Usage: npx tsx scripts/recover-smartdoc-placeholder.ts <SmartDocID>");
  }

  const companyCode = smartDocId.match(/^(CO-\d+)/i)?.[1]?.toUpperCase();
  if (!companyCode) {
    throw new Error(`Expected a company SmartDoc id (CO-…), got: ${smartDocId}`);
  }

  const prisma = getPrisma();
  const existing = await prisma.documentRecord.findFirst({
    where: { name: { startsWith: smartDocId } },
    select: { id: true, name: true },
  });
  if (existing) {
    console.log(`ok already present ${existing.id} ${existing.name}`);
    return;
  }

  const company = await prisma.company.findFirst({
    where: { code: companyCode },
    select: { id: true, name: true, code: true },
  });
  if (!company) {
    throw new Error(`Company not found for code ${companyCode}`);
  }

  const name = `${smartDocId} Document.pdf`;
  const created = await prisma.documentRecord.create({
    data: {
      name,
      mimeType: "application/pdf",
      sizeBytes: 0,
      source: "manual",
      companyId: company.id,
      opportunityId: null,
    },
  });

  console.log(
    `set ${created.id} -> ${created.name} company=${company.code} ${company.name}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
