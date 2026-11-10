import { parseArgs } from "node:util";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { MONGO_BINARY_VERSION } from "./stack";

const { values } = parseArgs({
  options: { port: { type: "string", default: "27118" } },
});

void MongoMemoryServer.create({
  instance: { ip: "127.0.0.1", port: Number(values.port) },
  binary: { version: MONGO_BINARY_VERSION },
}).then((mongod) => {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void mongod.stop());
  }
});
