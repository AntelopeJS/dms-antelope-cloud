import type { CloudEnvironment, CloudService } from "./mock-cloud-environments";

/** The services of `environment` that deployments ship revisions to: every one but its managed databases. */
export function shippedServices(
  environment: CloudEnvironment,
): readonly CloudService[] {
  return environment.services.filter(({ managed }) => managed !== true);
}
