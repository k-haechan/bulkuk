export type UserRole = "OWNER" | "MANAGER" | "CREW";

export type PayType = "HOURLY" | "MONTHLY";

export interface ProfileIdentity {
  id: string;
  storeId: string;
  authUserId: string | null;
  name: string;
  role: UserRole;
  isActive: boolean;
}

export type AuthSessionState =
  | {
      status: "unauthenticated";
    }
  | {
      status: "unlinked";
      authUserId: string;
      email: string | null;
    }
  | {
      status: "inactive";
      authUserId: string;
      profile: ProfileIdentity;
    }
  | {
      status: "active";
      authUserId: string;
      profile: ProfileIdentity;
      storeName: string;
    }
  | {
      status: "error";
      authUserId: string;
      message: string;
    };

export type AuthRouteState =
  | { status: "unauthenticated" }
  | { status: "unlinked" }
  | { status: "inactive" }
  | { status: "active"; role: UserRole };
