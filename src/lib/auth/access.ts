import { aiConfig } from "@/lib/env";

/**
 * During the gateway beta, AI access needs an invitation stored in the
 * account's app_metadata. Users cannot edit app_metadata: only the invite
 * script, which holds the Supabase secret key, can set it.
 */
export function canUseAi(viewer: { kind: "supabase" | "demo"; invited: boolean }): boolean {
  if (aiConfig().kind !== "gateway") return true;
  return viewer.kind === "demo" || viewer.invited;
}

export const NOT_INVITED_MESSAGE = "Wize est en bêta fermée : ce compte n'a pas encore d'invitation.";
