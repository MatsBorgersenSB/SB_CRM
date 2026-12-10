import "server-only";

import type { CriticalStatus, InventoryDb, InventoryMetrics } from "@/lib/inventory-data";
import { emptyInventory } from "@/lib/inventory-data";
import { getPrisma, isPrismaConnectionError } from "@/lib/prisma";
import type {
  CreateRawMaterialInput,
  RawMaterial,
  UpdateRawMaterialInput,
} from "@/types/raw-material";

type RawMaterialRow = {
  id: number;
  materialId: string;
  title: string;
  location: string;
  materialType: string;
  capacityUtilization: number;
  currentTelemetry: string;
  flowVelocity: string;
  criticalStatus: string;
};

function mapRow(row: RawMaterialRow): RawMaterial {
  return {
    id: row.id,
    MaterialID: row.materialId,
    Title: row.title,
    Location: row.location,
    MaterialType: row.materialType,
    CapacityUtilization: row.capacityUtilization,
    CurrentTelemetry: row.currentTelemetry,
    FlowVelocity: row.flowVelocity,
    CriticalStatus: row.criticalStatus as CriticalStatus,
  };
}

function isMetrics(value: unknown): value is InventoryMetrics {
  if (!value || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  return (
    typeof (m.bioOilReserves as { value?: unknown } | undefined)?.value === "string" &&
    typeof (m.biocharSilos as { value?: unknown } | undefined)?.value === "string" &&
    typeof (m.unprocessedFeedstock as { value?: unknown } | undefined)?.value === "string" &&
    typeof (m.globalCapacityUtilized as { value?: unknown } | undefined)?.value === "string"
  );
}

export async function listRawMaterials(): Promise<RawMaterial[]> {
  try {
    const prisma = getPrisma();
    const rows = await prisma.rawMaterial.findMany({ orderBy: { id: "asc" } });
    return rows.map(mapRow);
  } catch (error) {
    if (isPrismaConnectionError(error)) return [];
    throw error;
  }
}

export async function getRawMaterialById(
  id: string | number,
): Promise<RawMaterial | null> {
  const materials = await listRawMaterials();
  return (
    materials.find(
      (row) => row.id === Number(id) || row.MaterialID === String(id),
    ) ?? null
  );
}

export async function createRawMaterial(
  input: CreateRawMaterialInput,
): Promise<RawMaterial> {
  const prisma = getPrisma();
  const materialId =
    input.MaterialID?.trim() ||
    `RM-${Date.now().toString().slice(-6)}`;
  const created = await prisma.rawMaterial.create({
    data: {
      materialId,
      title: input.Title,
      location: input.Location,
      materialType: input.MaterialType,
      capacityUtilization: input.CapacityUtilization,
      currentTelemetry: input.CurrentTelemetry,
      flowVelocity: input.FlowVelocity,
      criticalStatus: input.CriticalStatus,
    },
  });
  return mapRow(created);
}

export async function updateRawMaterial(
  id: string | number,
  patch: UpdateRawMaterialInput,
): Promise<RawMaterial> {
  const current = await getRawMaterialById(id);
  if (!current) {
    throw new Error(`Raw material not found: ${id}`);
  }

  const prisma = getPrisma();
  const updated = await prisma.rawMaterial.update({
    where: { id: current.id },
    data: {
      ...(patch.Title !== undefined ? { title: patch.Title } : {}),
      ...(patch.Location !== undefined ? { location: patch.Location } : {}),
      ...(patch.MaterialType !== undefined
        ? { materialType: patch.MaterialType }
        : {}),
      ...(patch.CapacityUtilization !== undefined
        ? { capacityUtilization: patch.CapacityUtilization }
        : {}),
      ...(patch.CurrentTelemetry !== undefined
        ? { currentTelemetry: patch.CurrentTelemetry }
        : {}),
      ...(patch.FlowVelocity !== undefined
        ? { flowVelocity: patch.FlowVelocity }
        : {}),
      ...(patch.CriticalStatus !== undefined
        ? { criticalStatus: patch.CriticalStatus }
        : {}),
    },
  });
  return mapRow(updated);
}

export async function readRawMaterialInventory(): Promise<InventoryDb> {
  try {
    const prisma = getPrisma();
    const [rows, metricsRow] = await Promise.all([
      prisma.rawMaterial.findMany({ orderBy: { id: "asc" } }),
      prisma.rawMaterialMetrics.findUnique({ where: { id: "global" } }),
    ]);

    const metrics = isMetrics(metricsRow?.metrics)
      ? metricsRow.metrics
      : emptyInventory.metrics;

    return {
      metrics,
      ledger: rows.map((row) => ({
        location: row.location,
        materialType: row.materialType,
        capacityUtilization: row.capacityUtilization,
        currentTelemetry: row.currentTelemetry,
        flowVelocity: row.flowVelocity,
        criticalStatus: row.criticalStatus as CriticalStatus,
      })),
    };
  } catch (error) {
    if (isPrismaConnectionError(error)) return emptyInventory;
    throw error;
  }
}

export async function upsertRawMaterialMetrics(
  metrics: InventoryMetrics,
): Promise<void> {
  const prisma = getPrisma();
  await prisma.rawMaterialMetrics.upsert({
    where: { id: "global" },
    create: { id: "global", metrics },
    update: { metrics },
  });
}
