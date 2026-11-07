import { getChatProvider } from "@/lib/ai";
import { canUseAi, NOT_INVITED_MESSAGE } from "@/lib/auth/access";
import { getViewer } from "@/lib/auth/viewer";
import { handleChatRequest } from "@/lib/chat-handler";
import { getRepository } from "@/lib/data";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  const viewer = await getViewer();
  if (viewer && !canUseAi(viewer)) return jsonError(403, "not_invited", NOT_INVITED_MESSAGE);
  return handleChatRequest(request, {
    getViewerId: async () => viewer?.id ?? null,
    getRepository: () => getRepository(viewer!),
    getProvider: (conversation) => getChatProvider(conversation, viewer!.id),
  });
}
