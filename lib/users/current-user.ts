import { cache } from "react";
import {
  createSupabaseServerClient,
  createUserScopedSupabaseServerClient,
  getAccessTokenFromRequest,
  getSupabaseAuthUser,
  readPublicUserProfileForAuthIdentity,
} from "@/lib/supabase/server";
import { isDeniedKingUserStatus } from "@/lib/users/account-status";
import type { KingUser } from "@/types/user";
import type { User as SupabaseAuthUser } from "@supabase/supabase-js";
import { assertAuthAvailable, AuthAvailabilityError } from "@/lib/supabase/auth-rest";
import { AuthRejectionError, isConfirmedAuthRejection } from "@/lib/supabase/auth-rejection";

import { USER_SELECT } from "./user-select";

function readMetadataString(metadata: SupabaseAuthUser["user_metadata"], key: string) {
  const value = metadata[key];

  if (typeof value !== "string") {
    return null;
  }

  const trimmedValue = value.trim();
  return trimmedValue || null;
}

async function createMissingKingUser(
  authUser: SupabaseAuthUser,
  accessToken?: string | null,
) {
  const supabase = accessToken
    ? createUserScopedSupabaseServerClient(accessToken)
    : createSupabaseServerClient();

  if (!supabase) {
    return null;
  }

  const displayName =
    readMetadataString(authUser.user_metadata, "display_name") ??
    readMetadataString(authUser.user_metadata, "full_name") ??
    readMetadataString(authUser.user_metadata, "name") ??
    authUser.email ??
    null;

  const { data, error } = await supabase
    .from("users")
    .insert({
      auth_user_id: authUser.id,
      email: authUser.email ?? null,
      phone: authUser.phone_confirmed_at ? authUser.phone ?? null : null,
      first_name: readMetadataString(authUser.user_metadata, "first_name"),
      last_name: readMetadataString(authUser.user_metadata, "last_name"),
      display_name: displayName,
      avatar_url:
        readMetadataString(authUser.user_metadata, "avatar_url") ??
        readMetadataString(authUser.user_metadata, "picture"),
      status: "active",
    })
    .select(USER_SELECT)
    .maybeSingle<KingUser>();

  if (!error) {
    console.log("Created missing public.users record for auth user", {
      authUserId: authUser.id,
      kingUserId: data?.id,
    });
    return data;
  }

  if (error.code === "23505") {
    console.log("Missing public.users record was created concurrently", {
      authUserId: authUser.id,
    });
  } else {
    console.error("Unable to create missing public.users record", {
      authUserId: authUser.id,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    assertAuthAvailable(error, undefined, "Account profile creation");
  }

  const { data: existingUser, error: existingUserError } = await supabase
    .from("users")
    .select(USER_SELECT)
    .eq("auth_user_id", authUser.id)
    .maybeSingle<KingUser>();

  if (existingUserError) {
    console.error("Unable to reload public.users record after create failure", {
      authUserId: authUser.id,
      code: existingUserError.code,
      message: existingUserError.message,
      details: existingUserError.details,
      hint: existingUserError.hint,
    });
    throw new AuthAvailabilityError("Account profile");
  }

  return existingUser;
}

async function authIdentityWasFinalized(
  supabase: NonNullable<ReturnType<typeof createSupabaseServerClient>>,
  authUser: SupabaseAuthUser,
) {
  const { data, error } = await supabase.rpc("auth_identity_is_deleted", {
    p_auth_user_id: authUser.id,
  });

  if (error) {
    if (isConfirmedAuthRejection(error)) throw new AuthRejectionError(error.code === "PT403" ? 403 : 401);
    if (error.code !== "42883" && error.code !== "42P01") assertAuthAvailable(error, undefined, "Account status");
    if (error.code !== "42883" && error.code !== "42P01") {
      console.error("Unable to check deleted auth identity tombstone", {
        authUserId: authUser.id,
        code: error.code,
        details: error.details,
        hint: error.hint,
        message: error.message,
      });
    }

    return false;
  }

  return data === true;
}

export async function getKingUserForAuthUser(
  authUser: SupabaseAuthUser,
  accessToken?: string | null,
) {
  const supabase = accessToken
    ? createUserScopedSupabaseServerClient(accessToken)
    : createSupabaseServerClient();

  if (!supabase) {
    return null;
  }

  const { data, error } = await readPublicUserProfileForAuthIdentity(supabase, accessToken ?? "", authUser.id);

  if (error) {
    // The session may be revoked after identity validation but before this
    // profile read. Never turn that denial into503 or create a fallback user.
    if (isConfirmedAuthRejection(error)) throw new AuthRejectionError(error.code === "PT403" ? 403 : 401);
    console.error("Unable to load public.users record for auth user", {
      authUserId: authUser.id,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    throw new AuthAvailabilityError("Account profile");
  }

  if (!data && (await authIdentityWasFinalized(supabase, authUser))) {
    console.log("Deleted auth identity tombstone blocked public user fallback", {
      authUserId: authUser.id,
    });
    return null;
  }

  if (!data) {
    console.log("No public.users record found for auth user; creating fallback record", {
      authUserId: authUser.id,
    });
  }

  return data ?? createMissingKingUser(authUser, accessToken);
}

export const getCurrentKingUser = cache(loadCurrentKingUser);

async function loadCurrentKingUser() {
  const [authUser, accessToken] = await Promise.all([
    getSupabaseAuthUser(),
    getAccessTokenFromRequest(),
  ]);

  if (!authUser) {
    return null;
  }

  const user = await getKingUserForAuthUser(authUser, accessToken);

  if (!user || isDeniedKingUserStatus(user.status)) {
    return null;
  }

  return user;
}
