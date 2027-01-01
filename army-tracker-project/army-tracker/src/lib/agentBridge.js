// Offers the agent tools (lib/agentApi.js) to AI agents, only while the
// owner has agent access switched on. Two ways in:
//
//   • WebMCP — browsers with a built-in agent (Chrome/Edge origin trial,
//     Opera, Brave Leo, ChatGPT Desktop…) discover tools a page registers.
//     The current spec uses window.toolManager.registerTool; earlier
//     Chrome builds used navigator.modelContext.registerTool. Both are
//     supported, whichever the browser has.
//   • window.armyTracker.agent — for agents that drive the page directly
//     (browser-automation agents running JavaScript in the tab):
//       armyTracker.agent.tools              -> [{ name, description, inputSchema, readOnly }]
//       await armyTracker.agent.call(name, input)
//                                            -> { ok: true, result } | { ok: false, error, code }
//
// Every call goes through callAgentTool, which re-reads the owner's grant
// each time, so turning access off or unticking an army takes effect at
// once even for an agent that already has the tool list.

import { AGENT_TOOLS, callAgentTool } from "./agentApi.js";

function publicTool(t) {
  return { name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, readOnly: t.effect === "none" };
}

async function safeCall(name, input, getData) {
  try {
    return { ok: true, result: await callAgentTool(name, input, getData) };
  } catch (err) {
    return { ok: false, error: err?.message || String(err), code: err?.code || "error" };
  }
}

// Registers the tools. Returns a function that unregisters them all.
export function startAgentBridge(getData) {
  const controller = new AbortController();
  const { signal } = controller;
  const cleanups = [];
  const w = typeof window !== "undefined" ? window : null;
  if (!w) return () => {};

  // Plain JS entry point.
  const api = {
    version: 1,
    tools: AGENT_TOOLS.map(publicTool),
    call: (name, input) => safeCall(name, input, getData),
  };
  w.armyTracker = { ...(w.armyTracker || {}), agent: api };
  cleanups.push(() => { if (w.armyTracker?.agent === api) delete w.armyTracker.agent; });

  // WebMCP, current spec.
  const toolManager = w.toolManager;
  if (toolManager && typeof toolManager.registerTool === "function") {
    for (const t of AGENT_TOOLS) {
      Promise.resolve(toolManager.registerTool({
        name: t.name,
        naturalLanguageProperties: {
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          outputSchema: {},
          annotations: { effectHint: t.effect, outputTrustHint: "trusted", audienceHint: "user" },
        },
        async execute(input) {
          return callAgentTool(t.name, input, getData);
        },
        signal,
      })).catch((err) => { if (!signal.aborted) console.warn(`WebMCP: couldn't register ${t.name}`, err); });
    }
  }

  // WebMCP, earlier Chrome shape (navigator.modelContext). Tools there
  // answer in MCP's content format.
  const modelContext = typeof navigator !== "undefined" ? navigator.modelContext : null;
  if (!toolManager && modelContext && typeof modelContext.registerTool === "function") {
    for (const t of AGENT_TOOLS) {
      try {
        const reg = modelContext.registerTool({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: t.effect === "none" },
          async execute(input) {
            const res = await safeCall(t.name, input, getData);
            return res.ok
              ? { content: [{ type: "text", text: JSON.stringify(res.result) }] }
              : { content: [{ type: "text", text: res.error }], isError: true };
          },
        }, { signal });
        if (reg && typeof reg.unregister === "function") cleanups.push(() => reg.unregister());
        else if (typeof modelContext.unregisterTool === "function") cleanups.push(() => modelContext.unregisterTool(t.name));
      } catch (err) {
        console.warn(`WebMCP: couldn't register ${t.name}`, err);
      }
    }
  }

  return () => {
    controller.abort();
    for (const fn of cleanups) { try { fn(); } catch { /* already gone */ } }
  };
}
