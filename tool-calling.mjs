import OpenAI from "openai";

// Simple demo of tool calling with gpt-4o-mini using Chat Completions API.
// Usage:
//   1) export OPENAI_API_KEY=your_key
//   2) npm i openai
//   3) node tool-calling.mjs

// Initialize the client later after validating the env var
let client;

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

// Define a mock tool: get_current_weather
// We keep it deterministic so it runs offline without external APIs.
const toolRegistry = {
  async get_current_weather({ location, unit = "c" }) {
    // Mock weather data
    const baseC = 20; // pretend it's 20°C everywhere
    const temperature = unit === "f" ? Math.round(baseC * 9 / 5 + 32) : baseC;
    return {
      location,
      unit,
      temperature,
      conditions: "Partly cloudy",
      advisory: temperature < (unit === "f" ? 60 : 16) ? "Bring a light jacket." : "T-shirt weather.",
    };
  },
};

const tools = [
  {
    type: "function",
    function: {
      name: "get_current_weather",
      description: "Get the current weather for a location.",
      parameters: {
        type: "object",
        properties: {
          location: {
            type: "string",
            description: "City and region, e.g. 'Boston, MA'",
          },
          unit: {
            type: "string",
            description: "Temperature unit: 'c' or 'f'",
            enum: ["c", "f"],
            default: "c",
          },
        },
        required: ["location"],
        additionalProperties: false,
      },
    },
  },
];

async function main() {
  if (!process.env.OPENAI_API_KEY) {
    console.error("Missing OPENAI_API_KEY env var.");
    process.exit(1);
  }

  client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

  const model = "gpt-4o-mini";
  const messages = [
    { role: "system", content: "You are a helpful assistant." },
    {
      role: "user",
      content:
        "What's the weather in Boston right now in F, and what should I wear?",
    },
  ];

  // One-time tools summary
  logHeading("Tools Available (once)");
  console.log(toolNames(tools));

  // First turn: let the model decide whether to call a tool
  const firstPayload = { model, messages, tools, tool_choice: "auto" };
  const firstLogged = { model, messages, tool_choice: "auto" }; // no tools in logs
  logHeading("Request 1: Chat Completions create");
  console.log(pretty(firstLogged));

  const first = await client.chat.completions.create(firstPayload);

  logHeading("Response 1: Raw");
  console.log(pretty(first));

  const assistantMsg = first.choices[0]?.message;
  if (!assistantMsg) {
    console.error("No message returned from the model.");
    process.exit(1);
  }

  // If the model asks to call a tool, execute it and provide the result
  if (assistantMsg.tool_calls && assistantMsg.tool_calls.length > 0) {
    logHeading("Assistant requested tool calls");
    console.log(pretty(assistantMsg.tool_calls));
    // Keep conversation state
    messages.push(assistantMsg);

    for (const call of assistantMsg.tool_calls) {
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
        // If an unknown tool is requested, return a graceful message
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
      // Send the tool result back to the model
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
      logHeading("Appended tool message to conversation");
      console.log(pretty(messages[messages.length - 1]));
    }

    // Second turn: model observes tool output and responds to the user
    const secondPayload = { model, messages };
    logHeading("Request 2: Chat Completions create (with tool outputs)");
    console.log(pretty(secondPayload));

    const second = await client.chat.completions.create(secondPayload);

    logHeading("Response 2: Raw");
    console.log(pretty(second));
    const finalMsg = second.choices[0]?.message?.content?.trim();
    console.log("\nAssistant:\n", finalMsg ?? "<no content>");
  } else {
    // If no tool calls were requested, just print the assistant's reply
    logHeading("No tool calls requested. Assistant message");
    console.log(pretty(assistantMsg));
    console.log("\nAssistant:\n", assistantMsg.content?.trim() ?? "<no content>");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
