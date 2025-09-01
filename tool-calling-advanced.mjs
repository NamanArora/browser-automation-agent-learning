import OpenAI from "openai";

// Advanced demo of tool calling with gpt-4o-mini.
// Shows multi-tool chaining and an iterative loop until the model stops calling tools.
// Usage:
//   1) export OPENAI_API_KEY=your_key
//   2) npm i openai
//   3) node tool-calling-advanced.mjs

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

// Helpers for deterministic mock data
function daysBetween(a, b) {
  try {
    const d1 = new Date(a);
    const d2 = new Date(b);
    if (isNaN(d1) || isNaN(d2)) return 0;
    return Math.max(0, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
  } catch {
    return 0;
  }
}

function seededNumberFromString(s, min, max) {
  // Simple deterministic pseudo-random from string
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  const r = hash / 0xffffffff;
  return Math.round(min + r * (max - min));
}

// Tool registry with mock implementations
const toolRegistry = {
  async search_flights({ from, to, depart_date, return_date, max_price }) {
    const base = seededNumberFromString(`${from}-${to}-${depart_date}`, 250, 550);
    const options = [
      {
        airline: "AirExample",
        depart: `${depart_date}T08:00:00`,
        arrive: `${depart_date}T11:15:00`,
        return_depart: return_date ? `${return_date}T17:30:00` : undefined,
        return_arrive: return_date ? `${return_date}T23:45:00` : undefined,
        price: base,
      },
      {
        airline: "SwiftAir",
        depart: `${depart_date}T12:30:00`,
        arrive: `${depart_date}T15:45:00`,
        return_depart: return_date ? `${return_date}T19:30:00` : undefined,
        return_arrive: return_date ? `${return_date}T01:05:00` : undefined,
        price: base + 40,
      },
      {
        airline: "SkyLite",
        depart: `${depart_date}T18:45:00`,
        arrive: `${depart_date}T22:00:00`,
        return_depart: return_date ? `${return_date}T14:00:00` : undefined,
        return_arrive: return_date ? `${return_date}T20:15:00` : undefined,
        price: base - 30,
      },
    ].filter((o) => !max_price || o.price <= max_price);
    return { from, to, depart_date, return_date, options };
  },

  async search_hotels({ city, check_in, check_out, max_price }) {
    const nights = daysBetween(check_in, check_out) || 1;
    const base = seededNumberFromString(`${city}-${check_in}`, 120, 260);
    const options = [
      {
        name: "Downtown Suites",
        nightly_rate: base,
        rating: 4.2,
        walk_score: 92,
      },
      {
        name: "Harbor View Inn",
        nightly_rate: base + 25,
        rating: 4.5,
        walk_score: 88,
      },
      {
        name: "Union Square Lodge",
        nightly_rate: base - 15,
        rating: 3.9,
        walk_score: 95,
      },
    ].filter((o) => !max_price || o.nightly_rate <= max_price);
    return { city, check_in, check_out, nights, options };
  },

  async estimate_total({ flight_price, nightly_rate, nights, taxes_pct = 0.1 }) {
    const subtotal = (flight_price || 0) + (nightly_rate || 0) * (nights || 0);
    const taxes = Math.round(subtotal * taxes_pct);
    const total = subtotal + taxes;
    return { flight_price, nightly_rate, nights, taxes_pct, subtotal, taxes, total };
  },
};

const tools = [
  {
    type: "function",
    function: {
      name: "search_flights",
      description: "Search round-trip flights and prices between two cities.",
      parameters: {
        type: "object",
        properties: {
          from: { type: "string", description: "IATA city or name (e.g., NYC)" },
          to: { type: "string", description: "IATA city or name (e.g., SFO)" },
          depart_date: { type: "string", description: "YYYY-MM-DD" },
          return_date: { type: "string", description: "YYYY-MM-DD" },
          max_price: { type: "number", description: "Optional price cap" },
        },
        required: ["from", "to", "depart_date"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_hotels",
      description: "Search hotels and nightly rates for a city and date range.",
      parameters: {
        type: "object",
        properties: {
          city: { type: "string", description: "City name (e.g., San Francisco)" },
          check_in: { type: "string", description: "YYYY-MM-DD" },
          check_out: { type: "string", description: "YYYY-MM-DD" },
          max_price: { type: "number", description: "Optional nightly rate cap" },
        },
        required: ["city", "check_in", "check_out"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "estimate_total",
      description: "Estimate total trip cost (flight + hotel with taxes).",
      parameters: {
        type: "object",
        properties: {
          flight_price: { type: "number" },
          nightly_rate: { type: "number" },
          nights: { type: "number" },
          taxes_pct: { type: "number", default: 0.1 },
        },
        required: ["flight_price", "nightly_rate", "nights"],
        additionalProperties: false,
      },
    },
  },
];

async function runAdvancedDemo() {
  if (!process.env.OPENAI_API_KEY) {
    console.error("Missing OPENAI_API_KEY env var.");
    process.exit(1);
  }

  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

  const model = "gpt-4o-mini";
  const messages = [
    {
      role: "system",
      content:
        "You are a travel assistant. Use tools to search flights and hotels, then provide a concise recommendation with total cost. If needed, use estimate_total.",
    },
    {
      role: "user",
      content:
        "Plan a weekend trip from NYC to San Francisco: depart 2025-10-18, return 2025-10-20, total budget $1200. Find a round-trip flight and a hotel near downtown for 2 nights. Show your picks and total cost.",
    },
  ];

  // One-time log of tools available
  logHeading("Tools Available (once)");
  console.log(toolNames(tools));

  // Iteratively let the model call tools and respond, up to a limit
  let step = 1;
  const maxSteps = 5;
  while (step <= maxSteps) {
    const payload = { model, messages, tools, tool_choice: "auto" };
    const logged = { model, messages, tool_choice: "auto" }; // omit tools in logs
    logHeading(`Request ${step}: Chat Completions create`);
    console.log(pretty(logged));

    const resp = await client.chat.completions.create(payload);
    logHeading(`Response ${step}: Raw`);
    console.log(pretty(resp));

    const assistantMsg = resp.choices?.[0]?.message;
    if (!assistantMsg) {
      console.error("No message returned from the model.");
      break;
    }

    messages.push(assistantMsg);

    // If there are tool calls, execute and loop again
    const calls = assistantMsg.tool_calls || [];
    if (calls.length > 0) {
      logHeading(`Assistant requested ${calls.length} tool call(s)`);
      console.log(pretty(calls));

      for (const call of calls) {
        const name = call.function?.name;
        const rawArgs = call.function?.arguments || "{}";
        let args;
        try {
          args = JSON.parse(rawArgs);
        } catch (e) {
          args = {};
        }

        logHeading(`Executing tool: ${name}`);
        console.log("Parsed args:", pretty(args));

        const toolFn = toolRegistry[name];
        if (!toolFn) {
          console.warn(`Unknown tool requested: ${name}`);
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({ error: `Unknown tool: ${name}` }),
          });
          continue;
        }

        const result = await toolFn(args);
        console.log("Tool result:", pretty(result));

        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
        logHeading("Appended tool message to conversation");
        console.log(pretty(messages[messages.length - 1]));
      }

      // Continue loop to let the model observe tool results
      step += 1;
      continue;
    }

    // If no tool calls, we have the final assistant content
    const final = assistantMsg.content?.trim();
    logHeading("Final Assistant Message");
    console.log(final ?? "<no content>");
    break;
  }
}

runAdvancedDemo().catch((err) => {
  console.error(err);
  process.exit(1);
});
