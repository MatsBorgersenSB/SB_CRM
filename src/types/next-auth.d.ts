import type { UserRole } from "@/types/auth";

declare module "next-auth" {
  interface User {
    id?: string;
    role?: UserRole;
  }

  interface Session {
    user: {
      id?: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      role?: UserRole;
    };
    userNumericId?: number;
    azureAccessToken?: string;
    azureTenantId?: string;
    azureOid?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    userId?: string;
    userNumericId?: number;
    azureAccessToken?: string;
    azureIdToken?: string;
    azureAccessTokenExpiresAt?: number;
    azureTenantId?: string;
    azureOid?: string;
    accessRole?: UserRole;
  }
}
