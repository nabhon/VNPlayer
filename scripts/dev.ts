/**
 * Single-terminal dev launcher for VNPlayer (Arknights).
 * Spawns both server and client, streams prefixed live logs into one console,
 * and cleanly terminates both child processes on Ctrl+C / exit.
 */

const CYAN = "\x1b[36m";
const AMBER = "\x1b[33m";
const RED = "\x1b[31m";
const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";

async function pipeStream(
  stream: ReadableStream<Uint8Array> | null,
  prefix: string,
  isErr = false
) {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const out = `${prefix} ${line}\n`;
        if (isErr) {
          process.stderr.write(out);
        } else {
          process.stdout.write(out);
        }
      }
    }
    if (buffer.trim()) {
      const out = `${prefix} ${buffer}\n`;
      if (isErr) process.stderr.write(out);
      else process.stdout.write(out);
    }
  } catch {
    // Stream closed during shutdown
  }
}

console.log(`${BOLD}${CYAN}RHODES ISLAND // PRTS DEV LAUNCHER${RESET}`);
console.log(`Server: http://localhost:3001`);
console.log(`Client: http://localhost:5173`);
console.log(`Press Ctrl+C to stop both processes.\n`);

const server = Bun.spawn(["bun", "run", "dev:server"], {
  stdout: "pipe",
  stderr: "pipe",
  env: { ...process.env, FORCE_COLOR: "1" },
});

const client = Bun.spawn(["bun", "run", "dev:client"], {
  stdout: "pipe",
  stderr: "pipe",
  env: { ...process.env, FORCE_COLOR: "1" },
});

const serverTag = `${CYAN}[SERVER]${RESET}`;
const serverErrTag = `${RED}[SERVER]${RESET}`;
const clientTag = `${AMBER}[CLIENT]${RESET}`;
const clientErrTag = `${RED}[CLIENT]${RESET}`;

void pipeStream(server.stdout, serverTag, false);
void pipeStream(server.stderr, serverErrTag, true);
void pipeStream(client.stdout, clientTag, false);
void pipeStream(client.stderr, clientErrTag, true);

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${BOLD}Shutting down server and client...${RESET}`);
  try {
    server.kill();
  } catch {
    // ignore
  }
  try {
    client.kill();
  } catch {
    // ignore
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

await Promise.race([
  server.exited.then((code) => {
    if (!shuttingDown) {
      console.error(`${serverErrTag} exited with code ${code}`);
      shutdown(code ?? 1);
    }
  }),
  client.exited.then((code) => {
    if (!shuttingDown) {
      console.error(`${clientErrTag} exited with code ${code}`);
      shutdown(code ?? 1);
    }
  }),
]);
