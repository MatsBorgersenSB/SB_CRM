import type { Session } from "next-auth";
import { authUserToAccountOwner } from "@/lib/company-owner";
import type { AuthUser, UserRole } from "@/types/auth";
import { isUserRole } from "@/types/auth";

export const GUEST_USER: AuthUser = {
  id: 0,
  displayName: "Guest",
  role: "engineer",
};

/**
 * Single mapping from an Auth.js session to the app user. Used on the server
 * (so the first paint already knows who is signed in) and on the client.
 */
export function sessionToAuthUser(
  session: Session | null | undefined,
  current?: AuthUser,
): AuthUser {
  if (!session?.user) return GUEST_USER;

  const sessionRole = session.user.role;
  const role: UserRole =
    sessionRole && isUserRole(sessionRole) ? sessionRole : "engineer";
  const displayName =
    session.user.name?.trim() || session.user.email?.trim() || "Microsoft 365 user";
  const email = session.user.email?.trim() || undefined;
  const numericId =
    typeof session.userNumericId === "number" && session.userNumericId > 0
      ? session.userNumericId
      : 0;
  const owner = authUserToAccountOwner({ id: numericId, displayName, email, role });

  return {
    id: owner.Id || numericId,
    displayName: owner.Title || displayName,
    email,
    image: session.user.image ?? null,
    role,
    companyId: role === "client_lead" ? (current?.companyId ?? "CO-1001") : undefined,
  };
}
