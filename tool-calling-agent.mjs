import OpenAI from "openai";
import puppeteer from "puppeteer";

// Browser Automation Agent using tool calling with gpt-4o-mini.
// - Accepts a natural language instruction from CLI args.
// - Uses planner tools (todo list) and browser tools (via Puppeteer).
// - Iterates until the model returns a final message (no tool calls).
//
// Usage:
//   1) export OPENAI_API_KEY=your_key
//   2) npm i openai puppeteer
//   3) node tool-calling-agent.mjs "Open https://news.ycombinator.com and fetch top 5 titles"
//
// Optional env:
//   HEADFUL=1  -> run a visible browser (non-headless)
//   SLOWMO=50  -> slow down actions (ms)

function pretty(obj) {
  try {
    return JSON.stringify(obj, null, 2);
  } catch (_) {
    return String(obj);
  }
}

function logHeading(title) {
  console.log("\n==== " + title + " ====");
}
function toolNames(arr) {
  try {
    return (arr || [])
      .map((t) => (t && t.function && t.function.name) || "<unnamed>")
      .join(", ");
  } catch {
    return "<unknown>";
  }
}

// Simple in-memory planner state
const planner = {
  todos: [],
};

// Puppeteer browser state (lazy-init)
const browserState = {
  browser: null,
  page: null,
};

async function ensureBrowser() {
  if (browserState.browser && browserState.page) return;
  const headless = process.env.HEADFUL ? false : true;
  const slowMo = process.env.SLOWMO ? parseInt(process.env.SLOWMO, 10) : 0;
  browserState.browser = await puppeteer.launch({ headless, slowMo });
  const page = await browserState.browser.newPage();
  browserState.page = page;
}

function assertPage() {
  if (!browserState.page) throw new Error("No page is open. Call browser_open first.");
  return browserState.page;
}

// Tool implementations
const toolRegistry = {
  // Planner tools
  async planner_set_todos({ items }) {
    if (!Array.isArray(items)) throw new Error("items must be an array of strings");
    planner.todos = items.map((s) => String(s));
    return { todos: planner.todos };
  },
  async planner_list_todos() {
    return { todos: planner.todos };
  },
  async planner_complete_todo({ index }) {
    const i = Number(index);
    if (!(i >= 0 && i < planner.todos.length)) throw new Error("index out of range");
    const [done] = planner.todos.splice(i, 1);
    return { done, remaining: planner.todos };
  },
  async planner_clear() {
    planner.todos = [];
    return { todos: planner.todos };
  },

  // Browser tools
  async browser_open({ url, wait_until = "domcontentloaded", user_agent }) {
    await ensureBrowser();
    const page = browserState.page;
    if (user_agent) await page.setUserAgent(user_agent);
    const resp = await page.goto(url, { waitUntil: wait_until, timeout: 30000 });
    const title = await page.title();
    const finalUrl = page.url();
    return { ok: true, status: resp?.status() ?? null, title, url: finalUrl };
  },

  async browser_set_viewport({ width = 1280, height = 800 }) {
    await ensureBrowser();
    await browserState.page.setViewport({ width, height });
    return { ok: true, viewport: { width, height } };
  },

  async browser_click({ selector }) {
    const page = assertPage();
    await page.waitForSelector(selector, { timeout: 15000 });
    await page.click(selector);
    return { ok: true };
  },

  async browser_type({ selector, text, delay = 20, clear = false }) {
    const page = assertPage();
    await page.waitForSelector(selector, { timeout: 15000 });
    if (clear) await page.click(selector, { clickCount: 3 });
    await page.type(selector, String(text), { delay });
    return { ok: true };
  },

  async browser_press({ key }) {
    const page = assertPage();
    await page.keyboard.press(key);
    return { ok: true };
  },

  async browser_wait_for_selector({ selector, timeout = 15000 }) {
    const page = assertPage();
    await page.waitForSelector(selector, { timeout });
    return { ok: true };
  },

  async browser_get_text({ selector, all = false, limit = 20 }) {
    const page = assertPage();
    await page.waitForSelector(selector, { timeout: 15000 });
    if (all) {
      const texts = await page.$$eval(
        selector,
        (els, lim) => Array.from(els).slice(0, lim).map((e) => e.innerText.trim()),
        Math.max(1, Math.min(100, limit))
      );
      return { texts };
    }
    const text = await page.$eval(selector, (e) => e.innerText.trim());
    return { text };
  },

  async browser_get_attr({ selector, name }) {
    const page = assertPage();
    await page.waitForSelector(selector, { timeout: 15000 });
    const value = await page.$eval(selector, (e, n) => e.getAttribute(n), name);
    return { value };
  },

  async browser_get_links({ selector = "a", limit = 50 }) {
    const page = assertPage();
    await page.waitForSelector(selector, { timeout: 15000 });
    const links = await page.$$eval(
      selector,
      (els, lim) =>
        Array.from(els)
          .slice(0, lim)
          .map((a) => ({ href: a.href, text: (a.innerText || "").trim() }))
          .filter((x) => x.href),
      Math.max(1, Math.min(200, limit))
    );
    return { links };
  },

  async browser_close() {
    if (browserState.browser) {
      await browserState.browser.close();
      browserState.browser = null;
      browserState.page = null;
    }
    return { ok: true };
  },
};

