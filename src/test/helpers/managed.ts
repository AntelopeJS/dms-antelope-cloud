import {
  MOCK_MANAGED_PROJECT_ID,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";
import { configureHost } from "./host";
import { clearModuleDocuments, onlyOnMongo } from "./mongo";

/**
 * Runs the module of the test host as a Cloud development environment runs
 * it for the suite: with the token and the project the mock cloud limits to
 * each other. After the suite the module reads the options the harness
 * gave it again, and after each test what the suite stored is deleted. The
 * suite skips on PostgreSQL, where nothing deletes what it stored.
 */
export function withManagedConnection(): void {
  onlyOnMongo();
  before(() => {
    configureHost({
      managed: {
        token: MOCK_MANAGED_TOKEN,
        projectId: MOCK_MANAGED_PROJECT_ID,
      },
    });
  });
  afterEach(clearModuleDocuments);
  after(() => configureHost());
}
