import { useState } from "react";
import { useI18n } from "../i18n/i18n";

/** The AI apps the guide has a tab for. OpenCode stands for every provider it reaches (OpenRouter, OpenAI…). */
export const GUIDE_APPS = ["claude", "claudeCode", "chatgpt", "geminiCli", "opencode", "other"] as const;
export type GuideApp = (typeof GUIDE_APPS)[number];

/** Shown where a token goes when none was just created; tokens always start with `msl_pat_`. */
export const TOKEN_PLACEHOLDER = "msl_pat_…";

/**
 * Purpose: the setup an AI app needs to reach this instance's MCP endpoint, ready to copy.
 * Claude and ChatGPT sign in by themselves (OAuth), so they need only the address; the others send a personal
 * access token as a Bearer header.
 * Inputs: the app, the instance's `/mcp` address, and the token just created (else a placeholder is shown).
 */
export function guideSetup(app: GuideApp, mcpUrl: string, token: string | null): string {
  const bearer = `Bearer ${token ?? TOKEN_PLACEHOLDER}`;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  switch (app) {
    case "claude":
    case "chatgpt":
      return mcpUrl;
    case "claudeCode":
      return `claude mcp add --transport http mobsimlab ${mcpUrl} --header "Authorization: ${bearer}"`;
    case "geminiCli":
      return json({ mcpServers: { mobsimlab: { httpUrl: mcpUrl, headers: { Authorization: bearer } } } });
    case "opencode":
      return json({
        $schema: "https://opencode.ai/config.json",
        mcp: { mobsimlab: { type: "remote", url: mcpUrl, oauth: false, headers: { Authorization: bearer } } },
      });
    case "other":
      return `${mcpUrl}\nAuthorization: ${bearer}`;
  }
}

/**
 * The Connect section of the Create token window: one tab per AI app, each with that app's setup ready to copy.
 * Inputs: the instance's `/mcp` address and the token just created, if any.
 */
export function ConnectGuide({ mcpUrl, token }: { mcpUrl: string; token: string | null }) {
  const { t } = useI18n();
  const [app, setApp] = useState<GuideApp>("claude");
  const [copied, setCopied] = useState(false);
  const setup = guideSetup(app, mcpUrl, token);
  return (
    <section aria-label={t("agents.connect")}>
      <h3 className="caps mb-2">{t("agents.connectTitle")}</h3>
      <p className="mb-2 text-slate-600">{t("agents.connectHelp")}</p>
      <div className="seg mb-2 flex-wrap" role="tablist" aria-label={t("agents.connectTitle")}>
        {GUIDE_APPS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={app === id}
            className="flex-none"
            onClick={() => {
              setApp(id);
              setCopied(false);
            }}
          >
            {t(`agents.guide.${id}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={t(`agents.guide.${app}`)}>
        <p className="mb-2">{t(`agents.guide.${app}.help`)}</p>
        <pre
          dir="ltr"
          className="mb-2 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 whitespace-pre-wrap break-all select-all"
          data-testid="connect-guide-setup"
        >
          {setup}
        </pre>
        <button
          type="button"
          className="btn"
          onClick={() => {
            // Without clipboard access (plain http, or permission refused) the setup stays selectable.
            navigator.clipboard?.writeText(setup).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          {t("agents.guide.copy")}
        </button>{" "}
        <span role="status">{copied && t("share.copied")}</span>
      </div>
    </section>
  );
}