// Tool schemas
const tools = [
  {
    type: "function",
    function: {
      name: "planner_set_todos",
      description: "Replace the current todo list with these items.",
      parameters: {
        type: "object",
        properties: { items: { type: "array", items: { type: "string" } } },
        required: ["items"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "planner_list_todos",
      description: "List the current todo items.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "planner_complete_todo",
      description: "Mark a todo item as complete by index (0-based).",
      parameters: {
        type: "object",
        properties: { index: { type: "number" } },
        required: ["index"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "planner_clear",
      description: "Clear all todo items.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_open",
      description: "Open a page by URL (or navigate current page).",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string" },
          wait_until: { type: "string", enum: ["load", "domcontentloaded", "networkidle0", "networkidle2"] },
          user_agent: { type: "string" },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_set_viewport",
      description: "Set the viewport size.",
      parameters: {
        type: "object",
        properties: { width: { type: "number" }, height: { type: "number" } },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_click",
      description: "Click an element by CSS selector.",
      parameters: {
        type: "object",
        properties: { selector: { type: "string" } },
        required: ["selector"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_type",
      description: "Type text into an element matched by selector.",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string" },
          text: { type: "string" },
          delay: { type: "number" },
          clear: { type: "boolean" },
        },
        required: ["selector", "text"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_press",
      description: "Press a keyboard key (e.g., Enter).",
      parameters: {
        type: "object",
        properties: { key: { type: "string" } },
        required: ["key"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_wait_for_selector",
      description: "Wait until a selector appears.",
      parameters: {
        type: "object",
        properties: { selector: { type: "string" }, timeout: { type: "number" } },
        required: ["selector"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_get_text",
      description: "Get text content for an element or a list of elements.",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string" },
          all: { type: "boolean" },
          limit: { type: "number" },
        },
        required: ["selector"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_get_attr",
      description: "Get an attribute value from an element.",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string" },
          name: { type: "string" },
        },
        required: ["selector", "name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_get_links",
      description: "Return a list of links (href + text) under a selector.",
      parameters: {
        type: "object",
        properties: { selector: { type: "string" }, limit: { type: "number" } },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_close",
      description: "Close the browser and clear state.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

async function main() {
  if (!process.env.OPENAI_API_KEY) {
    console.error("Missing OPENAI_API_KEY env var.");
    process.exit(1);
  }

  const instruction = process.argv.slice(2).join(" ").trim() ||
    "Open https://news.ycombinator.com and fetch the top 5 story titles.";

  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const model = "gpt-4o-mini";

  const messages = [
    {
      role: "system",
      content: [
        "You are a diligent browser automation agent.",
        "- Break the user's instruction into a short todo list using planner_set_todos.",
        "- Use browser_* tools to navigate and extract the requested data.",
        "- Prefer stable selectors; wait for elements when needed.",
        "- Keep outputs concise and structured.",
        "- When finished, summarize results for the user.",
      ].join("\n"),
    },
    { role: "user", content: instruction },
  ];

  // One-time log of tools available
  logHeading("Tools Available (once)");
  console.log(toolNames(tools));

  let step = 1;
  const maxSteps = 12;
  while (step <= maxSteps) {
    const req = { model, messages, tools, tool_choice: "auto" };
    const logged = { model, messages, tool_choice: "auto" }; // omit tools in logs
    logHeading(`Request ${step}: Chat Completions create`);
    console.log(pretty(logged));

    const resp = await client.chat.completions.create(req);
    //logHeading(`Response ${step}: Raw`);
    //console.log(pretty(resp));

    const assistantMsg = resp.choices?.[0]?.message;
    if (!assistantMsg) {
      console.error("No message returned from the model.");
      break;
    }

    messages.push(assistantMsg);

    const calls = assistantMsg.tool_calls || [];
    if (calls.length === 0) {
      // Final answer
      logHeading("Final Assistant Message");
      console.log(assistantMsg.content?.trim() ?? "<no content>");
      break;
    }

    logHeading(`Assistant requested ${calls.length} tool call(s)`);
    console.log(pretty(calls));

    for (const call of calls) {
      const name = call.function?.name;
      const rawArgs = call.function?.arguments || "{}";
      let args;
      try {
        args = JSON.parse(rawArgs);
      } catch {
        args = {};
      }

      logHeading(`Executing tool: ${name}`);
      console.log("Parsed args:", pretty(args));

      const fn = toolRegistry[name];
      if (!fn) {
        const content = JSON.stringify({ error: `Unknown tool: ${name}` });
        messages.push({ role: "tool", tool_call_id: call.id, content });
        logHeading("Appended tool message (unknown tool)");
        console.log(content);
        continue;
      }

      try {
        const result = await fn(args);
        const content = JSON.stringify(result);
        messages.push({ role: "tool", tool_call_id: call.id, content });
        logHeading("Tool result appended to conversation");
        console.log(content);
      } catch (err) {
        const content = JSON.stringify({ error: String(err?.message || err) });
        messages.push({ role: "tool", tool_call_id: call.id, content });
        logHeading("Tool error appended to conversation");
        console.log(content);
      }
    }

    step += 1;
  }

  // Best-effort: close the browser at the end
  try { await toolRegistry.browser_close({}); } catch (_) {}
}

main().catch(async (err) => {
  console.error(err);
  try { await toolRegistry.browser_close({}); } catch (_) {}
  process.exit(1);
});
