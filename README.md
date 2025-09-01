Browser Automation Agent Learning
=================================

This repo contains a series of small Node.js scripts that demonstrate OpenAI tool calling and agent patterns, from a minimal example to a browser-automation agent that plans tasks, thinks before actions, and extracts data from websites.

What's Inside
-------------

- `tool-calling.mjs`: Minimal demo of tool calling using `gpt-4o-mini` and a single mock tool (`get_current_weather`).
- `tool-calling-advanced.mjs`: Multi-tool, multi-step example (flights + hotels + total cost) with detailed logs and iterative chaining.
- `tool-calling-agent.mjs`: Browser automation agent (Puppeteer) that uses planner tools and browser tools to complete user instructions. Logs sanitized request flow and tool execution.
- `tool-calling-agent-thoughtful.mjs`: “Think-then-act” variant that encourages brief planning before each action and mirrors the logging style of the main agent.
- `tool-calling-agent-think-todos.mjs`: Variant that:
  - Logs only the todo list (after planner tools) and the `think` tool result (the thought string).
  - Enforces a “think before every browser_* call” policy and drives a todo-list execution loop.

Core Ideas
----------

- Tool calling: The model returns `tool_calls` requesting named functions with JSON arguments. The script executes the tool(s), sends back `role: "tool"` messages with JSON results, and asks the model to continue.
- Planning loop: Agents iterate until the model stops calling tools and returns a final answer.
- Think before act (thoughtful agents): The model first externalizes a short rationale (via a `think` tool) to improve accuracy, then performs a single concrete action. This reduces error cascades and repetition.
- Browser automation: Puppeteer-based tools provide navigation, clicking, typing, waiting for selectors, and scraping text/links.

Install
-------

Prerequisites: Node.js 18+ and an OpenAI API key.

```
npm i openai puppeteer
export OPENAI_API_KEY=your_api_key
```

Run Examples
------------

- Minimal demo:
  - `node tool-calling.mjs`

- Advanced multi-tool demo:
  - `node tool-calling-advanced.mjs`

- Browser agent (sanitized logs):
  - `node tool-calling-agent.mjs "Open https://news.ycombinator.com and fetch top 5 titles"`

- Thoughtful agent (think-then-act):
  - `node tool-calling-agent-thoughtful.mjs "Open https://news.ycombinator.com and fetch top 5 titles"`

- Think + Todos logging only (policy-enforced):
  - `node tool-calling-agent-think-todos.mjs "Open https://news.ycombinator.com and fetch top 5 titles"`

Optional runtime flags:

- `HEADFUL=1` (show browser window)
- `SLOWMO=50` (slow interactions for debugging)

How It Works (High Level)
-------------------------

1) The script sends messages (system + user) with a `tools` array to the Chat Completions API.
2) If the model requests `tool_calls`, the script parses arguments, runs the corresponding local function(s), and appends `role: "tool"` messages with the JSON result(s).
3) The script calls the model again with the updated conversation until the model returns a normal assistant message without tool calls — that’s the final result.

Notes
-----

- The agents use mock data for non-browser tools to remain deterministic.
- For browser automation, selectors can change on target websites; the thoughtful agent includes guidance to adapt strategies, wait for elements, and avoid infinite loops.

Security & Git
--------------

- Do not hardcode API keys. Use `OPENAI_API_KEY`.
- `node_modules/` and common build artifacts are ignored via `.gitignore`.

