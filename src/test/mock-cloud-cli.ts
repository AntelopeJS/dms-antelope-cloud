import { parseArgs } from "node:util";
import { startMockCloud } from "./mock-cloud";

const { values } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "4010" },
  },
});

void startMockCloud({ host: values.host, port: Number(values.port) }).then(
  (mock) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => void mock.close());
    }
  },
);
