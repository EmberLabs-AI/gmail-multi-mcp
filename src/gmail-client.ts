import type { gmail_v1 } from "googleapis";

const MAX_BODY_LENGTH = 50000;

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8");
}

function extractBody(payload: gmail_v1.Schema$MessagePart): string {
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  if (payload.parts) {
    // Prefer text/plain, fall back to text/html
    const textPart = payload.parts.find((p) => p.mimeType === "text/plain");
    if (textPart?.body?.data) {
      return decodeBase64Url(textPart.body.data);
    }

    const htmlPart = payload.parts.find((p) => p.mimeType === "text/html");
    if (htmlPart?.body?.data) {
      const html = decodeBase64Url(htmlPart.body.data);
      return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }

    // Recurse into nested multipart
    for (const part of payload.parts) {
      const body = extractBody(part);
      if (body) return body;
    }
  }

  return "";
}

function getHeader(
  headers: gmail_v1.Schema$MessagePartHeader[] | undefined,
  name: string
): string {
  return headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || "";
}

interface MessageSummary {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  labels: string[];
  body?: string;
}

function formatMessage(
  msg: gmail_v1.Schema$Message,
  includeBody: boolean
): MessageSummary {
  const headers = msg.payload?.headers;
  const result: MessageSummary = {
    id: msg.id || "",
    threadId: msg.threadId || "",
    from: getHeader(headers, "From"),
    to: getHeader(headers, "To"),
    subject: getHeader(headers, "Subject"),
    date: getHeader(headers, "Date"),
    snippet: msg.snippet || "",
    labels: msg.labelIds || [],
  };

  if (includeBody && msg.payload) {
    let body = extractBody(msg.payload);
    if (body.length > MAX_BODY_LENGTH) {
      body = body.substring(0, MAX_BODY_LENGTH) + "\n...[truncated]";
    }
    result.body = body;
  }

  return result;
}

export async function search(
  gmail: gmail_v1.Gmail,
  query: string,
  maxResults: number = 20,
  pageToken?: string,
  includeSpamTrash: boolean = false
): Promise<{ messages: MessageSummary[]; nextPageToken?: string }> {
  const list = await gmail.users.messages.list({
    userId: "me",
    q: query,
    maxResults,
    pageToken,
    includeSpamTrash,
  });

  if (!list.data.messages || list.data.messages.length === 0) {
    return { messages: [] };
  }

  const messages: MessageSummary[] = [];
  for (const m of list.data.messages) {
    const full = await gmail.users.messages.get({
      userId: "me",
      id: m.id!,
      format: "metadata",
      metadataHeaders: ["From", "To", "Subject", "Date"],
    });
    messages.push(formatMessage(full.data, false));
  }

  return {
    messages,
    nextPageToken: list.data.nextPageToken || undefined,
  };
}

export async function readMessage(
  gmail: gmail_v1.Gmail,
  messageId: string,
  format: "full" | "metadata" | "minimal" = "full"
): Promise<MessageSummary> {
  const msg = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format,
  });
  return formatMessage(msg.data, format === "full");
}

export async function readThread(
  gmail: gmail_v1.Gmail,
  threadId: string
): Promise<MessageSummary[]> {
  const thread = await gmail.users.threads.get({
    userId: "me",
    id: threadId,
    format: "full",
  });

  return (thread.data.messages || []).map((m) => formatMessage(m, true));
}

export async function sendMessage(
  gmail: gmail_v1.Gmail,
  to: string,
  subject: string,
  body: string,
  cc?: string,
  bcc?: string,
  isHtml: boolean = false
): Promise<string> {
  const contentType = isHtml ? "text/html" : "text/plain";
  const lines = [
    `To: ${to}`,
    cc ? `Cc: ${cc}` : "",
    bcc ? `Bcc: ${bcc}` : "",
    `Subject: ${subject}`,
    `Content-Type: ${contentType}; charset=utf-8`,
    "",
    body,
  ]
    .filter(Boolean)
    .join("\r\n");

  const encoded = Buffer.from(lines)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const res = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw: encoded },
  });

  return res.data.id || "";
}

