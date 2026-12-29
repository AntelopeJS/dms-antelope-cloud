import { parseArgs } from "node:util";
import { startMockCloud } from "./mock-cloud";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "4010" },
  },
});

void startMockCloud({ port: Number(values.port) }).then((mock) => {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void mock.close());
  }
});
