#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { loadConfig, resolveAccount } from "./config.js";
import { getGmailClient, isAccountAuthorized } from "./auth.js";
import * as gmail from "./gmail-client.js";

const server = new Server(
  { name: "gmail-multi", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

const TOOLS = [
  {
    name: "gmail_list_accounts",
    description:
      "List all configured Gmail accounts with their alias, email, and authorization status.",
    inputSchema: {
      type: "object" as const,
      properties: {},
    },
  },
  {
    name: "gmail_get_profile",
    description:
      "Get profile info for a Gmail account (email, total messages, total threads).",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: {
          type: "string",
          description: "Account alias (e.g., 'emberlabs', 'cvapors'). Uses default if omitted.",
        },
      },
    },
  },
  {
    name: "gmail_search",
    description:
      "Search messages using Gmail query syntax. Returns message summaries with IDs for further operations.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: {
          type: "string",
          description: "Account alias. Uses default if omitted.",
        },
        query: {
          type: "string",
          description:
            "Gmail search query (e.g., 'is:unread', 'from:amazon subject:order', 'newer_than:7d is:inbox').",
        },
        maxResults: {
          type: "number",
          description: "Max results to return (default 20, max 500).",
        },
        pageToken: {
          type: "string",
          description: "Page token for pagination.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "gmail_read_message",
    description:
      "Read a single email message by ID. Returns full content including body.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: {
          type: "string",
          description: "Account alias.",
        },
        messageId: {
          type: "string",
          description: "Gmail message ID.",
        },
      },
      required: ["messageId"],
    },
  },
  {
    name: "gmail_read_thread",
    description: "Read an entire email thread by thread ID.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: {
          type: "string",
          description: "Account alias.",
        },
        threadId: {
          type: "string",
          description: "Gmail thread ID.",
        },
      },
      required: ["threadId"],
    },
  },
  {
    name: "gmail_send",
    description: "Compose and send a new email.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: {
          type: "string",
          description: "Account alias to send from.",
        },
        to: { type: "string", description: "Recipient email address(es)." },
        subject: { type: "string", description: "Email subject." },
        body: { type: "string", description: "Email body content." },
        cc: { type: "string", description: "CC recipients." },
        bcc: { type: "string", description: "BCC recipients." },
        isHtml: {
          type: "boolean",
          description: "If true, body is treated as HTML.",
        },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "gmail_reply",
    description:
      "Reply to an existing email message. Maintains the thread and proper reply headers.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: {
          type: "string",
          description: "Account alias.",
        },
        messageId: {
          type: "string",
          description: "ID of the message to reply to.",
        },
        body: { type: "string", description: "Reply body content." },
        isHtml: { type: "boolean", description: "If true, body is HTML." },
        replyAll: {
          type: "boolean",
          description: "If true, reply to all recipients.",
        },
      },
      required: ["messageId", "body"],
    },
  },
  {
    name: "gmail_archive",
    description:
      "Archive messages (remove from inbox). Accepts an array of message IDs.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: { type: "string", description: "Account alias." },
        messageIds: {
          type: "array",
          items: { type: "string" },
          description: "Array of message IDs to archive.",
        },
      },
      required: ["messageIds"],
    },
  },
  {
    name: "gmail_trash",
    description: "Move messages to trash. Accepts an array of message IDs.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: { type: "string", description: "Account alias." },
        messageIds: {
          type: "array",
          items: { type: "string" },
          description: "Array of message IDs to trash.",
        },
      },
      required: ["messageIds"],
    },
  },
  {
    name: "gmail_delete",
    description:
      "PERMANENTLY delete messages. This cannot be undone. Requires confirm=true.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: { type: "string", description: "Account alias." },
        messageIds: {
          type: "array",
          items: { type: "string" },
          description: "Array of message IDs to permanently delete.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to proceed with permanent deletion.",
        },
      },
      required: ["messageIds", "confirm"],
    },
  },
  {
    name: "gmail_label",
    description: "Add or remove labels on messages.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: { type: "string", description: "Account alias." },
        messageIds: {
          type: "array",
          items: { type: "string" },
          description: "Array of message IDs.",
        },
        addLabels: {
          type: "array",
          items: { type: "string" },
          description: "Label IDs to add.",
        },
        removeLabels: {
          type: "array",
          items: { type: "string" },
          description: "Label IDs to remove.",
        },
      },
      required: ["messageIds"],
    },
  },
  {
    name: "gmail_mark_read",
    description: "Mark messages as read.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: { type: "string", description: "Account alias." },
        messageIds: {
          type: "array",
          items: { type: "string" },
          description: "Array of message IDs to mark as read.",
        },
      },
      required: ["messageIds"],
    },
  },
  {
    name: "gmail_mark_unread",
    description: "Mark messages as unread.",
    inputSchema: {
      type: "object" as const,
      properties: {
        account: { type: "string", description: "Account alias." },
        messageIds: {
          type: "array",
          items: { type: "string" },
          description: "Array of message IDs to mark as unread.",
        },
      },
      required: ["messageIds"],
    },
  },
];

