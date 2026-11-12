import { format } from "node:util";

const CONSOLE_METHODS = [
  "log",
  "info",
  "warn",
  "error",
  "debug",
  "trace",
] as const;

/**
 * Runs `run` and gives what it returns with every line the process printed
 * meanwhile, on its outputs and through `console`, printing none of them.
 */
export async function capturingOutput<T>(
  run: () => Promise<T>,
): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  const printers = CONSOLE_METHODS.map((method) => ({
    method,
    printer: console[method],
  }));
  const decoder = new TextDecoder();
  const record = (chunk: Uint8Array | string): boolean => {
    lines.push(chunk instanceof Uint8Array ? decoder.decode(chunk) : chunk);
    return true;
  };
  process.stdout.write = record;
  process.stderr.write = record;
  for (const method of CONSOLE_METHODS) {
    console[method] = (...data: unknown[]) => void lines.push(format(...data));
  }
  try {
    return { result: await run(), lines };
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    for (const { method, printer } of printers) console[method] = printer;
  }
}
