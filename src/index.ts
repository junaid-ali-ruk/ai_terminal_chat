import { OpenRouter } from "@openrouter/sdk";

const apiKey = Bun.env.OPENROUTER_API_KEY;

if (!apiKey || !apiKey.startsWith("sk-or")) {
  console.error("❌ Missing/invalid OPENROUTER_API_KEY (should start with `sk-or`).");
  process.exit(1);
}

const client = new OpenRouter({ apiKey });
const model = "arcee-ai/trinity-mini:free";

const ansi = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  magenta: (s: string) => `\x1b[35m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  gray: (s: string) => `\x1b[90m${s}\x1b[0m`,
  dimRed: (s: string) => `\x1b[2;31m${s}\x1b[0m`,
  boldCyan: (s: string) => `\x1b[1;36m${s}\x1b[0m`,
};

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

function box(
  content: string,
  opts: { title?: string; color?: (s: string) => string } = {}
) {
  const paint = opts.color ?? ((s: string) => s);
  const lines = content.split("\n");
  const width = Math.max(...lines.map((l) => stripAnsi(l).length)) + 2;

  const top = opts.title
    ? paint(
        `╭─ ${opts.title} ${"─".repeat(
          Math.max(0, width - stripAnsi(opts.title).length - 3)
        )}╮`
      )
    : paint(`╭${"─".repeat(width)}╮`);

  const middle = lines.map((l) => {
    const pad = " ".repeat(width - stripAnsi(l).length - 1);
    return paint("│") + ` ${l}${pad}` + paint("│");
  });

  const bottom = paint(`╰${"─".repeat(width)}╯`);
  return [top, ...middle, bottom].join("\n");
}

const spinnerFrames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

function createSpinner(label: string) {
  let frame = 0;
  let running = true;

  (async () => {
    while (running) {
      const glyph = spinnerFrames[frame++ % spinnerFrames.length];
      Bun.write(Bun.stdout, `\r${ansi.cyan(glyph)} ${ansi.gray(label)}`);
      await Bun.sleep(80);
    }
  })();

  const clearLine = () => Bun.write(Bun.stdout, `\r${" ".repeat(label.length + 4)}\r`);

  return {
    stop() {
      running = false;
      clearLine();
    },
    fail() {
      running = false;
      Bun.write(Bun.stdout, `\r${ansi.red("✖")} ${label}\n`);
    },
  };
}

function formatDuration(startNs: number) {
  const ms = (Bun.nanoseconds() - startNs) / 1_000_000;
  return ms < 1000 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

const banner = ansi.boldCyan(`${ansi.green("A minimal AI Chat CLI")} By Junaid Ali
`);

console.clear();
console.log(banner);
console.log(
  box(ansi.magenta("AI Chat CLI"), {
    color: ansi.magenta,
  })
);
console.log();

async function saveHistory(question: string, answer: string) {
  const file = Bun.file("chat_history.jsonl");
  const entry = JSON.stringify({ ts: Date.now(), q: question, a: answer }) + "\n";
  const existing = (await file.exists()) ? await file.text() : "";
  await Bun.write(file, existing + entry);
}

async function ask(question: string) {
  const startedAt = Bun.nanoseconds();
  const spin = createSpinner("Thinking...");

  let answer = "";

  try {
    const stream = await client.chat.send({
      model,
      messages: [{ role: "user", content: question }],
      stream: true,
      streamOptions: { includeUsage: true },
    });

    spin.stop();

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;

      if (delta?.reasoning?.length) {
        for (const part of delta.reasoning) {
          Bun.write(Bun.stdout, ansi.dimRed(part));
        }
      }

      if (delta?.content) {
        answer += delta.content;
        Bun.write(Bun.stdout, ansi.green(delta.content));
      }

      if (chunk.usage) {
        const u = chunk.usage;

        console.log("\n");
        console.log(
          box(
            [
              `Prompt:     ${ansi.cyan(String(u.promptTokens))}`,
              `Completion: ${ansi.green(String(u.completionTokens))}`,
              `Total:      ${ansi.bold(String(u.totalTokens))}`,
              `Time:       ${ansi.magenta(formatDuration(startedAt))}`,
            ].join("\n"),
            { title: "Stats", color: ansi.yellow }
          )
        );
      }
    }

    if (answer.trim()) {
      await saveHistory(question, answer);
    }
  } catch (err: any) {
    spin.fail();
    const msg = err?.message ? String(err.message) : String(err);
    console.log(box(msg, { title: "Error", color: ansi.red }));
  }

  console.log();
}

const args = Bun.argv.slice(2).join(" ").trim();

if (args) {
  await ask(args);
} else {
  console.log(ansi.gray("Type a message (or 'exit' to quit)\n"));

  while (true) {
    const q = prompt(ansi.cyan("You: "));

    if (q === null) {
      console.log(ansi.magenta("\nGoodbye!\n"));
      break;
    }

    const trimmed = q.trim();
    if (["exit", "quit", "q"].includes(trimmed.toLowerCase())) {
      console.log(ansi.magenta("\nGoodbye!\n"));
      break;
    }

    if (trimmed) {
      await ask(trimmed);
    }
  }
}