// Tool handlers
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const a = (args || {}) as Record<string, unknown>;

  try {
    switch (name) {
      case "gmail_list_accounts": {
        const config = loadConfig();
        const accounts = Object.entries(config.accounts).map(
          ([alias, acc]) => ({
            alias,
            email: acc.email,
            authorized: isAccountAuthorized(alias),
            isDefault: alias === config.defaultAccount,
          })
        );
        return { content: [{ type: "text", text: JSON.stringify(accounts, null, 2) }] };
      }

      case "gmail_get_profile": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const profile = await gmail.getProfile(client);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ account: alias, ...profile }, null, 2),
            },
          ],
        };
      }

      case "gmail_search": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const result = await gmail.search(
          client,
          a.query as string,
          Math.min((a.maxResults as number) || 20, 500),
          a.pageToken as string | undefined
        );
        return {
          content: [
            {
              type: "text",
              text: `Found ${result.messages.length} messages in ${alias}:\n${JSON.stringify(result, null, 2)}`,
            },
          ],
        };
      }

      case "gmail_read_message": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const msg = await gmail.readMessage(client, a.messageId as string);
        return { content: [{ type: "text", text: JSON.stringify(msg, null, 2) }] };
      }

      case "gmail_read_thread": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const msgs = await gmail.readThread(client, a.threadId as string);
        return { content: [{ type: "text", text: JSON.stringify(msgs, null, 2) }] };
      }

      case "gmail_send": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const id = await gmail.sendMessage(
          client,
          a.to as string,
          a.subject as string,
          a.body as string,
          a.cc as string | undefined,
          a.bcc as string | undefined,
          (a.isHtml as boolean) || false
        );
        return {
          content: [
            { type: "text", text: `Email sent from ${alias}. Message ID: ${id}` },
          ],
        };
      }

      case "gmail_reply": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const id = await gmail.replyToMessage(
          client,
          a.messageId as string,
          a.body as string,
          (a.isHtml as boolean) || false,
          (a.replyAll as boolean) || false
        );
        return {
          content: [
            { type: "text", text: `Reply sent from ${alias}. Message ID: ${id}` },
          ],
        };
      }

      case "gmail_archive": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const ids = a.messageIds as string[];
        const count = await gmail.archiveMessages(client, ids);
        return {
          content: [
            { type: "text", text: `Archived ${count} messages in ${alias}.` },
          ],
        };
      }

      case "gmail_trash": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const ids = a.messageIds as string[];
        const count = await gmail.trashMessages(client, ids);
        return {
          content: [
            { type: "text", text: `Trashed ${count} messages in ${alias}.` },
          ],
        };
      }

      case "gmail_delete": {
        if (a.confirm !== true) {
          return {
            content: [
              {
                type: "text",
                text: "Permanent delete requires confirm=true. This cannot be undone.",
              },
            ],
          };
        }
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const ids = a.messageIds as string[];
        const count = await gmail.deleteMessages(client, ids);
        return {
          content: [
            {
              type: "text",
              text: `Permanently deleted ${count} messages in ${alias}. This cannot be undone.`,
            },
          ],
        };
      }

      case "gmail_label": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const count = await gmail.modifyLabels(
          client,
          a.messageIds as string[],
          a.addLabels as string[] | undefined,
          a.removeLabels as string[] | undefined
        );
        return {
          content: [
            { type: "text", text: `Modified labels on ${count} messages in ${alias}.` },
          ],
        };
      }

      case "gmail_mark_read": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const count = await gmail.markRead(client, a.messageIds as string[]);
        return {
          content: [
            { type: "text", text: `Marked ${count} messages as read in ${alias}.` },
          ],
        };
      }

      case "gmail_mark_unread": {
        const { alias } = resolveAccount(a.account as string | undefined);
        const client = await getGmailClient(alias);
        const count = await gmail.markUnread(client, a.messageIds as string[]);
        return {
          content: [
            { type: "text", text: `Marked ${count} messages as unread in ${alias}.` },
          ],
        };
      }

      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: "text", text: `Error: ${msg}` }],
      isError: true,
    };
  }
});

// Start server
const transport = new StdioServerTransport();
await server.connect(transport);
