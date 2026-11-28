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

/** Every document of every collection the test run's modules wrote. */
export function storedDocuments(): Promise<Document[]> {
  return readCollections(() => true);
}

async function deleteModuleDocuments(): Promise<void> {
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

/** Deletes every document of the module's own schema, whatever its tenant. */
export function clearModuleDocuments(): Promise<void> {
  return deleteModuleDocuments();
}

/** The documents of the module's own schema, as MongoDB holds them. */
export function moduleDocuments(): Promise<Document[]> {
  return readCollections((name) => name.startsWith(MODULE_SCHEMA));
}
