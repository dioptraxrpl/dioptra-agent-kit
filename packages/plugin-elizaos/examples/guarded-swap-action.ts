// Sketch of a swap action that refuses risky tokens. Replace doSwap with your own XRPL code.
import type { Action, ActionResult, HandlerCallback, IAgentRuntime, Memory } from "@elizaos/core";
import { extractToken } from "@dioptraxrpl/core";
import { formatCheck, guardTrade } from "@dioptraxrpl/plugin-dioptra";

declare function doSwap(runtime: IAgentRuntime, currency: string, issuer: string): Promise<string>;

export const guardedSwap: Action = {
  name: "SWAP_XRPL_TOKEN",
  description: "Swap XRP into an XRPL token, after a Dioptra risk check.",
  validate: async (_rt: IAgentRuntime, m: Memory) => extractToken(String(m.content?.text ?? "")) != null,
  handler: async (runtime: IAgentRuntime, message: Memory, _s, _o, callback?: HandlerCallback): Promise<ActionResult> => {
    const tok = extractToken(String(message.content?.text ?? ""))!;
    const check = await guardTrade(runtime, tok.currency, tok.issuer);
    if (check.decision === "block") {
      const text = formatCheck(check, tok.currency);
      await callback?.({ text });
      return { success: false, text };
    }
    const tx = await doSwap(runtime, tok.currency, tok.issuer);
    const text = (check.decision === "warn" ? formatCheck(check, tok.currency) + "\n" : "") + "Swap submitted: " + tx;
    await callback?.({ text });
    return { success: true, text };
  },
};
