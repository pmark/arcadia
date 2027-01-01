/** The host decides which turns may receive write verbs, before any agent sees them. */
export function conversationIntent(text: string): "request" | "question" | "idea" | "unclear" | "correction" | "suggestion" {
  const words = text.trim().replace(/[’]/g, "'");
  const command = words.replace(/^(?:(?:hey|hi|hello|okay|ok|um|uh|yes|yeah|sure|urgent)[,: ]+|@\S+[, ]+|(?:please|go ahead and|can you|can we|could you|would you|will you|i need you to|i want you to|i(?:'d| would) like you to|let's|let us)\s+|(?:(?:two|three|four|a few) things:\s*)?1[.)]\s+)+/i, "");
  const tentative = /^(?:maybe|might|someday|one day|just an idea|what if|how about|(?:i )?wonder(?:ing)? if|(?:(?:i was|i am|i'm)\s+)?thinking (?:about|out loud))\b/i;
  const hedge = /\b(?:maybe|perhaps|would be (?:nice|useful|helpful)|could help)\b/i;
  if (/^(?:don't|do not|no action)\b/i.test(command)) {
    const laterClauses = command.split(/(?<=[.!?])\s+/).slice(1);
    return laterClauses.some((clause) => tentative.test(clause) || hedge.test(clause)) ? "idea" : "correction";
  }
  if (tentative.test(command) || /\bsomeday(?=[,.!?]|$)/i.test(command) || /\bor (?:maybe|perhaps)\b[^.!?]*\?$/i.test(command)) return "idea";
  const information = /^(?:how|why|what|when|where|who|which|is|are|does|do (?:we|you)|did|has|have|should|explain|can i|could i|would (?:it|we)|(?:tell|show|remind) me (?:how|why|what|when|where|who|which|about))\b/i;
  const imperative = /^(?:add|answer|apply|approve|assign|build|capture|change|check|clean|close|commit|compare|correct|create|cut|delete|deploy|design|disable|do|draft|enable|export|file|find|fix|give|implement|investigate|keep|launch|look into|make|merge|move|open|pause|pick|plan|prepare|promote|publish|put|queue|record|redo|refactor|release|remember|remind|remove|rename|replace|restart|resume|retry|review|roll|run|save|schedule|send|set|ship|shorten|simplify|skip|start|stop|switch|take|tell|test|try|turn|undo|update|use|verify|write)\b:?\s+\S/i;
  const proposal = /^could we\s+(.+)/i.exec(command)?.[1];
  if (proposal) return imperative.test(proposal) && !information.test(proposal) && !/^check (?:if|whether)\b/i.test(proposal) ? "suggestion" : "question";
  const politeFollowUp = /[.!?]\s+(?:please|can you|can we|could you|would you)\s+([^.!?]+)[.!?]?$/i.exec(words)?.[1];
  const afterQuestion = information.test(command) ? /\?\s+([^.!?]+)[.!?]?$/i.exec(words)?.[1] : undefined;
  const followUp = politeFollowUp ?? afterQuestion;
  if (followUp && imperative.test(followUp) && !information.test(followUp)) return "request";
  if (information.test(command)) return "question";
  if (imperative.test(command)) return "request";
  if (/^(?:every\s+\w+|daily|weekly|monthly|weekdays)[, ]/i.test(words)) return "request";
  if (words.endsWith("?") || (politeFollowUp && information.test(politeFollowUp)) || /^(?:hi|hello|thanks|thank you|tldr|catch me up|sounds good)\b/i.test(command) || /^(?:ok(?:ay)?|yes|yep|sure|lol|brb|got it)[.!]?$/i.test(words)) return "question";
  if (hedge.test(command)) return "idea";
  return "unclear";
}

export const confirmsIdea = (text: string): boolean => /^(?:yes[,. ]+)?(?:(?:please|can you|could you|would you)\s+)?(?:go ahead(?: and (?:start|do|build) (?:it|that|this))?|(?:start|do|build) (?:it|that|this)(?: idea)?)(?:\s+please)?[.!?]?$/i.test(text.trim());

export function acceptedWorkOffer(answer: string, reply: string): string | null {
  if (!/^(?:yes|yeah|yep|sure|okay|ok|go ahead|sounds good)(?:,? please)?[.!]?$/i.test(answer.trim())) return null;
  const offer = /(?:^|[.!]\s+)(?:want me to|should i|shall i|would you like me to)\s+((?:start|fix|build|add|change|design|find|implement|investigate|review|test|update|write)\b[^?]+)\?\s*$/i.exec(reply.trim());
  return offer && conversationIntent(offer[1]) === "request" ? offer[1] : null;
}

export const ideaTitle = (text: string): string => text.trim().replace(/\s+/g, " ").slice(0, 80) || "Saved idea";