export async function replyToMessage(
  gmail: gmail_v1.Gmail,
  messageId: string,
  body: string,
  isHtml: boolean = false,
  replyAll: boolean = false
): Promise<string> {
  const original = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format: "metadata",
    metadataHeaders: ["From", "To", "Cc", "Subject", "Message-ID"],
  });

  const headers = original.data.payload?.headers;
  const from = getHeader(headers, "From");
  const origTo = getHeader(headers, "To");
  const origCc = getHeader(headers, "Cc");
  const subject = getHeader(headers, "Subject");
  const messageIdHeader = getHeader(headers, "Message-ID");

  let to = from;
  let cc = "";
  if (replyAll) {
    const allRecipients = [origTo, origCc].filter(Boolean).join(", ");
    cc = allRecipients;
  }

  const reSubject = subject.startsWith("Re:") ? subject : `Re: ${subject}`;
  const contentType = isHtml ? "text/html" : "text/plain";

  const lines = [
    `To: ${to}`,
    cc ? `Cc: ${cc}` : "",
    `Subject: ${reSubject}`,
    `In-Reply-To: ${messageIdHeader}`,
    `References: ${messageIdHeader}`,
    `Content-Type: ${contentType}; charset=utf-8`,
    "",
    body,
  ]
    .filter(Boolean)
    .join("\r\n");

  const encoded = Buffer.from(lines)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const res = await gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw: encoded,
      threadId: original.data.threadId || undefined,
    },
  });

  return res.data.id || "";
}

export async function archiveMessages(
  gmail: gmail_v1.Gmail,
  messageIds: string[]
): Promise<number> {
  if (messageIds.length === 0) return 0;

  await gmail.users.messages.batchModify({
    userId: "me",
    requestBody: {
      ids: messageIds,
      removeLabelIds: ["INBOX"],
    },
  });

  return messageIds.length;
}

export async function trashMessages(
  gmail: gmail_v1.Gmail,
  messageIds: string[]
): Promise<number> {
  let count = 0;
  for (const id of messageIds) {
    await gmail.users.messages.trash({ userId: "me", id });
    count++;
  }
  return count;
}

export async function deleteMessages(
  gmail: gmail_v1.Gmail,
  messageIds: string[]
): Promise<number> {
  let count = 0;
  for (const id of messageIds) {
    await gmail.users.messages.delete({ userId: "me", id });
    count++;
  }
  return count;
}

export async function modifyLabels(
  gmail: gmail_v1.Gmail,
  messageIds: string[],
  addLabels?: string[],
  removeLabels?: string[]
): Promise<number> {
  if (messageIds.length === 0) return 0;

  await gmail.users.messages.batchModify({
    userId: "me",
    requestBody: {
      ids: messageIds,
      addLabelIds: addLabels || [],
      removeLabelIds: removeLabels || [],
    },
  });

  return messageIds.length;
}

export async function markRead(
  gmail: gmail_v1.Gmail,
  messageIds: string[]
): Promise<number> {
  return modifyLabels(gmail, messageIds, [], ["UNREAD"]);
}

export async function markUnread(
  gmail: gmail_v1.Gmail,
  messageIds: string[]
): Promise<number> {
  return modifyLabels(gmail, messageIds, ["UNREAD"], []);
}

export async function getProfile(
  gmail: gmail_v1.Gmail
): Promise<{ email: string; messagesTotal: number; threadsTotal: number }> {
  const profile = await gmail.users.getProfile({ userId: "me" });
  return {
    email: profile.data.emailAddress || "",
    messagesTotal: profile.data.messagesTotal || 0,
    threadsTotal: profile.data.threadsTotal || 0,
  };
}
