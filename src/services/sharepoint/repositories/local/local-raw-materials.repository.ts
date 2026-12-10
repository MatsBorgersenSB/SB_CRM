import { paginateArray } from "@/services/sharepoint/client/pagination";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import type { IListRepository } from "@/services/sharepoint/client/types";
import type {
  CreateRawMaterialInput,
  RawMaterial,
  UpdateRawMaterialInput,
} from "@/types/raw-material";
import {
  createRawMaterial,
  getRawMaterialById,
  listRawMaterials,
  readRawMaterialInventory,
  updateRawMaterial,
} from "@/lib/raw-materials-db";

export class LocalRawMaterialsRepository
  implements
    IListRepository<RawMaterial, CreateRawMaterialInput, UpdateRawMaterialInput>
{
  async list(page?: Parameters<typeof paginateArray>[1]) {
    return paginateArray(await listRawMaterials(), page);
  }

  async getById(id: string | number): Promise<RawMaterial> {
    const material = await getRawMaterialById(id);
    if (!material) throw SharePointServiceError.notFound("RawMaterial", id);
    return material;
  }

  async create(input: CreateRawMaterialInput): Promise<RawMaterial> {
    try {
      return await createRawMaterial(input);
    } catch (error) {
      throw SharePointServiceError.validation(
        error instanceof Error ? error.message : "Could not create raw material",
      );
    }
  }

  async update(
    id: string | number,
    patch: UpdateRawMaterialInput,
  ): Promise<RawMaterial> {
    try {
      return await updateRawMaterial(id, patch);
    } catch {
      throw SharePointServiceError.notFound("RawMaterial", id);
    }
  }

  async delete(): Promise<void> {
    throw SharePointServiceError.validation(
      "Delete raw material is not enabled in local transport",
    );
  }

  async getMetrics() {
    const inventory = await readRawMaterialInventory();
    return inventory.metrics;
  }
}
