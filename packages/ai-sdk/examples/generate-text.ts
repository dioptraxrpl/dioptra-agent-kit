// OPENAI_API_KEY=... npx tsx examples/generate-text.ts
import { generateText, stepCountIs } from "ai";
import { openai } from "@ai-sdk/openai";
import { dioptraTools } from "@dioptraxrpl/ai-sdk";

const { text } = await generateText({
  model: openai("gpt-4.1-mini"),
  tools: dioptraTools({ check: { maxRiskIndex: 59 } }),
  stopWhen: stepCountIs(3),
  system: "Before recommending any XRPL token trade, call checkXrplTokenBeforeTrade. Refuse if it returns block.",
  prompt: "I want to buy $500 of RLUSD issued by rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De. Any red flags?",
});
console.log(text);
