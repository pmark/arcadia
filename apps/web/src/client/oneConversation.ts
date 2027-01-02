/**
 * The one conversation (docs/design/one-conversation): every Project's
 * messages read together in time order. Each message stays stored with its
 * own Project, so a Project's room, its links and its history are unchanged;
 * this only reads them side by side.
 */
import type { ConversationMessage, OperatorSource } from "../contract/operator.ts";
import type { MessageMoved } from "../contract/messageMove.ts";

export interface FeedItem {
  slug: string;
  message: ConversationMessage;
}

/** Every Project's messages as one list, oldest first; a message listed twice (an amended copy) counts once, under its own Project. */
export function oneConversation(byProject: Record<string, ConversationMessage[] | null | undefined>): FeedItem[] {
  const seen = new Set<string>();
  const out: FeedItem[] = [];
  for (const [slug, messages] of Object.entries(byProject)) {
    for (const message of messages ?? []) {
      const id = `${slug}\u0000${message.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ slug, message });
    }
  }
  return out.sort((a, b) => a.message.at.localeCompare(b.message.at) || a.slug.localeCompare(b.slug));
}

export interface MovedAcross extends MessageMoved {
  undo: () => Promise<void>;
}

/** Moves the operator's message (and its reply) to another Project; its undo puts them back in the thread they left. */
export async function moveAcross(source: OperatorSource, slug: string, messageId: string, to: string): Promise<MovedAcross> {
  if (!source.moveMessage) throw new Error("This host can't move messages between Projects yet.");
  const moved = await source.moveMessage(slug, messageId, { to });
  return {
    ...moved,
    undo: async () => {
      await source.moveMessage!(moved.project, messageId, { to: moved.from.project, key: moved.from.key });
    }
  };
}
