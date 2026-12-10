import { paginateArray } from "@/services/sharepoint/client/pagination";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import type { IListRepository } from "@/services/sharepoint/client/types";
import type { CommercialPackage } from "@/types/commercial-package";
import type {
  CreateCommercialPackageInput,
  UpdateCommercialPackageInput,
} from "@/types/commercial-package-input";
import {
  createCommercialPackageRecord,
  getCommercialPackageById,
  listCommercialPackages,
  updateCommercialPackageRecord,
} from "@/lib/commercial-packages-db";

export class LocalCommercialPackagesRepository
  implements
    IListRepository<
      CommercialPackage,
      CreateCommercialPackageInput,
      UpdateCommercialPackageInput
    >
{
  async list(page?: Parameters<typeof paginateArray>[1]) {
    return paginateArray(await listCommercialPackages(), page);
  }

  async getById(id: string | number): Promise<CommercialPackage> {
    const record = await getCommercialPackageById(id);
    if (!record) {
      throw SharePointServiceError.notFound("CommercialPackage", id);
    }
    return record;
  }

  async create(input: CreateCommercialPackageInput): Promise<CommercialPackage> {
    try {
      return await createCommercialPackageRecord(input);
    } catch (error) {
      throw SharePointServiceError.validation(
        error instanceof Error
          ? error.message
          : "Could not create commercial package",
      );
    }
  }

  async update(
    id: string | number,
    patch: UpdateCommercialPackageInput,
  ): Promise<CommercialPackage> {
    try {
      return await updateCommercialPackageRecord(String(id), patch);
    } catch {
      throw SharePointServiceError.notFound("CommercialPackage", id);
    }
  }

  async delete(): Promise<void> {
    throw SharePointServiceError.validation(
      "Delete commercial package is not enabled in local transport",
    );
  }
}
