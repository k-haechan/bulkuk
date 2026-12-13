import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BOT_ACTIONS,
  BOT_ACTION_DEFINITIONS,
  BOT_QUERY_DEFAULT_LIMIT,
  BOT_QUERY_MAX_KEYWORD_LENGTH,
  BOT_QUERY_MAX_LIMIT,
  BOT_QUERY_MAX_RANGE_DAYS,
} from "./actions";
import { BOT_SCOPES, BOT_TOKEN_ENV } from "./auth";

/**
 * Keeps the three bot persona documents and the connection manifest
 * (`docs/bots/bot-query-tools.json`) in step with the server allowlist.
 * A bot is configured by pasting from those documents, so a drift here would
 * connect a bot to an action the server rejects — or document one it must not use.
 */

interface ManifestAction {
  action: string;
  view: string;
  params: string[];
  default_window_days: { back: number; ahead: number } | null;
  columns: string[];
  untrusted_text_fields: string[];
}

interface ManifestBot {
  persona: string;
  display_name: string;
  channel: string;
  scope: string;
  token_env: string;
  actions: ManifestAction[];
}

interface Manifest {
  endpoint: {
    method: string;
    path: string;
    token_header: string;
    max_body_bytes: number;
  };
  limits: Record<string, number>;
  bots: ManifestBot[];
}

const BOTS_DIR = resolve(import.meta.dirname, "../../../../docs/bots");
const readDoc = (name: string) => readFileSync(resolve(BOTS_DIR, name), "utf8");
const manifest = JSON.parse(readDoc("bot-query-tools.json")) as Manifest;

describe("bot-query connection manifest", () => {
  it("describes the endpoint and limits the server enforces", () => {
    expect(manifest.endpoint).toMatchObject({
      method: "POST",
      path: "/api/bot-query",
      token_header: "X-Bot-Query-Token",
      max_body_bytes: 4096,
    });
    expect(manifest.limits).toEqual({
      default_limit: BOT_QUERY_DEFAULT_LIMIT,
      max_limit: BOT_QUERY_MAX_LIMIT,
      max_range_days: BOT_QUERY_MAX_RANGE_DAYS,
      max_keyword_length: BOT_QUERY_MAX_KEYWORD_LENGTH,
      statement_timeout_seconds: 3,
    });
  });

  it("gives each of the three bots exactly its own scope, token name and actions", () => {
    expect(manifest.bots.map((bot) => bot.scope)).toEqual([...BOT_SCOPES]);

    for (const bot of manifest.bots) {
      const scope = bot.scope as (typeof BOT_SCOPES)[number];
      expect(bot.token_env).toBe(BOT_TOKEN_ENV[scope]);

      const expected = BOT_ACTIONS.filter(
        (action) => BOT_ACTION_DEFINITIONS[action].scope === scope,
      ).map((action) => {
        const definition = BOT_ACTION_DEFINITIONS[action];
        return {
          action,
          view: definition.view,
          params: [...definition.params],
          default_window_days: definition.defaultWindow,
          columns: [...definition.columns],
          untrusted_text_fields: [...definition.untrustedTextColumns],
        };
      });
      expect(bot.actions, bot.display_name).toEqual(expected);
    }

    expect(manifest.bots.flatMap((bot) => bot.actions.map((a) => a.action))).toEqual([
      ...BOT_ACTIONS,
    ]);
  });

  it("never returns store_id or a sensitive-looking column", () => {
    const columns = BOT_ACTIONS.flatMap((action) => [
      ...BOT_ACTION_DEFINITIONS[action].columns,
    ]);
    for (const column of columns) {
      expect(column).not.toMatch(
        /store_id|wage|salary|phone|bank|account|lat|lng|invite|auth_user|profile_id|screenshot_path|snapshot/,
      );
    }
  });
});

describe("bot persona documents", () => {
  for (const bot of manifest.bots) {
    const others = manifest.bots.filter((other) => other.scope !== bot.scope);

    it(`${bot.display_name} (${bot.persona}) names only its own token and actions`, () => {
      const doc = readDoc(bot.persona);
      expect(doc).toContain(bot.display_name);
      expect(doc).toContain(bot.channel);
      expect(doc).toContain("X-Bot-Query-Token");
      expect(doc).toContain(bot.token_env);
      for (const { action, view } of bot.actions) {
        expect(doc, action).toContain(action);
        expect(doc, view).toContain(view);
      }
      for (const other of others) {
        expect(doc, other.token_env).not.toContain(other.token_env);
        for (const { action } of other.actions) {
          expect(doc, action).not.toContain(action);
        }
      }
    });
  }

  it("contains no token value", () => {
    const docs = [
      "README.md",
      "bot-query-tools.json",
      ...manifest.bots.map((bot) => bot.persona),
    ].map(readDoc);
    for (const doc of docs) {
      // 토큰 이름 뒤에 값이 붙은 형태(=, :)가 없어야 한다.
      expect(doc).not.toMatch(/BOT_QUERY_TOKEN_[A-Z]+\s*[=:]\s*["']?[A-Za-z0-9_-]{16,}/);
    }
  });
});
