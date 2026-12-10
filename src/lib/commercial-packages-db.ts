import "server-only";

import { generateDocumentSetId } from "@/lib/document-set-engine";
import { getPrisma, isPrismaConnectionError } from "@/lib/prisma";
import type { CommercialPackage, DocumentSetMember } from "@/types/commercial-package";
import type {
  CreateCommercialPackageInput,
  UpdateCommercialPackageInput,
} from "@/types/commercial-package-input";
import type { Prisma } from "@/generated/prisma";

type CommercialPackageRow = {
  id: number;
  packageId: string;
  documentSetId: string;
  dealId: string;
  clientName: string | null;
  kind: string;
  status: string;
  title: string;
  parentPackageId: string | null;
  recipient: string | null;
  sentAt: Date | null;
  acceptedAt: Date | null;
  createdBy: string | null;
  members: Prisma.JsonValue;
  summary: string | null;
  createdAt: Date;
};

function asMembers(value: Prisma.JsonValue): DocumentSetMember[] {
  if (!Array.isArray(value)) return [];
  return value as DocumentSetMember[];
}

function mapRow(row: CommercialPackageRow): CommercialPackage {
  return {
    id: row.id,
    PackageID: row.packageId,
    DocumentSetID: row.documentSetId,
    DealId: row.dealId,
    ...(row.clientName ? { ClientName: row.clientName } : {}),
    kind: row.kind as CommercialPackage["kind"],
    status: row.status as CommercialPackage["status"],
    title: row.title,
    ...(row.parentPackageId ? { parentPackageId: row.parentPackageId } : {}),
    ...(row.recipient ? { recipient: row.recipient } : {}),
    ...(row.sentAt ? { sentAt: row.sentAt.toISOString() } : {}),
    ...(row.acceptedAt ? { acceptedAt: row.acceptedAt.toISOString() } : {}),
    CreatedAt: row.createdAt.toISOString(),
    ...(row.createdBy ? { CreatedBy: row.createdBy } : {}),
    members: asMembers(row.members),
    ...(row.summary ? { summary: row.summary } : {}),
  };
}

function parseOptionalDate(value: string | undefined): Date | null {
  if (!value?.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function listCommercialPackages(): Promise<CommercialPackage[]> {
  try {
    const prisma = getPrisma();
    const rows = await prisma.commercialPackage.findMany({
      orderBy: { id: "asc" },
    });
    return rows.map(mapRow);
  } catch (error) {
    if (isPrismaConnectionError(error)) return [];
    throw error;
  }
}

export async function listCommercialPackagesForDeal(
  dealId: string,
): Promise<CommercialPackage[]> {
  const packages = await listCommercialPackages();
  return packages.filter((record) => record.DealId === dealId);
}

export async function getCommercialPackageById(
  id: string | number,
): Promise<CommercialPackage | null> {
  const packages = await listCommercialPackages();
  return (
    packages.find(
      (row) => row.id === Number(id) || row.PackageID === String(id),
    ) ?? null
  );
}

export async function createCommercialPackageRecord(
  input: CreateCommercialPackageInput,
): Promise<CommercialPackage> {
  const prisma = getPrisma();
  const existing = await prisma.commercialPackage.findMany({
    select: { packageId: true, documentSetId: true },
  });

  const nextPackageNumber =
    existing.reduce((max, record) => {
      const numeric = Number(record.packageId.replace("PKG-", ""));
      return Number.isFinite(numeric) ? Math.max(max, numeric) : max;
    }, 9000) + 1;

  const packageId = input.PackageID ?? `PKG-${nextPackageNumber}`;
  const documentSetId =
    input.DocumentSetID ??
    generateDocumentSetId(
      input.kind,
      existing.map((row) => ({ DocumentSetID: row.documentSetId })),
    );

  const created = await prisma.commercialPackage.create({
    data: {
      packageId,
      documentSetId,
      dealId: input.DealId,
      clientName: input.ClientName ?? null,
      kind: input.kind,
      status: input.status,
      title: input.title,
      parentPackageId: input.parentPackageId ?? null,
      recipient: input.recipient ?? null,
      sentAt: parseOptionalDate(input.sentAt),
      acceptedAt: parseOptionalDate(input.acceptedAt),
      createdBy: input.CreatedBy ?? "SmartCRM",
      members: (input.members ?? []) as unknown as Prisma.InputJsonValue,
      summary: input.summary ?? null,
      ...(input.CreatedAt
        ? { createdAt: parseOptionalDate(input.CreatedAt) ?? undefined }
        : {}),
    },
  });

  return mapRow(created);
}

export async function updateCommercialPackageRecord(
  packageId: string,
  patch: UpdateCommercialPackageInput,
): Promise<CommercialPackage> {
  const current = await getCommercialPackageById(packageId);
  if (!current) {
    throw new Error(`Commercial package not found: ${packageId}`);
  }

  const prisma = getPrisma();
  const updated = await prisma.commercialPackage.update({
    where: { id: current.id },
    data: {
      ...(patch.DocumentSetID !== undefined
        ? { documentSetId: patch.DocumentSetID }
        : {}),
      ...(patch.DealId !== undefined ? { dealId: patch.DealId } : {}),
      ...(patch.ClientName !== undefined
        ? { clientName: patch.ClientName ?? null }
        : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.parentPackageId !== undefined
        ? { parentPackageId: patch.parentPackageId ?? null }
        : {}),
      ...(patch.recipient !== undefined
        ? { recipient: patch.recipient ?? null }
        : {}),
      ...(patch.sentAt !== undefined
        ? { sentAt: parseOptionalDate(patch.sentAt) }
        : {}),
      ...(patch.acceptedAt !== undefined
        ? { acceptedAt: parseOptionalDate(patch.acceptedAt) }
        : {}),
      ...(patch.CreatedBy !== undefined
        ? { createdBy: patch.CreatedBy ?? null }
        : {}),
      ...(patch.members !== undefined
        ? { members: patch.members as unknown as Prisma.InputJsonValue }
        : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary ?? null } : {}),
    },
  });

  return mapRow(updated);
}
