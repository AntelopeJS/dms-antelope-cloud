import { type Document, MongoClient } from "mongodb";
import { MONGO_URL_VARIABLE, TEST_DATABASE } from "../stack";

const MODULE_SCHEMA = "antelope-cloud";

async function readCollections(
  wanted: (name: string) => boolean,
): Promise<Document[]> {
  const url = process.env[MONGO_URL_VARIABLE];
  if (!url) throw new Error(`${MONGO_URL_VARIABLE} is not set`);
  const client = await MongoClient.connect(url);
  try {
    const database = client.db(TEST_DATABASE);
    const collections = await database.listCollections().toArray();
    const documents = await Promise.all(
      collections
        .filter(({ name }) => wanted(name))
        .map(({ name }) => database.collection(name).find().toArray()),
    );
    return documents.flat();
  } finally {
    await client.close();
  }
}

/**
 * Skips the suite on a run without the in-memory MongoDB, as one on
 * PostgreSQL: the helpers of this file read and write MongoDB directly. Call
 * it inside the suite's `describe`.
 */
export function onlyOnMongo(): void {
  before(function () {
    if (!process.env[MONGO_URL_VARIABLE]) this.skip();
  });
}

/** Every document of every collection the test run's modules wrote. */
export function storedDocuments(): Promise<Document[]> {
  return readCollections(() => true);
}

/** Deletes every document of the module's own schema, whatever its tenant. */
export async function clearModuleDocuments(): Promise<void> {
  const url = process.env[MONGO_URL_VARIABLE];
  if (!url) throw new Error(`${MONGO_URL_VARIABLE} is not set`);
  const client = await MongoClient.connect(url);
  try {
    const database = client.db(TEST_DATABASE);
    const collections = await database.listCollections().toArray();
    await Promise.all(
      collections
        .filter(({ name }) => name.startsWith(MODULE_SCHEMA))
        .map(({ name }) => database.collection(name).deleteMany({})),
    );
  } finally {
    await client.close();
  }
}

/** The documents of the module's own schema, as MongoDB holds them. */
export function moduleDocuments(): Promise<Document[]> {
  return readCollections((name) => name.startsWith(MODULE_SCHEMA));
}

/**
 * Writes a document into the table of the module's own schema whose name ends
 * in `table`, as an earlier version of the module may have stored it.
 */
export async function insertModuleDocument(
  table: string,
  document: Document,
): Promise<void> {
  const url = process.env[MONGO_URL_VARIABLE];
  if (!url) throw new Error(`${MONGO_URL_VARIABLE} is not set`);
  const client = await MongoClient.connect(url);
  try {
    const database = client.db(TEST_DATABASE);
    const collections = await database.listCollections().toArray();
    const found = collections.find(
      ({ name }) => name.startsWith(MODULE_SCHEMA) && name.endsWith(table),
    );
    if (!found) throw new Error(`The module has no ${table} table`);
    await database.collection(found.name).insertOne(document);
  } finally {
    await client.close();
  }
}
